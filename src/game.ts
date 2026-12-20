// The running game on one device: input, camera, rendering, sound, and keeping in step with the rules.
// In solo play and on the host this device also runs the rules (the Sim). A guest mirrors the host's state.
import * as THREE from 'three';
import { GameAudio } from './audio/audio';
import { Controls } from './input/controls';
import { Lerper } from './net/net';
import { BobbyModel, PlayerModel } from './render/chars';
import { clamp, dist, fwdX, fwdZ } from './sim/geom';
import { SchoolMap, floorY, roomAt } from './sim/map';
import { Sim, Target } from './sim/sim';
import { C, Ev, GameState, ITEM_KINDS, ItemKind, Mode } from './sim/state';
import { INTRO, NOTES } from './story';
import { Quality, UI } from './ui/ui';
import { World, buildWorld, makeDebris, makeItemMesh } from './world/build';
import { Physics } from './world/physics';

/** How this device talks to the others. The host passes a guest number; a guest always talks to the host. */
export interface Net { send(msg: unknown, slot?: number): void }
export interface Entity { bobby: boolean; id: number }
export interface MatchCfg {
  mode: Mode; seed: number; role: 'runner' | 'bobby'; id: number; players: number;
  authoritative: boolean; net: Net | null; state?: GameState;
  /** Host only: which character each guest device controls. */
  slotEntity?: (slot: number) => Entity;
}

const QUALITY = {
  low: { scale: 0.75, cap: 1.5, shadow: 0, pool: 2, grain: false },
  medium: { scale: 1, cap: 1.5, shadow: 512, pool: 4, grain: true },
  high: { scale: 1, cap: 2, shadow: 1024, pool: 6, grain: true },
};
type Tier = keyof typeof QUALITY;

export class Game {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(68, 1, 0.08, 80);
  world!: World;
  private bobbyModel!: BobbyModel;
  private playerModels: PlayerModel[] = [];
  private balls: THREE.Mesh[] = [];
  private torch = new THREE.SpotLight(0xfff0d0, 0, 26, 0.52, 0.9, 0.75);
  private spill = new THREE.PointLight(0xfff0d0, 0, 5, 1.2);
  private bobbyEyes = new THREE.PointLight(0xff8a3a, 0, 11, 1.3);
  private hemi = new THREE.HemisphereLight(0x8fa0c8, 0x1c1a14, 0.06);
  private pool: { light: THREE.PointLight; fix: number; fade: number }[] = [];
  private poolT = 0; private cullT = 0;

  sim!: Sim;
  cfg: MatchCfg | null = null;
  running = false; paused = false;
  tier: Tier = 'medium'; private autoQuality = true;
  private fpsT = 0; private fpsN = 0; private slow = 0;
  private time = 0; private last = 0;

  // this device's own character
  private me = { x: 0, z: 0, yaw: 0, pitch: 0, tp: 0, stamina: 1, light: true, eye: 1.62, bob: 0, stepD: 0, moving: false, sprint: false, tired: false };
  private idleT = 0;
  private shake = 0; private fovKick = 0;
  private lerpB = new Lerper(); private lerpP = [new Lerper(), new Lerper(), new Lerper()];
  private itemMeshes: THREE.Group[] = []; private decoyMeshes: THREE.Group[] = []; private debris = new Map<number, THREE.Group>();
  private scareT = 0; private scare = { x: 0, y: 0, z: 0, yaw: 0 }; private humT = 0; private humStep = 0; private scrapeT = 0;
  private warnSpot = -1; private blindT = 0; private nearBobby = 0;
  private patchMeshes: THREE.Group[] = []; private mapT = 0;
  private lastSnap = 0; private whyT = 0; private wake: any = null;
  private blackT = 0; private croakT = 5; private hauntT = 45; private ghost!: BobbyModel; private ghostT = 0; private ghostState: any = null;
  onNote: (n: number) => void = () => {};
  private pendingEv: Ev[] = []; private snapT = 0; private poseT = 0;
  private prevPos: { x: number; z: number }[] = [];
  private powerFx = 0; private dipT = 8; private dip = 0;
  private hints = new Set<string>(); private hintT = 0;
  private endShown = false; private hidingNow = false;
  private menuSim!: Sim;
  private debugEl = new URLSearchParams(location.search).has('debug') ? document.getElementById('debug') : null;
  onEnd: (won: boolean) => void = () => {};
  endNotes = 0;

  constructor(readonly canvas: HTMLCanvasElement, readonly map: SchoolMap, readonly physics: Physics,
    readonly ui: UI, readonly audio: GameAudio, readonly controls: Controls) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping; this.renderer.toneMappingExposure = 1.15;
    this.scene.background = new THREE.Color(0x030406);
    this.scene.fog = new THREE.FogExp2(0x030406, 0.05);
    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.camera, this.hemi);
    this.torch.position.set(0.16, -0.14, 0.05); this.torch.target.position.set(0, -0.02, -1);
    this.torch.shadow.camera.near = 0.3; this.torch.shadow.camera.far = 24; this.torch.shadow.bias = -0.002;
    this.camera.add(this.torch, this.torch.target, this.bobbyEyes, this.spill);
    addEventListener('resize', () => this.resize());
    addEventListener('orientationchange', () => setTimeout(() => this.resize(), 250));
  }

  /** Build everything that can be seen. Called once, behind the loading screen. */
  build() {
    this.world = buildWorld(this.map);
    this.scene.add(this.world.root);
    this.bobbyModel = new BobbyModel(this.world.textures.fur);
    this.scene.add(this.bobbyModel.root);
    this.ghost = new BobbyModel(this.world.textures.fur); this.ghost.ghost = true; this.ghost.root.visible = false; this.scene.add(this.ghost.root);
    for (const c of [0x2f6fd0, 0x2fa05a, 0xc9a227]) { const m = new PlayerModel(c); this.playerModels.push(m); this.scene.add(m.root); }
    const ballGeo = new THREE.SphereGeometry(0.2, 10, 8), ballMat = new THREE.MeshLambertMaterial({ color: 0xd0301c, emissive: 0x300400 });
    for (let i = 0; i < 3; i++) { const b = new THREE.Mesh(ballGeo, ballMat); b.visible = false; b.castShadow = true; this.balls.push(b); this.scene.add(b); }
    for (let i = 0; i < 6; i++) { const l = new THREE.PointLight(0xffffff, 0, 15, 1.5); this.scene.add(l); this.pool.push({ light: l, fix: -1, fade: 0 }); }
    {
      // versus: the patches Bobby collects. Only he can see them.
      const mat = new THREE.MeshBasicMaterial({ color: 0xff5a1e, fog: false }), geo = new THREE.BoxGeometry(0.32, 0.03, 0.32);
      const halo = new THREE.SpriteMaterial({ map: (this.world.fuses[0].children[3] as THREE.Sprite).material.map, color: 0xff4a1a, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
      for (let i = 0; i < C.PATCHES; i++) { const g = new THREE.Group(); const m = new THREE.Mesh(geo, mat); m.rotation.x = 0.5; g.add(m); const h = new THREE.Sprite(halo); h.scale.set(1.2, 1.2, 1); g.add(h); g.visible = false; this.patchMeshes.push(g); this.scene.add(g); }
    }
    for (let i = 0; i < 3; i++) { const d = makeItemMesh('decoy', false); d.visible = false; this.decoyMeshes.push(d); this.scene.add(d); }
    this.menuSim = new Sim('solo', 1);
    this.menuSim.state.fusesGot = 1; this.menuSim.state.phase = 'play';
    Object.assign(this.menuSim.state.bobby, { x: 47, z: 18, y: 0, yaw: Math.PI / 2, st: 'listen' });
    this.sim = this.menuSim;
    this.setQuality(this.ui.settings.quality);
    this.resize();
  }

  setQuality(q: Quality) {
    this.autoQuality = q === 'auto';
    if (q === 'auto') q = this.controls.touch ? 'medium' : 'high';
    this.applyTier(q);
  }
  private applyTier(t: Tier) {
    this.tier = t;
    const Q = QUALITY[t];
    this.renderer.shadowMap.enabled = Q.shadow > 0;
    this.torch.castShadow = Q.shadow > 0;
    if (Q.shadow) { this.torch.shadow.mapSize.set(Q.shadow, Q.shadow); this.torch.shadow.map?.dispose(); (this.torch.shadow as any).map = null; }
    document.body.classList.toggle('lowfx', !Q.grain);
    this.ui.text('quality-note', this.autoQuality ? `Auto is using ${t} on this device.` : '');
    this.scene.traverse(o => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m) m.needsUpdate = true; });
    this.resize();
  }
  resize() {
    const w = innerWidth, h = innerHeight, Q = QUALITY[this.tier];
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, Q.cap) * Q.scale);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
  }

  // ------------------------------------------------------------------ match lifecycle
  start(cfg: MatchCfg) {
    this.cfg = cfg;
    this.sim = new Sim(cfg.mode, cfg.seed, { humanBobby: cfg.mode === 'versus', players: cfg.players });
    if (cfg.state) Object.assign(this.sim.state, cfg.state);
    const s = this.sim.state, bob = cfg.role === 'bobby';
    const src = bob ? s.bobby : s.players[cfg.id];
    Object.assign(this.me, { x: src.x, z: src.z, yaw: src.yaw, pitch: 0, tp: src.tp, stamina: 1, light: !bob, eye: bob ? 2.3 : 1.62, stepD: 0 });
    this.physics.setShape(bob);
    this.prevPos = s.players.map(p => ({ x: p.x, z: p.z }));
    this.pendingEv = []; this.endShown = false; this.shake = 0; this.powerFx = 0; this.hintT = 0; this.hints.clear();
    this.lerpB = new Lerper(); this.lerpP = [new Lerper(), new Lerper(), new Lerper()];
    this.scareT = 0; this.warnSpot = -1; this.blindT = 0; this.bobbyModel.scare = 0; this.blackT = 0; this.ghostT = 0; this.hauntT = 40 + Math.random() * 30;
    this.ghostState = { ...s.bobby, st: 'alert', act: '', alert: 1, duck: false };
    for (const m of this.itemMeshes) this.world.root.remove(m);
    this.itemMeshes = s.items.map(it => { const m = makeItemMesh(it.kind); const pl = this.map.itemPlaces[it.place]; m.position.set(pl.x, pl.y + 0.45, pl.z); this.world.root.add(m); return m; });
    for (const d of this.debris.values()) this.world.root.remove(d);
    this.debris.clear();
    for (const d of this.world.doors) (d.pivot.children[0] as THREE.Mesh).rotation.x = 0;
    this.running = true; this.paused = false; this.lastSnap = performance.now(); this.whyT = 0;
    if (cfg.net) setTimeout(() => { if (this.running) this.ui.toast(bob ? 'You are BOBBY. You are frozen while he counts to 15, then go and find them.' : cfg.mode === 'versus' ? 'You are HIDING. Another player is Bobby.' : 'You are hiding together. Stay close or split up.', bob ? 'bad' : 'good', 6); }, 400);
    void this.keepAwake();
    this.controls.sprint = false; this.controls.crouch = false;
    this.controls.setEnabled(true);
    this.ui.show(null); this.ui.hud(true, bob);
    this.audio.setAmbient(true);
  }

  stop() {
    this.running = false; this.cfg = null; this.sim = this.menuSim;
    this.controls.setEnabled(false); this.ui.hud(false); this.audio.setAmbient(false);
    this.physics.setShape(false);
  }

  setPaused(p: boolean) {
    if (!this.running) return;
    this.paused = p;
    this.controls.setEnabled(!p);
    if (this.cfg!.authoritative && !this.cfg!.net) this.sim.state.paused = p;
  }
  /** Host only: freeze or resume the match (used while the other device is disconnected). */
  setFrozen(f: boolean) { if (this.running && this.cfg!.authoritative) this.sim.state.paused = f; }
  /** Host only: send the whole match to a guest that has just (re)joined. */
  welcome(slot: number) {
    const c = this.cfg!, e = c.slotEntity!(slot);
    c.net?.send({ t: 'welcome', mode: c.mode, seed: c.seed, players: c.players, role: e.bobby ? 'bobby' : 'runner', id: e.id, state: this.sim.state }, slot);
  }
  /** Host only: a guest has left for good. Their character is out and the others play on. */
  dropPlayer(id: number) { if (this.running && this.cfg!.authoritative) { this.sim.removePlayer(id); this.handleEvents(this.sim.drainEvents()); } }

  /** Versus: Bobby spends his patches. */
  usePower(kind: 'warp' | 'haunt') {
    const c = this.cfg; if (!c || !this.running || this.paused || c.role !== 'bobby') return;
    if (c.authoritative) { if (!this.sim.bobbyPower(kind) && this.sim.state.bobby.charge >= C.POWER_COST) this.ui.toast('Nobody to reach right now. They may be in a safe room.', 'bad'); }
    else c.net?.send({ t: 'power', k: kind });
  }

  useItem(kind: ItemKind) {
    const c = this.cfg; if (!c || !this.running || this.paused || c.role === 'bobby') return;
    if (c.authoritative) this.sim.useItem(c.id, kind); else c.net?.send({ t: 'item', k: kind });
  }

  /** Stop the screen going to sleep mid-game (a sleeping host freezes the game for everyone). */
  private async keepAwake() {
    try { const wl = (navigator as any).wakeLock; if (wl && (!this.wake || this.wake.released)) this.wake = await wl.request('screen'); } catch { /* not supported or not allowed */ }
  }

  /** A message from another device. On the host, slot says which guest sent it. */
  onNet(m: any, slot = 0) {
    const c = this.cfg; if (!c || !this.running) return;
    if (c.authoritative) {
      const e = c.slotEntity!(slot);
      if (m.t === 'pose') {
        const now = performance.now() / 1000, s = this.sim.state;
        if (e.bobby) { this.sim.setBobbyPose(m.p); this.lerpB.push(now, s.bobby.x, s.bobby.y, s.bobby.z, s.bobby.yaw); }
        else { this.sim.setPlayerPose(e.id, m.p); const p = s.players[e.id]; if (p) this.lerpP[e.id].push(now, p.x, p.y, p.z, p.yaw); }
      } else if (m.t === 'act') { if (e.bobby) this.sim.bobbyAct(m.k); else if (m.k === 'interact') this.sim.interact(e.id); }
      else if (m.t === 'item' && !e.bobby) this.sim.useItem(e.id, m.k);
      else if (m.t === 'power' && e.bobby) this.sim.bobbyPower(m.k);
    } else if (m.t === 'snap') {
      Object.assign(this.sim.state, m.s as GameState);
      this.lastSnap = performance.now();
      const now = performance.now() / 1000, s = this.sim.state;
      this.lerpB.push(now, s.bobby.x, s.bobby.y, s.bobby.z, s.bobby.yaw);
      s.players.forEach((p, i) => this.lerpP[i].push(now, p.x, p.y, p.z, p.yaw));
      this.handleEvents(m.ev as Ev[]);
    }
  }
  /** Is Bobby driven by another device (so his position arrives over the network)? */
  private get netBobby() { const c = this.cfg; return !!c && (!c.authoritative || (c.mode === 'versus' && c.role === 'runner')); }

  // ------------------------------------------------------------------ frame
  frame(tms: number) {
    const dt = Math.min(0.05, Math.max(0.001, (tms - this.last) / 1000)); this.last = tms; this.time += dt;
    if (this.running) this.play(dt); else this.menuCamera();
    this.draw(dt);
    this.renderer.render(this.scene, this.camera);
    if (this.running && !this.paused) this.watchFps(dt);
  }

  private menuCamera() {
    const t = this.time;
    this.camera.position.set(31 + Math.sin(t * 0.13) * 1.5, 1.5, 18.3 + Math.sin(t * 0.2) * 0.4);
    this.camera.rotation.set(Math.sin(t * 0.31) * 0.03, -Math.PI / 2 + Math.sin(t * 0.17) * 0.08, 0);
    this.torch.intensity = 0; this.bobbyEyes.intensity = 0; this.spill.intensity = 0;
  }

  private play(dt: number) {
    const c = this.cfg!, s = this.sim.state, ctl = this.controls, me = this.me, bob = c.role === 'bobby';
    const self = bob ? null : s.players[c.id];
    ctl.poll();

    // ----- input: looking
    const [ldx, ldy] = ctl.takeLook();
    const hiding = !!self && self.st === 'hiding';
    me.yaw -= ldx; me.pitch = clamp(me.pitch - ldy, -1.2, 1.2);
    if (hiding) {
      const sp = this.map.spots[self!.spot];
      me.pitch = clamp(me.pitch, sp.pitch - 0.35, sp.pitch + 0.35);
      let d = (me.yaw - sp.yaw) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2;
      me.yaw = sp.yaw + clamp(d, -0.6, 0.6);
    }

    // ----- input: moving
    const canMove = !this.paused && (bob ? s.phase === 'play' && s.bobby.stun <= 0 && s.bobby.act !== 'swing' && s.bobby.act !== 'open' : !!self && self.st === 'active' && s.phase !== 'won' && s.phase !== 'lost');
    let mx = ctl.moveX, my = ctl.moveY;
    const mag = Math.min(1, Math.hypot(mx, my));
    // if you are pushing the stick and nothing happens, say why
    this.whyT -= dt;
    if (mag > 0.3 && !canMove && !this.paused && this.whyT <= 0) {
      this.whyT = 2.5;
      const why = bob ? (s.phase === 'head' ? `Bobby is frozen for ${Math.ceil(s.headT)} more seconds. You can look around.` : s.bobby.stun > 0 ? 'Stunned for a moment.' : s.bobby.act ? '' : '')
        : self!.st === 'hiding' ? 'You are hiding. Press USE to get out.' : self!.st === 'down' ? 'You are out of lives. You are watching a friend.' : '';
      if (why) this.ui.toast(why, 'bad', 2.4);
    }
    // a guest whose host has gone quiet: the host's device runs the game
    if (!c.authoritative && !this.paused && performance.now() - this.lastSnap > 3000 && this.whyT <= 0) { this.whyT = 3; this.ui.toast("Waiting for the host's device. Is it asleep, or on another app?", 'bad', 3); }
    me.moving = canMove && mag > 0.15;
    if (me.stamina <= 0) me.tired = true; else if (me.stamina > 0.3) me.tired = false;
    if (ctl.sprint && ctl.touch && (me.tired || (!me.moving && this.idleT > 0.6))) ctl.sprint = false;   // the RUN button unlatches when you stop or run dry
    this.idleT = me.moving ? 0 : this.idleT + dt;
    me.sprint = me.moving && ctl.sprint && !ctl.crouch && !me.tired;
    const crouch = !bob && ctl.crouch;
    const boost = !!self && self.boost > 0;
    const speed = bob ? (me.sprint ? C.B_HUMAN_RUN : C.B_HUMAN_WALK) + s.fusesGot * C.RAGE_SPEED : crouch ? C.CROUCH : me.sprint ? C.SPRINT * (boost ? 1.12 : 1) : C.WALK;
    if (boost) me.stamina = 1;
    else if (me.sprint) me.stamina = Math.max(0, me.stamina - dt / (bob ? 6 : C.STAMINA));
    else me.stamina = Math.min(1, me.stamina + dt / (me.moving ? 9 : 5));
    if (me.moving) {
      const fx = fwdX(me.yaw), fz = fwdZ(me.yaw), rx = -fz, rz = fx;
      const vx = (fx * my + rx * mx) * speed * dt, vz = (fz * my + rz * mx) * speed * dt;
      const before = { x: me.x, z: me.z };
      let p = this.physics.move(me.x, me.z, vx, vz);
      // if the collision library ever returns nonsense, fall back to the walkable-area check so the player can still move
      if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) p = this.sim.navP.isWalkable(me.x + vx, me.z + vz) ? { x: me.x + vx, z: me.z + vz } : { x: me.x, z: me.z };
      // never leave the map through a glitch: only accept positions that are inside a room
      if (roomAt(this.map, p.x, p.z)) { me.x = p.x; me.z = p.z; }
      const moved = dist(before.x, before.z, me.x, me.z);
      me.stepD += moved; me.bob += moved * (me.sprint ? 2.6 : 3.2);
      const stride = bob ? 1.5 : me.sprint ? 1.5 : 1.0;
      if (me.stepD > stride) { me.stepD = 0; if (bob) this.audio.bobbyStep(undefined as any, me.sprint); else this.audio.footstep(me.sprint, crouch); }
    }

    // ----- send what we did to whoever runs the rules
    const pose = { x: me.x, z: me.z, yaw: me.yaw, pitch: me.pitch, crouch, sprint: me.sprint, moving: me.moving, light: me.light, tp: me.tp };
    const acts = this.paused ? [] : ctl.takeActions().filter(a => a !== 'pause');
    for (const a of acts) {
      if (a === 'light') { if (!bob) { me.light = !me.light; this.audio.click(); } continue; }
      const k = bob ? (a === 'interact' ? 'use' : a) : a;
      if (!bob && k !== 'interact') continue;
      if (c.authoritative) { if (bob) this.sim.bobbyAct(k as any); else this.sim.interact(c.id); }
      else c.net?.send({ t: 'act', k });
    }
    if (c.authoritative) {
      if (bob) this.sim.setBobbyPose(pose); else this.sim.setPlayerPose(c.id, pose);
      this.sim.trackVelocity(dt, this.prevPos);
      this.sim.step(dt);
      const ev = this.sim.drainEvents();
      if (ev.length) { this.handleEvents(ev); if (c.net) this.pendingEv.push(...ev); }
      if (c.net && (this.snapT -= dt) <= 0) { this.snapT = 1 / 15; c.net.send({ t: 'snap', s, ev: this.pendingEv }); this.pendingEv = []; }
    } else {
      if ((this.poseT -= dt) <= 0) { this.poseT = 1 / 20; c.net?.send({ t: 'pose', p: pose }); }
      // the mirror of our own character should not lag behind what we just did
      const mine = bob ? s.bobby : s.players[c.id];
      if (mine.tp === me.tp && (bob || (mine as any).st === 'active')) { mine.x = me.x; mine.z = me.z; mine.yaw = me.yaw; }
    }

    // ----- the rules may have moved us (respawn, hiding, pushed out of a safe room)
    const mine = bob ? s.bobby : s.players[c.id];
    if (mine.tp !== me.tp) { me.tp = mine.tp; me.x = mine.x; me.z = mine.z; if (!bob) { me.yaw = mine.yaw; me.pitch = self!.st === 'hiding' ? this.map.spots[self!.spot].pitch : 0; } }

    for (const g of this.map.gaps) if (g.door) this.physics.setDoor(g.id, s.doors[g.id]);
    for (const k of ctl.takeItems()) { if (bob) { if (k === 'soda') this.usePower('warp'); else if (k === 'decoy') this.usePower('haunt'); } else this.useItem(k); }

    // ----- camera
    const cam = this.camera;
    let cx = me.x, cz = me.z, cy: number, yaw = me.yaw, pitch = me.pitch;
    if (bob) { me.eye += ((s.bobby.duck ? 1.7 : 2.3) - me.eye) * Math.min(1, dt * 8); cy = floorY(this.map, cx, cz) + me.eye; }
    else if (self!.st === 'hiding') {
      const sp = this.map.spots[self!.spot], l = Math.hypot(sp.ax - sp.x, sp.az - sp.z) || 1;
      cx = sp.x + (sp.ax - sp.x) / l * sp.peek; cz = sp.z + (sp.az - sp.z) / l * sp.peek; cy = sp.y + sp.camH;
    }
    else if (self!.st === 'down' && s.players.some(q => q.st === 'active' || q.st === 'hiding')) {
      // watch through the eyes of a teammate who is still in the game
      const mate = s.players.find(q => q.st === 'active') ?? s.players.find(q => q.st === 'hiding')!, L = this.lerpP[mate.id];
      cx = L.x; cz = L.z; cy = mate.y + (mate.crouch ? 0.95 : 1.62); yaw = L.yaw; pitch = mate.pitch;
    } else { me.eye += ((crouch ? 0.95 : 1.62) - me.eye) * Math.min(1, dt * 10); cy = floorY(this.map, cx, cz) + me.eye + Math.sin(me.bob) * 0.035; }
    // jump scare: for a moment the camera is held on Bobby's face
    if (this.scareT > 0) {
      this.scareT -= dt;
      cx = this.scare.x; cy = this.scare.y; cz = this.scare.z; yaw = this.scare.yaw; pitch = 0.06; this.shake = Math.max(this.shake, 0.55);
      this.ui.bodyClass('scare', this.scareT > 0);
      if (this.scareT <= 0) { this.bobbyModel.scare = 0; this.ui.flash(); }
    }
    this.shake = Math.max(0, this.shake - dt * 1.6);
    const sh = this.shake * this.shake;
    cam.position.set(cx + (Math.random() - 0.5) * sh * 0.25, cy + (Math.random() - 0.5) * sh * 0.25, cz);
    cam.rotation.set(pitch + (Math.random() - 0.5) * sh * 0.12, yaw, (Math.random() - 0.5) * sh * 0.2);
    this.fovKick += ((me.sprint ? 6 : 0) - this.fovKick) * Math.min(1, dt * 6);
    const fov = (hiding ? 54 : 68) + this.fovKick;
    if (Math.abs(cam.fov - fov) > 0.05) { cam.fov = fov; cam.updateProjectionMatrix(); }

    // ----- flashlight / Bobby's eyes
    // the torch stutters when he is close
    const flick = (1 - (Math.sin(this.time * 47) > 0.985 ? 0.5 : 0) - Math.sin(this.time * 9.1) * 0.03) * (this.nearBobby > 0.45 && Math.sin(this.time * 23) + Math.sin(this.time * 57) > 0.7 ? 0.25 : 1);
    const lightOn = !bob && me.light && self!.st === 'active';
    this.blackT = Math.max(0, this.blackT - dt);
    const black = this.blackT > 0.35 ? 0 : this.blackT > 0 ? (Math.sin(this.time * 80) > 0 ? 1 : 0) : 1;   // every light dies for a moment when he finds you
    this.torch.intensity = this.scareT > 0 ? 3.5 : lightOn ? 13 * flick * black : 0;
    this.spill.intensity = lightOn ? 0.9 * flick * black : 0;
    this.hidingNow = hiding;
    this.bobbyEyes.intensity = bob ? 14 : 0;

    this.updateHud(dt, self ? this.sim.targetFor(self) : this.sim.targetForBobby());
    // story captions while he counts
    this.ui.caption(!bob && s.phase === 'head' ? INTRO[Math.min(INTRO.length - 1, Math.floor((C.HEAD_START - s.headT) / (C.HEAD_START / INTRO.length)))] : '');
    this.ui.noise(!me.moving || crouch ? 0 : me.sprint ? 3 : 1, !bob && !!self && self.st === 'active');
    if (this.blindT > 0 && (this.blindT -= dt) <= 0) this.ui.bodyClass('blind', false);
    if (this.warnSpot >= 0 && (s.bobby.act !== 'smash' || !self || self.spot !== this.warnSpot)) { this.warnSpot = -1; this.ui.bodyClass('smashwarn', false); }
    this.tutorial(dt);

    // ----- sound
    const b = s.bobby, bx = bob ? me.x : this.bobbyX(), bz = bob ? me.z : this.bobbyZ();
    const d = bob ? 99 : dist(cx, cz, bx, bz);
    this.nearBobby = !bob && s.phase === 'play' && Math.abs(b.y - (cy - 1.6)) < 2.5 ? clamp(1 - d / 13, 0, 1) : 0;
    this.audio.setListener(cam.position.x, cam.position.y, cam.position.z, fwdX(yaw), 0, fwdZ(yaw));
    this.audio.update(dt, { bobbyDist: s.phase === 'play' ? d : 99, bobby: bob || s.phase !== 'play' ? undefined : { x: bx, y: b.y, z: bz }, lit: this.sim.isLit(roomAt(this.map, cx, cz)), chase: b.st === 'chase', playing: !this.paused });
    this.ui.bodyClass('danger', !bob && b.st === 'chase' && d < 12);
    if (this.debugEl) this.debugEl.textContent = `${ctl.debug()} | canMove:${canMove} paused:${this.paused} phase:${s.phase} me:${bob ? 'bobby' : self!.st} pos:${me.x.toFixed(1)},${me.z.toFixed(1)} fps:${Math.round((window as any).__fps || 0)} ${this.tier} audio:${this.audio.ctx?.state ?? 'none'} v8`;
  }

  private bobbyX() { return this.netBobby ? this.lerpB.x : this.sim.state.bobby.x; }
  private bobbyZ() { return this.netBobby ? this.lerpB.z : this.sim.state.bobby.z; }

  // ------------------------------------------------------------------ world visuals shared by menu and play
  private draw(dt: number) {
    const s = this.sim.state, c = this.cfg, w = this.world, t = this.time, cam = this.camera.position;
    const now = performance.now() / 1000;
    // Bobby
    const b = s.bobby, meBobby = !!c && c.role === 'bobby';
    const netB = this.netBobby;
    if (netB) this.lerpB.sample(now);
    let bx = netB ? this.lerpB.x : b.x, bz = netB ? this.lerpB.z : b.z, byaw = netB ? this.lerpB.yaw : b.yaw, by = netB ? this.lerpB.y : b.y;
    if (this.scareT > 0) {
      // for the jump scare he is put right in front of the camera
      const sc = this.scare; bx = sc.x + fwdX(sc.yaw) * 2.0; bz = sc.z + fwdZ(sc.yaw) * 2.0; by = sc.y - 1.62 - 1.3; byaw = sc.yaw + Math.PI; this.bobbyModel.scare = 1;   // sunk so his face is level with yours
    }
    this.bobbyModel.update(dt, b, bx, by, bz, byaw, t, meBobby, cam);
    this.haunt(dt, bx, bz);
    if (this.running && !meBobby && this.scareT <= 0 && dist(cam.x, cam.z, bx, bz) < 40) {
      const bp = { x: bx, y: b.y + 1.6, z: bz };
      const dB = dist(cam.x, cam.z, bx, bz);
      if (this.bobbyModel.stepped) { this.audio.bobbyStep(bp, b.run); if (dB < 11) this.shake = Math.max(this.shake, (b.run ? 0.42 : 0.3) * (1 - dB / 11)); }   // you feel him coming
      if ((b.st === 'search' || b.st === 'investigate' || b.st === 'alert') && dB < 14 && (this.croakT -= dt) <= 0) { this.croakT = 3.5 + Math.random() * 4; this.audio.croak(bp); }
      // he hums to himself on patrol, and drags the bat while he searches
      if (b.st === 'patrol' && (this.humT -= dt) <= 0) { this.humT = 0.62; this.audio.hum(bp, this.humStep++); }
      if (b.st === 'search' && b.moving && (this.scrapeT -= dt) <= 0) { this.scrapeT = 1.3; this.audio.scrape(bp); }
    }
    // players
    s.players.forEach((p, i) => {
      const m = this.playerModels[i]; if (!m) return;
      const mine = !!c && c.role === 'runner' && c.id === i;
      const net = !!c && !mine && (!c.authoritative || !!c.net);
      if (net) this.lerpP[i].sample(now);
      const L = this.lerpP[i];
      m.update(dt, p, net ? L.x : p.x, net ? L.y : p.y, net ? L.z : p.z, net ? L.yaw : p.yaw, p.pitch, this.running && !mine);
    });
    for (let i = s.players.length; i < this.playerModels.length; i++) this.playerModels[i].root.visible = false;
    // dodgeballs
    this.balls.forEach((m, i) => { const q = s.balls[i]; m.visible = !!q; if (q) { m.position.set(q.x, q.y, q.z); m.rotation.x += dt * 9; } });
    // patches (Bobby's eyes only)
    this.patchMeshes.forEach((m, i) => { const pi = s.patches[i]; m.visible = meBobby && pi !== undefined; if (m.visible) { const pl = this.map.itemPlaces[pi]; m.position.set(pl.x, pl.y + 0.35 + Math.sin(t * 2 + i) * 0.05, pl.z); m.rotation.y = t; } });
    // items, notes, alarm clocks, wreckage
    s.items.forEach((it, i) => { const m = this.itemMeshes[i]; if (!m) return; m.visible = !it.taken; if (m.visible) m.rotation.y = t * 1.2 + i; });
    s.notes.forEach((got, n) => { const m = w.notes[n]; if (m) { m.visible = this.running && !got; m.rotation.y = t * 0.8; } });
    this.decoyMeshes.forEach((m, i) => { const d = s.decoys[i]; m.visible = !!d; if (d) { const ring = d.t >= C.DECOY_DELAY; m.position.set(d.x + (ring ? Math.sin(t * 90) * 0.02 : 0), d.y + 0.2, d.z); m.rotation.z = ring ? Math.sin(t * 70) * 0.15 : 0; } });
    if (this.running) s.spots.forEach((ss, i) => {
      if (!ss.broken || this.debris.has(i)) return;
      const sp = this.map.spots[i], g = makeDebris(i + 1);
      g.position.set((sp.x + sp.ax) / 2, sp.y, (sp.z + sp.az) / 2); w.root.add(g); this.debris.set(i, g);
    });
    // doors swing (or lie where Bobby left them)
    for (const d of w.doors) {
      if (s.doorsBroken[d.id]) { const m = d.pivot.children[0]; if (m.rotation.x === 0) { m.rotation.x = -1.47; d.pivot.rotation.y = d.base + d.dir * 1.2; d.t = 1; } continue; }
      const target = s.doors[d.id] ? 1 : 0;
      if (d.t !== target) { d.t = clamp(d.t + Math.sign(target - d.t) * dt * 2.6, 0, 1); const e = d.t * d.t * (3 - 2 * d.t); d.pivot.rotation.y = d.base + d.dir * e * 1.75; }
    }
    // fuses
    s.fuses.forEach(f => { const g = w.fuses[f.place]; g.visible = !f.taken; if (g.visible) { g.rotation.y = t * 1.5; g.position.y = this.map.fusePlaces[f.place].y + 0.5 + Math.sin(t * 2 + f.place) * 0.06; } });
    for (let i = 0; i < w.fuses.length; i++) if (!s.fuses.some(f => f.place === i)) w.fuses[i].visible = false;

    // ----- lights: flicker, staged power, and a small pool of real lights placed on the nearest lit fixtures
    this.powerFx = Math.max(0, this.powerFx - dt);
    if ((this.dipT -= dt) <= 0) { this.dipT = 5 + Math.random() * 14; this.dip = 0.18; }
    this.dip = Math.max(0, this.dip - dt);
    // the lights fail around Bobby
    const fear = this.running && this.nearBobby > 0.15 && Math.sin(t * 19) + Math.sin(t * 43.3) + Math.sin(t * 7.7) > 1.6 - this.nearBobby * 1.6 ? 0.12 : 1;
    const strobe = (this.powerFx > 0 ? (Math.sin(t * 61) + Math.sin(t * 37.7) > 0.2 ? 1 : 0.08) : 1) * fear * (this.running && this.blackT > 0.35 ? 0 : this.ghostT > 0 ? 0.1 : 1);
    const steady = (this.dip > 0 ? 0.25 : 1) * (1 - 0.04 * Math.sin(t * 140)) * strobe;
    const bad = (Math.sin(t * 31) + Math.sin(t * 17.3) + Math.sin(t * 5.1) > 0.9 ? 0.08 : 1) * strobe;
    const level: Record<string, number> = {
      glow1: s.fusesGot >= 1 ? steady : 0, glow1b: s.fusesGot >= 1 ? bad : 0, glow2: s.fusesGot >= 2 ? steady : 0, glow2b: s.fusesGot >= 2 ? bad : 0,
      glowSafe: 0.85 + Math.sin(t * 3) * 0.1, glowFire: 0.7 + Math.sin(t * 7.3) * 0.15 + Math.sin(t * 13.1) * 0.1,
    };
    w.glow.glow1.color.setRGB(0.87 * level.glow1 + 0.02, 0.91 * level.glow1 + 0.02, level.glow1 + 0.02);
    w.glow.glow1b.color.setRGB(0.87 * level.glow1b + 0.02, 0.91 * level.glow1b + 0.02, level.glow1b + 0.02);
    w.glow.glow2.color.setRGB(0.87 * level.glow2 + 0.02, 0.91 * level.glow2 + 0.02, level.glow2 + 0.02);
    w.glow.glow2b.color.setRGB(0.87 * level.glow2b + 0.02, 0.91 * level.glow2b + 0.02, level.glow2b + 0.02);
    w.glow.glowSafe.color.setRGB(0.22 * level.glowSafe, level.glowSafe, 0.53 * level.glowSafe);
    w.glow.glowFire.color.setRGB(level.glowFire, 0.35 * level.glowFire, 0.1 * level.glowFire);
    w.exitSign.color.setHex(s.fusesGot >= C.FUSES ? 0x3aff7a : 0xff2a1a);

    const nPool = QUALITY[this.tier].pool;
    if ((this.poolT -= dt) <= 0) {
      this.poolT = 0.25;
      const fx = w.fixtures, cand: { i: number; d: number }[] = [];
      for (let i = 0; i < fx.length; i++) {
        const f = fx[i];
        if (f.stage > 0 && s.fusesGot < f.stage) continue;
        const d = Math.hypot(f.x - cam.x, f.z - cam.z) + Math.abs(f.y - cam.y) * 2;
        if (d < 30) cand.push({ i, d });
      }
      cand.sort((a, e) => a.d - e.d);
      const want = cand.slice(0, nPool).map(q => q.i);
      for (const p of this.pool) if (p.fix >= 0 && !want.includes(p.fix)) p.fix = -1;
      for (const i of want) {
        if (this.pool.some(p => p.fix === i)) continue;
        const free = this.pool.find((p, k) => p.fix < 0 && k < nPool); if (!free) break;
        free.fix = i; free.fade = 0;
        const f = fx[i]; free.light.position.set(f.x, f.y - (f.key === 'glowFire' ? -0.3 : 0.45), f.z + (f.key === 'glowFire' ? 0.6 : 0)); free.light.color.setHex(f.color);
      }
    }
    for (const p of this.pool) {
      if (p.fix < 0) { p.fade = Math.max(0, p.fade - dt * 4); p.light.intensity *= p.fade > 0 ? 1 : 0; if (p.fade <= 0) p.light.intensity = 0; continue; }
      p.fade = Math.min(1, p.fade + dt * 3);
      const f = w.fixtures[p.fix];
      p.light.intensity = (f.key === 'glowSafe' ? 8 : f.key === 'glowFire' ? 16 : 11) * level[f.key] * p.fade;
    }
    const room = roomAt(this.map, cam.x, cam.z);
    const amb = this.sim.isLit(room) ? 0.32 * steady : room?.safe ? 0.2 : meBobby ? 0.3 : this.running && this.hidingNow ? 0.3 : 0.07;
    this.hemi.intensity += (amb - this.hemi.intensity) * Math.min(1, dt * 5);

    // ----- hide whatever is too far away to see through the fog
    if ((this.cullT -= dt) <= 0) {
      this.cullT = 0.2;
      for (const g of w.groups) g.obj.visible = g.box.distanceToPoint(cam) < 46;
      for (const d of w.doors) d.pivot.visible = d.pivot.position.distanceTo(cam) < 46;
    }
  }

  // ------------------------------------------------------------------ HUD
  private updateHud(_dt: number, tgt: Target) {
    const c = this.cfg!, s = this.sim.state, ui = this.ui, bob = c.role === 'bobby', me = this.me;
    ui.fuses(s.fusesGot);
    if (s.phase === 'head') ui.banner(bob ? `You are frozen <b>${Math.ceil(s.headT)}</b>` : `Bobby wakes in <b>${Math.ceil(s.headT)}</b>`);
    else if (bob && s.bobby.stun > 0) ui.banner('Stunned');
    else ui.banner('');
    ui.meter('m-stam', me.stamina, me.stamina < 0.995);
    ui.toggle('btn-sprint', 'on', this.controls.sprint);
    if (bob) {
      ui.lives(s.players.length > 1 ? 0 : s.players[0].lives, s.players.length === 1);
      ui.eye(s.bobby.alert, false);
      ui.useButton(tgt.label, tgt.kind !== 'none');
      ui.toggle('btn-swing', 'cool', s.bobby.meleeCd > 0); ui.toggle('btn-throw', 'cool', s.bobby.throwCd > 0);
      ui.toggle('btn-swing', 'ready', s.bobby.meleeCd <= 0);
      ui.meter('m-safe', 0, false); ui.meter('m-breath', 0, false);
      ui.powers(s.bobby.charge, C.POWER_COST, s.bobby.charge >= C.POWER_COST && s.phase === 'play' && s.bobby.stun <= 0);
      if ((this.mapT -= _dt) <= 0) {
        this.mapT = 0.12;
        ui.minimap(this.map.rooms, { x: me.x, z: me.z, yaw: me.yaw }, s.patches.map(i => this.map.itemPlaces[i]), s.reveal > 0 ? s.players.filter(q => q.st === 'active' || q.st === 'hiding') : null, s.reveal);
      }
      ui.mate(s.players.length > 1 ? s.players.map((q, i) => `Hider ${i + 1}: <b>${q.st === 'down' ? 'caught' : q.lives}</b>`).join(' · ') : '');
      ui.toggle('btn-use', 'cool', tgt.label === 'Solid' || tgt.label === 'Wait');
      return;
    }
    const p = s.players[c.id];
    ui.lives(p.lives, true);
    ui.eye(s.bobby.alert, s.bobby.st === 'chase');
    ui.useButton(p.st === 'down' ? '' : tgt.label, tgt.kind !== 'none');
    ui.toggle('btn-crouch', 'on', this.controls.crouch); ui.toggle('btn-light', 'on', me.light);
    ui.bodyClass('protected', p.protect > 0);
    if (p.inSafe >= 0) ui.meter('m-safe', p.safeT / C.SAFE_STAY, true, `SAFE ROOM · ${Math.ceil(p.safeT)}s`);
    else if (p.lockout > 0) ui.meter('m-safe', p.lockout / C.SAFE_LOCKOUT, true, `SAFE ROOMS LOCKED · ${Math.ceil(p.lockout)}s`);
    else ui.meter('m-safe', 0, false);
    ui.meter('m-breath', p.breath / C.BREATH, p.st === 'hiding', p.seenHiding ? 'BREATH · BOBBY SAW YOU' : 'BREATH');
    ui.peek(p.st === 'hiding' ? this.map.spots[p.spot].kind : null);
    ui.items(p.inv);
    if (s.players.length > 1) {
      ui.mate(s.players.filter(m => m !== p).map(m => m.st === 'down' ? (m.revived ? 'Friend: <b>out</b>' : 'Friend: <b>down</b> · revive at a safe room') : `Friend: <b>${m.lives}</b> ${m.lives === 1 ? 'life' : 'lives'}${m.st === 'hiding' ? ' · hiding' : ''}`).join('<br>'));
      if (p.st === 'down') ui.banner(p.revived ? 'You are out. Watching your friend.' : 'You are down. A friend can revive you at a safe room.');
    } else ui.mate('');
  }

  private hint(key: string, msg: string, secs = 5) {
    if (this.hints.has(key)) return;
    this.hints.add(key); this.ui.toast(msg, '', secs);
  }
  private tutorial(dt: number) {
    const c = this.cfg!, s = this.sim.state;
    if (this.ui.settings.tutorialDone || c.role === 'bobby') return;
    this.hintT += dt;
    const touch = this.controls.touch, p = s.players[c.id];
    if (this.hintT > 0.8) this.hint('move', touch ? 'Left side of the screen moves you. Drag the right side to look around.' : 'WASD to move. Click the game, then move the mouse to look.');
    if (this.hintT > 6.5) this.hint('goal', 'Find 3 glowing fuses to power the exit, here in the lobby.');
    if (this.hintT > 12) this.hint('quiet', touch ? 'RUN is fast but loud. DUCK is slow and silent.' : 'Shift runs (loud). C ducks (silent). F toggles your light.');
    if (this.hintT > 17 && this.sim.targetFor(p).kind === 'hide') this.hint('hide', (touch ? 'Tap USE' : 'Press E') + ' to hide here. It only works if Bobby does not see you go in.', 6);
    if (p.inSafe >= 0) this.hint('safe', 'Safe room. Bobby cannot come in, but you can only stay 20 seconds.', 6);
    if (this.hints.size >= 5) { this.ui.settings.tutorialDone = true; this.ui.applySettings(); }
  }

  // ------------------------------------------------------------------ things that happened
  private handleEvents(evs: Ev[]) {
    const c = this.cfg!, s = this.sim.state, ui = this.ui, au = this.audio, bob = c.role === 'bobby', myId = bob ? -1 : c.id;
    const bpos = { x: this.bobbyX(), y: s.bobby.y + 1.5, z: this.bobbyZ() };
    for (const e of evs) {
      switch (e.e) {
        case 'release': au.roar(bob ? undefined : bpos); ui.toast(bob ? 'Go. Find them.' : 'Bobby is awake.', 'bad'); break;
        case 'hit':
          if (e.p === myId) {
            au.hit(); this.shake = 1;
            ui.toast(e.lives > 0 ? `Bobby got you. ${e.lives} ${e.lives === 1 ? 'life' : 'lives'} left.` : 'Bobby got you.', 'bad', 4);
            if (e.by === 'ball') ui.flash();
            else { const cp = this.camera.position; this.scare = { x: cp.x, y: Math.max(cp.y, floorY(this.map, cp.x, cp.z) + 1.5), z: cp.z, yaw: this.camera.rotation.y }; this.scareT = 0.8; au.scare(); }
          }
          else if (bob) { au.hit(); this.shake = 0.4; ui.toast(e.lives > 0 ? `Got them. ${e.lives} to go.` : 'Got them.', 'good'); }
          else { au.bounce(bpos); ui.toast('Your teammate was caught.', 'bad'); }
          break;
        case 'respawn': if (e.p === myId) ui.toast('You came round in a safe room. You are protected for a few seconds.', 'good', 4); break;
        case 'spotted': if (!bob) { au.sting(); au.screech(bpos); if (e.p === myId) { this.shake = Math.max(this.shake, 0.6); this.blackT = 1.1; } } break;
        case 'sniff': {
          const sp = this.map.spots[e.spot], at = { x: sp.ax, y: s.bobby.y + 1.5, z: sp.az };
          au.sniff(at); au.croak(at);
          // if it is your hiding place he is breathing on, he tries the door
          if (!bob && s.players[myId]?.spot === e.spot) setTimeout(() => { if (this.running) { au.bang(at); this.shake = Math.max(this.shake, 0.7); au.whisper(); } }, 900);
          break;
        }
        case 'taunt': au.roar(bob ? undefined : bpos); break;
        case 'door': { const g = this.map.gaps[e.id]; au.door({ x: g.x, y: g.y + 1, z: g.z }, e.open); break; }
        case 'locked': if (e.p === myId) { au.deny(); ui.toast(`Locked. Find ${e.need} more ${e.need === 1 ? 'fuse' : 'fuses'}.`, 'bad'); } break;
        case 'deny': if (bob) { au.deny(); ui.toast(this.map.spots[e.spot].sturdy ? 'You did not see anyone go in, and this one is too solid to smash.' : 'Not yet. You are still catching your breath from the last smash.', 'bad'); } break;
        case 'hide':
          if (e.p === myId) { au.hide(); ui.toast(e.seen ? 'Bobby saw you go in!' : 'Hidden. He did not see you.', e.seen ? 'bad' : 'good'); }
          else if (bob) ui.toast(e.seen ? 'You saw them hide. Go and open it.' : '', 'good');
          break;
        case 'unhide': if (e.p === myId && e.gasp) { au.gasp(); ui.toast('Out of breath!', 'bad'); } else if (e.p === myId) au.hide(); break;
        case 'fuse':
          au.pickup(); au.power(); this.powerFx = 1.6;
          ui.toast(e.n >= C.FUSES ? (bob ? 'They have all 3 fuses. Guard the exit!' : 'The exit has power. Get to the lobby!') : bob ? `They found fuse ${e.n} of 3.` : `Fuse ${e.n} of 3. The lights are coming back.`, bob ? 'bad' : 'good', 4.5);
          break;
        case 'swing': au.swing(bob ? undefined : bpos); break;
        case 'throw': au.throwBall(bob ? undefined : bpos); break;
        case 'open': { const g = this.map.spots[e.spot]; au.door({ x: g.x, y: g.y + 1, z: g.z }, true); break; }
        case 'ballEnd': au.bounce(e); break;
        case 'eject': if (e.p === myId) ui.toast("Time's up. Safe rooms are locked to you for 30 seconds.", 'bad', 4); break;
        case 'revive': ui.toast(e.p === myId ? 'Your teammate brought you back. One life.' : 'You brought your teammate back.', 'good', 4); break;
        case 'noise': if (bob) { const a = Math.atan2(e.x - this.me.x, -(e.z - this.me.z)) + this.me.yaw; ui.ping(a); } break;
        case 'giveup': break;
        case 'item': if (e.p === myId) { au.pickup(); if (!this.hints.has('item')) { this.hints.add('item'); ui.toast(this.controls.touch ? 'Picked up an item. Tap it (top left) to use it.' : 'Picked up an item. Keys 1 to 4 use items.', 'good', 5); } } break;
        case 'use':
          if (e.kind === 'soda' && e.p === myId) { au.fizz(); ui.toast('Soda. Run without tiring for a few seconds.', 'good'); }
          else if (e.kind === 'bandage' && e.p === myId) { au.heal(); ui.toast('One life restored.', 'good'); }
          else if (e.kind === 'decoy') { if (e.p === myId) ui.toast('The clock is ticking. Get away from it.', 'good'); }
          else if (e.kind === 'flash') {
            au.flashPop();
            if (bob && e.ok) { this.blindT = C.FLASH_STUN; ui.bodyClass('blind', true); ui.toast('Blinded!', 'bad'); }
            else if (e.p === myId) { ui.flash(); ui.toast(e.ok ? 'Bobby is blinded. Go!' : 'Wasted. He has to be close and looking at you.', e.ok ? 'good' : 'bad'); }
          }
          break;
        case 'note':
          au.paper();
          if (e.p === myId) this.onNote(e.n); else if (!bob) ui.toast(`A friend found a note: ${NOTES[e.n].title}. Read it from the pause menu.`, 'good', 4);
          break;
        case 'ring': au.ring(e, C.DECOY_TIME); break;
        case 'decoyEnd': if (e.smashed) au.crunch(e); break;
        case 'smashWarn': {
          const sp = this.map.spots[e.spot];
          au.roar(bob ? undefined : { x: sp.ax, y: sp.y + 1.5, z: sp.az });
          if (!bob && s.players[myId]?.spot === e.spot) { this.warnSpot = e.spot; ui.bodyClass('smashwarn', true); ui.toast('HE IS GOING TO SMASH IT. GET OUT!', 'bad', 2.2); }
          break;
        }
        case 'smashed': {
          const sp = this.map.spots[e.spot];
          au.smash({ x: sp.x, y: sp.y + 1, z: sp.z });
          if (e.p === myId) { this.shake = 1; ui.flash(); ui.toast('Thrown out! Run!', 'bad'); }
          else if (bob) ui.toast(e.p >= 0 ? 'Found one!' : 'Empty.', e.p >= 0 ? 'good' : '');
          else if (dist(this.me.x, this.me.z, sp.x, sp.z) < 12) this.shake = Math.max(this.shake, 0.4);
          break;
        }
        case 'doorBreak': { const g = this.map.gaps[e.id]; au.smash({ x: g.x, y: g.y + 1, z: g.z }); if (dist(this.me.x, this.me.z, g.x, g.z) < 10) this.shake = Math.max(this.shake, 0.35); break; }
        case 'heard': if (e.p === myId) ui.toast('He heard that.', 'bad', 1.8); break;
        case 'rage': if (!bob && e.n < C.FUSES) au.roar(bpos); break;
        case 'patch': if (bob) { au.pickup(); if (e.n === C.POWER_COST) ui.toast('Power ready. WARP to appear near a hider, or HAUNT to mark them on your map.', 'good', 5); } break;
        case 'warp':
          if (bob) { ui.flash(); au.roar(); ui.toast('You are close to one of them. Dazed for a moment.', 'good'); }
          else { this.blackT = 1.0; au.whisper(); au.roar({ x: e.x, y: s.bobby.y + 1.5, z: e.z }); ui.toast('Something just arrived. Close.', 'bad', 3); }
          break;
        case 'haunt':
          if (bob) { au.giggle(); ui.toast('They are marked on your map for 20 seconds.', 'good', 4); }
          else {
            // a fright, not a hit: his face, the scream, and then he knows where you are
            const cp = this.camera.position; this.scare = { x: cp.x, y: Math.max(cp.y, floorY(this.map, cp.x, cp.z) + 1.5), z: cp.z, yaw: this.camera.rotation.y }; this.scareT = 0.7; au.scare();
            ui.toast('He knows where you are. 20 seconds.', 'bad', 4);
          }
          break;
        case 'end': {
          if (this.endShown) break;
          this.endShown = true;
          const won = bob ? !e.won : e.won;
          if (won) au.win(); else au.lose();
          this.controls.setEnabled(false);
          this.endNotes = e.notes;
          setTimeout(() => { if (this.running) this.onEnd(won); }, this.scareT > 0 ? 2000 : 1400);
          break;
        }
      }
    }
  }

  /**
   * Things that are not really there. When the real Bobby is far away, now and then there is a laugh from nowhere,
   * or the lights dip and a shape with two eyes is standing at the end of the corridor. It is gone when they come back.
   */
  private haunt(dt: number, bx: number, bz: number) {
    const c = this.cfg, cam = this.camera;
    if (this.ghostT > 0) {
      this.ghostT -= dt;
      const g = this.ghost.root.position;
      this.ghost.update(dt, this.ghostState, g.x, g.y, g.z, Math.atan2(-(cam.position.x - g.x), -(cam.position.z - g.z)), this.time, false, cam.position);
      if (this.ghostT <= 0) this.ghost.root.visible = false;
      return;
    }
    if (!this.running || !c || c.role === 'bobby' || this.paused || this.sim.state.phase !== 'play') return;
    const p = this.sim.state.players[c.id];
    if (!p || p.st !== 'active' || p.inSafe >= 0 || (this.hauntT -= dt) > 0) return;
    this.hauntT = 35 + Math.random() * 55;
    if (dist(cam.position.x, cam.position.z, bx, bz) < 24) return;            // never while the real one is near: that would be unfair
    this.audio.giggle();
    // try to stand a phantom in plain view, well down the corridor
    const yaw = cam.rotation.y;
    for (const d of [16, 13, 10]) {
      const x = cam.position.x + fwdX(yaw) * d, z = cam.position.z + fwdZ(yaw) * d;
      if (!this.sim.navB.isWalkable(x, z) || !this.sim.losClear(cam.position.x, cam.position.z, x, z)) continue;
      this.ghost.root.position.set(x, floorY(this.map, x, z), z); this.ghost.root.visible = true; this.ghostT = 0.55; this.audio.whisper();
      break;
    }
  }

  /** Auto quality: if the frame rate stays low, step the graphics down. */
  private watchFps(dt: number) {
    this.fpsT += dt; this.fpsN++;
    if (this.fpsT < 2) return;
    const fps = this.fpsN / this.fpsT; this.fpsT = 0; this.fpsN = 0;
    (window as any).__fps = fps;
    if (!this.autoQuality || this.time < 4) return;
    if (fps < 40) { if (++this.slow >= 2 && this.tier !== 'low') { this.slow = 0; this.applyTier(this.tier === 'high' ? 'medium' : 'low'); } }
    else this.slow = 0;
  }
}

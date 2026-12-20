// The running game on one device: input, camera, rendering, sound, and keeping in step with the rules.
// In solo play and on the host this device also runs the rules (the Sim). A guest mirrors the host's state.
import * as THREE from 'three';
import { GameAudio } from './audio/audio';
import { Controls } from './input/controls';
import { Lerper, Link } from './net/net';
import { BobbyModel, PlayerModel } from './render/chars';
import { clamp, dist, fwdX, fwdZ } from './sim/geom';
import { SchoolMap, floorY, roomAt } from './sim/map';
import { Sim, Target } from './sim/sim';
import { C, Ev, GameState, Mode } from './sim/state';
import { Quality, UI } from './ui/ui';
import { World, buildWorld } from './world/build';
import { Physics } from './world/physics';

export interface MatchCfg {
  mode: Mode; seed: number; role: 'runner' | 'bobby'; id: number;
  authoritative: boolean; link: Link | null; state?: GameState;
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
  private lerpB = new Lerper(); private lerpP = [new Lerper(), new Lerper()];
  private pendingEv: Ev[] = []; private snapT = 0; private poseT = 0;
  private prevPos: { x: number; z: number }[] = [];
  private powerFx = 0; private dipT = 8; private dip = 0;
  private hints = new Set<string>(); private hintT = 0;
  private endShown = false; private hidingNow = false;
  private menuSim!: Sim;
  onEnd: (won: boolean) => void = () => {};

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
    for (const c of [0x2f6fd0, 0x2fa05a]) { const m = new PlayerModel(c); this.playerModels.push(m); this.scene.add(m.root); }
    const ballGeo = new THREE.SphereGeometry(0.2, 10, 8), ballMat = new THREE.MeshLambertMaterial({ color: 0xd0301c, emissive: 0x300400 });
    for (let i = 0; i < 3; i++) { const b = new THREE.Mesh(ballGeo, ballMat); b.visible = false; b.castShadow = true; this.balls.push(b); this.scene.add(b); }
    for (let i = 0; i < 6; i++) { const l = new THREE.PointLight(0xffffff, 0, 15, 1.5); this.scene.add(l); this.pool.push({ light: l, fix: -1, fade: 0 }); }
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
    this.sim = new Sim(cfg.mode, cfg.seed, { humanBobby: cfg.mode === 'versus' });
    if (cfg.state) Object.assign(this.sim.state, cfg.state);
    const s = this.sim.state, bob = cfg.role === 'bobby';
    const src = bob ? s.bobby : s.players[cfg.id];
    Object.assign(this.me, { x: src.x, z: src.z, yaw: src.yaw, pitch: 0, tp: src.tp, stamina: 1, light: !bob, eye: bob ? 2.3 : 1.62, stepD: 0 });
    this.physics.setShape(bob);
    this.prevPos = s.players.map(p => ({ x: p.x, z: p.z }));
    this.pendingEv = []; this.endShown = false; this.shake = 0; this.powerFx = 0; this.hintT = 0; this.hints.clear();
    this.lerpB = new Lerper(); this.lerpP = [new Lerper(), new Lerper()];
    this.running = true; this.paused = false;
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
    if (this.cfg!.authoritative && !this.cfg!.link) this.sim.state.paused = p;
  }
  /** Host only: freeze or resume the match (used while the other device is disconnected). */
  setFrozen(f: boolean) { if (this.running && this.cfg!.authoritative) this.sim.state.paused = f; }
  /** Host only: send the whole match to a guest that has just (re)joined. */
  welcome() {
    const c = this.cfg!;
    c.link?.send({ t: 'welcome', mode: c.mode, seed: c.seed, role: c.mode === 'versus' ? (c.role === 'bobby' ? 'runner' : 'bobby') : 'runner', id: c.mode === 'coop' ? 1 : 0, state: this.sim.state });
  }

  /** A message from the other device. */
  onNet(m: any) {
    const c = this.cfg; if (!c || !this.running) return;
    if (c.authoritative) {
      const guestBobby = c.mode === 'versus' && c.role === 'runner';
      if (m.t === 'pose') { if (guestBobby) this.sim.setBobbyPose(m.p); else this.sim.setPlayerPose(c.mode === 'coop' ? 1 : 0, m.p); this.pushRemote(guestBobby); }
      else if (m.t === 'act') { if (guestBobby) this.sim.bobbyAct(m.k); else if (m.k === 'interact') this.sim.interact(c.mode === 'coop' ? 1 : 0); }
    } else if (m.t === 'snap') {
      const mine = c.role === 'bobby' ? null : this.sim.state.players[c.id];
      Object.assign(this.sim.state, m.s as GameState);
      void mine;
      const now = performance.now() / 1000, s = this.sim.state;
      this.lerpB.push(now, s.bobby.x, s.bobby.y, s.bobby.z, s.bobby.yaw);
      s.players.forEach((p, i) => this.lerpP[i].push(now, p.x, p.y, p.z, p.yaw));
      this.handleEvents(m.ev as Ev[]);
    }
  }
  private pushRemote(bobby: boolean) {
    const now = performance.now() / 1000, s = this.sim.state;
    if (bobby) this.lerpB.push(now, s.bobby.x, s.bobby.y, s.bobby.z, s.bobby.yaw);
    else { const i = this.cfg!.mode === 'coop' ? 1 : 0, p = s.players[i]; this.lerpP[i].push(now, p.x, p.y, p.z, p.yaw); }
  }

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
      let d = (me.yaw - sp.yaw) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2;
      me.yaw = sp.yaw + clamp(d, -0.6, 0.6); me.pitch = clamp(me.pitch, -0.35, 0.35);
    }

    // ----- input: moving
    const canMove = !this.paused && (bob ? s.phase === 'play' && s.bobby.stun <= 0 && s.bobby.act !== 'swing' && s.bobby.act !== 'open' : !!self && self.st === 'active' && s.phase !== 'won' && s.phase !== 'lost');
    let mx = ctl.moveX, my = ctl.moveY;
    const mag = Math.min(1, Math.hypot(mx, my));
    me.moving = canMove && mag > 0.15;
    if (me.stamina <= 0) me.tired = true; else if (me.stamina > 0.3) me.tired = false;
    if (ctl.sprint && ctl.touch && (me.tired || (!me.moving && this.idleT > 0.6))) ctl.sprint = false;   // the RUN button unlatches when you stop or run dry
    this.idleT = me.moving ? 0 : this.idleT + dt;
    me.sprint = me.moving && ctl.sprint && !ctl.crouch && !me.tired;
    const crouch = !bob && ctl.crouch;
    const speed = bob ? (me.sprint ? C.B_HUMAN_RUN : C.B_HUMAN_WALK) : crouch ? C.CROUCH : me.sprint ? C.SPRINT : C.WALK;
    if (me.sprint) me.stamina = Math.max(0, me.stamina - dt / (bob ? 6 : C.STAMINA));
    else me.stamina = Math.min(1, me.stamina + dt / (me.moving ? 9 : 5));
    if (me.moving) {
      const fx = fwdX(me.yaw), fz = fwdZ(me.yaw), rx = -fz, rz = fx;
      const vx = (fx * my + rx * mx) * speed * dt, vz = (fz * my + rz * mx) * speed * dt;
      const before = { x: me.x, z: me.z };
      const p = this.physics.move(me.x, me.z, vx, vz);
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
      else c.link?.send({ t: 'act', k });
    }
    if (c.authoritative) {
      if (bob) this.sim.setBobbyPose(pose); else this.sim.setPlayerPose(c.id, pose);
      this.sim.trackVelocity(dt, this.prevPos);
      this.sim.step(dt);
      const ev = this.sim.drainEvents();
      if (ev.length) { this.handleEvents(ev); if (c.link) this.pendingEv.push(...ev); }
      if (c.link && (this.snapT -= dt) <= 0) { this.snapT = 1 / 15; c.link.send({ t: 'snap', s, ev: this.pendingEv }); this.pendingEv = []; }
    } else {
      if ((this.poseT -= dt) <= 0) { this.poseT = 1 / 20; c.link?.send({ t: 'pose', p: pose }); }
      // the mirror of our own character should not lag behind what we just did
      const mine = bob ? s.bobby : s.players[c.id];
      if (mine.tp === me.tp && (bob || (mine as any).st === 'active')) { mine.x = me.x; mine.z = me.z; mine.yaw = me.yaw; }
    }

    // ----- the rules may have moved us (respawn, hiding, pushed out of a safe room)
    const mine = bob ? s.bobby : s.players[c.id];
    if (mine.tp !== me.tp) { me.tp = mine.tp; me.x = mine.x; me.z = mine.z; if (!bob) { me.yaw = mine.yaw; me.pitch = 0; } }

    for (const g of this.map.gaps) if (g.door) this.physics.setDoor(g.id, s.doors[g.id]);

    // ----- camera
    const cam = this.camera;
    let cx = me.x, cz = me.z, cy: number, yaw = me.yaw, pitch = me.pitch;
    if (bob) { me.eye += ((s.bobby.duck ? 1.7 : 2.3) - me.eye) * Math.min(1, dt * 8); cy = floorY(this.map, cx, cz) + me.eye; }
    else if (self!.st === 'hiding') { const sp = this.map.spots[self!.spot]; cx = sp.x; cz = sp.z; cy = sp.y + sp.camH; }
    else if (self!.st === 'down' && s.players.length > 1) {
      const o = 1 - c.id, L = this.lerpP[o], mate = s.players[o];
      const live = c.authoritative ? mate : L;
      cx = live.x; cz = live.z; cy = mate.y + (mate.crouch ? 0.95 : 1.62); yaw = live.yaw; pitch = mate.pitch;
    } else { me.eye += ((crouch ? 0.95 : 1.62) - me.eye) * Math.min(1, dt * 10); cy = floorY(this.map, cx, cz) + me.eye + Math.sin(me.bob) * 0.035; }
    this.shake = Math.max(0, this.shake - dt * 1.6);
    const sh = this.shake * this.shake;
    cam.position.set(cx + (Math.random() - 0.5) * sh * 0.25, cy + (Math.random() - 0.5) * sh * 0.25, cz);
    cam.rotation.set(pitch + (Math.random() - 0.5) * sh * 0.12, yaw, (Math.random() - 0.5) * sh * 0.2);
    this.fovKick += ((me.sprint ? 6 : 0) - this.fovKick) * Math.min(1, dt * 6);
    const fov = (hiding ? 54 : 68) + this.fovKick;
    if (Math.abs(cam.fov - fov) > 0.05) { cam.fov = fov; cam.updateProjectionMatrix(); }

    // ----- flashlight / Bobby's eyes
    const flick = 1 - (Math.sin(this.time * 47) > 0.985 ? 0.5 : 0) - Math.sin(this.time * 9.1) * 0.03;
    const lightOn = !bob && me.light && self!.st === 'active';
    this.torch.intensity = lightOn ? 13 * flick : 0;
    this.spill.intensity = lightOn ? 0.9 * flick : 0;
    this.hidingNow = hiding;
    this.bobbyEyes.intensity = bob ? 7 : 0;

    this.updateHud(dt, self ? this.sim.targetFor(self) : this.sim.targetForBobby());
    this.tutorial(dt);

    // ----- sound
    const b = s.bobby, bx = bob ? me.x : this.bobbyX(), bz = bob ? me.z : this.bobbyZ();
    const d = bob ? 99 : dist(cx, cz, bx, bz);
    this.audio.setListener(cam.position.x, cam.position.y, cam.position.z, fwdX(yaw), 0, fwdZ(yaw));
    this.audio.update(dt, { bobbyDist: s.phase === 'play' ? d : 99, bobby: bob || s.phase !== 'play' ? undefined : { x: bx, y: b.y, z: bz }, lit: this.sim.isLit(roomAt(this.map, cx, cz)), chase: b.st === 'chase', playing: !this.paused });
    this.ui.bodyClass('danger', !bob && b.st === 'chase' && d < 12);
  }

  private bobbyX() { return this.cfg && (!this.cfg.authoritative || (this.cfg.mode === 'versus' && this.cfg.role === 'runner')) ? this.lerpB.x : this.sim.state.bobby.x; }
  private bobbyZ() { return this.cfg && (!this.cfg.authoritative || (this.cfg.mode === 'versus' && this.cfg.role === 'runner')) ? this.lerpB.z : this.sim.state.bobby.z; }

  // ------------------------------------------------------------------ world visuals shared by menu and play
  private draw(dt: number) {
    const s = this.sim.state, c = this.cfg, w = this.world, t = this.time, cam = this.camera.position;
    const now = performance.now() / 1000;
    // Bobby
    const b = s.bobby, meBobby = !!c && c.role === 'bobby';
    const netB = !!c && (!c.authoritative || (c.mode === 'versus' && c.role === 'runner'));
    if (netB) this.lerpB.sample(now);
    const bx = netB ? this.lerpB.x : b.x, bz = netB ? this.lerpB.z : b.z, byaw = netB ? this.lerpB.yaw : b.yaw;
    this.bobbyModel.update(dt, b, bx, netB ? this.lerpB.y : b.y, bz, byaw, t, meBobby);
    if (this.bobbyModel.stepped && !meBobby && this.running && dist(cam.x, cam.z, bx, bz) < 40) this.audio.bobbyStep({ x: bx, y: b.y, z: bz }, b.run);
    // players
    s.players.forEach((p, i) => {
      const m = this.playerModels[i]; if (!m) return;
      const mine = !!c && c.role === 'runner' && c.id === i;
      const net = !!c && !mine && (!c.authoritative || !!c.link);
      if (net) this.lerpP[i].sample(now);
      const L = this.lerpP[i];
      m.update(dt, p, net ? L.x : p.x, net ? L.y : p.y, net ? L.z : p.z, net ? L.yaw : p.yaw, p.pitch, this.running && !mine);
    });
    for (let i = s.players.length; i < this.playerModels.length; i++) this.playerModels[i].root.visible = false;
    // dodgeballs
    this.balls.forEach((m, i) => { const q = s.balls[i]; m.visible = !!q; if (q) { m.position.set(q.x, q.y, q.z); m.rotation.x += dt * 9; } });
    // doors swing
    for (const d of w.doors) {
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
    const strobe = this.powerFx > 0 ? (Math.sin(t * 61) + Math.sin(t * 37.7) > 0.2 ? 1 : 0.08) : 1;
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
    const amb = this.sim.isLit(room) ? 0.32 * steady : room?.safe ? 0.2 : meBobby ? 0.2 : this.running && this.hidingNow ? 0.3 : 0.07;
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
      ui.lives(s.players[0].lives, true);
      ui.eye(s.bobby.alert, false);
      ui.useButton(tgt.label, tgt.kind !== 'none');
      ui.toggle('btn-swing', 'cool', s.bobby.meleeCd > 0); ui.toggle('btn-throw', 'cool', s.bobby.throwCd > 0);
      ui.toggle('btn-swing', 'ready', s.bobby.meleeCd <= 0);
      ui.meter('m-safe', 0, false); ui.meter('m-breath', 0, false); ui.mate('');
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
    if (s.players.length > 1) {
      const m = s.players[1 - c.id];
      ui.mate(m.st === 'down' ? (m.revived ? 'Teammate: <b>out</b>' : 'Teammate: <b>down</b> · enter a safe room to revive') : `Teammate: <b>${m.lives}</b> ${m.lives === 1 ? 'life' : 'lives'}${m.st === 'hiding' ? ' · hiding' : ''}`);
      if (p.st === 'down') ui.banner(p.revived ? 'You are out. Watching your teammate.' : 'You are down. Your teammate can revive you at a safe room.');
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
          if (e.p === myId) { ui.flash(); this.shake = 1; au.hit(); ui.toast(e.lives > 0 ? `Bobby got you. ${e.lives} ${e.lives === 1 ? 'life' : 'lives'} left.` : 'Bobby got you.', 'bad', 4); }
          else if (bob) { au.hit(); this.shake = 0.4; ui.toast(e.lives > 0 ? `Got them. ${e.lives} to go.` : 'Got them.', 'good'); }
          else { au.bounce(bpos); ui.toast('Your teammate was caught.', 'bad'); }
          break;
        case 'respawn': if (e.p === myId) ui.toast('You came round in a safe room. You are protected for a few seconds.', 'good', 4); break;
        case 'spotted': if (!bob) { au.sting(); if (e.p === myId) this.shake = Math.max(this.shake, 0.35); } break;
        case 'sniff': au.sniff({ x: this.map.spots[e.spot].ax, y: s.bobby.y + 1.5, z: this.map.spots[e.spot].az }); break;
        case 'taunt': au.roar(bob ? undefined : bpos); break;
        case 'door': { const g = this.map.gaps[e.id]; au.door({ x: g.x, y: g.y + 1, z: g.z }, e.open); break; }
        case 'locked': if (e.p === myId) { au.deny(); ui.toast(`Locked. Find ${e.need} more ${e.need === 1 ? 'fuse' : 'fuses'}.`, 'bad'); } break;
        case 'deny': if (bob) { au.deny(); ui.toast('You did not see anyone go in there, so you cannot open it.', 'bad'); } break;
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
        case 'end': {
          if (this.endShown) break;
          this.endShown = true;
          const won = bob ? !e.won : e.won;
          if (won) au.win(); else au.lose();
          this.controls.setEnabled(false);
          setTimeout(() => { if (this.running) this.onEnd(won); }, 1400);
          break;
        }
      }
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

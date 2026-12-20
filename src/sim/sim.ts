// The rules of the game. Runs in solo play, on the multiplayer host, and in the tests.
// No graphics and no browser APIs in here.
import { Rect, Rng, V2, angDiff, dist, fwdX, fwdZ, inRect, segHitsRect, yawTo } from './geom';
import { Gap, HideSpot, Room, SchoolMap, floorY, gapRect, getMap, roomAt, roomFloorY as roomFloorYAt } from './map';
import { NavMesh } from './nav';
import { BobbyState, C, Ev, GameState, ITEM_KINDS, ItemKind, Mode, PlayerState } from './state';
import { BobbyBrain } from './ai';

export interface PoseIn {
  x: number; z: number; yaw: number; pitch: number;
  crouch?: boolean; sprint?: boolean; moving?: boolean; light?: boolean; tp: number;
}
export interface Target { kind: 'none' | 'leave' | 'fuse' | 'hide' | 'door' | 'locked' | 'open' | 'smash'; id: number; label: string }

let navCache: { bobby: NavMesh; all: NavMesh; blockers: Rect[] } | null = null;
export function getNav(map: SchoolMap) {
  if (navCache) return navCache;
  const walk = map.rooms.filter(r => r.kind !== 'exit');
  const solid: Rect[] = (map.walls as Rect[]).concat(map.props.filter(p => p.solid));
  const noBobby: Rect[] = map.safeRooms.map(r => ({ x0: r.x0 - 0.1, x1: r.x1 + 0.1, z0: r.z0 - 0.1, z1: r.z1 + 0.1 }));
  const blockers: Rect[] = (map.walls as Rect[]).concat(map.props.filter(p => p.tall));
  navCache = {
    bobby: new NavMesh(walk, solid.concat(noBobby), 0.42),
    all: new NavMesh(walk, solid, 0.3),
    blockers,
  };
  return navCache;
}

export class Sim {
  readonly map: SchoolMap;
  readonly navB: NavMesh;
  readonly navP: NavMesh;
  readonly blockers: Rect[];
  readonly state: GameState;
  readonly rng: Rng;
  events: Ev[] = [];
  noises: { x: number; z: number; r: number; by: number }[] = [];
  brain: BobbyBrain | null = null;
  private ballId = 1;
  private noiseT: number[] = [];
  private lastBobbyOk: V2;
  private struck = false;
  private decoyId = 1;
  private heardT = -99;

  constructor(mode: Mode, seed: number, opts: { players?: number; humanBobby?: boolean } = {}) {
    this.map = getMap();
    const nav = getNav(this.map);
    this.navB = nav.bobby; this.navP = nav.all; this.blockers = nav.blockers;
    this.rng = new Rng(seed);
    const nPlayers = Math.min(3, Math.max(1, opts.players ?? (mode === 'coop' ? 2 : 1)));
    const human = !!opts.humanBobby;
    const players: PlayerState[] = [];
    for (let i = 0; i < nPlayers; i++) {
      const s = this.map.playerStarts[i];
      players.push({
        id: i, x: s.x, y: 0, z: s.z, yaw: s.yaw, pitch: 0, crouch: false, sprint: false, moving: false, light: true,
        lives: C.LIVES, st: 'active', spot: -1, protect: 0, safeT: C.SAFE_STAY, lockout: 0, inSafe: -1, breath: C.BREATH,
        tp: 0, revived: false, seenHiding: false, inv: { soda: 0, decoy: 0, flash: 0, bandage: 0 }, boost: 0, vx: 0, vz: 0,
      });
    }
    // Bobby starts at whichever spawn is farthest (by walking distance) from the players.
    const s0 = this.map.playerStarts[0];
    let best = this.map.bobbyStarts[0], bd = -1;
    for (const b of this.map.bobbyStarts) {
      const d = this.navP.pathLength(s0.x, s0.z, b.x, b.z);
      if (d !== Infinity && d > bd) { bd = d; best = b; }
    }
    const bp = this.navB.nearest(best.x, best.z);
    const bobby: BobbyState = {
      x: bp.x, y: floorY(this.map, bp.x, bp.z), z: bp.z, yaw: 0, pitch: 0, st: 'frozen', act: '', actT: 0, actArg: -1,
      stun: 0, meleeCd: 0, throwCd: 0, smashCd: 0, charge: 0, duck: false, moving: false, run: false, human, alert: 0, tp: 0,
    };
    this.lastBobbyOk = { x: bp.x, z: bp.z };
    this.state = {
      mode, seed, phase: 'head', time: 0, headT: C.HEAD_START, players, bobby, balls: [],
      doors: this.map.gaps.map(() => false),
      doorsBroken: this.map.gaps.map(() => false),
      spots: this.map.spots.map(() => ({ occ: -1, seen: false, lock: 0, broken: false })),
      fuses: this.placeFuses(), fusesGot: 0, paused: false,
      items: [], notes: this.map.notePlaces.map(() => false), decoys: [], patches: [], reveal: 0,
    };
    this.state.items = this.placeItems();
    if (human) for (let i = 0; i < C.PATCHES; i++) this.addPatch();
    if (!human) this.brain = new BobbyBrain(this);
  }

  private placeFuses() {
    const places = this.map.fusePlaces, s0 = this.map.playerStarts[0];
    for (let minGap = 24; ; minGap -= 4) {
      for (let tries = 0; tries < 60; tries++) {
        const picked: number[] = [];
        for (let k = 0; k < 40 && picked.length < C.FUSES; k++) {
          const i = this.rng.int(places.length), p = places[i];
          if (picked.includes(i) || dist(p.x, p.z, s0.x, s0.z) < 16) continue;
          if (picked.some(j => dist(places[j].x, places[j].z, p.x, p.z) < minGap)) continue;
          picked.push(i);
        }
        if (picked.length === C.FUSES) return picked.map(place => ({ place, taken: false }));
      }
    }
  }

  /** Scatter items around the school: mostly sodas and clocks, a couple of flashes, one bandage. */
  private placeItems() {
    const kinds: ItemKind[] = ['soda', 'soda', 'soda', 'decoy', 'decoy', 'decoy', 'flash', 'flash', 'bandage'];
    while (kinds.length < C.ITEMS) kinds.push(this.rng.pick(['soda', 'decoy', 'flash'] as ItemKind[]));
    const free = this.map.itemPlaces.map((_, i) => i), s0 = this.map.playerStarts[0];
    const out: { place: number; kind: ItemKind; taken: boolean }[] = [];
    for (const kind of kinds) {
      for (let tries = 0; tries < 50 && free.length; tries++) {
        const k = this.rng.int(free.length), pl = this.map.itemPlaces[free[k]];
        if (dist(pl.x, pl.z, s0.x, s0.z) < 10 && tries < 40) continue;
        out.push({ place: free[k], kind, taken: false }); free.splice(k, 1); break;
      }
    }
    return out;
  }

  /** Versus: lay a patch somewhere Bobby is not, where nothing else is lying. */
  private addPatch() {
    const s = this.state, b = s.bobby;
    for (let tries = 0; tries < 80; tries++) {
      const i = this.rng.int(this.map.itemPlaces.length), pl = this.map.itemPlaces[i];
      if (s.patches.includes(i) || s.items.some(it => it.place === i && !it.taken)) continue;
      if (dist(pl.x, pl.z, b.x, b.z) < 15 && tries < 60) continue;
      s.patches.push(i); return;
    }
  }

  /**
   * Versus: a human Bobby spends patches on a power.
   * warp: he appears near a hider, out of their sight where possible, and is dazed for a moment.
   * haunt: every hider gets a fright, and they are marked on his map for 20 seconds.
   */
  bobbyPower(kind: 'warp' | 'haunt'): boolean {
    const s = this.state, b = s.bobby;
    if (!b.human || s.phase !== 'play' || b.stun > 0 || b.act || b.charge < C.POWER_COST) return false;
    if (kind === 'haunt') { b.charge -= C.POWER_COST; s.reveal = C.REVEAL; this.events.push({ e: 'haunt' }); return true; }
    const targets = s.players.filter(p => (p.st === 'active' || p.st === 'hiding') && p.inSafe < 0);
    if (!targets.length) return false;
    const t = this.rng.pick(targets);
    let best: V2 | null = null, bestScore = -1;
    for (let i = 0; i < 60; i++) {
      const a = this.rng.range(0, Math.PI * 2), r = this.rng.range(C.WARP_NEAR, C.WARP_FAR);
      const x = t.x + Math.cos(a) * r, z = t.z + Math.sin(a) * r, room = roomAt(this.map, x, z);
      if (!room || room.safe || room.kind === 'exit' || !this.navB.isWalkable(x, z) || Math.abs(roomFloorYAt(room, x, z) - t.y) > 1) continue;
      const walk = this.navB.pathLength(x, z, t.x, t.z);
      if (walk > 45) continue;                                    // near in a straight line but a long way round is no use to him
      const score = (this.losClear(x, z, t.x, t.z) ? 0 : 10) + this.rng.next();   // out of sight is better: he should not pop up in their face
      if (score > bestScore) { bestScore = score; best = { x, z }; }
    }
    if (!best) return false;
    b.charge -= C.POWER_COST;
    b.x = best.x; b.z = best.z; b.y = floorY(this.map, b.x, b.z); b.yaw = yawTo(t.x - b.x, t.z - b.z); b.tp++;
    b.stun = Math.max(b.stun, C.WARP_DAZE);
    this.lastBobbyOk = { x: b.x, z: b.z };
    this.events.push({ e: 'warp', x: b.x, z: b.z, p: t.id });
    return true;
  }

  // ------------------------------------------------------------------ queries
  runners() { return this.state.players; }
  spotOf(id: number): HideSpot { return this.map.spots[id]; }
  isLit(room: Room | null) { return !!room && room.lit > 0 && this.state.fusesGot >= room.lit; }

  /** Is there a clear line between two points? Walls, tall furniture and closed doors block it. */
  losClear(ax: number, az: number, bx: number, bz: number): boolean {
    const bl = this.blockers;
    const x0 = Math.min(ax, bx), x1 = Math.max(ax, bx), z0 = Math.min(az, bz), z1 = Math.max(az, bz);
    for (let i = 0; i < bl.length; i++) {
      const r = bl[i];
      if (r.x1 < x0 || r.x0 > x1 || r.z1 < z0 || r.z0 > z1) continue;
      if (segHitsRect(ax, az, bx, bz, r)) return false;
    }
    const gs = this.map.gaps;
    for (let i = 0; i < gs.length; i++) {
      const g = gs[i];
      if (!g.door || this.state.doors[g.id]) continue;
      if (segHitsRect(ax, az, bx, bz, gapRect(g))) return false;
    }
    return true;
  }

  /** How far away Bobby could make this player out right now. */
  sightRange(p: PlayerState): number {
    const b = this.state.bobby;
    const lit = p.light || this.isLit(roomAt(this.map, p.x, p.z));
    let r = b.human ? (lit ? C.HUMAN_SEE_LIT : C.HUMAN_SEE_DARK) : (lit ? C.SEE_LIT : C.SEE_DARK);
    if (p.crouch) r *= 0.75;
    return r;
  }

  /** Geometric check: is the player inside Bobby's view cone and range with nothing in the way? */
  bobbySees(p: PlayerState, useCone = true): boolean {
    const b = this.state.bobby;
    if (p.st !== 'active') return false;
    const dx = p.x - b.x, dz = p.z - b.z, d = Math.hypot(dx, dz);
    if (d > this.sightRange(p)) return false;
    if (Math.abs(p.y - b.y) > 2.2 && d > 6) return false;
    if (useCone && d > 2.2 && Math.abs(angDiff(yawTo(dx, dz), b.yaw)) > (b.human ? C.HUMAN_FOV : C.FOV)) return false;
    return this.losClear(b.x, b.z, p.x, p.z);
  }

  /** The hiding-spot rule: did Bobby see this player at the moment they went in? */
  witnessed(p: PlayerState): boolean {
    const b = this.state.bobby;
    if (this.state.phase !== 'play' || b.stun > 0) return false;
    if (this.bobbySees(p, true)) return true;
    return !!this.brain && this.brain.justSaw(p.id);
  }

  /** What the interact button would do for this player right now. */
  targetFor(p: PlayerState): Target {
    const s = this.state, m = this.map;
    if (p.st === 'hiding') return { kind: 'leave', id: p.spot, label: 'Leave' };
    if (p.st !== 'active') return { kind: 'none', id: -1, label: '' };
    let best: Target = { kind: 'none', id: -1, label: '' }, bd = Infinity;
    const facing = (x: number, z: number, d: number) => d < 1.0 || Math.abs(angDiff(yawTo(x - p.x, z - p.z), p.yaw)) < 1.15;
    for (const f of s.fuses) {
      if (f.taken) continue;
      const pl = m.fusePlaces[f.place], d = dist(p.x, p.z, pl.x, pl.z);
      if (d < C.REACH && d < bd) { bd = d; best = { kind: 'fuse', id: f.place, label: 'Take fuse' }; }
    }
    for (const sp of m.spots) {
      if (Math.abs(sp.y - p.y) > 1.5) continue;
      const d = Math.min(dist(p.x, p.z, sp.ax, sp.az), dist(p.x, p.z, sp.x, sp.z));
      if (d > 1.8 || d >= bd || !facing(sp.x, sp.z, dist(p.x, p.z, sp.x, sp.z))) continue;
      const ss = s.spots[sp.id];
      if (ss.occ >= 0 || ss.lock > 0 || ss.broken) continue;
      bd = d; best = { kind: 'hide', id: sp.id, label: 'Hide' };
    }
    for (const g of m.gaps) {
      if (!g.door || Math.abs(g.y - p.y) > 1.5) continue;
      const d = dist(p.x, p.z, g.x, g.z);
      if (d > C.REACH || d >= bd - 0.3 || !facing(g.x, g.z, d) || s.doorsBroken[g.id]) continue;
      bd = d;
      if (g.exit && s.fusesGot < C.FUSES) best = { kind: 'locked', id: g.id, label: 'Locked' };
      else best = { kind: 'door', id: g.id, label: s.doors[g.id] ? 'Close' : 'Open' };
    }
    return best;
  }

  /** What the use button would do for a human Bobby. */
  targetForBobby(): Target {
    const b = this.state.bobby, m = this.map;
    let best: Target = { kind: 'none', id: -1, label: '' }, bd = Infinity;
    for (const sp of m.spots) {
      const d = Math.min(dist(b.x, b.z, sp.ax, sp.az), dist(b.x, b.z, sp.x, sp.z));
      const ss = this.state.spots[sp.id];
      if (ss.broken || d >= 2.2 || d >= bd || Math.abs(sp.y - b.y) > 1.5) continue;
      bd = d;
      best = ss.occ >= 0 && ss.seen ? { kind: 'open', id: sp.id, label: 'Open' } : { kind: 'smash', id: sp.id, label: sp.sturdy ? 'Solid' : b.smashCd > 0 ? 'Wait' : 'Smash' };
    }
    for (const g of m.gaps) {
      if (!g.door || g.exit || g.safeRoom >= 0 || Math.abs(g.y - b.y) > 1.5 || this.state.doorsBroken[g.id]) continue;
      const d = dist(b.x, b.z, g.x, g.z);
      if (d < 2.4 && d < bd - 0.3) { bd = d; best = { kind: 'door', id: g.id, label: this.state.doors[g.id] ? 'Close' : 'Open' }; }
    }
    return best;
  }

  // ------------------------------------------------------------------ inputs
  setPlayerPose(id: number, i: PoseIn) {
    const p = this.state.players[id];
    if (!p || i.tp !== p.tp) return;           // stale position from before a teleport
    p.yaw = i.yaw; p.pitch = i.pitch;
    p.light = !!i.light && p.st !== 'hiding';
    if (p.st !== 'active') { p.moving = false; return; }
    p.x = i.x; p.z = i.z; p.y = floorY(this.map, p.x, p.z);
    p.crouch = !!i.crouch; p.sprint = !!i.sprint; p.moving = !!i.moving;
  }

  setBobbyPose(i: PoseIn) {
    const b = this.state.bobby;
    if (!b.human || i.tp !== b.tp) return;
    b.yaw = i.yaw; b.pitch = i.pitch;
    if (this.state.phase !== 'play' || b.stun > 0) { b.moving = false; return; }
    b.x = i.x; b.z = i.z; b.y = floorY(this.map, b.x, b.z);
    b.moving = !!i.moving; b.run = !!i.sprint;
  }

  interact(id: number) {
    const s = this.state, p = s.players[id];
    if (!p || s.phase === 'won' || s.phase === 'lost') return;
    const t = this.targetFor(p);
    if (t.kind === 'leave') this.leaveSpot(p, false);
    else if (t.kind === 'fuse') this.takeFuse(p, t.id);
    else if (t.kind === 'hide') this.enterSpot(p, t.id);
    else if (t.kind === 'door') this.setDoor(t.id, !s.doors[t.id], id);
    else if (t.kind === 'locked') this.events.push({ e: 'locked', p: id, need: C.FUSES - s.fusesGot });
  }

  bobbyAct(kind: 'swing' | 'throw' | 'use') {
    const s = this.state, b = s.bobby;
    if (!b.human || s.phase !== 'play' || b.stun > 0 || b.act) return;
    if (kind === 'swing') { if (b.meleeCd <= 0) this.startAct('swing', -1); }
    else if (kind === 'throw') { if (b.throwCd <= 0) this.startAct('throw', -1); }
    else {
      const t = this.targetForBobby();
      if (t.kind === 'door') this.setDoor(t.id, !s.doors[t.id], -1);
      else if (t.kind === 'open') this.startAct('open', t.id);
      else if (t.kind === 'smash') {
        // he did not see anyone go in, so he cannot open it. He can smash it, if it is not part of the building.
        if (this.map.spots[t.id].sturdy || b.smashCd > 0) this.events.push({ e: 'deny', spot: t.id });
        else this.startAct('smash', t.id);
      }
    }
  }

  // ------------------------------------------------------------------ actions
  setDoor(id: number, open: boolean, by: number) {
    const s = this.state, g = this.map.gaps[id];
    if (!g || !g.door || s.doors[id] === open || s.doorsBroken[id]) return;
    if (g.exit && s.fusesGot < C.FUSES) return;
    if (!open) {
      // never shut a door on somebody
      const b = s.bobby;
      if (dist(b.x, b.z, g.x, g.z) < 0.9) return;
      for (const p of s.players) if (p.st === 'active' && dist(p.x, p.z, g.x, g.z) < 0.75) return;
    }
    s.doors[id] = open;
    this.events.push({ e: 'door', id, open, by });
    const quiet = by >= 0 && s.players[by].crouch;
    this.noise(g.x, g.z, quiet ? C.NOISE_DOOR * 0.5 : C.NOISE_DOOR, by);
  }

  /** Bobby smashes a door off its hinges. It stays open for the rest of the game. */
  breakDoor(id: number) {
    const s = this.state, g = this.map.gaps[id];
    if (!g || !g.door || g.exit || g.safeRoom >= 0 || s.doorsBroken[id]) return;
    s.doors[id] = true; s.doorsBroken[id] = true;
    this.events.push({ e: 'doorBreak', id });
  }

  /** A player uses something they are carrying. */
  useItem(id: number, kind: ItemKind) {
    const s = this.state, p = s.players[id], b = s.bobby;
    if (!p || p.st !== 'active' || !ITEM_KINDS.includes(kind) || p.inv[kind] <= 0) return;
    if (s.phase === 'won' || s.phase === 'lost') return;
    let ok = true, x = p.x, z = p.z;
    if (kind === 'soda') { p.boost = C.BOOST; this.noise(p.x, p.z, 4, id); }
    else if (kind === 'bandage') { if (p.lives >= C.LIVES) return; p.lives++; }
    else if (kind === 'flash') {
      // blinds Bobby if he is close, in view, and looking roughly your way
      const dx = p.x - b.x, dz = p.z - b.z, d = Math.hypot(dx, dz);
      ok = s.phase === 'play' && d <= C.FLASH_RANGE && Math.abs(p.y - b.y) < 2 && Math.abs(angDiff(yawTo(dx, dz), b.yaw)) < 1.3 && this.losClear(b.x, b.z, p.x, p.z);
      if (ok) { b.stun = Math.max(b.stun, C.FLASH_STUN); b.act = ''; this.brain?.blinded(); }
      this.noise(p.x, p.z, 9, id);
    } else {
      // wind-up alarm clock: slides along the floor in front of you, then rings
      const fx = fwdX(p.yaw), fz = fwdZ(p.yaw);
      for (let d = 0.5; d <= C.DECOY_THROW; d += 0.5) {
        const nx = p.x + fx * d, nz = p.z + fz * d, r = roomAt(this.map, nx, nz);
        if (!r || r.safe || !this.losClear(p.x, p.z, nx, nz) || !this.navP.isWalkable(nx, nz)) break;
        x = nx; z = nz;
      }
      s.decoys.push({ id: this.decoyId++, x, y: floorY(this.map, x, z), z, t: 0, by: id });
    }
    p.inv[kind]--;
    this.events.push({ e: 'use', p: id, kind, ok, x, z });
  }

  enterSpot(p: PlayerState, spotId: number) {
    const ss = this.state.spots[spotId], sp = this.map.spots[spotId];
    if (p.st !== 'active' || ss.occ >= 0 || ss.lock > 0 || ss.broken) return;
    const seen = this.witnessed(p);
    ss.occ = p.id; ss.seen = seen;
    p.st = 'hiding'; p.spot = spotId; p.breath = C.BREATH; p.seenHiding = seen;
    p.x = sp.x; p.z = sp.z; p.y = sp.y; p.yaw = sp.yaw; p.moving = false; p.light = false; p.inSafe = -1; p.tp++;
    this.events.push({ e: 'hide', p: p.id, spot: spotId, seen });
  }

  leaveSpot(p: PlayerState, gasp: boolean) {
    if (p.st !== 'hiding') return;
    const ss = this.state.spots[p.spot], sp = this.map.spots[p.spot];
    ss.occ = -1; ss.seen = false;
    if (gasp) { ss.lock = C.SPOT_LOCK; this.noise(sp.ax, sp.az, C.NOISE_GASP, p.id); }
    this.events.push({ e: 'unhide', p: p.id, spot: p.spot, gasp });
    p.st = 'active'; p.spot = -1; p.seenHiding = false;
    p.x = sp.ax; p.z = sp.az; p.y = floorY(this.map, p.x, p.z); p.yaw = sp.yaw; p.tp++;
  }

  takeFuse(p: PlayerState, place: number) {
    const s = this.state, f = s.fuses.find(q => q.place === place && !q.taken);
    if (!f || p.st !== 'active') return;
    f.taken = true; s.fusesGot++;
    const pl = this.map.fusePlaces[place];
    this.events.push({ e: 'fuse', p: p.id, n: s.fusesGot, x: pl.x, z: pl.z });
    this.events.push({ e: 'rage', n: s.fusesGot });
    this.noise(pl.x, pl.z, C.NOISE_FUSE, p.id);
  }

  noise(x: number, z: number, r: number, by: number) {
    this.noises.push({ x, z, r, by });
    const b = this.state.bobby;
    if (b.human && by >= 0 && dist(x, z, b.x, b.z) <= r && this.state.time - (this.noiseT[by] ?? -9) > 0.6) {
      this.noiseT[by] = this.state.time;
      this.events.push({ e: 'noise', x, z, r });
    }
  }

  startAct(act: 'swing' | 'throw' | 'open' | 'smash', arg: number) {
    const b = this.state.bobby;
    b.act = act; b.actT = 0; b.actArg = arg; this.struck = false;
    if (act === 'swing') { b.meleeCd = C.MELEE_WINDUP + C.MELEE_RECOVER; this.events.push({ e: 'swing' }); }
    if (act === 'throw') { b.throwCd = C.THROW_CD; this.events.push({ e: 'throw' }); }
    if (act === 'open') this.events.push({ e: 'open', spot: arg });
    if (act === 'smash') { b.smashCd = C.SMASH_CD; this.events.push({ e: 'smashWarn', spot: arg }); }
  }

  /** A player loses a life. Returns true if the hit counted. */
  hit(p: PlayerState, by: 'bat' | 'ball' | 'pull'): boolean {
    const s = this.state;
    if (s.phase !== 'play') return false;
    if (p.st === 'down' || p.st === 'escaped' || p.protect > 0 || p.inSafe >= 0) return false;
    if (p.st === 'hiding') {
      if (by !== 'pull') return false;
      const ss = s.spots[p.spot]; ss.occ = -1; ss.seen = false;
      p.st = 'active'; p.spot = -1; p.seenHiding = false;
    }
    p.lives--;
    this.events.push({ e: 'hit', p: p.id, by, lives: p.lives });
    s.bobby.stun = C.STUN;
    this.brain?.forget();
    if (p.lives <= 0) {
      p.st = 'down'; p.moving = false; p.inSafe = -1;
      if (s.players.every(q => q.st === 'down')) this.end(false);
      return true;
    }
    // respawn in the nearest safe room, protected for a few seconds
    let best = this.map.safeRooms[0], bd = Infinity;
    for (const r of this.map.safeRooms) {
      const d = this.navP.pathLength(p.x, p.z, (r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2);
      if (d < bd) { bd = d; best = r; }
    }
    this.placeInSafe(p, best);
    p.protect = C.PROTECT;
    this.events.push({ e: 'respawn', p: p.id, room: best.id });
    return true;
  }

  private placeInSafe(p: PlayerState, r: Room) {
    const c = this.navP.nearest((r.x0 + r.x1) / 2 + (p.id ? 0.8 : -0.8), (r.z0 + r.z1) / 2);
    p.x = c.x; p.z = c.z; p.y = floorY(this.map, c.x, c.z); p.tp++;
    p.inSafe = r.id; p.safeT = C.SAFE_STAY; p.lockout = 0; p.moving = false;
  }

  /** The point just outside a safe-room door. */
  outside(g: Gap, r: Room, m = 1.4): V2 {
    if (g.line === 'x') return { x: g.x + (Math.abs(g.x - r.x0) < 0.01 ? -m : m), z: g.z };
    return { x: g.x, z: g.z + (Math.abs(g.z - r.z0) < 0.01 ? -m : m) };
  }

  private eject(p: PlayerState, r: Room, lock: boolean) {
    const b = this.state.bobby;
    let best: V2 | null = null, bd = -1;
    for (const g of this.map.gaps) {
      if (g.safeRoom !== r.id) continue;
      const o = this.outside(g, r), d = dist(o.x, o.z, b.x, b.z);
      if (d > bd) { bd = d; best = o; this.state.doors[g.id] = true; }
    }
    if (!best) return;
    p.x = best.x; p.z = best.z; p.y = floorY(this.map, p.x, p.z); p.tp++; p.inSafe = -1;
    if (lock) { p.lockout = C.SAFE_LOCKOUT; p.safeT = C.SAFE_STAY; }
    p.protect = Math.max(p.protect, C.SAFE_EJECT_PROTECT);
    this.events.push({ e: 'eject', p: p.id });
  }

  /** A player's device has gone for good: they are out, and the others play on. */
  removePlayer(id: number) {
    const p = this.state.players[id];
    if (!p || p.st === 'escaped') return;
    if (p.st === 'hiding') { const ss = this.state.spots[p.spot]; ss.occ = -1; ss.seen = false; }
    p.st = 'down'; p.lives = 0; p.revived = true; p.spot = -1; p.inSafe = -1; p.moving = false;
    if (this.state.players.every(q => q.st === 'down')) this.end(false);
  }

  private end(won: boolean) {
    if (this.state.phase === 'won' || this.state.phase === 'lost') return;
    this.state.phase = won ? 'won' : 'lost';
    this.events.push({ e: 'end', won, notes: this.state.notes.filter(Boolean).length });
  }

  // ------------------------------------------------------------------ the tick
  step(dt: number) {
    const s = this.state, m = this.map, b = s.bobby;
    if (s.paused || s.phase === 'won' || s.phase === 'lost') return;
    s.time += dt;
    if (s.phase === 'head') {
      s.headT -= dt;
      if (s.headT <= 0) { s.headT = 0; s.phase = 'play'; this.events.push({ e: 'release' }); }
    }
    for (const ss of s.spots) if (ss.lock > 0) ss.lock = Math.max(0, ss.lock - dt);

    // ----- players
    for (const p of s.players) {
      if (p.protect > 0) p.protect = Math.max(0, p.protect - dt);
      if (p.boost > 0) p.boost = Math.max(0, p.boost - dt);
      if (p.lockout > 0) p.lockout = Math.max(0, p.lockout - dt);
      if (p.st === 'hiding') {
        p.breath -= dt;
        if (p.breath <= 0) this.leaveSpot(p, true);
        continue;
      }
      if (p.st !== 'active') continue;
      // safe rooms
      const r = roomAt(m, p.x, p.z);
      if (r && r.safe) {
        if (p.lockout > 0) this.eject(p, r, false);
        else {
          p.inSafe = r.id; p.safeT -= dt;
          if (p.safeT <= 0) this.eject(p, r, true);
          else if (s.players.length > 1) {
            const mate = s.players.find(q => q !== p && q.st === 'down' && !q.revived);
            if (mate) {
              mate.revived = true; mate.lives = 1; mate.st = 'active'; mate.protect = C.PROTECT;
              this.placeInSafe(mate, r);
              this.events.push({ e: 'revive', p: mate.id, by: p.id });
            }
          }
        }
      } else {
        p.inSafe = -1;
        if (p.lockout <= 0) p.safeT = Math.min(C.SAFE_STAY, p.safeT + dt * C.SAFE_REFILL);
      }
      // footsteps
      if (p.moving && !p.crouch) this.noise(p.x, p.z, p.sprint ? C.NOISE_SPRINT : C.NOISE_WALK, p.id);
      // fuses are picked up by walking over them
      for (const f of s.fuses) {
        if (f.taken) continue;
        const pl = m.fusePlaces[f.place];
        if (dist(p.x, p.z, pl.x, pl.z) < 1.0 && Math.abs(pl.y - p.y) < 1.5) this.takeFuse(p, f.place);
      }
      // items and story notes too
      for (const it of s.items) {
        if (it.taken || p.inv[it.kind] >= C.MAX_CARRY) continue;
        const pl = m.itemPlaces[it.place];
        if (dist(p.x, p.z, pl.x, pl.z) < 1.0 && Math.abs(pl.y - p.y) < 1.5) { it.taken = true; p.inv[it.kind]++; this.events.push({ e: 'item', p: p.id, kind: it.kind }); }
      }
      for (let n = 0; n < s.notes.length; n++) {
        if (s.notes[n]) continue;
        const pl = m.notePlaces[n];
        if (dist(p.x, p.z, pl.x, pl.z) < 1.0 && Math.abs(pl.y - p.y) < 1.5) { s.notes[n] = true; this.events.push({ e: 'note', p: p.id, n }); }
      }
    }
    // alarm clocks: tick, then ring until they run down or Bobby stamps on them
    for (let i = s.decoys.length - 1; i >= 0; i--) {
      const d = s.decoys[i], before = d.t;
      d.t += dt;
      if (before < C.DECOY_DELAY && d.t >= C.DECOY_DELAY) this.events.push({ e: 'ring', id: d.id, x: d.x, y: d.y, z: d.z });
      if (d.t >= C.DECOY_DELAY) this.noise(d.x, d.z, C.NOISE_DECOY, d.by);
      const stamped = s.phase === 'play' && d.t >= C.DECOY_DELAY && dist(s.bobby.x, s.bobby.z, d.x, d.z) < 1.4;
      if (stamped || d.t >= C.DECOY_DELAY + C.DECOY_TIME) { this.events.push({ e: 'decoyEnd', x: d.x, y: d.y, z: d.z, smashed: stamped }); s.decoys.splice(i, 1); }
    }
    // escape
    if (s.fusesGot >= C.FUSES) {
      const alive = s.players.filter(p => p.st !== 'down');
      if (alive.length && alive.every(p => p.st === 'active' && inRect(m.exitRoom, p.x, p.z, -0.3))) {
        for (const p of alive) p.st = 'escaped';
        this.end(true);
        return;
      }
    }

    // ----- Bobby
    if (b.meleeCd > 0) b.meleeCd = Math.max(0, b.meleeCd - dt);
    if (b.throwCd > 0) b.throwCd = Math.max(0, b.throwCd - dt);
    if (b.smashCd > 0) b.smashCd = Math.max(0, b.smashCd - dt);
    if (s.reveal > 0) s.reveal = Math.max(0, s.reveal - dt);
    if (s.phase === 'head') { b.st = 'frozen'; b.moving = false; b.alert = 0; }
    else if (b.stun > 0) { b.stun = Math.max(0, b.stun - dt); b.st = 'stunned'; b.moving = false; b.act = ''; }
    else {
      if (b.act) this.stepAct(dt);
      if (b.human) this.stepHumanBobby();
      else this.brain!.step(dt);
    }
    b.y = floorY(m, b.x, b.z);
    b.duck = false;
    for (const g of m.gaps) if (g.door && Math.abs(g.x - b.x) < 1.2 && Math.abs(g.z - b.z) < 1.2 && inRect(gapRect(g, 0.75), b.x, b.z)) { b.duck = true; break; }

    this.stepBalls(dt);
    this.noises.length = 0;
  }

  private stepHumanBobby() {
    const b = this.state.bobby, m = this.map;
    b.st = b.moving ? (b.run ? 'chase' : 'patrol') : 'listen';
    const st = this.state;
    for (let i = st.patches.length - 1; i >= 0; i--) {
      const pl = m.itemPlaces[st.patches[i]];
      if (dist(b.x, b.z, pl.x, pl.z) > 1.3 || Math.abs(pl.y - b.y) > 1.5 || b.charge >= C.MAX_CHARGE) continue;
      st.patches.splice(i, 1); b.charge++; this.addPatch();
      this.events.push({ e: 'patch', n: b.charge });
    }
    const r = roomAt(m, b.x, b.z);
    if (r && (r.safe || r.kind === 'exit')) {
      b.x = this.lastBobbyOk.x; b.z = this.lastBobbyOk.z; b.tp++;   // Bobby can never be inside a safe room
    } else { this.lastBobbyOk.x = b.x; this.lastBobbyOk.z = b.z; }
    let alert = 0;
    for (const p of this.state.players) if (this.bobbySees(p, true)) alert = 1;
    b.alert = alert;
  }

  private stepAct(dt: number) {
    const s = this.state, b = s.bobby;
    b.actT += dt;
    if (b.act === 'swing') {
      if (!this.struck && b.actT >= C.MELEE_WINDUP) {
        this.struck = true;
        for (const p of s.players) {
          if (p.st !== 'active') continue;
          const dx = p.x - b.x, dz = p.z - b.z, d = Math.hypot(dx, dz);
          if (d > C.MELEE_RANGE || Math.abs(p.y - b.y) > 1.6) continue;
          if (d > 0.6 && Math.abs(angDiff(yawTo(dx, dz), b.yaw)) > C.MELEE_ARC) continue;
          if (!this.losClear(b.x, b.z, p.x, p.z)) continue;
          if (this.hit(p, 'bat')) break;
        }
        // a human Bobby's bat also takes closed doors off their hinges
        if (b.human) for (const g of this.map.gaps) {
          if (!g.door || s.doors[g.id] || dist(b.x, b.z, g.x, g.z) > 2 || Math.abs(g.y - b.y) > 1.5) continue;
          if (Math.abs(angDiff(yawTo(g.x - b.x, g.z - b.z), b.yaw)) < C.MELEE_ARC) this.breakDoor(g.id);
        }
      }
      if (b.actT >= C.MELEE_WINDUP + 0.45) b.act = '';
    } else if (b.act === 'throw') {
      if (!this.struck && b.actT >= C.THROW_WINDUP) { this.struck = true; this.spawnBall(); }
      if (b.actT >= C.THROW_WINDUP + 0.4) b.act = '';
    } else if (b.act === 'open') {
      if (!this.struck && b.actT >= C.OPEN_TIME) {
        this.struck = true;
        const ss = s.spots[b.actArg];
        if (ss && ss.occ >= 0 && ss.seen) this.hit(s.players[ss.occ], 'pull');
      }
      if (b.actT >= C.OPEN_TIME + 0.3) b.act = '';
    } else if (b.act === 'smash') {
      // a long, loud wind-up: anyone inside has time to get out before the bat comes down
      if (!this.struck && b.actT >= C.SMASH_WINDUP) {
        this.struck = true;
        const ss = s.spots[b.actArg], sp = this.map.spots[b.actArg];
        if (ss && !ss.broken && !sp.sturdy) {
          const who = ss.occ;
          if (who >= 0) {
            // thrown out into the open, shaken but not hurt
            const p = s.players[who];
            ss.occ = -1; ss.seen = false;
            p.st = 'active'; p.spot = -1; p.seenHiding = false;
            p.x = sp.ax; p.z = sp.az; p.y = floorY(this.map, p.x, p.z); p.yaw = sp.yaw; p.tp++;
            this.brain?.alertTo(who);
          }
          ss.broken = true;
          this.events.push({ e: 'smashed', spot: b.actArg, p: who });
        }
      }
      if (b.actT >= C.SMASH_WINDUP + C.SMASH_RECOVER) b.act = '';
    }
  }

  private spawnBall() {
    const s = this.state, b = s.bobby;
    const y0 = b.y + 1.9;
    let vx: number, vy: number, vz: number;
    const tgt = b.human ? null : s.players[b.actArg];
    if (tgt) {
      // lead the target a little, with some error so that dodging works
      const d0 = dist(b.x, b.z, tgt.x, tgt.z), t0 = d0 / C.BALL_SPEED;
      const ax = tgt.x + tgt.vx * t0 * 0.6 + this.rng.range(-0.35, 0.35), az = tgt.z + tgt.vz * t0 * 0.6 + this.rng.range(-0.35, 0.35);
      const dx = ax - b.x, dz = az - b.z, d = Math.hypot(dx, dz) || 1, t = d / C.BALL_SPEED;
      vx = dx / d * C.BALL_SPEED; vz = dz / d * C.BALL_SPEED;
      vy = (tgt.y + (tgt.crouch ? 0.6 : 1.0) - y0 + 0.5 * 6 * t * t) / t;
    } else {
      const cp = Math.cos(b.pitch);
      vx = fwdX(b.yaw) * cp * C.BALL_SPEED; vz = fwdZ(b.yaw) * cp * C.BALL_SPEED; vy = Math.sin(b.pitch) * C.BALL_SPEED + 1.2;
    }
    s.balls.push({ id: this.ballId++, x: b.x + fwdX(b.yaw) * 0.5, y: y0, z: b.z + fwdZ(b.yaw) * 0.5, vx, vy, vz, d: 0 });
  }

  private stepBalls(dt: number) {
    const s = this.state, m = this.map;
    for (let i = s.balls.length - 1; i >= 0; i--) {
      const q = s.balls[i];
      const nx = q.x + q.vx * dt, nz = q.z + q.vz * dt;
      q.vy -= 6 * dt;
      const ny = q.y + q.vy * dt;
      q.d += Math.hypot(q.vx, q.vz) * dt;
      let dead = q.d > C.THROW_RANGE || !this.losClear(q.x, q.z, nx, nz) || ny < floorY(m, nx, nz) + 0.12;
      const room = roomAt(m, nx, nz);
      if (!room || room.safe) dead = true;                       // the ball stops at a safe-room doorway
      if (!dead) for (const p of s.players) {
        if (p.st !== 'active') continue;
        const top = p.y + (p.crouch ? 1.05 : C.PLAYER_H) + 0.15;
        if (dist(nx, nz, p.x, p.z) < 0.5 && ny > p.y && ny < top) { this.hit(p, 'ball'); dead = true; break; }
      }
      if (dead) { this.events.push({ e: 'ballEnd', x: q.x, y: q.y, z: q.z }); s.balls.splice(i, 1); }
      else { q.x = nx; q.y = ny; q.z = nz; }
    }
  }

  /** Track how fast each player is moving (used to aim throws). Call once per tick before step(). */
  trackVelocity(dt: number, prev: { x: number; z: number }[]) {
    this.state.players.forEach((p, i) => {
      const o = prev[i]; if (!o || dt <= 0) return;
      const vx = (p.x - o.x) / dt, vz = (p.z - o.z) / dt;
      if (Math.hypot(vx, vz) < 12) { p.vx += (vx - p.vx) * 0.3; p.vz += (vz - p.vz) * 0.3; }
      o.x = p.x; o.z = p.z;
    });
  }

  drainEvents(): Ev[] { const e = this.events; this.events = []; return e; }
}

export type { BobbyState };

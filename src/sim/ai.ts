// Bobby's brain. He decides for himself what to do next from what he can see and hear:
// patrol the school, stop and listen, walk to a noise, chase a player he has spotted,
// search around the last place he saw them, and give up after a while.
import { V2, angDiff, clamp, dist, segHitsRect, yawTo } from './geom';
import { gapRect, roomAt } from './map';
import { C, PlayerState } from './state';
import type { Sim } from './sim';

type Mode = 'patrol' | 'listen' | 'investigate' | 'chase' | 'search';

export class BobbyBrain {
  mode: Mode = 'patrol';
  target = -1;
  lastKnown: V2 = { x: 0, z: 0 };
  seenT = 99;                 // seconds since he last actually saw his target
  private susp: number[] = [];
  private path: V2[] = []; private pi = 0; private pathGoal: V2 = { x: 1e9, z: 1e9 }; private repathT = 0;
  private goal: V2 | null = null;
  private wait = 0; private lookYaw = 0;
  private doorWait = 0;
  private searchPts: { x: number; z: number; spot: number }[] = []; private searchT = 0;
  private visited: number[];
  private stuckT = 0; private stuckX = 0; private stuckZ = 0;
  private modeT = 0;
  private smashT = 0;         // time of his last smash
  private heardT = -99;

  constructor(private s: Sim) {
    this.visited = s.map.rooms.map(() => -s.rng.range(0, 60));
  }

  justSaw(playerId: number) { return this.mode === 'chase' && this.target === playerId && this.seenT < 0.45; }

  /** After a hit he loses track of everyone and wanders off, so he never camps a respawn. */
  forget() {
    this.mode = 'patrol'; this.target = -1; this.seenT = 99; this.susp.fill(0); this.goal = null; this.path = [];
    this.pickPatrolGoal(true);
  }

  /** A camera flash: he loses the player but remembers roughly where they were. */
  blinded() { if (this.mode === 'chase') this.beginSearch(this.lastKnown); this.susp.fill(0); }
  /** Something he smashed had someone in it. */
  alertTo(playerId: number) {
    const p = this.s.state.players[playerId];
    this.susp[playerId] = 1; this.target = playerId; this.seenT = 0; this.lastKnown = { x: p.x, z: p.z };
    if (this.mode !== 'chase') this.s.events.push({ e: 'spotted', p: playerId });
    this.setMode('chase');
  }
  /** He gets faster with every fuse the players find. */
  private fast(v: number) { return v + this.s.state.fusesGot * C.RAGE_SPEED; }

  private setMode(m: Mode) { if (this.mode !== m) { this.mode = m; this.modeT = 0; } }

  step(dt: number) {
    const s = this.s, st = s.state, b = st.bobby;
    this.modeT += dt;
    this.visited[roomAt(s.map, b.x, b.z)?.id ?? 0] = st.time;

    // ---------- senses ----------
    let spotted = -1, sd = Infinity, notice: PlayerState | null = null;
    for (const p of st.players) {
      const i = p.id;
      const targetable = p.st === 'active' && p.inSafe < 0 && p.protect <= 0;
      const chasingThis = this.mode === 'chase' && this.target === i;
      const vis = targetable && s.bobbySees(p, !chasingThis || dist(b.x, b.z, p.x, p.z) > 7);
      const d = dist(b.x, b.z, p.x, p.z);
      let v = this.susp[i] ?? 0;
      if (vis) v += dt * (chasingThis ? 10 : d < 4 ? 6 : 2.4 - 1.5 * (d / s.sightRange(p)));
      else v -= dt * 0.35;
      v = this.susp[i] = clamp(v, 0, 1);
      if (vis && v >= 1 && d < sd) { sd = d; spotted = i; }
      if (vis && v < 1 && !chasingThis) notice = p;
    }
    b.alert = Math.max(0, ...this.susp);
    if (spotted >= 0 && (this.mode !== 'chase' || this.target !== spotted)) {
      if (this.mode !== 'chase') s.events.push({ e: 'spotted', p: spotted });
      this.setMode('chase'); this.target = spotted;
    }
    if (notice && spotted < 0 && this.mode !== 'chase' && !b.act) {
      // something caught his eye: he stops and turns to look before he is sure
      const want = yawTo(notice.x - b.x, notice.z - b.z);
      b.yaw += clamp(angDiff(want, b.yaw), -5 * dt, 5 * dt);
      b.moving = false; b.st = 'alert';
      return;
    }
    if (this.mode !== 'chase' && !b.act) {
      // hearing: the loudest thing in earshot pulls him over
      const ears = this.mode === 'listen' ? 1.5 : 1;
      let bn: { x: number; z: number; r: number; by: number } | null = null, bs = 0;
      for (const n of s.noises) {
        const d = dist(b.x, b.z, n.x, n.z);
        if (n.by < 0 || d > n.r * ears) continue;
        const score = n.r - d * 0.5;
        if (score > bs || !bn) { bs = score; bn = n; }
      }
      if (bn) {
        const j = 1.5;
        const g = s.navB.nearest(bn.x + s.rng.range(-j, j), bn.z + s.rng.range(-j, j));
        this.goal = { x: g.x, z: g.z }; this.wait = 0;
        if (this.mode !== 'investigate' && st.time - this.heardT > 5) { this.heardT = st.time; s.events.push({ e: 'heard', p: bn.by }); }
        this.setMode('investigate');
      }
    }

    if (b.act) { b.moving = false; b.st = this.mode; return; }
    if (this.doorWait > 0) { this.doorWait -= dt; b.moving = false; return; }

    // ---------- decide and act ----------
    switch (this.mode) {
      case 'chase': this.chase(dt); break;
      case 'search': this.search(dt); break;
      case 'investigate':
        if (this.goal && this.moveTo(this.goal, this.fast(C.B_SEARCH), dt)) {
          if (this.lookAround(dt, 2.5)) { this.setMode('patrol'); this.goal = null; }
        }
        break;
      case 'listen':
        b.moving = false;
        if (this.lookAround(dt, 3)) { this.setMode('patrol'); this.goal = null; }
        break;
      default:
        if (!this.goal) this.pickPatrolGoal(false);
        if (this.goal && this.moveTo(this.goal, this.fast(C.B_PATROL), dt)) {
          if (this.lookAround(dt, 1.2)) {
            this.goal = null;
            if (s.rng.chance(0.3)) { this.setMode('listen'); this.wait = 0; }
          }
        }
    }
    b.st = this.mode;
    b.run = this.mode === 'chase';
  }

  // ---------------------------------------------------------------- behaviours
  private chase(dt: number) {
    const s = this.s, st = s.state, b = st.bobby;
    const p: PlayerState | undefined = st.players[this.target];
    if (!p) { this.setMode('patrol'); return; }
    if (p.st === 'hiding') {
      const ss = st.spots[p.spot], sp = s.map.spots[p.spot];
      if (ss.seen) {
        // he saw them go in: walk up and open it
        if (this.moveTo({ x: sp.ax, z: sp.az }, this.fast(C.B_CHASE), dt, 0.5)) {
          b.yaw = yawTo(sp.x - b.x, sp.z - b.z);
          s.startAct('open', p.spot);
        }
        return;
      }
      this.beginSearch(this.lastKnown); return;      // he did not see where they went
    }
    if (p.st !== 'active' || p.protect > 0) { this.forget(); return; }
    if (p.inSafe >= 0) { s.events.push({ e: 'taunt' }); this.forget(); return; }

    const d = dist(b.x, b.z, p.x, p.z);
    const vis = s.bobbySees(p, d > 7);
    if (vis) { this.seenT = 0; this.lastKnown = { x: p.x, z: p.z }; }
    else {
      this.seenT += dt;
      if (this.seenT < 0.8) this.lastKnown = { x: p.x, z: p.z };   // he keeps going the way they went around a corner
    }
    if (vis && d < C.MELEE_RANGE - 0.25 && b.meleeCd <= 0) {
      b.yaw = yawTo(p.x - b.x, p.z - b.z); s.startAct('swing', p.id); return;
    }
    if (vis && d > 4.5 && d < C.THROW_RANGE - 1 && b.throwCd <= 0 && Math.abs(angDiff(yawTo(p.x - b.x, p.z - b.z), b.yaw)) < 0.5) {
      s.startAct('throw', p.id); return;
    }
    const there = this.moveTo(this.lastKnown, this.fast(C.B_CHASE), dt, vis ? 1.2 : 0.6);
    if (!vis && (there || this.seenT > 7)) this.beginSearch(this.lastKnown);
    else if (vis && there) b.yaw = yawTo(p.x - b.x, p.z - b.z);
  }

  private beginSearch(at: V2) {
    const s = this.s;
    this.setMode('search'); this.searchT = C.SEARCH_TIME; this.wait = 0; this.target = -1;
    const pts: { x: number; z: number; spot: number }[] = [{ x: at.x, z: at.z, spot: -1 }];
    const near = s.map.spots.filter(sp => dist(sp.ax, sp.az, at.x, at.z) < 10)
      .sort((a, c) => dist(a.ax, a.az, at.x, at.z) - dist(c.ax, c.az, at.x, at.z)).slice(0, 3);
    for (let i = 0; i < 3; i++) {
      if (near[i]) pts.push({ x: near[i].ax, z: near[i].az, spot: near[i].id });
      const a = s.rng.range(0, Math.PI * 2), r = s.rng.range(3, 9);
      const n = s.navB.nearest(at.x + Math.cos(a) * r, at.z + Math.sin(a) * r);
      pts.push({ x: n.x, z: n.z, spot: -1 });
    }
    this.searchPts = pts;
  }

  private search(dt: number) {
    const s = this.s, b = s.state.bobby;
    this.searchT -= dt;
    const pt = this.searchPts[0];
    if (!pt || this.searchT <= 0) { s.events.push({ e: 'giveup' }); this.setMode('patrol'); this.goal = null; return; }
    if (this.moveTo(pt, this.fast(C.B_SEARCH), dt, 0.5)) {
      let hold = 1.4;
      if (pt.spot >= 0) {
        // stand at a hiding spot and stare. He can only open it if he saw someone go in, and then he would be chasing.
        const sp = s.map.spots[pt.spot];
        b.yaw = yawTo(sp.x - b.x, sp.z - b.z);
        const ss = s.state.spots[pt.spot];
        if (ss.occ >= 0) { hold = 2.4; if (this.wait === 0) s.events.push({ e: 'sniff', spot: pt.spot }); }
        this.wait += dt;
        if (this.wait >= hold) {
          this.wait = 0; this.searchPts.shift();
          // He cannot open a spot he did not see used. But when he is sure someone is close, he loses his temper
          // and smashes one. He does not know which spot is the right one; the more fuses are gone, the angrier he is.
          const angry = 0.3 + s.state.fusesGot * 0.15;
          if (!sp.sturdy && !ss.broken && b.smashCd <= 0 && s.rng.chance(angry)) { s.startAct('smash', pt.spot); this.smashT = s.state.time; }
        }
      } else if (this.lookAround(dt, hold)) this.searchPts.shift();
    }
  }

  /** Choose where to wander next. He prefers rooms he has not checked for a while, and rooms that still hold a fuse. */
  private pickPatrolGoal(far: boolean) {
    const s = this.s, st = s.state, b = st.bobby;
    const fuseRooms = new Set(st.fuses.filter(f => !f.taken).map(f => s.map.fusePlaces[f.place].room));
    let total = 0;
    const opts: { r: number; w: number }[] = [];
    for (const r of s.map.rooms) {
      if (r.safe || r.kind === 'exit' || r.kind === 'stair') continue;
      const cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2, d = dist(b.x, b.z, cx, cz);
      if (far && d < 30) continue;
      let w = (st.time - this.visited[r.id] + 15) / (1 + d / 45);
      if (fuseRooms.has(r.id)) w *= 1.7;
      if (st.fusesGot >= C.FUSES && r.kind === 'lobby') w *= 5;      // once the exit is live he drifts towards it
      if (r.kind === 'hall') w *= 1.3;
      opts.push({ r: r.id, w }); total += w;
    }
    let pick = s.rng.range(0, total), chosen = opts[0]?.r ?? 0;
    for (const o of opts) { pick -= o.w; if (pick <= 0) { chosen = o.r; break; } }
    const r = s.map.rooms[chosen];
    const n = s.navB.nearest(s.rng.range(r.x0 + 1, r.x1 - 1), s.rng.range(r.z0 + 1, r.z1 - 1));
    this.goal = { x: n.x, z: n.z }; this.wait = 0;
  }

  /** Stand and turn the head from side to side. Returns true when done. */
  private lookAround(dt: number, secs: number): boolean {
    const b = this.s.state.bobby;
    if (this.wait === 0) this.lookYaw = b.yaw;
    this.wait += dt; b.moving = false;
    b.yaw = this.lookYaw + Math.sin(this.wait * 2.2) * 1.1;
    if (this.wait >= secs) { this.wait = 0; return true; }
    return false;
  }

  /** Walk along the navigation mesh towards a point. Returns true on arrival. */
  private moveTo(goal: V2, speed: number, dt: number, arrive = 0.35): boolean {
    const s = this.s, b = s.state.bobby;
    if (dist(b.x, b.z, goal.x, goal.z) <= arrive) { b.moving = false; return true; }
    this.repathT -= dt;
    if (this.repathT <= 0 || dist(goal.x, goal.z, this.pathGoal.x, this.pathGoal.z) > 1.2 || this.pi >= this.path.length) {
      const p = s.navB.findPath(b.x, b.z, goal.x, goal.z);
      this.repathT = 0.45; this.pathGoal = { x: goal.x, z: goal.z };
      if (!p) { b.moving = false; this.goal = null; if (this.mode !== 'patrol') this.setMode('patrol'); return false; }
      this.path = p; this.pi = 1;
      const end = p[p.length - 1];
      if (dist(end.x, end.z, goal.x, goal.z) > 0.05 && dist(b.x, b.z, end.x, end.z) <= arrive) { b.moving = false; return true; }
    }
    let wp = this.path[this.pi];
    while (wp && dist(b.x, b.z, wp.x, wp.z) < 0.15 && this.pi < this.path.length - 1) wp = this.path[++this.pi];
    if (!wp) return true;
    const dx = wp.x - b.x, dz = wp.z - b.z, d = Math.hypot(dx, dz);
    if (d < 1e-4) { this.pi++; return this.pi >= this.path.length; }

    // doors in the way: stop, push it open, carry on
    const look = Math.min(d, 1.5), ex = b.x + dx / d * look, ez = b.z + dz / d * look;
    for (const g of s.map.gaps) {
      if (!g.door || s.state.doors[g.id] || g.exit || g.safeRoom >= 0) continue;
      if (Math.abs(g.x - b.x) > 3 || Math.abs(g.z - b.z) > 3) continue;
      if (segHitsRect(b.x, b.z, ex, ez, gapRect(g, 0.1))) {
        // on patrol he opens doors. In a chase he goes straight through them.
        if (this.mode === 'chase') { s.breakDoor(g.id); this.doorWait = 0.3; }
        else { s.setDoor(g.id, true, -1); this.doorWait = 0.55; }
        b.moving = false; return false;
      }
    }
    const want = yawTo(dx, dz), turn = angDiff(want, b.yaw), maxTurn = 7 * dt;
    b.yaw += clamp(turn, -maxTurn, maxTurn);
    const align = clamp(Math.cos(turn), 0.25, 1);
    const stepLen = Math.min(d, speed * align * dt);
    b.x += dx / d * stepLen; b.z += dz / d * stepLen; b.moving = true;

    // if he has not got anywhere for a while, think again
    this.stuckT += dt;
    if (this.stuckT > 1.5) {
      if (dist(b.x, b.z, this.stuckX, this.stuckZ) < 0.3) { this.repathT = 0; if (this.mode === 'patrol') this.goal = null; }
      this.stuckT = 0; this.stuckX = b.x; this.stuckZ = b.z;
    }
    return false;
  }
}

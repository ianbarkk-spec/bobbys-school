import { describe, expect, it } from 'vitest';
import { Sim } from '../src/sim/sim';
import { C, Ev } from '../src/sim/state';
import { getMap, roomAt } from '../src/sim/map';
import { dist, yawTo } from '../src/sim/geom';

const map = getMap();
const DT = 0.05;
const room = (name: string) => map.rooms.find(r => r.name === name)!;
const hallLocker = map.spots.find(s => s.kind === 'locker' && map.rooms[s.room].name === 'North Hall')!;
/** A point d metres out in front of a hiding spot. */
const front = (sp: typeof hallLocker, d: number) => { const l = dist(sp.ax, sp.az, sp.x, sp.z); return { x: sp.ax + (sp.ax - sp.x) / l * d, z: sp.az + (sp.az - sp.z) / l * d }; };
const openSpot = (kind: string) => { const probe = new Sim('solo', 1); return map.spots.find(s => s.kind === kind && s.y === 0 && probe.navB.isWalkable(front(s, 3).x, front(s, 3).z) && probe.losClear(front(s, 3).x, front(s, 3).z, s.ax, s.az))!; };
const vent = openSpot('vent');

function run(sim: Sim, secs: number, each?: () => void): Ev[] {
  const evs: Ev[] = [];
  for (let t = 0; t < secs; t += DT) { each?.(); sim.step(DT); evs.push(...sim.drainEvents()); }
  return evs;
}
function started(mode: 'solo' | 'coop' | 'versus' = 'solo', seed = 7, opts = {}) {
  const sim = new Sim(mode, seed, opts);
  run(sim, C.HEAD_START + 0.1);
  expect(sim.state.phase).toBe('play');
  return sim;
}
function put(sim: Sim, id: number, x: number, z: number) {
  const p = sim.state.players[id]; p.x = x; p.z = z; p.y = 0; return p;
}
function putBobby(sim: Sim, x: number, z: number, lookX: number, lookZ: number) {
  const b = sim.state.bobby; b.x = x; b.z = z; b.y = 0; b.yaw = yawTo(lookX - x, lookZ - z); return b;
}

describe('head start', () => {
  it('spawns Bobby far from the players', () => {
    const sim = new Sim('solo', 1);
    const s = map.playerStarts[0], b = sim.state.bobby;
    expect(sim.navP.pathLength(s.x, s.z, b.x, b.z)).toBeGreaterThan(60);
  });
  it('keeps Bobby frozen for 15 seconds, then releases him', () => {
    const sim = new Sim('solo', 1);
    const b = sim.state.bobby, x = b.x, z = b.z;
    const p = sim.state.players[0];
    const evs = run(sim, C.HEAD_START - 0.5, () => { p.moving = true; p.sprint = true; });
    expect(sim.state.phase).toBe('head');
    expect(b.x).toBe(x); expect(b.z).toBe(z); expect(b.st).toBe('frozen');
    expect(evs.some(e => e.e === 'release')).toBe(false);
    expect(sim.hit(p, 'bat')).toBe(false);          // nobody can be hurt before he is released
    expect(p.lives).toBe(C.LIVES);
    const after = run(sim, 1);
    expect(after.some(e => e.e === 'release')).toBe(true);
    expect(sim.state.phase).toBe('play');
    expect(C.HEAD_START).toBe(15);
  });
  it('does not let a frozen Bobby witness a player hiding', () => {
    const sim = new Sim('solo', 1);
    const p = put(sim, 0, hallLocker.ax, hallLocker.az);
    putBobby(sim, hallLocker.ax + 4, 18, hallLocker.ax, hallLocker.az);
    sim.enterSpot(p, hallLocker.id);
    expect(sim.state.spots[hallLocker.id].seen).toBe(false);
  });
});

describe('lives', () => {
  it('gives 3 lives; a hit costs one and respawns the player protected in a safe room', () => {
    const sim = started();
    const p = put(sim, 0, 40, 18);
    expect(p.lives).toBe(3);
    const tp = p.tp;
    expect(sim.hit(p, 'bat')).toBe(true);
    expect(p.lives).toBe(2);
    expect(roomAt(map, p.x, p.z)!.safe).toBe(true);
    expect(p.tp).toBe(tp + 1);
    expect(p.protect).toBe(C.PROTECT);
    expect(sim.state.bobby.stun).toBe(C.STUN);
    expect(sim.hit(p, 'bat')).toBe(false);          // protected
    expect(p.lives).toBe(2);
  });
  it('respawns in the nearest safe room', () => {
    const sim = started();
    const p = put(sim, 0, 90, 30);                  // science lab, next to the nurse's office
    sim.hit(p, 'ball');
    expect(roomAt(map, p.x, p.z)!.name).toBe("Nurse's Office");
  });
  it('ends the game when the last life is lost', () => {
    const sim = started();
    const p = sim.state.players[0];
    for (let i = 0; i < 3; i++) { p.protect = 0; put(sim, 0, 40, 18); p.inSafe = -1; sim.hit(p, 'bat'); }
    expect(p.lives).toBe(0); expect(p.st).toBe('down');
    expect(sim.state.phase).toBe('lost');
    expect(sim.drainEvents().some(e => e.e === 'end' && !e.won)).toBe(true);
  });
});

describe('the hiding-spot rule', () => {
  it('marks the spot when Bobby has line of sight as the player goes in, and he opens it', () => {
    const sim = started();
    const p = put(sim, 0, hallLocker.ax, hallLocker.az);
    putBobby(sim, hallLocker.ax + 7, 18, hallLocker.ax, hallLocker.az);
    sim.enterSpot(p, hallLocker.id);
    expect(p.st).toBe('hiding');
    expect(sim.state.spots[hallLocker.id].seen).toBe(true);
    sim.brain!.mode = 'chase'; sim.brain!.target = 0;
    const evs = run(sim, 12);
    expect(evs.some(e => e.e === 'open')).toBe(true);
    expect(evs.some(e => e.e === 'hit' && e.by === 'pull')).toBe(true);
    expect(p.lives).toBe(2);
  });
  it('does not mark the spot when Bobby is looking the other way', () => {
    const sim = started();
    const p = put(sim, 0, hallLocker.ax, hallLocker.az);
    putBobby(sim, hallLocker.ax + 7, 18, hallLocker.ax + 20, 18);
    sim.enterSpot(p, hallLocker.id);
    expect(sim.state.spots[hallLocker.id].seen).toBe(false);
  });
  it('does not mark the spot when a wall is in the way', () => {
    const sim = started();
    const p = put(sim, 0, hallLocker.ax, hallLocker.az);
    putBobby(sim, hallLocker.ax, 30, hallLocker.ax, hallLocker.az);   // inside the centre block, facing the hall
    sim.enterSpot(p, hallLocker.id);
    expect(sim.state.spots[hallLocker.id].seen).toBe(false);
  });
  it('never lets CPU Bobby open a spot he did not see used, even standing right beside it', () => {
    const sim = started();
    const p = put(sim, 0, vent.ax, vent.az);
    const f = front(vent, 3);
    putBobby(sim, f.x, f.z, f.x + (f.x - vent.x), f.z + (f.z - vent.z));   // close by, back turned
    sim.enterSpot(p, vent.id);
    expect(sim.state.spots[vent.id].seen).toBe(false);
    // make noise at the vent so he comes over and searches the area
    const evs = run(sim, 28, () => sim.noise(vent.ax, vent.az, 12, 0));
    expect(dist(sim.state.bobby.x, sim.state.bobby.z, vent.ax, vent.az)).toBeLessThan(5);
    expect(evs.some(e => e.e === 'open')).toBe(false);
    expect(evs.some(e => e.e === 'hit')).toBe(false);
    expect(p.lives).toBe(3);
    expect(p.st).toBe('hiding');
  });
  it('applies the same rule to a human Bobby', () => {
    const sim = started('versus', 3, { humanBobby: true });
    const p = put(sim, 0, vent.ax, vent.az);
    const f = front(vent, 3);
    const b0 = putBobby(sim, f.x, f.z, f.x + (f.x - vent.x), f.z + (f.z - vent.z));   // back turned
    sim.enterSpot(p, vent.id);
    b0.x = vent.ax; b0.z = vent.az;
    sim.bobbyAct('use');
    let evs = run(sim, 4);
    expect(evs.some(e => e.e === 'deny')).toBe(true);          // a vent is part of the building: no opening, no smashing
    expect(p.lives).toBe(3); expect(p.st).toBe('hiding');
    sim.leaveSpot(p, false);
    put(sim, 0, hallLocker.ax, hallLocker.az);
    const b = sim.state.bobby;
    // now he watches the player go in
    sim.leaveSpot(p, false);
    putBobby(sim, hallLocker.ax + 5, 18, hallLocker.ax, hallLocker.az);
    sim.enterSpot(p, hallLocker.id);
    expect(sim.state.spots[hallLocker.id].seen).toBe(true);
    b.x = hallLocker.ax; b.z = hallLocker.az;
    sim.bobbyAct('use');
    evs = run(sim, 3);
    expect(evs.some(e => e.e === 'hit' && e.by === 'pull')).toBe(true);
    expect(p.lives).toBe(2);
  });
  it('clears the mark when the player leaves, and limits a stay to 30 seconds of breath', () => {
    const sim = started();
    const p = put(sim, 0, hallLocker.ax, hallLocker.az);
    putBobby(sim, 5, 5, 0, 0);
    sim.enterSpot(p, hallLocker.id);
    const evs = run(sim, C.BREATH + 0.2);
    expect(evs.some(e => e.e === 'unhide' && e.gasp)).toBe(true);
    expect(p.st).toBe('active');
    expect(sim.state.spots[hallLocker.id].seen).toBe(false);
    expect(sim.state.spots[hallLocker.id].lock).toBeGreaterThan(0);
    sim.enterSpot(p, hallLocker.id);
    expect(p.st).toBe('active');                    // the spot is locked for a short while
  });
});

describe('safe rooms', () => {
  const nurse = room("Nurse's Office");
  const inside = { x: (nurse.x0 + nurse.x1) / 2, z: (nurse.z0 + nurse.z1) / 2 };
  it('cannot be entered by Bobby', () => {
    const sim = started();
    for (const r of map.safeRooms) expect(sim.navB.isWalkable((r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2)).toBe(false);
    const p = put(sim, 0, inside.x, inside.z);
    putBobby(sim, 76, 24, 78, 24);
    run(sim, 15, () => { p.x = inside.x; p.z = inside.z; });
    expect(roomAt(map, sim.state.bobby.x, sim.state.bobby.z)?.safe ?? false).toBe(false);
    expect(p.lives).toBe(3);
  });
  it('pushes a human Bobby back out', () => {
    const sim = started('versus', 3, { humanBobby: true });
    const b = sim.state.bobby;
    sim.setBobbyPose({ x: 76, z: 24, yaw: 0, pitch: 0, tp: b.tp });
    sim.step(DT);
    sim.setBobbyPose({ x: inside.x, z: inside.z, yaw: 0, pitch: 0, tp: b.tp });
    sim.step(DT);
    expect(roomAt(map, b.x, b.z)!.safe).toBe(false);
  });
  it('protects the player from the bat and the ball', () => {
    const sim = started();
    const p = put(sim, 0, inside.x, inside.z);
    sim.step(DT);
    expect(p.inSafe).toBe(nurse.id);
    expect(sim.hit(p, 'bat')).toBe(false);
    expect(sim.hit(p, 'ball')).toBe(false);
    expect(p.lives).toBe(3);
  });
  it('puts the player out after 20 seconds and locks safe rooms for 30', () => {
    const sim = started();
    putBobby(sim, 5, 5, 0, 0); sim.brain = null as any; sim.state.bobby.human = true;
    const p = put(sim, 0, inside.x, inside.z);
    let evs = run(sim, C.SAFE_STAY - 1);
    expect(p.inSafe).toBe(nurse.id);
    expect(evs.some(e => e.e === 'eject')).toBe(false);
    evs = run(sim, 1.5);
    expect(evs.some(e => e.e === 'eject')).toBe(true);
    expect(roomAt(map, p.x, p.z)!.safe).toBe(false);
    expect(p.lockout).toBeGreaterThan(C.SAFE_LOCKOUT - 2);
    expect(p.protect).toBeGreaterThan(0);
    // walking straight back in does not work
    put(sim, 0, inside.x, inside.z);
    sim.step(DT);
    expect(roomAt(map, p.x, p.z)!.safe).toBe(false);
    expect(p.inSafe).toBe(-1);
    // after the lockout it works again
    run(sim, C.SAFE_LOCKOUT);
    put(sim, 0, inside.x, inside.z);
    sim.step(DT);
    expect(p.inSafe).toBe(nurse.id);
    expect(C.SAFE_STAY).toBe(20);
  });
});

describe('weapons', () => {
  it('bat: hits inside its range and arc only', () => {
    const sim = started('versus', 3, { humanBobby: true });
    const p = put(sim, 0, 40 + C.MELEE_RANGE + 0.6, 18);
    putBobby(sim, 40, 18, 50, 18);
    sim.bobbyAct('swing'); run(sim, 1);
    expect(p.lives).toBe(3);                         // too far
    run(sim, 2);
    put(sim, 0, 40 - 1.2, 18);
    sim.bobbyAct('swing'); run(sim, 1);
    expect(p.lives).toBe(3);                         // behind him
    run(sim, 2);
    put(sim, 0, 41.3, 18);
    sim.bobbyAct('swing');
    sim.step(DT);
    expect(p.lives).toBe(3);                         // there is a wind-up before it lands
    run(sim, 1);
    expect(p.lives).toBe(2);
  });
  it('dodgeball: has a cooldown, a limited range, and is stopped by walls', () => {
    const sim = started('versus', 3, { humanBobby: true });
    const p = put(sim, 0, 40 + C.THROW_RANGE + 4, 18);
    putBobby(sim, 40, 18, 60, 18);
    sim.bobbyAct('throw');
    let evs = run(sim, 0.6);
    expect(sim.state.balls.length).toBe(1);
    sim.bobbyAct('throw');
    evs = evs.concat(run(sim, 2.5));
    expect(evs.filter(e => e.e === 'throw').length).toBe(1);   // second throw refused: still cooling down
    expect(sim.state.balls.length).toBe(0);
    expect(p.lives).toBe(3);                         // out of range
    run(sim, C.THROW_CD);
    put(sim, 0, 47, 18);
    sim.bobbyAct('throw'); run(sim, 2);
    expect(p.lives).toBe(2);                         // in range, clear line
    run(sim, C.THROW_CD + 3);
    p.protect = 0; put(sim, 0, 40, 30);              // other side of a wall
    putBobby(sim, 40, 18, 40, 30);
    sim.bobbyAct('throw'); run(sim, 2);
    expect(p.lives).toBe(2);
  });
});

describe('fuses and the exit', () => {
  it('places 3 fuses, the same for the same seed and different across seeds, never in a safe room', () => {
    const a = new Sim('solo', 11), b = new Sim('solo', 11);
    expect(a.state.fuses.length).toBe(3);
    expect(a.state.fuses.map(f => f.place)).toEqual(b.state.fuses.map(f => f.place));
    const seen = new Set<string>();
    for (let seed = 1; seed <= 12; seed++) {
      const s = new Sim('solo', seed);
      seen.add(s.state.fuses.map(f => f.place).sort().join(','));
      for (const f of s.state.fuses) expect(roomAt(map, map.fusePlaces[f.place].x, map.fusePlaces[f.place].z)!.safe).toBe(false);
      expect(new Set(s.state.fuses.map(f => f.place)).size).toBe(3);
    }
    expect(seen.size).toBeGreaterThan(6);
  });
  it('keeps the exit locked until all 3 fuses are found, then reaching it wins', () => {
    const sim = started();
    sim.brain = null as any; sim.state.bobby.human = true;
    const p = sim.state.players[0];
    const exit = map.exitGap;
    put(sim, 0, exit.x, exit.z - 1);
    p.yaw = yawTo(0, 1);
    sim.interact(0);
    expect(sim.state.doors[exit.id]).toBe(false);
    expect(sim.drainEvents().some(e => e.e === 'locked')).toBe(true);
    // standing in the exit area without the fuses does nothing
    put(sim, 0, 36, 67); sim.step(DT);
    expect(sim.state.phase).toBe('play');
    for (const f of sim.state.fuses.slice()) {
      const pl = map.fusePlaces[f.place];
      put(sim, 0, pl.x, pl.z).y = pl.y; sim.step(DT);
    }
    expect(sim.state.fusesGot).toBe(3);
    put(sim, 0, exit.x, exit.z - 1); p.yaw = yawTo(0, 1);
    sim.interact(0);
    expect(sim.state.doors[exit.id]).toBe(true);
    put(sim, 0, 36, 67);
    const evs = run(sim, 0.2);
    expect(sim.state.phase).toBe('won');
    expect(evs.some(e => e.e === 'end' && e.won)).toBe(true);
  });
});

describe('co-op', () => {
  const allFuses = (sim: Sim) => { for (const f of sim.state.fuses) f.taken = true; sim.state.fusesGot = 3; };
  it('needs both players at the exit', () => {
    const sim = started('coop');
    sim.brain = null as any; sim.state.bobby.human = true;
    allFuses(sim);
    put(sim, 0, 36, 67); put(sim, 1, 40, 18);
    sim.step(DT);
    expect(sim.state.phase).toBe('play');
    put(sim, 1, 37, 67);
    sim.step(DT);
    expect(sim.state.phase).toBe('won');
  });
  it('lets a teammate revive a downed player once at a safe room; the team loses when both are down', () => {
    const sim = started('coop');
    sim.brain = null as any; sim.state.bobby.human = true;
    const [a, b] = sim.state.players;
    const down = (p: typeof a) => { while (p.st !== 'down') { p.protect = 0; p.inSafe = -1; p.x = 40; p.z = 18; sim.hit(p, 'bat'); } };
    down(b);
    expect(sim.state.phase).toBe('play');           // one player down is not the end
    const nurse = room("Nurse's Office");
    put(sim, 0, nurse.x0 + 3, nurse.z0 + 5);
    const evs = run(sim, 0.2);
    expect(evs.some(e => e.e === 'revive')).toBe(true);
    expect(b.st).toBe('active'); expect(b.lives).toBe(1);
    down(b);
    run(sim, 0.2, () => put(sim, 0, nurse.x0 + 3, nurse.z0 + 5));
    expect(b.st).toBe('down');                      // only one revive each
    // a downed teammate does not block the escape
    allFuses(sim);
    put(sim, 0, 36, 67); sim.step(DT);
    expect(sim.state.phase).toBe('won');
  });
  it('is lost when both players are down', () => {
    const sim = started('coop');
    for (const p of sim.state.players) while (p.st !== 'down') { p.protect = 0; p.inSafe = -1; p.x = 40; p.z = 18; sim.hit(p, 'bat'); }
    expect(sim.state.phase).toBe('lost');
  });
});

describe("Bobby's AI", () => {
  it('chases a player he sees, and gives up after losing them', () => {
    const sim = started();
    const p = put(sim, 0, 56, 18);
    putBobby(sim, 40, 18, 56, 18);
    let evs = run(sim, 1.6, () => put(sim, 0, 56, 18));
    expect(evs.some(e => e.e === 'spotted')).toBe(true);
    expect(sim.state.bobby.st).toBe('chase');
    // the player vanishes into a safe room far away
    const j = room('Janitor Room');
    evs = run(sim, 45, () => { put(sim, 0, j.x0 + 3, j.z0 + 3); p.safeT = 20; });
    expect(sim.state.bobby.st).not.toBe('chase');
    expect(p.lives).toBe(3);
  });
  it('walks over to investigate a noise', () => {
    const sim = started();
    putBobby(sim, 30, 18, 0, 18);
    put(sim, 0, 80, 60);
    sim.noise(40, 18, 14, 0);
    sim.step(DT);
    expect(sim.state.bobby.st).toBe('investigate');
    run(sim, 6);
    expect(dist(sim.state.bobby.x, sim.state.bobby.z, 40, 18)).toBeLessThan(3.5);
  });
  it('catches a player who stands still in the open', () => {
    const sim = started();
    const p = put(sim, 0, 52, 18);
    putBobby(sim, 40, 18, 52, 18);
    const evs = run(sim, 8, () => { if (p.lives === 3) put(sim, 0, 52, 18); });
    expect(evs.some(e => e.e === 'hit')).toBe(true);
    expect(p.lives).toBe(2);
  });
  it('patrols the school on his own without getting stuck', () => {
    const sim = started();
    put(sim, 0, 5, 40);                             // parked in the janitor safe room
    const rooms = new Set<number>();
    let moved = 0, lx = sim.state.bobby.x, lz = sim.state.bobby.z;
    run(sim, 240, () => {
      const p = sim.state.players[0]; p.safeT = 20; p.x = 5; p.z = 40;
      const b = sim.state.bobby; rooms.add(roomAt(map, b.x, b.z)?.id ?? -1);
      moved += dist(b.x, b.z, lx, lz); lx = b.x; lz = b.z;
    });
    expect(rooms.size).toBeGreaterThan(5);
    expect(moved).toBeGreaterThan(200);
  });
});

describe('smashing', () => {
  it('lets Bobby smash a flimsy spot he did not see used: slow, loud, and nobody loses a life', () => {
    const sim = started('versus', 3, { humanBobby: true });
    const p = put(sim, 0, hallLocker.ax, hallLocker.az);
    const b = putBobby(sim, hallLocker.ax + 5, 18, hallLocker.ax + 20, 18);
    sim.enterSpot(p, hallLocker.id);
    expect(sim.state.spots[hallLocker.id].seen).toBe(false);
    b.x = hallLocker.ax; b.z = hallLocker.az;
    sim.bobbyAct('use');
    let evs = run(sim, C.SMASH_WINDUP - 0.3);
    expect(evs.some(e => e.e === 'smashWarn')).toBe(true);       // everyone is warned first
    expect(p.st).toBe('hiding');                                   // still time to get out
    evs = run(sim, 0.6);
    expect(evs.some(e => e.e === 'smashed' && e.p === 0)).toBe(true);
    expect(p.st).toBe('active');                                   // thrown out into the open
    expect(p.lives).toBe(3);                                       // but not hurt
    expect(sim.state.spots[hallLocker.id].broken).toBe(true);
    sim.enterSpot(p, hallLocker.id);
    expect(p.st).toBe('active');                                   // a smashed spot cannot be used again
    // and he cannot smash again straight away
    const other = map.spots.find(s => s.kind === 'closet')!;
    b.x = other.ax; b.z = other.az; b.y = other.y;
    run(sim, 2);
    sim.bobbyAct('use');
    expect(run(sim, 0.2).some(e => e.e === 'smashWarn')).toBe(false);
  });
  it('spares a player who gets out during the wind-up', () => {
    const sim = started('versus', 3, { humanBobby: true });
    const p = put(sim, 0, hallLocker.ax, hallLocker.az);
    const b = putBobby(sim, hallLocker.ax + 5, 18, hallLocker.ax + 20, 18);
    sim.enterSpot(p, hallLocker.id);
    b.x = hallLocker.ax; b.z = hallLocker.az;
    sim.bobbyAct('use');
    run(sim, 1);
    sim.interact(0);                                               // leave
    expect(p.st).toBe('active');
    const evs = run(sim, 2);
    expect(evs.some(e => e.e === 'smashed' && e.p === -1)).toBe(true);
    expect(p.lives).toBe(3);
  });
  it('never smashes vents, holes, rubble, ceilings or furnaces', () => {
    for (const s of map.spots) expect(s.sturdy).toBe(['vent', 'hole', 'rubble', 'ceiling', 'furnace'].includes(s.kind));
    const sim = started();
    const st = sim.state.spots[vent.id];
    sim.startAct('smash', vent.id);
    run(sim, 5);
    expect(st.broken).toBe(false);
  });
  it('lets CPU Bobby break through a closed door in a chase, and it stays open', () => {
    const sim = started();
    const g = map.gaps.find(q => q.door && q.line === 'z' && q.z === 16 && Math.abs(q.x - 28.5) < 0.1)!;   // classroom 101
    expect(sim.state.doors[g.id]).toBe(false);
    put(sim, 0, 28.5, 12);
    putBobby(sim, 28.5, 18.6, 28.5, 12);
    sim.brain!.alertTo(0);
    const evs = run(sim, 4, () => { if (sim.state.players[0].lives === 3) put(sim, 0, 28.5, 12); });
    expect(evs.some(e => e.e === 'doorBreak' && e.id === g.id)).toBe(true);
    expect(sim.state.doorsBroken[g.id]).toBe(true);
    sim.setDoor(g.id, false, 0);
    expect(sim.state.doors[g.id]).toBe(true);
  });
});

describe('items', () => {
  const give = (sim: Sim, kind: any) => { sim.state.players[0].inv[kind as 'soda'] = 1; };
  it('scatters items and lets a player carry at most 2 of each', () => {
    const sim = started();
    expect(sim.state.items.length).toBe(C.ITEMS);
    expect(sim.state.items.filter(i => i.kind === 'bandage').length).toBe(1);
    const p = sim.state.players[0];
    const sodas = sim.state.items.filter(i => i.kind === 'soda');
    for (const it of sodas) { const pl = map.itemPlaces[it.place]; put(sim, 0, pl.x, pl.z).y = pl.y; sim.step(DT); }
    expect(p.inv.soda).toBe(C.MAX_CARRY);
    expect(sodas.filter(i => i.taken).length).toBe(C.MAX_CARRY);
  });
  it('soda gives a burst of energy', () => {
    const sim = started(); give(sim, 'soda');
    sim.useItem(0, 'soda');
    expect(sim.state.players[0].boost).toBe(C.BOOST);
    expect(sim.state.players[0].inv.soda).toBe(0);
    sim.useItem(0, 'soda');                                        // nothing left to use
    expect(sim.drainEvents().filter(e => e.e === 'use').length).toBe(1);
  });
  it('bandage restores one life, never above 3', () => {
    const sim = started(); give(sim, 'bandage');
    const p = sim.state.players[0];
    sim.useItem(0, 'bandage');
    expect(p.inv.bandage).toBe(1);                                 // not wasted at full health
    p.lives = 1; sim.useItem(0, 'bandage');
    expect(p.lives).toBe(2); expect(p.inv.bandage).toBe(0);
  });
  it('camera flash stuns Bobby only when he is close and looking your way', () => {
    const sim = started();
    const p = put(sim, 0, 46, 18);
    putBobby(sim, 40, 18, 20, 18);                                 // looking away
    give(sim, 'flash'); sim.useItem(0, 'flash');
    expect(sim.state.bobby.stun).toBe(0);
    putBobby(sim, 40, 18, 46, 18);
    give(sim, 'flash'); sim.useItem(0, 'flash');
    expect(sim.state.bobby.stun).toBe(C.FLASH_STUN);
    sim.state.bobby.stun = 0;
    put(sim, 0, 40 + C.FLASH_RANGE + 3, 18);                       // too far
    give(sim, 'flash'); sim.useItem(0, 'flash');
    expect(sim.state.bobby.stun).toBe(0);
    expect(p.lives).toBe(3);
  });
  it('alarm clock draws Bobby away, and he stamps on it', () => {
    const sim = started();
    const p = put(sim, 0, 60, 18); p.yaw = yawTo(-1, 0);           // facing west along the hall
    putBobby(sim, 44, 18, 20, 18);                                 // back turned, 16 m off
    p.crouch = true;
    give(sim, 'decoy'); sim.useItem(0, 'decoy');
    expect(sim.state.decoys.length).toBe(1);
    const d = { ...sim.state.decoys[0] };
    expect(dist(d.x, d.z, 60, 18)).toBeGreaterThan(3);
    put(sim, 0, 5, 40);                                            // the player slips away into the janitor safe room
    const evs = run(sim, 12, () => { p.x = 5; p.z = 40; p.safeT = 20; });
    expect(evs.some(e => e.e === 'ring')).toBe(true);
    expect(evs.some(e => e.e === 'decoyEnd' && e.smashed)).toBe(true);
    expect(sim.state.decoys.length).toBe(0);
  });
});

describe('story notes', () => {
  it('has 6 notes, found by walking over them, and reports how many were found at the end', () => {
    const sim = started();
    sim.brain = null as any; sim.state.bobby.human = true;
    expect(sim.state.notes.length).toBe(C.NOTES);
    const evs: Ev[] = [];
    for (let n = 0; n < 4; n++) { const pl = map.notePlaces[n]; put(sim, 0, pl.x, pl.z).y = pl.y; sim.step(DT); evs.push(...sim.drainEvents()); }
    expect(evs.filter(e => e.e === 'note').length).toBe(4);
    for (const f of sim.state.fuses) f.taken = true; sim.state.fusesGot = 3;
    put(sim, 0, 36, 67);
    const end = run(sim, 0.2).find(e => e.e === 'end') as any;
    expect(end.won).toBe(true); expect(end.notes).toBe(4);
  });
});

describe('three players', () => {
  it('supports 3 runners in co-op: everyone standing must reach the exit', () => {
    const sim = started('coop', 5, { players: 3 });
    sim.brain = null as any; sim.state.bobby.human = true;
    expect(sim.state.players.length).toBe(3);
    for (const f of sim.state.fuses) f.taken = true; sim.state.fusesGot = 3;
    put(sim, 0, 35, 67); put(sim, 1, 36, 67); put(sim, 2, 40, 18);
    sim.step(DT);
    expect(sim.state.phase).toBe('play');
    put(sim, 2, 37, 67); sim.step(DT);
    expect(sim.state.phase).toBe('won');
  });
  it('supports 2 runners against a human Bobby, with the same team rules', () => {
    const sim = started('versus', 5, { players: 2, humanBobby: true });
    const [a, b] = sim.state.players;
    while (b.st !== 'down') { b.protect = 0; b.inSafe = -1; b.x = 40; b.z = 18; sim.hit(b, 'bat'); }
    expect(sim.state.phase).toBe('play');
    while (a.st !== 'down') { a.protect = 0; a.inSafe = -1; a.x = 40; a.z = 18; sim.hit(a, 'bat'); }
    expect(sim.state.phase).toBe('lost');
  });
});

describe("versus: Bobby's powers", () => {
  const charged = () => { const sim = started('versus', 9, { humanBobby: true }); sim.state.bobby.charge = C.POWER_COST; return sim; };
  it('lays patches only in versus, and Bobby collects them by walking over them', () => {
    expect(new Sim('solo', 1).state.patches.length).toBe(0);
    const sim = started('versus', 9, { humanBobby: true });
    expect(sim.state.patches.length).toBe(C.PATCHES);
    const b = sim.state.bobby, pl = map.itemPlaces[sim.state.patches[0]];
    sim.setBobbyPose({ x: pl.x, z: pl.z, yaw: 0, pitch: 0, tp: b.tp });
    const evs = run(sim, 0.2);
    expect(evs.some(e => e.e === 'patch')).toBe(true);
    expect(b.charge).toBe(1);
    expect(sim.state.patches.length).toBe(C.PATCHES);          // a new one appears somewhere else
  });
  it('needs enough patches before a power works', () => {
    const sim = started('versus', 9, { humanBobby: true });
    sim.state.bobby.charge = C.POWER_COST - 1;
    expect(sim.bobbyPower('warp')).toBe(false);
    expect(sim.bobbyPower('haunt')).toBe(false);
    expect(new Sim('solo', 1).bobbyPower('haunt')).toBe(false);  // never for the computer's Bobby
  });
  it('warp puts Bobby near a hider, never in a safe room, and dazes him briefly', () => {
    for (let seed = 1; seed <= 8; seed++) {
      const sim = started('versus', seed, { humanBobby: true });
      const p = put(sim, 0, 60, 18), b = sim.state.bobby;
      b.charge = C.POWER_COST;
      const tp = b.tp;
      expect(sim.bobbyPower('warp')).toBe(true);
      const d = dist(b.x, b.z, p.x, p.z);
      expect(d).toBeGreaterThanOrEqual(C.WARP_NEAR - 0.01); expect(d).toBeLessThanOrEqual(C.WARP_FAR + 0.01);
      expect(roomAt(map, b.x, b.z)!.safe).toBe(false);
      expect(sim.navB.isWalkable(b.x, b.z)).toBe(true);
      expect(b.tp).toBe(tp + 1); expect(b.charge).toBe(0);
      expect(b.stun).toBeGreaterThanOrEqual(C.WARP_DAZE);
      expect(p.lives).toBe(3);
    }
  });
  it('will not warp to a hider who is in a safe room', () => {
    const sim = charged();
    const nurse = room("Nurse's Office");
    put(sim, 0, nurse.x0 + 4, nurse.z0 + 4); sim.step(DT);
    expect(sim.bobbyPower('warp')).toBe(false);
    expect(sim.state.bobby.charge).toBe(C.POWER_COST);
  });
  it('haunt marks the hiders on his map for 20 seconds and costs no lives', () => {
    const sim = charged();
    expect(sim.bobbyPower('haunt')).toBe(true);
    expect(sim.drainEvents().some(e => e.e === 'haunt')).toBe(true);
    expect(sim.state.reveal).toBe(C.REVEAL); expect(C.REVEAL).toBe(20);
    run(sim, 19); expect(sim.state.reveal).toBeGreaterThan(0);
    run(sim, 1.5); expect(sim.state.reveal).toBe(0);
    expect(sim.state.players[0].lives).toBe(3);
  });
});

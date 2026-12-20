// The school, as data. Pure: no graphics, no browser APIs.
// Everything else (rendering, collision, pathfinding, rules) is derived from this.
import { Rect, Rng, inRect, rectsOverlap, yawTo } from './geom';

export type RoomKind =
  | 'hall' | 'class' | 'gym' | 'cafeteria' | 'kitchen' | 'library' | 'bath' | 'lab' | 'computer' | 'music'
  | 'art' | 'principal' | 'lobby' | 'nurse' | 'staff' | 'janitor' | 'stair' | 'tunnel' | 'storage' | 'boiler' | 'exit';

export interface Room extends Rect {
  id: number; name: string; kind: RoomKind;
  y: number;            // floor height
  ceil: number;         // ceiling height (absolute)
  ramp?: { axis: 'x' | 'z'; a: number; b: number; ya: number; yb: number };
  lit: 0 | 1 | 2;       // power stage that turns the lights on (0 = stays dark)
  safe: boolean;
}

/** An opening in a wall. `line` says which coordinate is constant along the wall. */
export interface Gap {
  id: number; line: 'x' | 'z'; x: number; z: number; w: number;
  door: boolean;        // has a door panel (false = open archway)
  exit: boolean;        // the way out; locked until all fuses are found
  safeRoom: number;     // room id if this is a safe-room door, else -1
  y: number;
}

export interface Wall extends Rect { y0: number; y1: number }

export type PropKind =
  | 'desk' | 'chair' | 'teacherDesk' | 'closet' | 'cabinet' | 'lockers' | 'shelf' | 'table' | 'bench' | 'labBench'
  | 'bleacher' | 'tank' | 'crate' | 'partition' | 'toilet' | 'sink' | 'counter' | 'bed' | 'piano' | 'pcDesk'
  | 'rubble' | 'vent' | 'hole' | 'couch' | 'hoop' | 'board' | 'cart' | 'ladder' | 'bin' | 'curtain' | 'vending';

export interface Prop extends Rect {
  kind: PropKind; x: number; z: number; y: number; rot: number; // rot = quarter turns; front faces +z at rot 0
  w: number; d: number; h: number;
  solid: boolean;       // blocks movement
  tall: boolean;        // blocks sight
  tilt: boolean;        // knocked over (visual)
  room: number;
  n: number;            // variant / count (e.g. hideable locker index)
}

export type SpotKind = 'locker' | 'closet' | 'cabinet' | 'desk' | 'stall' | 'vent' | 'hole' | 'rubble'
  | 'ceiling' | 'bin' | 'piano' | 'curtain' | 'furnace' | 'vending';
/** Spots Bobby cannot smash open: they are part of the building. */
export const STURDY: SpotKind[] = ['vent', 'hole', 'rubble', 'ceiling', 'furnace'];

export interface HideSpot {
  id: number; kind: SpotKind; room: number;
  x: number; z: number; y: number;   // where the hidden player is
  ax: number; az: number;            // where you stand to get in (and where Bobby stands to open it)
  yaw: number;                       // peek direction (from the spot towards the access point)
  camH: number;                      // eye height while hidden
  pitch: number;                     // resting look angle while hidden (negative looks down)
  sturdy: boolean;                   // cannot be smashed
  peek: number;                      // how far towards the access point the eye sits (so you look out through the front)
}

export interface Fixture { x: number; z: number; y: number; room: number; stage: number; color: number }

export interface SchoolMap {
  rooms: Room[]; gaps: Gap[]; walls: Wall[]; props: Prop[]; spots: HideSpot[];
  fixtures: Fixture[]; fusePlaces: { x: number; z: number; y: number; room: number }[];
  itemPlaces: { x: number; z: number; y: number; room: number }[];
  notePlaces: { x: number; z: number; y: number; room: number }[];
  playerStarts: { x: number; z: number; yaw: number }[];
  bobbyStarts: { x: number; z: number }[];
  safeRooms: Room[]; exitRoom: Room; exitGap: Gap;
  bounds: Rect;
}

const PEEK: Record<SpotKind, number> = { locker: 0.32, closet: 0.42, cabinet: 0.37, desk: 0, stall: 0, vent: 0.12, hole: 0.12, rubble: 0.95, ceiling: 0, bin: 0.5, piano: 0.42, curtain: 0.26, furnace: 1.28, vending: 0.47 };
export const WALL_T = 0.3;
export const DOOR_H = 2.1;
export const ARCH_H = 2.6;
export const CEIL = 3.2;
export const BASE_Y = -3.5;
export const BASE_CEIL = -0.6;

// kind: [width, depth, height, solid, tall]
const SIZE: Record<PropKind, [number, number, number, boolean, boolean]> = {
  desk: [1.0, 0.6, 0.75, true, false], chair: [0.45, 0.45, 0.9, false, false],
  teacherDesk: [1.8, 0.9, 0.8, true, false], closet: [1.3, 0.7, 2.1, true, true],
  cabinet: [1.2, 0.6, 0.95, true, false], lockers: [3.0, 0.5, 1.95, true, true],
  shelf: [4.0, 0.5, 2.2, true, true], table: [2.4, 0.9, 0.75, true, false],
  bench: [2.0, 0.4, 0.45, false, false], labBench: [3.2, 1.0, 0.92, true, false],
  bleacher: [9.0, 2.4, 1.6, true, false], tank: [2.4, 2.4, 2.9, true, true],
  crate: [1.1, 1.1, 1.1, true, false], partition: [0.08, 1.8, 2.0, true, true],
  toilet: [0.5, 0.7, 0.45, false, false], sink: [0.6, 0.45, 0.9, false, false],
  counter: [3.0, 0.7, 0.95, true, false], bed: [1.0, 2.0, 0.6, true, false],
  piano: [1.6, 0.7, 1.3, true, false], pcDesk: [1.2, 0.7, 0.75, true, false],
  rubble: [2.2, 1.8, 1.2, true, false], vent: [0.9, 0.12, 0.6, false, false],
  hole: [1.2, 0.12, 1.1, false, false], couch: [2.0, 0.9, 0.8, true, false],
  hoop: [1.8, 0.6, 3.0, false, false], board: [3.6, 0.1, 1.2, false, false],
  cart: [1.2, 0.8, 1.0, true, false], ladder: [0.6, 0.3, 3.1, false, false], bin: [1.3, 0.9, 1.15, true, false],
  curtain: [3.2, 0.35, 2.8, false, true], vending: [1.0, 0.8, 1.95, true, true],
};

export function floorY(map: SchoolMap, x: number, z: number): number {
  const r = roomAt(map, x, z);
  return r ? roomFloorY(r, x, z) : 0;
}
export function roomFloorY(r: Room, x: number, z: number): number {
  if (!r.ramp) return r.y;
  const c = r.ramp.axis === 'x' ? x : z;
  const t = Math.min(1, Math.max(0, (c - r.ramp.a) / (r.ramp.b - r.ramp.a)));
  return r.ramp.ya + (r.ramp.yb - r.ramp.ya) * t;
}
export function roomAt(map: SchoolMap, x: number, z: number): Room | null {
  const rs = map.rooms;
  for (let i = 0; i < rs.length; i++) if (inRect(rs[i], x, z)) return rs[i];
  return null;
}
export function gapRect(g: Gap, pad = 0): Rect {
  const h = g.w / 2, t = WALL_T / 2 + pad;
  return g.line === 'z'
    ? { x0: g.x - h, x1: g.x + h, z0: g.z - t, z1: g.z + t }
    : { x0: g.x - t, x1: g.x + t, z0: g.z - h, z1: g.z + h };
}

let cached: SchoolMap | null = null;
export function getMap(): SchoolMap { return cached ?? (cached = buildMap()); }

export function buildMap(): SchoolMap {
  const rooms: Room[] = [];
  const gaps: Gap[] = [];
  const room = (name: string, kind: RoomKind, x0: number, z0: number, x1: number, z1: number, lit: 0 | 1 | 2, o: Partial<Room> = {}) => {
    const base = kind === 'tunnel' || kind === 'storage' || kind === 'boiler';
    const r: Room = {
      id: rooms.length, name, kind, x0, z0, x1, z1, lit, safe: false,
      y: base ? BASE_Y : 0, ceil: base ? BASE_CEIL : CEIL, ...o,
    };
    rooms.push(r); return r;
  };
  const gap = (line: 'x' | 'z', x: number, z: number, w: number, door = true, o: Partial<Gap> = {}) => {
    const g: Gap = { id: gaps.length, line, x, z, w, door, exit: false, safeRoom: -1, y: 0, ...o };
    gaps.push(g); return g;
  };

  // ---------- ground floor ----------
  const gym = room('Gym', 'gym', 0, 0, 22, 16, 2);
  const stairB = room('West Stairwell', 'stair', 22, 0, 26, 16, 0, { ramp: { axis: 'z', a: 4, b: 14, ya: BASE_Y, yb: 0 } });
  const c101 = room('Classroom 101', 'class', 26, 2, 37, 16, 2);
  const c102 = room('Classroom 102', 'class', 37, 2, 48, 16, 2);
  const c103 = room('Classroom 103', 'class', 48, 2, 59, 16, 0);
  const cafe = room('Cafeteria', 'cafeteria', 59, 0, 84, 16, 2);
  const kitchen = room('Kitchen', 'kitchen', 84, 0, 96, 16, 0);
  const hallN = room('North Hall', 'hall', 0, 16, 96, 20, 1);
  const boys = room('Boys Bathroom', 'bath', 0, 20, 14, 27, 0);
  const girls = room('Girls Bathroom', 'bath', 0, 27, 14, 34, 0);
  const janitor = room('Janitor Room', 'janitor', 0, 34, 14, 44, 0, { safe: true });
  const hallW = room('West Hall', 'hall', 14, 20, 18, 44, 1);
  const library = room('Library', 'library', 18, 20, 48, 44, 2);
  const complab = room('Computer Lab', 'computer', 48, 20, 74, 32, 2);
  const music = room('Music Room', 'music', 48, 32, 74, 44, 0);
  const hallE = room('East Hall', 'hall', 74, 20, 78, 44, 1);
  const nurse = room("Nurse's Office", 'nurse', 78, 20, 96, 28, 0, { safe: true });
  const lab = room('Science Lab', 'lab', 78, 28, 96, 44, 2);
  const hallS = room('South Hall', 'hall', 0, 44, 96, 48, 1);
  const c104 = room('Classroom 104', 'class', 0, 48, 13, 64, 0);
  const c105 = room('Classroom 105', 'class', 13, 48, 26, 64, 2);
  const lobby = room('Lobby', 'lobby', 26, 48, 46, 64, 1);
  const principal = room("Principal's Office", 'principal', 46, 48, 58, 64, 2);
  const staff = room('Staff Room', 'staff', 58, 48, 70, 64, 0, { safe: true });
  const art = room('Art Room', 'art', 70, 48, 96, 64, 2);
  const exitRoom = room('Outside', 'exit', 32, 64, 40, 71, 0);
  const stairA = room('East Stairwell', 'stair', 96, 44, 108, 48, 0, { ramp: { axis: 'x', a: 98, b: 108, ya: 0, yb: BASE_Y } });
  // ---------- basement (set outside the ground-floor footprint so no two floors overlap) ----------
  const tunW = room('West Tunnel', 'tunnel', 22, -6, 26, 0, 0);
  const storage = room('Storage', 'storage', 4, -22, 40, -6, 0);
  const boiler = room('Boiler Room', 'boiler', 40, -22, 82, -6, 0);
  const tunE = room('East Tunnel', 'tunnel', 82, -12, 108, -8, 0);
  const service = room('Service Corridor', 'tunnel', 108, -12, 112, 48, 0);

  // ---------- doors and openings ----------
  gap('z', 11, 16, 3.2, false);                    // gym
  gap('z', 24, 16, 1.5);                           // west stairwell
  gap('z', 28.5, 16, 1.4); gap('z', 39.5, 16, 1.4); gap('z', 50.5, 16, 1.4); // classrooms 101-103
  gap('x', 37, 10, 1.4); gap('x', 48, 10, 1.4);    // between classrooms
  gap('z', 64, 16, 3.2, false); gap('z', 79, 16, 3.2, false); // cafeteria
  gap('x', 84, 6, 1.4); gap('z', 90, 16, 1.4);     // kitchen
  gap('x', 14, 23.5, 1.4); gap('x', 14, 30.5, 1.4); // bathrooms
  gap('x', 14, 39, 1.4, true, { safeRoom: janitor.id }); gap('z', 7, 44, 1.4, true, { safeRoom: janitor.id });
  gap('z', 16, 20, 3.7, false); gap('z', 16, 44, 3.7, false); // west hall ends
  gap('z', 33, 20, 3.2, false); gap('z', 40, 44, 1.4); gap('x', 18, 32, 1.4); // library
  gap('z', 54, 20, 1.4); gap('x', 74, 26, 1.4);    // computer lab
  gap('z', 68, 44, 1.4); gap('x', 74, 38, 1.4);    // music
  gap('z', 76, 20, 3.7, false); gap('z', 76, 44, 3.7, false); // east hall ends
  gap('x', 78, 24, 1.4, true, { safeRoom: nurse.id }); gap('z', 88, 20, 1.4, true, { safeRoom: nurse.id });
  gap('x', 78, 36, 1.4); gap('z', 90, 44, 1.4);    // science lab
  gap('z', 10, 48, 1.4); gap('z', 16, 48, 1.4); gap('x', 13, 58, 1.4); // classrooms 104-105
  gap('z', 36, 48, 6, false);                      // lobby
  const exitGap = gap('z', 36, 64, 2.4, true, { exit: true });
  gap('z', 49, 48, 1.4); gap('x', 58, 58, 1.4, true, { safeRoom: staff.id }); // principal, staff inner door
  gap('z', 62, 48, 1.4, true, { safeRoom: staff.id });
  gap('z', 74, 48, 1.4); gap('z', 92, 48, 1.4);    // art room
  gap('x', 96, 46, 1.6);                           // east stairwell
  gap('z', 24, 0, 3.4, false, { y: BASE_Y });      // stair B -> west tunnel
  gap('z', 24, -6, 3.4, false, { y: BASE_Y });     // west tunnel -> storage
  gap('x', 40, -14, 1.6, true, { y: BASE_Y });     // storage -> boiler
  gap('x', 82, -10, 1.6, true, { y: BASE_Y });     // boiler -> east tunnel
  gap('x', 108, -10, 3.4, false, { y: BASE_Y });   // east tunnel -> service corridor
  gap('x', 108, 46, 3.4, false, { y: BASE_Y });    // service corridor -> stair A

  // ---------- walls ----------
  const walls = buildWalls(rooms, gaps);

  // ---------- furniture and hiding spots ----------
  const rng = new Rng(1337);
  const props: Prop[] = [];
  const spots: HideSpot[] = [];
  const keepClear: Rect[] = gaps.map(g => g.line === 'z'
    ? { x0: g.x - g.w / 2 - 0.3, x1: g.x + g.w / 2 + 0.3, z0: g.z - 1.7, z1: g.z + 1.7 }
    : { x0: g.x - 1.7, x1: g.x + 1.7, z0: g.z - g.w / 2 - 0.3, z1: g.z + g.w / 2 + 0.3 });

  const put = (r: Room, kind: PropKind, x: number, z: number, rot = 0, o: Partial<Prop> = {}): Prop | null => {
    const [w0, d0, h, solid, tall] = SIZE[kind];
    const w = o.w ?? w0, d = o.d ?? d0;
    const fw = rot % 2 ? d : w, fd = rot % 2 ? w : d;
    const p: Prop = {
      kind, x, z, y: roomFloorY(r, x, z), rot, w, d, h: o.h ?? h, solid, tall, tilt: false, room: r.id, n: 0,
      ...o, x0: x - fw / 2, x1: x + fw / 2, z0: z - fd / 2, z1: z + fd / 2,
    };
    const flat = kind === 'vent' || kind === 'hole' || kind === 'board' || kind === 'hoop' || kind === 'ladder' || kind === 'curtain';
    if (!flat) {
      if (p.x0 < r.x0 + 0.1 || p.x1 > r.x1 - 0.1 || p.z0 < r.z0 + 0.1 || p.z1 > r.z1 - 0.1) return null;
      for (const k of keepClear) if (rectsOverlap(p, k)) return null;
      if (kind !== 'chair') for (const q of props) if (q.room === r.id && q.kind !== 'chair' && rectsOverlap(p, q, 0.35)) return null;
    } else {
      for (const k of keepClear) if (rectsOverlap(p, k)) return null;
      for (const q of props) if (q.room === r.id && rectsOverlap(p, q, 0.2)) return null;
    }
    props.push(p); return p;
  };
  /** Place against a wall. side: 0 north (z0), 1 east (x1), 2 south (z1), 3 west (x0). t = position along the wall. */
  const onWall = (r: Room, kind: PropKind, side: number, t: number, o: Partial<Prop> = {}) => {
    const d = (o.d ?? SIZE[kind][1]) / 2 + WALL_T / 2 + 0.02;
    if (side === 0) return put(r, kind, t, r.z0 + d, 0, o);
    if (side === 2) return put(r, kind, t, r.z1 - d, 2, o);
    if (side === 3) return put(r, kind, r.x0 + d, t, 1, o);
    return put(r, kind, r.x1 - d, t, 3, o);
  };
  const front = (p: Prop, m: number) => {
    const s = [[0, 1], [1, 0], [0, -1], [-1, 0]][p.rot];
    const half = (p.rot % 2 ? p.x1 - p.x0 : p.z1 - p.z0) / 2;
    return { x: p.x + s[0] * (half + m), z: p.z + s[1] * (half + m) };
  };
  const spot = (kind: SpotKind, r: Room, x: number, z: number, ax: number, az: number, camH: number) => {
    spots.push({ id: spots.length, kind, room: r.id, x, z, y: roomFloorY(r, x, z), ax, az, yaw: yawTo(ax - x, az - z), camH, pitch: kind === 'ceiling' ? -0.8 : 0, sturdy: STURDY.includes(kind), peek: PEEK[kind] });
  };
  const spotAt = (kind: SpotKind, r: Room, p: Prop | null, camH: number, lateral = 0) => {
    if (!p) return;
    const a = front(p, 0.75);
    // lateral is measured along the prop's own left-right axis, so it has to turn with the prop
    const ax = [[1, 0], [0, -1], [-1, 0], [0, 1]][p.rot];
    const lx = ax[0] * lateral, lz = ax[1] * lateral;
    spot(kind, r, p.x + lx, p.z + lz, a.x + lx, a.z + lz, camH);
  };

  const classroom = (r: Room, closet: boolean) => {
    onWall(r, 'board', 3, (r.z0 + r.z1) / 2);
    spotAt('desk', r, put(r, 'teacherDesk', r.x0 + 2.2, (r.z0 + r.z1) / 2, 1), 0.45);
    for (let x = r.x0 + 4.6; x < r.x1 - 1.2; x += 2.1)
      for (let z = r.z0 + 2; z < r.z1 - 1.6; z += 2.3) {
        if (rng.chance(0.14)) continue;
        const tilt = rng.chance(0.2);
        const p = put(r, 'desk', x + rng.range(-0.15, 0.15), z + rng.range(-0.15, 0.15), 3, { tilt });
        if (p && !tilt && rng.chance(0.7)) put(r, 'chair', p.x + 0.65, p.z, 3, { tilt: rng.chance(0.25) });
      }
    if (closet) spotAt('closet', r, onWall(r, 'closet', 1, r.z0 + 2.2), 1.5);
    onWall(r, 'cabinet', 0, r.x1 - 3.5);
  };
  classroom(c101, true); classroom(c102, false); classroom(c103, true); classroom(c104, true); classroom(c105, false);
  spotAt('rubble', c102, put(c102, 'rubble', c102.x1 - 1.6, c102.z0 + 1.4, 3), 0.6);

  const hall = (r: Room) => {
    const alongX = r.x1 - r.x0 > r.z1 - r.z0;
    const a0 = alongX ? r.x0 : r.z0, a1 = alongX ? r.x1 : r.z1;
    let n = 0;
    for (let t = a0 + 3.5; t < a1 - 3; t += 6.5) {
      for (const side of alongX ? [0, 2] : [3, 1]) {
        if (rng.chance(0.3)) continue;
        const hideIdx = n++ % 2 === 0 ? rng.int(6) : -1;
        const p = onWall(r, 'lockers', side, t + rng.range(-0.5, 0.5), { n: hideIdx });
        if (p && hideIdx >= 0) spotAt('locker', r, p, 1.55, (hideIdx - 2.5) * 0.5);
        else if (!p && rng.chance(0.5)) {
          const v = onWall(r, 'vent', side, t);
          if (v) spotAt('vent', r, v, 0.35);
        }
      }
    }
  };
  hall(hallN); hall(hallS); hall(hallW); hall(hallE);

  const bathroom = (r: Room) => {
    const z = r.z0 + WALL_T / 2 + 0.9;
    for (let i = 0; i <= 4; i++) put(r, 'partition', r.x0 + 1.2 + i * 1.5, z, 0);
    for (let i = 0; i < 4; i++) {
      const x = r.x0 + 1.95 + i * 1.5;
      put(r, 'toilet', x, r.z0 + 0.65, 0);
      if (i % 2 === 0) spot('stall', r, x, z, x, r.z0 + 2.9, 1.2);
    }
    for (let i = 0; i < 3; i++) onWall(r, 'sink', 2, r.x0 + 3 + i * 1.6);
    const v = onWall(r, 'vent', 3, r.z1 - 1.5); if (v) spotAt('vent', r, v, 0.35);
  };
  bathroom(boys); bathroom(girls);

  // library
  for (let z = library.z0 + 4; z < library.z1 - 3; z += 3.6)
    for (let x = library.x0 + 4; x < library.x1 - 10; x += 5.4) {
      if (rng.chance(0.12)) continue;
      put(library, 'shelf', x, z, 0, { tilt: rng.chance(0.12) });
    }
  for (let i = 0; i < 3; i++) {
    const t = put(library, 'table', library.x1 - 4.5, library.z0 + 5 + i * 6, 1, { tilt: i === 1 });
    if (t && i !== 1) spotAt('desk', library, t, 0.4);
  }
  { const h = onWall(library, 'hole', 2, library.x0 + 9); if (h) spotAt('hole', library, h, 0.8); }
  spotAt('rubble', library, put(library, 'rubble', library.x0 + 1.8, library.z0 + 1.6, 1), 0.6);

  // cafeteria
  for (let x = cafe.x0 + 4; x < cafe.x1 - 3; x += 4.4)
    for (let z = cafe.z0 + 3; z < cafe.z1 - 3.5; z += 3.4) {
      const tilt = rng.chance(0.18);
      const t = put(cafe, 'table', x, z, 0, { tilt });
      if (!t) continue;
      if (!tilt) { put(cafe, 'bench', x, z - 0.8, 0); put(cafe, 'bench', x, z + 0.8, 0); }
      if (!tilt && rng.chance(0.25)) spotAt('desk', cafe, t, 0.4);
    }
  { const h = onWall(cafe, 'hole', 0, cafe.x0 + 12); if (h) spotAt('hole', cafe, h, 0.8); }
  onWall(cafe, 'counter', 1, 12);

  // kitchen
  for (let i = 0; i < 3; i++) onWall(kitchen, 'counter', 1, 2.5 + i * 3.4);
  put(kitchen, 'counter', 89, 8, 0);
  spotAt('cabinet', kitchen, onWall(kitchen, 'cabinet', 0, 87), 0.5);
  spotAt('cabinet', kitchen, onWall(kitchen, 'cabinet', 0, 91), 0.5);
  spotAt('closet', kitchen, onWall(kitchen, 'closet', 3, 12.5), 1.5);

  // gym
  for (let i = 0; i < 2; i++) {
    const b = onWall(gym, 'bleacher', 0, 5.5 + i * 10.5);
    if (b) spotAt('desk', gym, b, 0.5, i ? 2 : -2);
  }
  onWall(gym, 'hoop', 3, 8); onWall(gym, 'hoop', 1, 8);
  put(gym, 'cart', 3, 13, 0); put(gym, 'crate', 18.5, 13.5, 0); put(gym, 'crate', 19.8, 12.9, 0, { tilt: true });
  spotAt('closet', gym, onWall(gym, 'closet', 2, 19.5), 1.5);
  { const v = onWall(gym, 'vent', 3, 13.5); if (v) spotAt('vent', gym, v, 0.35); }

  // science lab
  for (let i = 0; i < 2; i++) for (let j = 0; j < 3; j++)
    put(lab, 'labBench', lab.x0 + 5.5 + i * 7, lab.z0 + 3.5 + j * 4.2, 0, { tilt: false });
  spotAt('cabinet', lab, onWall(lab, 'cabinet', 1, lab.z0 + 3), 0.5);
  spotAt('cabinet', lab, onWall(lab, 'cabinet', 1, lab.z0 + 9), 0.5);
  spotAt('closet', lab, onWall(lab, 'closet', 0, lab.x1 - 4), 1.5);
  onWall(lab, 'shelf', 2, lab.x0 + 5);

  // computer lab
  for (let z = complab.z0 + 3; z < complab.z1 - 2; z += 3)
    for (let x = complab.x0 + 3; x < complab.x1 - 3; x += 2.4) {
      if (rng.chance(0.15)) continue;
      const p = put(complab, 'pcDesk', x, z, 0, { tilt: rng.chance(0.1) });
      if (p && rng.chance(0.6)) put(complab, 'chair', x, z + 0.7, 0);
    }
  spotAt('closet', complab, onWall(complab, 'closet', 2, complab.x0 + 3), 1.5);
  { const v = onWall(complab, 'vent', 2, complab.x0 + 14); if (v) spotAt('vent', complab, v, 0.35); }

  // music room
  put(music, 'piano', music.x0 + 5, music.z0 + 3, 0);
  for (let i = 0; i < 12; i++) put(music, 'chair', music.x0 + 9 + (i % 6) * 1.5, music.z0 + 5 + Math.floor(i / 6) * 1.6, 2, { tilt: rng.chance(0.4) });
  spotAt('rubble', music, put(music, 'rubble', music.x1 - 2, music.z0 + 1.7, 3), 0.6);
  spotAt('closet', music, onWall(music, 'closet', 3, music.z0 + 8), 1.5);
  { const h = onWall(music, 'hole', 0, music.x0 + 16); if (h) spotAt('hole', music, h, 0.8); }

  // art room
  for (let i = 0; i < 4; i++) put(art, 'table', art.x0 + 5 + i * 5, art.z0 + 6, 1, { tilt: i === 2 });
  for (let i = 0; i < 3; i++) put(art, 'table', art.x0 + 7.5 + i * 5, art.z0 + 11.5, 0);
  spotAt('closet', art, onWall(art, 'closet', 2, art.x0 + 3), 1.5);
  spotAt('rubble', art, put(art, 'rubble', art.x1 - 1.9, art.z1 - 1.6, 3), 0.6);
  onWall(art, 'shelf', 2, art.x0 + 14);
  spotAt('cabinet', art, onWall(art, 'cabinet', 1, art.z0 + 7), 0.5);

  // principal
  spotAt('desk', principal, put(principal, 'teacherDesk', principal.x0 + 6, principal.z0 + 9, 2), 0.45);
  put(principal, 'chair', principal.x0 + 6, principal.z0 + 7.2, 0);
  spotAt('closet', principal, onWall(principal, 'closet', 2, principal.x0 + 3), 1.5);
  onWall(principal, 'shelf', 3, principal.z0 + 10); onWall(principal, 'cabinet', 2, principal.x0 + 8);

  // lobby
  spotAt('desk', lobby, put(lobby, 'teacherDesk', lobby.x0 + 4, lobby.z0 + 6, 1, { w: 3 }), 0.45);
  onWall(lobby, 'bench', 1, lobby.z0 + 6, { solid: true }); onWall(lobby, 'bench', 1, lobby.z0 + 10, { solid: true });
  onWall(lobby, 'shelf', 3, lobby.z0 + 12);
  { const v = onWall(lobby, 'vent', 1, lobby.z0 + 13.5); if (v) spotAt('vent', lobby, v, 0.35); }

  // ---- the more unusual places to hide ----
  spotAt('piano', music, props.find(p => p.kind === 'piano') ?? null, 0.7);
  spotAt('curtain', music, onWall(music, 'curtain', 2, music.x0 + 8), 1.5);
  spotAt('curtain', gym, onWall(gym, 'curtain', 2, 9), 1.5);
  spotAt('bin', cafe, put(cafe, 'bin', cafe.x1 - 2.2, cafe.z0 + 3.5, 3), 0.85);
  spotAt('bin', cafe, put(cafe, 'bin', cafe.x0 + 1.8, cafe.z1 - 5, 1), 0.85);
  spotAt('bin', kitchen, put(kitchen, 'bin', kitchen.x0 + 2, kitchen.z1 - 5.5, 1), 0.85);
  spotAt('bin', art, put(art, 'bin', art.x1 - 6, art.z1 - 1.2, 2), 0.85);
  spotAt('bin', gym, put(gym, 'bin', 14, 12.5, 0), 0.85);
  spotAt('vending', lobby, onWall(lobby, 'vending', 1, lobby.z0 + 2.6), 1.45);
  spotAt('vending', cafe, onWall(cafe, 'vending', 0, cafe.x0 + 4), 1.45);
  spotAt('vending', hallE, onWall(hallE, 'vending', 1, hallE.z0 + 12), 1.45);
  for (const [r, side, t] of [[library, 0, library.x0 + 22], [complab, 1, complab.z0 + 9], [c105, 2, c105.x0 + 9], [hallS, 2, 53], [lab, 3, lab.z0 + 13], [hallN, 0, 44]] as [Room, number, number][])
    spotAt('ceiling', r, onWall(r, 'ladder', side, t), 2.85);

  // safe rooms (no hiding spots inside)
  onWall(nurse, 'bed', 0, nurse.x0 + 4, { d: 2 }); onWall(nurse, 'bed', 0, nurse.x0 + 7, { d: 2 });
  onWall(nurse, 'cabinet', 1, nurse.z0 + 4);
  put(staff, 'table', staff.x0 + 6, staff.z0 + 8, 0); onWall(staff, 'couch', 2, staff.x0 + 6); onWall(staff, 'counter', 1, staff.z0 + 6);
  onWall(janitor, 'shelf', 3, janitor.z0 + 3); put(janitor, 'crate', janitor.x0 + 2, janitor.z1 - 2, 0);

  // basement
  for (let i = 0; i < 3; i++) put(boiler, 'tank', boiler.x0 + 9 + i * 11, boiler.z0 + 5, 0);
  for (const t of props.filter(p => p.kind === 'tank').slice(0, 2)) spotAt('furnace', boiler, t, 1.0);
  for (let i = 0; i < 7; i++) put(boiler, 'crate', boiler.x0 + rng.range(3, 39), boiler.z0 + rng.range(9.5, 14.5), 0, { tilt: rng.chance(0.3) });
  spotAt('rubble', boiler, put(boiler, 'rubble', boiler.x1 - 2, boiler.z0 + 1.6, 3), 0.6);
  { const v = onWall(boiler, 'vent', 2, boiler.x0 + 20); if (v) spotAt('vent', boiler, v, 0.35); }
  { const h = onWall(boiler, 'hole', 0, boiler.x0 + 32); if (h) spotAt('hole', boiler, h, 0.8); }
  for (let x = storage.x0 + 4; x < storage.x1 - 4; x += 6)
    for (let z = storage.z0 + 3; z < storage.z1 - 6; z += 4) {
      if (rng.chance(0.25)) continue;
      if (rng.chance(0.5)) put(storage, 'shelf', x, z, 0, { tilt: rng.chance(0.1) });
      else { put(storage, 'crate', x, z, 0); put(storage, 'crate', x + 1.3, z + 0.2, 0, { tilt: rng.chance(0.3) }); }
    }
  spotAt('closet', storage, onWall(storage, 'closet', 3, storage.z0 + 5), 1.5);
  { const h = onWall(storage, 'hole', 0, storage.x0 + 20); if (h) spotAt('hole', storage, h, 0.8); }
  spotAt('rubble', storage, put(storage, 'rubble', storage.x1 - 2, storage.z0 + 1.6, 3), 0.6);
  for (let z = 0; z < 44; z += 11) {
    const v = onWall(service, 'vent', z % 2 ? 1 : 3, z + 3); if (v) spotAt('vent', service, v, 0.35);
    put(service, 'crate', 110.9, z + 8, 0);
  }
  { const v = onWall(tunE, 'vent', 0, 95); if (v) spotAt('vent', tunE, v, 0.35); }

  // ---------- light fixtures ----------
  const fixtures: Fixture[] = [];
  for (const r of rooms) {
    if (r.kind === 'exit') continue;
    if (r.safe) { fixtures.push({ x: (r.x0 + r.x1) / 2, z: (r.z0 + r.z1) / 2, y: r.ceil - 0.15, room: r.id, stage: 0, color: 0x39ff88 }); continue; }
    if (r.kind === 'boiler') {
      for (let i = 0; i < 3; i++) fixtures.push({ x: r.x0 + 9 + i * 11, z: r.z0 + 7.2, y: r.y + 0.9, room: r.id, stage: 0, color: 0xff5a1e });
      continue;
    }
    if (!r.lit) continue;
    const nx = Math.max(1, Math.round((r.x1 - r.x0) / 8)), nz = Math.max(1, Math.round((r.z1 - r.z0) / 8));
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++)
      fixtures.push({
        x: r.x0 + (i + 0.5) * (r.x1 - r.x0) / nx, z: r.z0 + (j + 0.5) * (r.z1 - r.z0) / nz,
        y: r.ceil - 0.08, room: r.id, stage: r.lit, color: 0xdfe8ff,
      });
  }

  // ---------- places a fuse can appear ----------
  const fusePlaces: SchoolMap['fusePlaces'] = [];
  const fuseRooms = [gym, c101, c103, cafe, kitchen, boys, girls, library, complab, music, lab, c104, c105, art, principal, storage, boiler, service];
  for (const r of fuseRooms) {
    for (let tries = 0; tries < 200; tries++) {
      const x = rng.range(r.x0 + 1.2, r.x1 - 1.2), z = rng.range(r.z0 + 1.2, r.z1 - 1.2);
      const c = { x0: x - 0.6, x1: x + 0.6, z0: z - 0.6, z1: z + 0.6 };
      if (props.some(p => p.room === r.id && rectsOverlap(p, c, 0.3))) continue;
      if (keepClear.some(k => rectsOverlap(k, c))) continue;
      fusePlaces.push({ x, z, y: roomFloorY(r, x, z), room: r.id });
      break;
    }
  }

  // ---------- places an item can appear (two per ordinary room, one per hall) ----------
  const freePoint = (r: Room, taken: { x: number; z: number }[]) => {
    for (let tries = 0; tries < 300; tries++) {
      const x = rng.range(r.x0 + 1.2, r.x1 - 1.2), z = rng.range(r.z0 + 1.2, r.z1 - 1.2);
      const c = { x0: x - 0.6, x1: x + 0.6, z0: z - 0.6, z1: z + 0.6 };
      if (props.some(p => p.room === r.id && rectsOverlap(p, c, 0.3))) continue;
      if (keepClear.some(k => rectsOverlap(k, c))) continue;
      if (taken.some(t => Math.hypot(t.x - x, t.z - z) < 3)) continue;
      return { x, z, y: roomFloorY(r, x, z), room: r.id };
    }
    return null;
  };
  const itemPlaces: SchoolMap['itemPlaces'] = [];
  for (const r of rooms) {
    if (r.safe || r.kind === 'exit' || r.kind === 'stair') continue;
    for (let k = 0; k < (r.kind === 'hall' || r.kind === 'tunnel' ? 1 : 2); k++) {
      const pt = freePoint(r, (fusePlaces as { x: number; z: number }[]).concat(itemPlaces));
      if (pt) itemPlaces.push(pt);
    }
  }
  // ---------- where the six story notes lie ----------
  const notePlaces: SchoolMap['notePlaces'] = [];
  for (const r of [principal, library, gym, lab, kitchen, boiler]) {
    const pt = freePoint(r, (fusePlaces as { x: number; z: number }[]).concat(itemPlaces, notePlaces));
    if (pt) notePlaces.push(pt);
  }

  return {
    rooms, gaps, walls, props, spots, fixtures, fusePlaces, itemPlaces, notePlaces,
    playerStarts: [{ x: 34.5, z: 56, yaw: 0 }, { x: 37.5, z: 56, yaw: 0 }, { x: 36, z: 58.5, yaw: 0 }],
    bobbyStarts: [{ x: 61, z: -11 }, { x: 8, z: 9 }, { x: 90, z: 11 }],
    safeRooms: rooms.filter(r => r.safe), exitRoom, exitGap,
    bounds: { x0: -1, z0: -23, x1: 113, z1: 72 },
  };
}

interface Iv { a: number; b: number }
function unionIv(list: Iv[]): Iv[] {
  const s = list.slice().sort((p, q) => p.a - q.a);
  const out: Iv[] = [];
  for (const iv of s) {
    const last = out[out.length - 1];
    if (last && iv.a <= last.b + 1e-6) last.b = Math.max(last.b, iv.b);
    else out.push({ a: iv.a, b: iv.b });
  }
  return out;
}
function subtractIv(list: Iv[], cuts: Iv[]): Iv[] {
  let cur = list;
  for (const c of cuts) {
    const next: Iv[] = [];
    for (const iv of cur) {
      if (c.b <= iv.a || c.a >= iv.b) { next.push(iv); continue; }
      if (c.a > iv.a + 1e-6) next.push({ a: iv.a, b: c.a });
      if (c.b < iv.b - 1e-6) next.push({ a: c.b, b: iv.b });
    }
    cur = next;
  }
  return cur;
}

/** Walls run along every room edge, merged where rooms share an edge, with doorways cut out. */
function buildWalls(rooms: Room[], gaps: Gap[]): Wall[] {
  // Height class: 0 = stairwell (basement floor to ground ceiling), 1 = ground, 2 = basement.
  const cls = (r: Room) => (r.kind === 'stair' ? 0 : r.y < -1 ? 2 : 1);
  const span = [[BASE_Y, CEIL], [0, CEIL], [BASE_Y, BASE_CEIL]];
  const lines = new Map<string, Iv[][]>();
  const add = (line: 'x' | 'z', c: number, a: number, b: number, k: number) => {
    const key = line + ':' + c;
    let e = lines.get(key);
    if (!e) lines.set(key, (e = [[], [], []]));
    e[k].push({ a, b });
  };
  for (const r of rooms) {
    const k = cls(r);
    add('z', r.z0, r.x0, r.x1, k); add('z', r.z1, r.x0, r.x1, k);
    add('x', r.x0, r.z0, r.z1, k); add('x', r.x1, r.z0, r.z1, k);
  }
  const walls: Wall[] = [];
  const T = WALL_T / 2;
  for (const [key, byClass] of lines) {
    const [line, cs] = key.split(':');
    const c = Number(cs);
    const cuts = gaps.filter(g => g.line === line && Math.abs((line === 'z' ? g.z : g.x) - c) < 1e-6)
      .map(g => (line === 'z' ? { a: g.x - g.w / 2, b: g.x + g.w / 2 } : { a: g.z - g.w / 2, b: g.z + g.w / 2 }));
    let taken: Iv[] = [];
    for (let k = 0; k < 3; k++) {
      // extend ends a little so corners are filled, then remove what a taller wall already covers and the doorways
      let ivs = unionIv(byClass[k]).map(iv => ({ a: iv.a - T, b: iv.b + T }));
      ivs = subtractIv(subtractIv(ivs, taken), cuts);
      for (const iv of ivs) {
        if (iv.b - iv.a < 0.02) continue;
        walls.push(line === 'z'
          ? { x0: iv.a, x1: iv.b, z0: c - T, z1: c + T, y0: span[k][0], y1: span[k][1] }
          : { x0: c - T, x1: c + T, z0: iv.a, z1: iv.b, y0: span[k][0], y1: span[k][1] });
      }
      taken = unionIv(taken.concat(unionIv(byClass[k]).map(iv => ({ a: iv.a - T, b: iv.b + T }))));
    }
  }
  return walls;
}

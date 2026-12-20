// Turns the map data into three.js geometry. Static geometry is merged per room
// and per material so the whole school is a few dozen draw calls.
import * as THREE from 'three';
import { Rng, Rect, rectsOverlap } from '../sim/geom';
import { ARCH_H, BASE_CEIL, BASE_Y, CEIL, DOOR_H, Fixture, Gap, Prop, Room, SchoolMap, WALL_T, roomFloorY } from '../sim/map';
import type { ItemKind } from '../sim/state';
import { Textures, crackTexture, graffitiTexture, makeTextures, textTexture } from './textures';

// metres per texture repeat: [horizontal, vertical]
const UV: Record<string, [number, number]> = {
  plaster: [3.2, 3.2], concrete: [3, 3], lino: [2, 2], hallFloor: [4, 4], wood: [1.2, 1.2], gymFloor: [4, 4],
  ceiling: [2.4, 2.4], locker: [0.5, 1.95], crate: [1.1, 1.1], tile: [1.6, 1.6], rust: [2, 2], grass: [3, 3], flat: [1, 1],
};

class Batch { pos: number[] = []; nor: number[] = []; uv: number[] = []; col: number[] = []; idx: number[] = []; }

const FACES: { n: number[]; c: number[][] }[] = [
  { n: [1, 0, 0], c: [[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]] },
  { n: [-1, 0, 0], c: [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]] },
  { n: [0, 1, 0], c: [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]] },
  { n: [0, -1, 0], c: [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]] },
  { n: [0, 0, 1], c: [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]] },
  { n: [0, 0, -1], c: [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]] },
];
const _v = new THREE.Vector3(), _n = new THREE.Vector3(), _c = new THREE.Color(), _nm = new THREE.Matrix3();
const IDENT = new THREE.Matrix4();

/** Collects boxes and quads, then bakes them into one mesh per material. */
export class Batcher {
  private b = new Map<string, Batch>();
  private get(mat: string) { let x = this.b.get(mat); if (!x) this.b.set(mat, (x = new Batch())); return x; }

  /** A box centred at (cx, cy, cz) in the space of matrix m. UVs come from world position so textures tile seamlessly. */
  box(mat: string, m: THREE.Matrix4, cx: number, cy: number, cz: number, w: number, h: number, d: number, color = 0xffffff, skip = 0) {
    const b = this.get(mat), [su, sv] = UV[mat] ?? UV.flat;
    _c.setHex(color); _nm.getNormalMatrix(m);
    for (let f = 0; f < 6; f++) {
      if (skip & (1 << f)) continue;
      const F = FACES[f], base = b.pos.length / 3;
      _n.set(F.n[0], F.n[1], F.n[2]).applyMatrix3(_nm).normalize();
      const ax = Math.abs(_n.x), ay = Math.abs(_n.y), az = Math.abs(_n.z);
      for (const c of F.c) {
        _v.set(cx + c[0] * w / 2, cy + c[1] * h / 2, cz + c[2] * d / 2).applyMatrix4(m);
        b.pos.push(_v.x, _v.y, _v.z); b.nor.push(_n.x, _n.y, _n.z); b.col.push(_c.r, _c.g, _c.b);
        if (ay >= ax && ay >= az) b.uv.push(_v.x / su, _v.z / su);
        else if (ax >= az) b.uv.push(_v.z / su, _v.y / sv);
        else b.uv.push(_v.x / su, _v.y / sv);
      }
      b.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }

  /** A flat quad (corners counter-clockwise seen from the front) with explicit 0..1 UVs. */
  quad(mat: string, p: number[][], color = 0xffffff, uv = [0, 0, 1, 0, 1, 1, 0, 1]) {
    const b = this.get(mat), base = b.pos.length / 3;
    _c.setHex(color);
    const a = new THREE.Vector3(p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]);
    const c = new THREE.Vector3(p[3][0] - p[0][0], p[3][1] - p[0][1], p[3][2] - p[0][2]);
    _n.crossVectors(a, c).normalize();
    for (let i = 0; i < 4; i++) {
      b.pos.push(p[i][0], p[i][1], p[i][2]); b.nor.push(_n.x, _n.y, _n.z); b.col.push(_c.r, _c.g, _c.b); b.uv.push(uv[i * 2], uv[i * 2 + 1]);
    }
    b.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  /** Any other geometry (cylinders, spheres). */
  geom(mat: string, g: THREE.BufferGeometry, m: THREE.Matrix4, color = 0xffffff) {
    const b = this.get(mat), base = b.pos.length / 3;
    _c.setHex(color); _nm.getNormalMatrix(m);
    const P = g.getAttribute('position'), N = g.getAttribute('normal'), U = g.getAttribute('uv');
    for (let i = 0; i < P.count; i++) {
      _v.fromBufferAttribute(P, i).applyMatrix4(m); b.pos.push(_v.x, _v.y, _v.z);
      _n.fromBufferAttribute(N, i).applyMatrix3(_nm).normalize(); b.nor.push(_n.x, _n.y, _n.z);
      b.col.push(_c.r, _c.g, _c.b); b.uv.push(U ? U.getX(i) : 0, U ? U.getY(i) : 0);
    }
    const I = g.getIndex();
    if (I) for (let i = 0; i < I.count; i++) b.idx.push(base + I.getX(i));
    else for (let i = 0; i < P.count; i++) b.idx.push(base + i);
    g.dispose();
  }

  build(mats: Record<string, THREE.Material>, into: THREE.Object3D, cast: boolean) {
    for (const [key, b] of this.b) {
      if (!b.idx.length) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(b.nor, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
      g.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
      g.setIndex(b.idx);
      g.computeBoundingSphere(); g.computeBoundingBox();
      const mesh = new THREE.Mesh(g, mats[key] ?? mats.flat);
      mesh.castShadow = cast && !key.startsWith('decal') && !key.startsWith('glow');
      mesh.receiveShadow = true; mesh.matrixAutoUpdate = false;
      into.add(mesh);
    }
  }
}

export interface DoorVis { id: number; pivot: THREE.Group; base: number; dir: number; t: number }
export interface FixtureVis extends Fixture { key: string; bad: boolean }

export interface World {
  root: THREE.Group;
  groups: { obj: THREE.Object3D; box: THREE.Box3 }[];
  doors: DoorVis[];
  fuses: THREE.Group[];
  notes: THREE.Group[];
  fixtures: FixtureVis[];
  glow: Record<string, THREE.MeshBasicMaterial>;
  exitSign: THREE.MeshBasicMaterial;
  textures: Textures;
  mats: Record<string, THREE.Material>;
}

const FLOOR: Record<string, string> = {
  hall: 'lino', class: 'lino', gym: 'gymFloor', cafeteria: 'lino', kitchen: 'tile', library: 'gymFloor', bath: 'tile', lab: 'tile',
  computer: 'lino', music: 'gymFloor', art: 'lino', principal: 'gymFloor', lobby: 'lino', nurse: 'tile', staff: 'lino',
  janitor: 'concrete', stair: 'concrete', tunnel: 'concrete', storage: 'concrete', boiler: 'concrete', exit: 'grass',
};

export function buildWorld(map: SchoolMap): World {
  const T = makeTextures();
  const L = (o: THREE.MeshLambertMaterialParameters) => new THREE.MeshLambertMaterial({ vertexColors: true, ...o });
  const mats: Record<string, THREE.Material> = {
    flat: L({}), plaster: L({ map: T.plaster }), concrete: L({ map: T.concrete }), lino: L({ map: T.lino }),
    hallFloor: L({ map: T.hallFloor }), wood: L({ map: T.wood }), gymFloor: L({ map: T.gymFloor }), ceiling: L({ map: T.ceiling }),
    locker: L({ map: T.locker }), crate: L({ map: T.crate }), tile: L({ map: T.tile }), rust: L({ map: T.rust }), grass: L({ map: T.grass }),
  };
  const glowMat = (c: number) => new THREE.MeshBasicMaterial({ color: c, fog: false });
  const glow: Record<string, THREE.MeshBasicMaterial> = {
    glow1: glowMat(0x000000), glow1b: glowMat(0x000000), glow2: glowMat(0x000000), glow2b: glowMat(0x000000),
    glowSafe: glowMat(0x39ff88), glowFire: glowMat(0xff5a1e),
  };
  Object.assign(mats, glow);
  const decal = (t: THREE.Texture, key: string, color = 0xffffff) => {
    mats[key] = new THREE.MeshLambertMaterial({ map: t, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, color, vertexColors: true });
  };

  const root = new THREE.Group();
  const groups: World['groups'] = [];
  const rng = new Rng(4242);
  const roomB = map.rooms.map(() => new Batcher());      // floors, ceilings, decoration (no shadows cast)
  const propB = map.rooms.map(() => new Batcher());      // furniture (casts shadows)
  const wallB = new Map<string, Batcher>();
  const wallBatch = (x: number, z: number) => {
    const k = Math.floor(x / 20) + ':' + Math.floor(z / 20);
    let b = wallB.get(k); if (!b) wallB.set(k, (b = new Batcher())); return b;
  };
  const stairAt = (x: number, z: number) => map.rooms.some(r => r.kind === 'stair' && x > r.x0 - 0.3 && x < r.x1 + 0.3 && z > r.z0 - 0.3 && z < r.z1 + 0.3);

  // ---------------------------------------------------------------- walls
  for (const w of map.walls) {
    const mat = w.y1 < 0 ? 'concrete' : 'plaster';
    wallBatch((w.x0 + w.x1) / 2, (w.z0 + w.z1) / 2).box(mat, IDENT, (w.x0 + w.x1) / 2, (w.y0 + w.y1) / 2, (w.z0 + w.z1) / 2,
      w.x1 - w.x0, w.y1 - w.y0, w.z1 - w.z0, w.y1 < 0 ? 0x9a9a9a : 0xffffff, 0b1100);
  }

  // ---------------------------------------------------------------- floors, ceilings, stairs
  for (const r of map.rooms) {
    const b = roomB[r.id];
    const fm = r.kind === 'hall' && r.x1 - r.x0 > r.z1 - r.z0 ? 'hallFloor' : FLOOR[r.kind];
    const [su] = UV[fm];
    const floor = (x0: number, z0: number, x1: number, z1: number, y: number) =>
      b.quad(fm, [[x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0]], r.y < -1 ? 0x8a8a8a : 0xffffff, [x0 / su, z1 / su, x1 / su, z1 / su, x1 / su, z0 / su, x0 / su, z0 / su]);
    if (!r.ramp) floor(r.x0, r.z0, r.x1, r.z1, r.y);
    else {
      const { axis, a, b: e, ya, yb } = r.ramp;
      if (axis === 'z') { floor(r.x0, r.z0, r.x1, a, ya); floor(r.x0, e, r.x1, r.z1, yb); }
      else { floor(a < r.x0 ? r.x0 : r.x0, r.z0, a, r.z1, ya); floor(e, r.z0, r.x1, r.z1, yb); }
      const N = 16, len = (e - a) / N;
      for (let i = 0; i < N; i++) {
        const c = a + (i + 0.5) * len, top = ya + (yb - ya) * ((i + 0.5) / N), h = top - BASE_Y + 0.2;
        if (axis === 'z') b.box('concrete', IDENT, (r.x0 + r.x1) / 2, top - h / 2, c, r.x1 - r.x0, h, len, 0xb0b0b0, 0b1000);
        else b.box('concrete', IDENT, c, top - h / 2, (r.z0 + r.z1) / 2, len, h, r.z1 - r.z0, 0xb0b0b0, 0b1000);
      }
      // handrail
      const mid = (a + e) / 2, rise = Math.atan2(yb - ya, e - a), rl = Math.hypot(e - a, yb - ya);
      for (const side of [0.25, -0.25]) {
        const m = new THREE.Matrix4();
        if (axis === 'z') m.makeRotationX(-rise).setPosition(side > 0 ? r.x0 + 0.25 : r.x1 - 0.25, (ya + yb) / 2 + 0.95, mid);
        else m.makeRotationZ(rise).setPosition(mid, (ya + yb) / 2 + 0.95, side > 0 ? r.z0 + 0.25 : r.z1 - 0.25);
        if (axis === 'z') b.box('rust', m, 0, 0, 0, 0.06, 0.06, rl); else b.box('rust', m, 0, 0, 0, rl, 0.06, 0.06);
      }
    }
    if (r.kind !== 'exit') {
      const cm = r.y < -1 ? 'concrete' : 'ceiling', y = r.ceil, [cu] = UV[cm];
      b.quad(cm, [[r.x0, y, r.z0], [r.x1, y, r.z0], [r.x1, y, r.z1], [r.x0, y, r.z1]], r.y < -1 ? 0x6a6a6a : 0xffffff,
        [r.x0 / cu, r.z0 / cu, r.x1 / cu, r.z0 / cu, r.x1 / cu, r.z1 / cu, r.x0 / cu, r.z1 / cu]);
    } else {
      // outside: a fence and the night
      for (let x = r.x0; x <= r.x1; x += 0.5) b.box('rust', IDENT, x, 1, r.z1 - 0.2, 0.06, 2, 0.06, 0x333333);
      b.box('rust', IDENT, (r.x0 + r.x1) / 2, 1.9, r.z1 - 0.2, r.x1 - r.x0, 0.08, 0.08, 0x333333);
    }
  }

  // ---------------------------------------------------------------- doorways: lintels, frames, signs
  const names = map.rooms.map(r => (r.safe ? 'SAFE ROOM' : r.name.toUpperCase()));
  const atlas = (() => {
    const c = document.createElement('canvas'); c.width = 1024; c.height = 1024;
    const g = c.getContext('2d')!;
    names.forEach((n, i) => {
      const x = (i % 2) * 512, y = Math.floor(i / 2) * 48, safe = map.rooms[i].safe;
      g.fillStyle = safe ? '#0c3a1e' : '#1d2a22'; g.fillRect(x + 2, y + 2, 508, 44);
      g.strokeStyle = safe ? '#5cff9a' : '#8f8a6a'; g.lineWidth = 3; g.strokeRect(x + 4, y + 4, 504, 40);
      g.fillStyle = safe ? '#7dffb0' : '#d8d2b0'; g.font = 'bold 30px Helvetica,Arial,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(n, x + 256, y + 25, 480);
    });
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
  })();
  mats.sign = new THREE.MeshLambertMaterial({ map: atlas, vertexColors: true, emissive: 0x222222, emissiveMap: atlas });
  mats.signSafe = new THREE.MeshBasicMaterial({ map: atlas, fog: false });
  const signUV = (i: number) => { const u0 = (i % 2) * 0.5, v1 = 1 - Math.floor(i / 2) * 48 / 1024, v0 = v1 - 48 / 1024; return [u0, v0, u0 + 0.5, v0, u0 + 0.5, v1, u0, v1]; };
  const roomOn = (x: number, z: number) => map.rooms.find(r => x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1);

  const doors: DoorVis[] = [];
  const doorMat = new THREE.MeshLambertMaterial({ map: T.door });
  const safeDoorMat = new THREE.MeshLambertMaterial({ map: T.door, color: 0x7fdc9c, emissive: 0x06220f });
  const exitDoorMat = new THREE.MeshLambertMaterial({ map: T.rust, color: 0xb0b6c0 });
  for (const g of map.gaps) {
    const wb = wallBatch(g.x, g.z), top = g.y + (g.door ? DOOR_H : ARCH_H);
    const ceil = stairAt(g.x, g.z) ? CEIL : g.y < -1 ? BASE_CEIL : CEIL;
    const mat = g.y < -1 && ceil < 0 ? 'concrete' : 'plaster';
    const lx = g.line === 'z' ? g.w : WALL_T, lz = g.line === 'z' ? WALL_T : g.w;
    wb.box(mat, IDENT, g.x, (top + ceil) / 2, g.z, lx, ceil - top, lz, mat === 'concrete' ? 0x9a9a9a : 0xffffff, 0b0100);
    // frame
    const fc = g.safeRoom >= 0 ? 0x1e6b3c : 0x2c221a, ft = WALL_T + 0.08;
    for (const s of [-1, 1]) {
      if (g.line === 'z') wb.box('flat', IDENT, g.x + s * (g.w / 2 - 0.04), (g.y + top) / 2, g.z, 0.08, top - g.y, ft, fc);
      else wb.box('flat', IDENT, g.x, (g.y + top) / 2, g.z + s * (g.w / 2 - 0.04), ft, top - g.y, 0.08, fc);
    }
    if (g.line === 'z') wb.box('flat', IDENT, g.x, top - 0.04, g.z, g.w, 0.08, ft, fc); else wb.box('flat', IDENT, g.x, top - 0.04, g.z, ft, 0.08, g.w, fc);
    // signs on both faces: each names the room you would walk into
    for (const s of [-1, 1]) {
      const ox = g.line === 'x' ? s : 0, oz = g.line === 'z' ? s : 0;
      const beyond = roomOn(g.x - ox * 0.6, g.z - oz * 0.6);
      if (!beyond || beyond.kind === 'hall' || beyond.kind === 'exit') continue;
      const y0 = top + 0.12, y1 = y0 + 0.26, hw = 0.75, off = WALL_T / 2 + 0.012;
      if (y1 > ceil - 0.05) continue;
      const px = g.x + ox * off, pz = g.z + oz * off;
      const key = beyond.safe ? 'signSafe' : 'sign';
      // quad facing (ox, oz)
      const tx = oz, tz = -ox; // left-to-right direction as seen from the front
      wb.quad(key, [[px - tx * hw, y0, pz - tz * hw], [px + tx * hw, y0, pz + tz * hw], [px + tx * hw, y1, pz + tz * hw], [px - tx * hw, y1, pz - tz * hw]].map(p => p) as number[][], 0xffffff, signUV(beyond.id));
      if (beyond.safe) {
        // green glowing frame and floor strip mark a safe room
        for (const e of [-1, 1]) wb.box('glowSafe', IDENT, g.x + ox * 0.2 + tx * e * (g.w / 2 + 0.07), (g.y + top) / 2, g.z + oz * 0.2 + tz * e * (g.w / 2 + 0.07), g.line === 'z' ? 0.06 : 0.04, top - g.y, g.line === 'z' ? 0.04 : 0.06);
        wb.box('glowSafe', IDENT, g.x + ox * 0.2, top + 0.05, g.z + oz * 0.2, g.line === 'z' ? g.w + 0.2 : 0.04, 0.06, g.line === 'z' ? 0.04 : g.w + 0.2);
        wb.box('glowSafe', IDENT, g.x + ox * 0.45, g.y + 0.012, g.z + oz * 0.45, g.line === 'z' ? g.w : 0.12, 0.02, g.line === 'z' ? 0.12 : g.w);
      }
    }
    if (g.door) {
      const halves = g.exit ? 2 : 1, pw = g.w / halves - 0.05;
      for (let h = 0; h < halves; h++) {
        const pivot = new THREE.Group();
        const geo = new THREE.BoxGeometry(pw, DOOR_H - 0.05, 0.07); geo.translate(pw / 2, (DOOR_H - 0.05) / 2, 0);
        const mesh = new THREE.Mesh(geo, g.exit ? exitDoorMat : g.safeRoom >= 0 ? safeDoorMat : doorMat);
        mesh.castShadow = true; mesh.receiveShadow = true;
        pivot.add(mesh);
        const sgn = h === 0 ? -1 : 1;
        if (g.line === 'z') pivot.position.set(g.x + sgn * g.w / 2, g.y, g.z); else pivot.position.set(g.x, g.y, g.z + sgn * g.w / 2);
        const base = (g.line === 'z' ? 0 : -Math.PI / 2) + (h === 1 ? Math.PI : 0);
        pivot.rotation.y = base;
        root.add(pivot);
        doors.push({ id: g.id, pivot, base, dir: h === 0 ? 1 : -1, t: 0 });
      }
    }
  }
  // exit sign
  const exitTex = textTexture([{ text: 'EXIT', color: '#ffffff', font: 'bold 92px Helvetica,Arial,sans-serif', y: 64 }], 256, 128, '#000000');
  const exitSign = new THREE.MeshBasicMaterial({ map: exitTex, color: 0xff2a1a, fog: false });
  {
    const g = map.exitGap, m = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 0.6), exitSign);
    m.position.set(g.x, DOOR_H + 0.55, g.z - WALL_T / 2 - 0.02); m.rotation.y = Math.PI; root.add(m);
  }

  // ---------------------------------------------------------------- furniture
  for (const p of map.props) addProp(propB[p.room], p, rng);

  // ---------------------------------------------------------------- lights (the fixtures themselves; real lights are pooled elsewhere)
  const fixtures: FixtureVis[] = [];
  for (const f of map.fixtures) {
    const r = map.rooms[f.room], bad = f.stage > 0 && rng.chance(0.22);
    const key = r.safe ? 'glowSafe' : r.kind === 'boiler' ? 'glowFire' : 'glow' + f.stage + (bad ? 'b' : '');
    fixtures.push({ ...f, key, bad });
    const b = roomB[f.room];
    if (r.kind === 'boiler') { b.box(key, IDENT, f.x, f.y, f.z, 0.9, 0.5, 0.06); continue; }
    const alongX = r.x1 - r.x0 >= r.z1 - r.z0;
    b.box('flat', IDENT, f.x, f.y + 0.03, f.z, alongX ? 1.5 : 0.42, 0.06, alongX ? 0.42 : 1.5, 0x555555);
    b.box(key, IDENT, f.x, f.y - 0.02, f.z, alongX ? 1.4 : 0.32, 0.05, alongX ? 0.32 : 1.4);
  }

  // ---------------------------------------------------------------- abandoned dressing (visual only)
  const graffiti = ['BOBBY SEES YOU', 'RUN', 'HE KNOWS', "DON'T HIDE HERE", 'NO WAY OUT', 'QUIET', 'HE IS BIG', 'CLASS DISMISSED', 'FIND THE FUSES', 'STAY IN THE LIGHT', 'WHERE IS EVERYONE', 'LATE AGAIN'];
  const gcolors = ['#c21d1d', '#e8e2d0', '#e07a12', '#1b1b1b', '#c21d1d', '#e8e2d0'];
  graffiti.forEach((t, i) => decal(graffitiTexture(t, gcolors[i % gcolors.length], 100 + i), 'decalG' + i));
  for (let i = 0; i < 4; i++) decal(crackTexture(200 + i, false), 'decalC' + i);
  decal(crackTexture(300, true), 'decalHole');
  const tallNear = (r: Room, c: Rect) => map.props.some(p => p.room === r.id && (p.tall || p.kind === 'board' || p.kind === 'hoop' || p.kind === 'vent' || p.kind === 'hole' || p.kind === 'bleacher' || p.kind === 'ladder') && rectsOverlap(p, c, 0.25));
  const gapNear = (c: Rect) => map.gaps.some(g => rectsOverlap(c, g.line === 'z' ? { x0: g.x - g.w / 2, x1: g.x + g.w / 2, z0: g.z - 0.5, z1: g.z + 0.5 } : { x0: g.x - 0.5, x1: g.x + 0.5, z0: g.z - g.w / 2, z1: g.z + g.w / 2 }, 0.3));
  /** A spot on one of the room's walls: position, facing normal and tangent. */
  const wallSpot = (r: Room, side: number, t: number, halfW: number) => {
    const o = WALL_T / 2 + 0.015;
    let x = 0, z = 0, nx = 0, nz = 0;
    if (side === 0) { x = t; z = r.z0 + o; nz = 1; } else if (side === 2) { x = t; z = r.z1 - o; nz = -1; }
    else if (side === 3) { x = r.x0 + o; z = t; nx = 1; } else { x = r.x1 - o; z = t; nx = -1; }
    const tx = nz, tz = -nx;
    const c = { x0: x - Math.abs(tx) * halfW - 0.3, x1: x + Math.abs(tx) * halfW + 0.3, z0: z - Math.abs(tz) * halfW - 0.3, z1: z + Math.abs(tz) * halfW + 0.3 };
    return { x, z, nx, nz, tx, tz, c };
  };
  const wallQuad = (b: Batcher, key: string, s: ReturnType<typeof wallSpot>, y0: number, y1: number, hw: number, out = 0, color = 0xffffff) => {
    const x = s.x + s.nx * out, z = s.z + s.nz * out;
    b.quad(key, [[x - s.tx * hw, y0, z - s.tz * hw], [x + s.tx * hw, y0, z + s.tz * hw], [x + s.tx * hw, y1, z + s.tz * hw], [x - s.tx * hw, y1, z - s.tz * hw]], color);
  };
  const sideLen = (r: Room, side: number) => (side % 2 === 0 ? [r.x0, r.x1] : [r.z0, r.z1]);

  let gi = 0;
  const windows: Rect[] = [];
  for (const r of map.rooms) {
    if (r.kind === 'exit' || r.kind === 'stair') continue;
    const b = roomB[r.id], area = (r.x1 - r.x0) * (r.z1 - r.z0), ground = r.y > -1;
    // boarded windows on outside walls
    if (ground) for (let side = 0; side < 4; side++) {
      const outside = (side === 0 && r.z0 <= 2) || (side === 2 && r.z1 >= 64) || (side === 3 && r.x0 <= 0) || (side === 1 && r.x1 >= 96);
      if (!outside || r.kind === 'hall') continue;
      const [a, e] = sideLen(r, side);
      for (let t = a + 2.2; t < e - 2; t += 4.2) {
        const s = wallSpot(r, side, t, 0.9);
        if (tallNear(r, s.c) || gapNear(s.c)) continue;
        windows.push(s.c);
        wallQuad(b, 'flat', s, 1.05, 2.35, 0.85, 0, 0x04060a);
        const m = new THREE.Matrix4();
        for (let k = 0; k < 3; k++) {
          const y = 1.25 + k * 0.42 + rng.range(-0.05, 0.05), tilt = rng.range(-0.16, 0.16);
          m.makeRotationAxis(new THREE.Vector3(s.nx, 0, s.nz), tilt).setPosition(s.x + s.nx * 0.03, y, s.z + s.nz * 0.03);
          if (rng.chance(0.85)) b.box('wood', m, 0, 0, 0, Math.abs(s.tx) * 2 + 0.04, 0.2, Math.abs(s.tz) * 2 + 0.04, 0xaaaaaa);
        }
        for (const e2 of [-0.9, 0.9]) b.box('flat', IDENT, s.x + s.tx * e2 + s.nx * 0.01, 1.7, s.z + s.tz * e2 + s.nz * 0.01, Math.abs(s.tx) * 0.08 + 0.03, 1.4, Math.abs(s.tz) * 0.08 + 0.03, 0x2a2622);
      }
    }
    // graffiti and cracks
    const tries = Math.round(area / 55) + 1;
    for (let k = 0; k < tries; k++) {
      const side = rng.int(4), [a, e] = sideLen(r, side);
      if (e - a < 5) continue;
      const big = rng.chance(0.4), hw = big ? 1.5 : 0.8;
      const s = wallSpot(r, side, rng.range(a + hw + 0.4, e - hw - 0.4), hw);
      if (tallNear(r, s.c) || gapNear(s.c) || windows.some(w => rectsOverlap(w, s.c, 0.2))) continue;
      const y = r.y + rng.range(1.0, 1.6);
      if (big && ground) wallQuad(b, 'decalG' + (gi++ % graffiti.length), s, y, y + 1.1, hw);
      else wallQuad(b, 'decalC' + rng.int(4), s, y - 0.4, y + 1.2, 0.8);
    }
    // debris on the floor
    const n = Math.round(area / 9);
    for (let k = 0; k < n; k++) {
      const x = rng.range(r.x0 + 0.4, r.x1 - 0.4), z = rng.range(r.z0 + 0.4, r.z1 - 0.4), y = roomFloorY(r, x, z);
      const m = new THREE.Matrix4().makeRotationY(rng.range(0, 6.3)).setPosition(x, y + 0.012 + k * 0.0004, z);
      if (rng.chance(0.55)) b.box('flat', m, 0, 0, 0, 0.21, 0.004, 0.3, rng.chance(0.5) ? 0xb8b3a0 : 0x8f8a78, 0b1000);       // paper
      else if (rng.chance(0.5)) b.box('flat', m, 0, 0.03, 0, rng.range(0.1, 0.35), 0.06, rng.range(0.1, 0.3), 0x6b675f, 0b1000); // plaster chunk
      else if (ground) b.box('ceiling', m, 0, 0.012, 0, 0.6, 0.02, 0.6, 0x9a9a9a, 0b1000);                                         // fallen ceiling tile
    }
    // hanging ceiling tiles and the dark gaps they left
    if (ground) for (let k = 0; k < Math.round(area / 45); k++) {
      const x = rng.range(r.x0 + 1, r.x1 - 1), z = rng.range(r.z0 + 1, r.z1 - 1);
      b.box('flat', IDENT, x, r.ceil - 0.012, z, 0.62, 0.02, 0.62, 0x050505, 0b0100);
      const m = new THREE.Matrix4().makeRotationZ(rng.range(0.6, 1.35)).setPosition(x - 0.3, r.ceil - 0.02, z);
      b.box('ceiling', m, 0.3, 0, 0, 0.6, 0.02, 0.6, 0xbbbbbb);
      if (rng.chance(0.5)) for (let w = 0; w < 2; w++) b.box('flat', IDENT, x + rng.range(-0.2, 0.2), r.ceil - 0.3, z + rng.range(-0.2, 0.2), 0.012, 0.6, 0.012, 0x111111); // wires
    }
    // pipes along basement ceilings
    if (!ground) {
      const alongX = r.x1 - r.x0 >= r.z1 - r.z0, len = alongX ? r.x1 - r.x0 : r.z1 - r.z0;
      for (let k = 0; k < 2; k++) {
        const off = 0.5 + k * 0.4, g2 = new THREE.CylinderGeometry(0.09 + k * 0.03, 0.09 + k * 0.03, len - 0.4, 6);
        const m = new THREE.Matrix4();
        if (alongX) m.makeRotationZ(Math.PI / 2).setPosition((r.x0 + r.x1) / 2, r.ceil - 0.25, r.z0 + off);
        else m.makeRotationX(Math.PI / 2).setPosition(r.x0 + off, r.ceil - 0.25, (r.z0 + r.z1) / 2);
        b.geom('rust', g2, m, k ? 0x8a8a8a : 0xb07a50);
      }
    }
  }

  // ---------------------------------------------------------------- bake
  const addGroup = (bt: Batcher, cast: boolean) => {
    const g = new THREE.Group(); g.matrixAutoUpdate = false;
    bt.build(mats, g, cast);
    if (!g.children.length) return;
    const box = new THREE.Box3();
    for (const c of g.children) box.union((c as THREE.Mesh).geometry.boundingBox!);
    root.add(g); groups.push({ obj: g, box });
  };
  roomB.forEach(b => addGroup(b, false));
  propB.forEach(b => addGroup(b, true));
  wallB.forEach(b => addGroup(b, false));

  // ---------------------------------------------------------------- fuses
  const fuses: THREE.Group[] = [];
  const glassMat = new THREE.MeshBasicMaterial({ color: 0xffd23a, fog: false });
  const capMat = new THREE.MeshLambertMaterial({ color: 0x9aa0a8 });
  const haloTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d')!;
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,220,90,0.9)'); gr.addColorStop(0.4, 'rgba(255,190,40,0.25)'); gr.addColorStop(1, 'rgba(255,190,40,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c);
  })();
  const haloMat = new THREE.SpriteMaterial({ map: haloTex, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  const glassGeo = new THREE.CylinderGeometry(0.07, 0.07, 0.3, 8), capGeo = new THREE.CylinderGeometry(0.08, 0.08, 0.07, 8);
  for (const pl of map.fusePlaces) {
    const g = new THREE.Group();
    const glass = new THREE.Mesh(glassGeo, glassMat); g.add(glass);
    for (const s of [-1, 1]) { const c = new THREE.Mesh(capGeo, capMat); c.position.y = s * 0.17; g.add(c); }
    const halo = new THREE.Sprite(haloMat); halo.scale.set(1.3, 1.3, 1); g.add(halo);
    g.position.set(pl.x, pl.y + 0.5, pl.z); g.rotation.z = 0.5; g.visible = false;
    root.add(g); fuses.push(g);
  }

  // story notes: a sheet of paper with a faint glow
  const notes: THREE.Group[] = [];
  const paperMat = new THREE.MeshBasicMaterial({ color: 0xe8e2c8, fog: false });
  const noteHalo = new THREE.SpriteMaterial({ map: haloTex, color: 0xbfd8ff, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  for (const pl of map.notePlaces) {
    const g = new THREE.Group();
    const sheet = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.32, 0.005), paperMat); sheet.rotation.x = -0.5; g.add(sheet);
    const halo = new THREE.Sprite(noteHalo); halo.scale.set(1.1, 1.1, 1); g.add(halo);
    g.position.set(pl.x, pl.y + 0.55, pl.z); g.visible = false; root.add(g); notes.push(g);
  }
  itemHalo = new THREE.SpriteMaterial({ map: haloTex, color: 0x9fe8ff, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  debrisMat = mats.wood;

  return { root, groups, doors, fuses, notes, fixtures, glow, exitSign, textures: T, mats };
}

let itemHalo: THREE.SpriteMaterial; let debrisMat: THREE.Material;
const IM = (c: number, basic = false) => (basic ? new THREE.MeshBasicMaterial({ color: c, fog: false }) : new THREE.MeshLambertMaterial({ color: c, emissive: c, emissiveIntensity: 0.35 }));
const ITEM_MATS = { can: IM(0x25c4d8), top: IM(0xc8ccd0), red: IM(0xd03020), brass: IM(0xd8b040), face: IM(0xf4f0e0, true), body: IM(0x3a3f48), lens: IM(0x9fd8ff, true), white: IM(0xf2f2ee), green: IM(0x2fbf5a, true) };

/** A small model for something you can pick up. */
export function makeItemMesh(kind: ItemKind, halo = true): THREE.Group {
  const g = new THREE.Group(), M = ITEM_MATS;
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); g.add(m); return m; };
  if (kind === 'soda') { add(new THREE.CylinderGeometry(0.07, 0.07, 0.24, 10), M.can); add(new THREE.CylinderGeometry(0.06, 0.07, 0.02, 10), M.top, 0, 0.13); }
  else if (kind === 'decoy') {
    add(new THREE.CylinderGeometry(0.13, 0.13, 0.08, 12), M.red).rotation.x = Math.PI / 2;
    add(new THREE.CylinderGeometry(0.11, 0.11, 0.085, 12), M.face).rotation.x = Math.PI / 2;
    for (const s of [-1, 1]) add(new THREE.SphereGeometry(0.06, 8, 6), M.brass, s * 0.09, 0.15, 0);
    for (const s of [-1, 1]) add(new THREE.BoxGeometry(0.03, 0.08, 0.03), M.brass, s * 0.08, -0.15, 0);
  } else if (kind === 'flash') { add(new THREE.BoxGeometry(0.26, 0.17, 0.1), M.body); add(new THREE.CylinderGeometry(0.06, 0.06, 0.06, 10), M.lens, -0.03, 0, 0.07).rotation.x = Math.PI / 2; add(new THREE.BoxGeometry(0.08, 0.06, 0.06), M.white, 0.07, 0.11, 0); }
  else { add(new THREE.BoxGeometry(0.26, 0.2, 0.09), M.white); add(new THREE.BoxGeometry(0.13, 0.04, 0.1), M.green); add(new THREE.BoxGeometry(0.04, 0.13, 0.1), M.green); }
  if (halo) { const h = new THREE.Sprite(itemHalo); h.scale.set(0.95, 0.95, 1); g.add(h); }
  return g;
}

/** Splinters left where Bobby smashed something. */
export function makeDebris(seed: number): THREE.Group {
  const g = new THREE.Group(), r = new Rng(seed);
  for (let i = 0; i < 9; i++) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(r.range(0.3, 1.0), 0.04, r.range(0.08, 0.3)), debrisMat);
    m.position.set(r.range(-0.7, 0.7), r.range(0.03, 0.5), r.range(-0.6, 0.6)); m.rotation.set(r.range(-0.8, 0.8), r.range(0, 3), r.range(-0.8, 0.8));
    m.castShadow = true; g.add(m);
  }
  return g;
}

// ------------------------------------------------------------------ furniture shapes
function addProp(b: Batcher, p: Prop, rng: Rng) {
  const m = new THREE.Matrix4().makeRotationY(p.rot * Math.PI / 2 + (p.tilt ? rng.range(-0.5, 0.5) : 0)).setPosition(p.x, p.y, p.z);
  if (p.tilt && p.kind !== 'rubble') m.multiply(new THREE.Matrix4().makeRotationZ(Math.PI / 2).setPosition(p.h / 2, p.w / 2, 0));
  const { w, d, h } = p;
  const B = (mat: string, x: number, y: number, z: number, bw: number, bh: number, bd: number, color = 0xffffff) => b.box(mat, m, x, y, z, bw, bh, bd, color);
  const legs = (lw: number, ld: number, lh: number, c = 0x2a2a2a) => { for (const sx of [-1, 1]) for (const sz of [-1, 1]) B('flat', sx * (lw / 2 - 0.04), lh / 2, sz * (ld / 2 - 0.04), 0.04, lh, 0.04, c); };
  switch (p.kind) {
    case 'desk': B('wood', 0, h - 0.025, 0, w, 0.05, d); legs(w, d, h - 0.05); B('flat', 0, h - 0.16, 0, w - 0.1, 0.02, d - 0.1, 0x3a3a3a); break;
    case 'chair': B('flat', 0, 0.45, 0, 0.42, 0.04, 0.42, 0x8a4a22); B('flat', 0, 0.72, -0.2, 0.42, 0.34, 0.03, 0x8a4a22); legs(0.42, 0.42, 0.45); break;
    case 'teacherDesk':
      B('wood', 0, h - 0.03, 0, w, 0.06, d, 0xcfcfcf);
      for (const s of [-1, 1]) B('wood', s * (w / 2 - 0.03), (h - 0.06) / 2, 0, 0.06, h - 0.06, d, 0xbdbdbd);
      B('wood', 0, (h - 0.06) / 2 + 0.1, -d / 2 + 0.03, w - 0.12, h - 0.26, 0.04, 0xa8a8a8); break;
    case 'closet':
      B('wood', 0, h / 2, 0, w, h, d, 0x8a8a8a);
      B('flat', 0, h / 2, d / 2 + 0.003, 0.02, h - 0.1, 0.006, 0x0c0a08);
      for (const s of [-1, 1]) B('flat', s * 0.08, h * 0.5, d / 2 + 0.02, 0.03, 0.16, 0.03, 0xb0a880); break;
    case 'cabinet':
      B('wood', 0, h / 2, 0, w, h, d, 0x9a9a9a); B('flat', 0, h + 0.015, 0, w + 0.04, 0.03, d + 0.04, 0x3c3c3c);
      B('flat', 0, h / 2, d / 2 + 0.003, 0.015, h - 0.1, 0.006, 0x0c0a08); break;
    case 'lockers': {
      B('locker', 0, h / 2, 0, w, h, d);
      B('flat', 0, h + 0.02, 0, w, 0.04, d, 0x2b3a44);
      if (p.n >= 0) {
        // the locker you can hide in hangs slightly open
        const x = (p.n - 2.5) * 0.5;
        B('flat', x, h / 2, d / 2 + 0.004, 0.44, h - 0.12, 0.008, 0x06080a);
        const dm = m.clone().multiply(new THREE.Matrix4().makeRotationY(-0.55).setPosition(x - 0.22, 0, d / 2 + 0.01));
        b.box('locker', dm, 0.22, h / 2, 0, 0.44, h - 0.1, 0.02, 0xdde6ee);
      }
      break;
    }
    case 'shelf': {
      for (const s of [-1, 1]) B('wood', s * (w / 2 - 0.02), h / 2, 0, 0.04, h, d, 0x9c9c9c);
      B('wood', 0, h / 2, -d / 2 + 0.015, w, h, 0.03, 0x707070);
      const cols = [0x7a2a22, 0x2a4a6a, 0x3a5a32, 0x8a6a2a, 0x5a3a5a, 0x777777];
      for (let i = 0; i < 5; i++) {
        const y = 0.08 + i * (h - 0.1) / 5;
        B('wood', 0, y, 0, w - 0.08, 0.04, d, 0xb0b0b0);
        if (i === 4) continue;
        let x = -w / 2 + 0.1;
        while (x < w / 2 - 0.4) {
          const bw = rng.range(0.25, 0.8), bh = rng.range(0.2, 0.34);
          if (rng.chance(0.72)) B('flat', x + bw / 2, y + 0.02 + bh / 2, 0.02, bw, bh, d - 0.14, rng.pick(cols));
          x += bw + rng.range(0.02, 0.3);
        }
      }
      break;
    }
    case 'table': B('wood', 0, h - 0.03, 0, w, 0.06, d, 0xd8d8d8); for (const s of [-1, 1]) B('flat', s * (w / 2 - 0.25), (h - 0.06) / 2, 0, 0.06, h - 0.06, d - 0.2, 0x333333); break;
    case 'bench': B('wood', 0, h - 0.025, 0, w, 0.05, d, 0xbbbbbb); for (const s of [-1, 1]) B('flat', s * (w / 2 - 0.2), (h - 0.05) / 2, 0, 0.05, h - 0.05, d - 0.06, 0x333333); break;
    case 'labBench':
      B('flat', 0, (h - 0.05) / 2, 0, w - 0.1, h - 0.05, d - 0.1, 0x4a4f48); B('flat', 0, h - 0.025, 0, w, 0.05, d, 0x121212);
      B('flat', w / 2 - 0.5, h + 0.14, 0, 0.04, 0.28, 0.04, 0x9a9a9a); B('flat', -0.6, h + 0.09, 0.1, 0.1, 0.18, 0.1, 0x7fa8a0); B('flat', -0.3, h + 0.06, -0.15, 0.08, 0.12, 0.08, 0x8a6a2a); break;
    case 'bleacher':
      for (let i = 0; i < 4; i++) {
        const y = (i + 1) * h / 4, z = d / 2 - (i + 0.5) * d / 4;
        B('wood', 0, y - 0.03, z, w, 0.06, d / 4 - 0.03, 0xc8c8c8);
        if (i > 0) B('flat', 0, y - h / 8, z + d / 8, w, 0.03, 0.03, 0x333333);
      }
      for (let x = -w / 2 + 0.3; x <= w / 2; x += 2.1) { B('flat', x, h / 2, -d / 2 + 0.1, 0.06, h, 0.06, 0x333333); B('flat', x, h / 4, 0, 0.06, 0.06, d, 0x333333); }
      break;
    case 'tank': {
      const mm = m.clone().multiply(new THREE.Matrix4().makeTranslation(0, h / 2, 0));
      b.geom('rust', new THREE.CylinderGeometry(w / 2, w / 2, h, 12), mm, 0xffffff);
      B('flat', 0, 0.9, d / 2 - 0.02, 0.9, 0.5, 0.1, 0x1a1210);                     // furnace door (the glow sits in front of it)
      b.geom('rust', new THREE.CylinderGeometry(0.16, 0.16, 1.4, 6), m.clone().multiply(new THREE.Matrix4().makeTranslation(0, h + 0.3, 0)), 0x999999);
      break;
    }
    case 'crate': B('crate', 0, h / 2, 0, w, h, d); break;
    case 'partition': B('flat', 0, h / 2 + 0.15, 0, w, h - 0.15, d, 0x55665c); break;
    case 'toilet': B('flat', 0, 0.2, 0.05, 0.38, 0.4, 0.5, 0xc9cbc4); B('flat', 0, 0.55, -0.25, 0.44, 0.34, 0.18, 0xc9cbc4); break;
    case 'sink': B('flat', 0, 0.8, 0, w, 0.16, d, 0xc9cbc4); B('flat', 0, 0.4, -0.1, 0.1, 0.8, 0.1, 0x8a8c88); B('flat', 0, 1.45, -d / 2 + 0.01, 0.5, 0.6, 0.02, 0x1c2a30); break;
    case 'counter': B('flat', 0, (h - 0.04) / 2, 0, w, h - 0.04, d, 0x7a8088); B('flat', 0, h - 0.02, 0, w + 0.04, 0.04, d + 0.04, 0xa8adb2); break;
    case 'bed': B('flat', 0, 0.3, 0, w, 0.08, d, 0x8a8c88); legs(w, d, 0.3, 0x8a8c88); B('flat', 0, 0.42, 0, w - 0.06, 0.16, d - 0.06, 0xbfc4b8); B('flat', 0, 0.54, -d / 2 + 0.25, w - 0.3, 0.1, 0.35, 0xd6d6cc); break;
    case 'piano': B('flat', 0, h / 2, -0.1, w, h, d - 0.2, 0x111111); B('flat', 0, 0.72, d / 2 - 0.12, w - 0.1, 0.06, 0.24, 0x161616); B('flat', 0, 0.76, d / 2 - 0.1, w - 0.16, 0.02, 0.16, 0xd8d4c4); break;
    case 'pcDesk':
      B('wood', 0, h - 0.025, 0, w, 0.05, d, 0xcccccc); legs(w, d, h - 0.05);
      B('flat', 0, h + 0.24, -0.12, 0.5, 0.36, 0.05, 0x101214); B('flat', 0, h + 0.24, -0.09, 0.44, 0.3, 0.005, rng.chance(0.3) ? 0x1a2c28 : 0x05080a); B('flat', 0, h + 0.04, -0.12, 0.08, 0.08, 0.08, 0x101214);
      B('flat', 0, h + 0.012, 0.14, 0.4, 0.02, 0.14, 0x2a2a2a); break;
    case 'rubble': {
      for (let i = 0; i < 9; i++) {
        const mm = m.clone().multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rng.range(-0.6, 0.6), rng.range(0, 3), rng.range(-0.6, 0.6))).setPosition(rng.range(-w / 2 + 0.3, w / 2 - 0.3), rng.range(0.15, h - 0.2), rng.range(-d / 2 + 0.3, d / 2 - 0.5)));
        b.box(i % 3 ? 'concrete' : 'ceiling', mm, 0, 0, 0, rng.range(0.4, 1.1), rng.range(0.1, 0.4), rng.range(0.4, 0.9), 0xb8b8b8);
      }
      const beam = m.clone().multiply(new THREE.Matrix4().makeRotationZ(0.5).setPosition(0, h * 0.7, d / 2 - 0.3));
      b.box('wood', beam, 0, 0, 0, w + 0.6, 0.14, 0.14, 0x777777);
      B('flat', 0, 0.3, d / 2 - 0.05, 0.7, 0.6, 0.02, 0x020202);                    // the dark gap you crawl into
      break;
    }
    case 'vent':
      B('flat', 0, h / 2 + 0.05, -0.05, w + 0.08, h + 0.08, 0.02, 0x2a2e30); B('flat', 0, h / 2 + 0.05, -0.035, w, h, 0.02, 0x050607);
      for (let i = 0; i < 6; i++) B('flat', 0, 0.12 + i * 0.095, -0.02, w - 0.06, 0.035, 0.02, 0x6a7074); break;
    case 'hole':
      b.quad('decalHole', [[-w / 2 - 0.2, 0, 0], [w / 2 + 0.2, 0, 0], [w / 2 + 0.2, h + 0.4, 0], [-w / 2 - 0.2, h + 0.4, 0]].map(q => { const v = new THREE.Vector3(q[0], q[1], q[2] - d / 2 + 0.012).applyMatrix4(m); return [v.x, v.y, v.z]; }));
      for (let i = 0; i < 5; i++) B('concrete', rng.range(-0.7, 0.7), 0.06, rng.range(0.1, 0.5), rng.range(0.12, 0.35), 0.12, rng.range(0.12, 0.3), 0xb0b0b0); break;
    case 'couch': B('flat', 0, 0.25, 0.05, w, 0.3, d - 0.1, 0x5a3a32); B('flat', 0, 0.55, -d / 2 + 0.12, w, 0.5, 0.24, 0x4c302a); for (const s of [-1, 1]) B('flat', s * (w / 2 - 0.1), 0.42, 0, 0.2, 0.36, d, 0x4c302a); break;
    case 'hoop': B('flat', 0, 2.9, -0.2, 1.8, 1.1, 0.05, 0xbfc0b8); B('flat', 0, 2.75, -0.16, 0.6, 0.45, 0.01, 0x8a2a1a);
      for (const s of [-1, 1]) { B('flat', s * 0.22, 2.55, 0.05, 0.03, 0.03, 0.44, 0xd0601a); } B('flat', 0, 2.55, 0.27, 0.47, 0.03, 0.03, 0xd0601a); break;
    case 'board': B('flat', 0, 1.6, 0, w, h, 0.04, 0x1f3a2c); B('wood', 0, 0.97, 0.03, w + 0.1, 0.06, 0.1, 0x999999);
      for (let i = 0; i < 7; i++) B('flat', rng.range(-w / 2 + 0.4, w / 2 - 0.4), 1.6 + rng.range(-0.4, 0.4), 0.022, rng.range(0.2, 0.9), 0.02, 0.002, 0x9aa89e); break;
    case 'ladder':
      for (const sx of [-1, 1]) B('wood', sx * 0.24, h / 2, 0, 0.05, h, 0.05, 0xb0a890);
      for (let y = 0.3; y < h - 0.2; y += 0.32) B('wood', 0, y, 0, 0.48, 0.035, 0.035, 0xb0a890);
      B('flat', 0, h + 0.08 - 0.012, 0.25, 1.0, 0.02, 1.0, 0x020202);            // the gap in the ceiling it leads to
      break;
    case 'bin':
      B('flat', 0, 0.55, 0, w, 0.9, d, 0x2f4a3a); B('flat', 0, 0.3, d / 2 + 0.003, w - 0.2, 0.3, 0.006, 0x24382c);
      b.box('flat', m.clone().multiply(new THREE.Matrix4().makeRotationX(-0.1).setPosition(0, 1.06, 0)), 0, 0, 0, w + 0.06, 0.05, d + 0.06, 0x3a5a46);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) B('flat', sx * (w / 2 - 0.12), 0.06, sz * (d / 2 - 0.1), 0.06, 0.12, 0.12, 0x111111);
      break;
    case 'curtain':
      B('rust', 0, h - 0.03, 0, w + 0.2, 0.05, 0.05, 0x555555);
      for (let i = 0; i < 10; i++) { const x = -w / 2 + (i + 0.5) * w / 10; B('flat', x, (h - 0.1) / 2 + 0.03, i % 2 ? 0.05 : -0.05, w / 10 + 0.03, h - 0.12, 0.07, i % 2 ? 0x6e1218 : 0x54090f); }
      break;
    case 'vending':
      B('flat', 0, h / 2, 0, w, h, d, 0x1c2a3c); B('flat', -0.12, h * 0.58, d / 2 + 0.004, w - 0.4, h * 0.62, 0.008, 0x05080c);
      B('flat', w / 2 - 0.14, h * 0.62, d / 2 + 0.006, 0.14, 0.3, 0.01, 0x8a8f96); B('flat', -0.12, 0.22, d / 2 + 0.006, w - 0.45, 0.16, 0.01, 0x0a0d10);
      for (let i = 0; i < 4; i++) B('flat', -0.12, h * 0.34 + i * 0.3, d / 2 + 0.002, w - 0.44, 0.02, 0.01, 0x55606c);
      break;
    case 'cart': {
      legs(w, d, h, 0x666666); B('flat', 0, 0.2, 0, w, 0.03, d, 0x444444);
      for (let i = 0; i < 6; i++) b.geom('flat', new THREE.SphereGeometry(0.18, 8, 6), m.clone().multiply(new THREE.Matrix4().makeTranslation(rng.range(-0.35, 0.35), 0.4 + (i > 2 ? 0.3 : 0), rng.range(-0.2, 0.2))), 0xc0281c);
      break;
    }
  }
}

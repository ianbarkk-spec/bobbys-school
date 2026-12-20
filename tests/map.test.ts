import { describe, expect, it } from 'vitest';
import { getMap, roomAt } from '../src/sim/map';
import { getNav } from '../src/sim/sim';
import { segHitsRect } from '../src/sim/geom';

const map = getMap();
const nav = getNav(map);

describe('the school map', () => {
  it('has every required kind of room', () => {
    const kinds = new Set(map.rooms.map(r => r.kind));
    for (const k of ['class', 'hall', 'cafeteria', 'gym', 'library', 'bath', 'lab', 'principal', 'stair', 'boiler'])
      expect(kinds.has(k as any), k).toBe(true);
  });
  it('has every kind of hiding spot', () => {
    const kinds = new Set(map.spots.map(s => s.kind));
    for (const k of ['locker', 'closet', 'cabinet', 'desk', 'stall', 'vent', 'hole', 'rubble', 'ceiling', 'bin', 'piano', 'curtain', 'furnace', 'vending']) expect(kinds.has(k as any), k).toBe(true);
    expect(map.spots.length).toBeGreaterThan(60);
    expect(map.notePlaces.length).toBe(6);
    expect(map.itemPlaces.length).toBeGreaterThan(30);
  });
  it('has three safe rooms and no hiding spots or fuses inside them', () => {
    expect(map.safeRooms.length).toBe(3);
    for (const s of map.spots) expect(map.rooms[s.room].safe).toBe(false);
    for (const f of map.fusePlaces) expect(roomAt(map, f.x, f.z)!.safe).toBe(false);
    expect(map.fusePlaces.length).toBeGreaterThanOrEqual(12);
  });
  it('lets a player walk from the start to every room, hiding spot and fuse place', () => {
    const s = map.playerStarts[0];
    for (const r of map.rooms) {
      if (r.kind === 'exit') continue;
      expect(nav.all.pathLength(s.x, s.z, (r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2), r.name).toBeLessThan(400);
    }
    for (const sp of map.spots) expect(nav.all.pathLength(s.x, s.z, sp.ax, sp.az), 'spot ' + sp.id + ' ' + sp.kind).toBeLessThan(400);
    for (const f of map.fusePlaces) expect(nav.all.pathLength(s.x, s.z, f.x, f.z)).toBeLessThan(400);
  });
  it('lets Bobby reach every room except safe rooms and the exit', () => {
    const b = map.bobbyStarts[0];
    for (const r of map.rooms) {
      const cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2;
      if (r.safe || r.kind === 'exit') expect(nav.bobby.isWalkable(cx, cz), r.name).toBe(false);
      else expect(nav.bobby.pathLength(b.x, b.z, cx, cz), r.name).toBeLessThan(400);
    }
  });
  it('never routes a path through a wall or furniture', () => {
    const solid = (map.walls as any[]).concat(map.props.filter(p => p.solid));
    const pts = map.rooms.filter(r => !r.safe && r.kind !== 'exit').map(r => nav.bobby.nearest((r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2));
    for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j += 3) {
      const path = nav.bobby.findPath(pts[i].x, pts[i].z, pts[j].x, pts[j].z)!;
      expect(path).toBeTruthy();
      for (let k = 1; k < path.length; k++)
        for (const o of solid) {
          const hit = segHitsRect(path[k - 1].x, path[k - 1].z, path[k].x, path[k].z, { x0: o.x0 - 0.3, x1: o.x1 + 0.3, z0: o.z0 - 0.3, z1: o.z1 + 0.3 });
          if (hit) throw new Error(`path ${i}->${j} segment ${k} crosses an obstacle`);
        }
    }
  });
});

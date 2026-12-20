// Collision. Rapier's character controller slides the player along walls, furniture and closed doors.
// The floor height comes from the map (the school is 2.5D), so nobody can ever fall through anything.
import RAPIER from '@dimforge/rapier3d-compat';
import { SchoolMap, WALL_T, floorY, gapRect } from '../sim/map';

const G_WORLD = 0x0001, G_BOBBY_ONLY = 0x0002, G_CHAR = 0x0004;
const groups = (member: number, filter: number) => ((member << 16) | filter) >>> 0;

export class Physics {
  private world!: RAPIER.World;
  private ctrl!: RAPIER.KinematicCharacterController;
  private body!: RAPIER.Collider;
  private doorCols = new Map<number, RAPIER.Collider>();
  private filter = groups(G_CHAR, G_WORLD);
  private half = 0.6; private radius = 0.3;

  static async create(map: SchoolMap): Promise<Physics> {
    await RAPIER.init();
    const p = new Physics(map);
    return p;
  }

  private constructor(private map: SchoolMap) {
    const w = (this.world = new RAPIER.World({ x: 0, y: 0, z: 0 }));
    const solid = groups(G_WORLD, 0xffff), bobbyOnly = groups(G_BOBBY_ONLY, 0xffff);
    const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, g: number) =>
      w.createCollider(RAPIER.ColliderDesc.cuboid((x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2)
        .setTranslation((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2).setCollisionGroups(g));
    for (const wl of map.walls) box(wl.x0, wl.x1, wl.y0 - 0.5, wl.y1 + 0.5, wl.z0, wl.z1, solid);
    for (const p of map.props) if (p.solid) box(p.x0, p.x1, p.y, p.y + Math.max(p.h, 0.6), p.z0, p.z1, solid);
    for (const g of map.gaps) {
      const r = gapRect(g);
      if (g.door) this.doorCols.set(g.id, box(r.x0, r.x1, g.y, g.y + 2.4, r.z0, r.z1, solid));
      // Bobby is too big for safe rooms and the way out: an invisible barrier only he collides with
      if (g.safeRoom >= 0 || g.exit) box(r.x0 - 0.05, r.x1 + 0.05, g.y, g.y + 3, r.z0 - 0.05, r.z1 + 0.05, bobbyOnly);
    }
    this.ctrl = w.createCharacterController(0.02);
    this.ctrl.setSlideEnabled(true);
    this.ctrl.setApplyImpulsesToDynamicBodies(false);
    this.setShape(false);
    w.step();
  }

  /** Runner or Bobby body. */
  setShape(bobby: boolean) {
    if (this.body) this.world.removeCollider(this.body, false);
    this.radius = bobby ? 0.42 : 0.3; this.half = bobby ? 0.5 : 0.45;
    this.filter = groups(G_CHAR, bobby ? G_WORLD | G_BOBBY_ONLY : G_WORLD);
    this.body = this.world.createCollider(RAPIER.ColliderDesc.capsule(this.half, this.radius).setCollisionGroups(groups(G_CHAR, 0)));
    this.world.step();
  }

  setDoor(id: number, open: boolean) {
    const c = this.doorCols.get(id);
    if (c && c.isEnabled() === open) { c.setEnabled(!open); this.dirty = true; }
  }
  private dirty = false;

  /** Try to move by (dx, dz) from (x, z). Returns where the body actually ends up. */
  move(x: number, z: number, dx: number, dz: number): { x: number; z: number } {
    if (this.dirty) { this.world.step(); this.dirty = false; }
    const y = floorY(this.map, x, z) + this.half + this.radius + 0.05;
    this.body.setTranslation({ x, y, z });
    this.ctrl.computeColliderMovement(this.body, { x: dx, y: 0, z: dz }, undefined, this.filter);
    const m = this.ctrl.computedMovement();
    return { x: x + m.x, z: z + m.z };
  }
}
export { WALL_T };

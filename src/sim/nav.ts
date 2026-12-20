// Navigation mesh: the walkable floor is cut into rectangles (convex polygons),
// neighbours are joined by portals, A* finds the polygon route and a funnel pass
// pulls the route tight around corners.
import { Rect, V2 } from './geom';

interface Portal { to: number; ax: number; az: number; bx: number; bz: number }
interface Poly extends Rect { portals: Portal[] }

export class NavMesh {
  readonly polys: Poly[] = [];
  private xs: number[]; private zs: number[];
  private nx: number; private nz: number;
  private cell: Int32Array; // polygon id per grid cell, -1 = blocked

  constructor(walkable: Rect[], obstacles: Rect[], radius: number) {
    const infl = obstacles.map(o => ({ x0: o.x0 - radius, x1: o.x1 + radius, z0: o.z0 - radius, z1: o.z1 + radius }));
    const xs: number[] = [], zs: number[] = [];
    for (const r of walkable.concat(infl)) { xs.push(r.x0, r.x1); zs.push(r.z0, r.z1); }
    this.xs = uniq(xs); this.zs = uniq(zs);
    const nx = (this.nx = this.xs.length - 1), nz = (this.nz = this.zs.length - 1);
    const ok = new Uint8Array(nx * nz);
    const fill = (r: Rect, v: number) => {
      const i0 = lower(this.xs, r.x0), i1 = lower(this.xs, r.x1), j0 = lower(this.zs, r.z0), j1 = lower(this.zs, r.z1);
      for (let j = j0; j < j1; j++) ok.fill(v, j * nx + i0, j * nx + i1);
    };
    for (const r of walkable) fill(r, 1);
    for (const r of infl) fill(r, 0);

    // merge cells into rectangles: horizontal runs, then stack identical runs vertically
    this.cell = new Int32Array(nx * nz).fill(-1);
    let open = new Map<number, number>(); // key i0*nx+i1 -> poly id (from the previous row)
    for (let j = 0; j < nz; j++) {
      const next = new Map<number, number>();
      let i = 0;
      while (i < nx) {
        if (!ok[j * nx + i]) { i++; continue; }
        const i0 = i;
        while (i < nx && ok[j * nx + i]) i++;
        const key = i0 * (nx + 1) + i;
        let id = open.get(key);
        if (id === undefined) {
          id = this.polys.length;
          this.polys.push({ x0: this.xs[i0], x1: this.xs[i], z0: this.zs[j], z1: this.zs[j + 1], portals: [] });
        } else this.polys[id].z1 = this.zs[j + 1];
        next.set(key, id);
        this.cell.fill(id, j * nx + i0, j * nx + i);
      }
      open = next;
    }
    // portals
    const link = (a: number, b: number, ax: number, az: number, bx: number, bz: number) => {
      const ps = this.polys[a].portals;
      const last = ps[ps.length - 1];
      if (last && last.to === b && Math.abs(last.bx - ax) < 1e-6 && Math.abs(last.bz - az) < 1e-6) { last.bx = bx; last.bz = bz; }
      else ps.push({ to: b, ax, az, bx, bz });
    };
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const a = this.cell[j * nx + i];
      if (a < 0) continue;
      if (j + 1 < nz) {
        const b = this.cell[(j + 1) * nx + i];
        if (b >= 0 && b !== a) { link(a, b, this.xs[i], this.zs[j + 1], this.xs[i + 1], this.zs[j + 1]); link(b, a, this.xs[i], this.zs[j + 1], this.xs[i + 1], this.zs[j + 1]); }
      }
    }
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
      const a = this.cell[j * nx + i];
      if (a < 0 || i + 1 >= nx) continue;
      const b = this.cell[j * nx + i + 1];
      if (b >= 0 && b !== a) { link(a, b, this.xs[i + 1], this.zs[j], this.xs[i + 1], this.zs[j + 1]); link(b, a, this.xs[i + 1], this.zs[j], this.xs[i + 1], this.zs[j + 1]); }
    }
  }

  polyAt(x: number, z: number): number {
    if (x < this.xs[0] || z < this.zs[0] || x >= this.xs[this.nx] || z >= this.zs[this.nz]) return -1;
    const i = lower(this.xs, x + 1e-9) - 1, j = lower(this.zs, z + 1e-9) - 1;
    if (i < 0 || j < 0 || i >= this.nx || j >= this.nz) return -1;
    return this.cell[j * this.nx + i];
  }
  isWalkable(x: number, z: number) { return this.polyAt(x, z) >= 0; }

  /** Closest walkable point (and its polygon). */
  nearest(x: number, z: number): { x: number; z: number; poly: number } {
    const p = this.polyAt(x, z);
    if (p >= 0) return { x, z, poly: p };
    let best = -1, bd = Infinity, bx = x, bz = z;
    for (let k = 0; k < this.polys.length; k++) {
      const r = this.polys[k];
      const cx = Math.min(Math.max(x, r.x0 + 0.02), r.x1 - 0.02), cz = Math.min(Math.max(z, r.z0 + 0.02), r.z1 - 0.02);
      const d = (cx - x) * (cx - x) + (cz - z) * (cz - z);
      if (d < bd) { bd = d; best = k; bx = cx; bz = cz; }
    }
    return { x: bx, z: bz, poly: best };
  }

  /** Shortest route from a to b as a list of points, or null if there is none. */
  findPath(ax: number, az: number, bx: number, bz: number): V2[] | null {
    const s = this.nearest(ax, az), g = this.nearest(bx, bz);
    if (s.poly < 0 || g.poly < 0) return null;
    if (s.poly === g.poly) return [{ x: s.x, z: s.z }, { x: g.x, z: g.z }];
    const n = this.polys.length;
    const gCost = new Float32Array(n).fill(Infinity);
    const from = new Int32Array(n).fill(-1);
    const via = new Int32Array(n).fill(-1);
    const ex = new Float32Array(n), ez = new Float32Array(n);
    const closed = new Uint8Array(n);
    const heap: number[] = [], hf: number[] = [];
    const push = (id: number, f: number) => {
      let i = heap.length; heap.push(id); hf.push(f);
      while (i > 0) { const p = (i - 1) >> 1; if (hf[p] <= f) break; heap[i] = heap[p]; hf[i] = hf[p]; i = p; }
      heap[i] = id; hf[i] = f;
    };
    const pop = () => {
      const top = heap[0], id = heap.pop()!, f = hf.pop()!;
      const len = heap.length;
      if (len) {
        let i = 0;
        for (;;) {
          let c = i * 2 + 1; if (c >= len) break;
          if (c + 1 < len && hf[c + 1] < hf[c]) c++;
          if (hf[c] >= f) break;
          heap[i] = heap[c]; hf[i] = hf[c]; i = c;
        }
        heap[i] = id; hf[i] = f;
      }
      return top;
    };
    gCost[s.poly] = 0; ex[s.poly] = s.x; ez[s.poly] = s.z;
    push(s.poly, 0);
    let found = false;
    while (heap.length) {
      const cur = pop();
      if (closed[cur]) continue;
      closed[cur] = 1;
      if (cur === g.poly) { found = true; break; }
      const ps = this.polys[cur].portals;
      for (let k = 0; k < ps.length; k++) {
        const p = ps[k];
        if (closed[p.to]) continue;
        // enter through the point on the portal closest to where we are
        const mx = clampTo(ex[cur], p.ax, p.bx), mz = clampTo(ez[cur], p.az, p.bz);
        const c = gCost[cur] + Math.hypot(mx - ex[cur], mz - ez[cur]) + 0.01;
        if (c < gCost[p.to]) {
          gCost[p.to] = c; from[p.to] = cur; via[p.to] = k; ex[p.to] = mx; ez[p.to] = mz;
          push(p.to, c + Math.hypot(g.x - mx, g.z - mz));
        }
      }
    }
    if (!found) return null;
    // collect portals from start to goal
    const chain: { p: Portal; src: Rect }[] = [];
    for (let c = g.poly; c !== s.poly; c = from[c]) chain.push({ p: this.polys[from[c]].portals[via[c]], src: this.polys[from[c]] });
    chain.reverse();
    return funnel(s, g, chain);
  }

  pathLength(ax: number, az: number, bx: number, bz: number): number {
    const p = this.findPath(ax, az, bx, bz);
    if (!p) return Infinity;
    let d = 0;
    for (let i = 1; i < p.length; i++) d += Math.hypot(p[i].x - p[i - 1].x, p[i].z - p[i - 1].z);
    return d;
  }
}

const clampTo = (v: number, a: number, b: number) => (a < b ? Math.min(Math.max(v, a), b) : Math.min(Math.max(v, b), a));

function funnel(start: V2, goal: V2, chain: { p: Portal; src: Rect }[]): V2[] {
  // left/right of each portal relative to the direction of travel
  const L: V2[] = [{ x: start.x, z: start.z }], R: V2[] = [{ x: start.x, z: start.z }];
  for (const { p, src } of chain) {
    const mx = (p.ax + p.bx) / 2, mz = (p.az + p.bz) / 2;
    // portals are axis aligned, so the travel direction is the portal's normal, pointing out of the polygon we are leaving
    const horizontal = Math.abs(p.az - p.bz) < 1e-9;
    let dx = 0, dz = 0;
    if (horizontal) dz = Math.abs(mz - src.z1) < 1e-6 ? 1 : -1; else dx = Math.abs(mx - src.x1) < 1e-6 ? 1 : -1;
    const side = dx * (p.az - mz) - dz * (p.ax - mx);
    const a = { x: p.ax, z: p.az }, b = { x: p.bx, z: p.bz };
    // keep a hair away from the portal ends so the path never scrapes a corner exactly
    const len = Math.hypot(b.x - a.x, b.z - a.z), e = Math.min(0.05, len / 4) / (len || 1);
    const a2 = { x: a.x + (b.x - a.x) * e, z: a.z + (b.z - a.z) * e }, b2 = { x: b.x + (a.x - b.x) * e, z: b.z + (a.z - b.z) * e };
    if (side > 0) { L.push(a2); R.push(b2); } else { L.push(b2); R.push(a2); }
  }
  L.push({ x: goal.x, z: goal.z }); R.push({ x: goal.x, z: goal.z });

  const tri = (a: V2, b: V2, c: V2) => (c.x - a.x) * (b.z - a.z) - (b.x - a.x) * (c.z - a.z);
  const eq = (a: V2, b: V2) => Math.abs(a.x - b.x) < 1e-7 && Math.abs(a.z - b.z) < 1e-7;
  const out: V2[] = [{ x: start.x, z: start.z }];
  let apex = L[0], left = L[0], right = R[0];
  let ai = 0, li = 0, ri = 0;
  for (let i = 1; i < L.length; i++) {
    const nl = L[i], nr = R[i];
    if (tri(apex, right, nr) <= 0) {
      if (eq(apex, right) || tri(apex, left, nr) > 0) { right = nr; ri = i; }
      else {
        out.push(left); apex = left; ai = li; left = apex; right = apex; li = ai; ri = ai; i = ai; continue;
      }
    }
    if (tri(apex, left, nl) >= 0) {
      if (eq(apex, left) || tri(apex, right, nl) < 0) { left = nl; li = i; }
      else {
        out.push(right); apex = right; ai = ri; left = apex; right = apex; li = ai; ri = ai; i = ai; continue;
      }
    }
  }
  const last = out[out.length - 1];
  if (!eq(last, goal)) out.push({ x: goal.x, z: goal.z });
  return out;
}

function uniq(a: number[]): number[] {
  a.sort((p, q) => p - q);
  const out: number[] = [];
  for (const v of a) if (!out.length || v - out[out.length - 1] > 1e-4) out.push(v);
  return out;
}
/** First index whose value is >= v (within tolerance). */
function lower(a: number[], v: number): number {
  let lo = 0, hi = a.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < v - 1e-5) lo = m + 1; else hi = m; }
  return lo;
}

// Grid A* with 8-way moves, then string-pulling to straighten the path.
// Deterministic: ties are broken by insertion order, never by object identity.

import { cellBlocked, cellX, cellZ, colOf, lineOfSight, nearestOpen, rowOf, type NavGrid } from '../shared/map/grid';

const SQRT2 = Math.SQRT2;
/** Give up searching after this many expansions and head for the closest point found. */
const MAX_EXPANSIONS = 40000;

/** Binary min-heap of cell indices, keyed by f, ties broken by insertion order. */
class Heap {
  private idx: number[] = [];
  private f: number[] = [];
  private seq: number[] = [];
  private n = 0;
  get size(): number {
    return this.idx.length;
  }
  push(i: number, f: number): void {
    this.idx.push(i);
    this.f.push(f);
    this.seq.push(this.n++);
    this.up(this.idx.length - 1);
  }
  pop(): number {
    const top = this.idx[0]!;
    const li = this.idx.pop()!, lf = this.f.pop()!, ls = this.seq.pop()!;
    if (this.idx.length > 0) {
      this.idx[0] = li;
      this.f[0] = lf;
      this.seq[0] = ls;
      this.down(0);
    }
    return top;
  }
  private less(a: number, b: number): boolean {
    const fa = this.f[a]!, fb = this.f[b]!;
    return fa < fb || (fa === fb && this.seq[a]! < this.seq[b]!);
  }
  private swap(a: number, b: number): void {
    [this.idx[a], this.idx[b]] = [this.idx[b]!, this.idx[a]!];
    [this.f[a], this.f[b]] = [this.f[b]!, this.f[a]!];
    [this.seq[a], this.seq[b]] = [this.seq[b]!, this.seq[a]!];
  }
  private up(i: number): void {
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.less(i, p)) break;
      this.swap(i, p);
      i = p;
    }
  }
  private down(i: number): void {
    const n = this.idx.length;
    for (;;) {
      const l = 2 * i + 1, r = l + 1;
      let m = i;
      if (l < n && this.less(l, m)) m = l;
      if (r < n && this.less(r, m)) m = r;
      if (m === i) break;
      this.swap(i, m);
      i = m;
    }
  }
}

const octile = (dc: number, dr: number): number => {
  dc = Math.abs(dc);
  dr = Math.abs(dr);
  return Math.max(dc, dr) + (SQRT2 - 1) * Math.min(dc, dr);
};

/**
 * Waypoints from (sx, sz) toward (gx, gz) as a flat [x, z, x, z, ...] list,
 * not including the start. If the goal is blocked, the path ends at the
 * nearest open point; if it is unreachable, at the closest reachable point.
 * Returns an empty list if there is nowhere to go.
 */
export function findPath(g: NavGrid, sx: number, sz: number, gx: number, gz: number): number[] {
  const goal = nearestOpen(g, gx, gz);
  if (!goal) return [];
  // A unit pushed slightly into a blocked cell plans from the nearest open one.
  const start = nearestOpen(g, sx, sz) ?? { x: sx, z: sz };
  if (lineOfSight(g, start.x, start.z, goal.x, goal.z)) return finish(g, sx, sz, start, [goal.x, goal.z]);

  const cols = g.cols, n = cols * g.rows;
  const sc = colOf(g, start.x), sr = rowOf(g, start.z), tc = colOf(g, goal.x), tr = rowOf(g, goal.z);
  const s = sr * cols + sc, t = tr * cols + tc;
  const gScore = new Float64Array(n).fill(Infinity);
  const came = new Int32Array(n).fill(-1);
  const closed = new Uint8Array(n);
  const heap = new Heap();
  gScore[s] = 0;
  heap.push(s, octile(tc - sc, tr - sr));
  let best = s, bestH = Infinity, expansions = 0;

  while (heap.size > 0 && expansions < MAX_EXPANSIONS) {
    const cur = heap.pop();
    if (closed[cur]) continue;
    closed[cur] = 1;
    expansions++;
    const c = cur % cols, r = (cur - c) / cols;
    const h = octile(tc - c, tr - r);
    if (h < bestH) {
      bestH = h;
      best = cur;
    }
    if (cur === t) break;
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const nc = c + dc, nr = r + dr;
        if (cellBlocked(g, nc, nr)) continue;
        // No cutting corners: a diagonal step needs both side cells open.
        if (dc !== 0 && dr !== 0 && (cellBlocked(g, c + dc, r) || cellBlocked(g, c, r + dr))) continue;
        const ni = nr * cols + nc;
        if (closed[ni]) continue;
        const ng = gScore[cur]! + (dc !== 0 && dr !== 0 ? SQRT2 : 1);
        if (ng < gScore[ni]!) {
          gScore[ni] = ng;
          came[ni] = cur;
          heap.push(ni, ng + octile(tc - nc, tr - nr));
        }
      }
    }
  }

  const end = closed[t] ? t : best;
  const cells: number[] = [];
  for (let i = end; i !== -1 && i !== s; i = came[i]!) cells.push(i);
  cells.reverse();
  const pts: number[] = [];
  for (const i of cells) {
    const c = i % cols;
    pts.push(cellX(g, c), cellZ(g, (i - c) / cols));
  }
  if (end === t && pts.length >= 2) {
    pts[pts.length - 2] = goal.x;
    pts[pts.length - 1] = goal.z;
  }
  return finish(g, sx, sz, start, pts);
}

/** Prepend the open start point if the unit was nudged off it, then straighten. */
function finish(g: NavGrid, sx: number, sz: number, start: { x: number; z: number }, pts: number[]): number[] {
  const out: number[] = [];
  if (start.x !== sx || start.z !== sz) out.push(start.x, start.z);
  return out.concat(stringPull(g, start.x, start.z, pts));
}

/** Drop every waypoint that can be skipped by walking straight to a later one. */
export function stringPull(g: NavGrid, sx: number, sz: number, pts: number[]): number[] {
  const out: number[] = [];
  let ax = sx, az = sz, i = 0;
  const m = pts.length / 2;
  while (i < m) {
    let j = m - 1;
    while (j > i && !lineOfSight(g, ax, az, pts[2 * j]!, pts[2 * j + 1]!)) j--;
    ax = pts[2 * j]!;
    az = pts[2 * j + 1]!;
    out.push(ax, az);
    i = j + 1;
  }
  return out;
}

// A uniform grid of buckets for "which units are near here?" queries.
// Rebuilt each tick: cheap, and never stored in the state.
//
// Buckets fill in unit order (id order), and queries visit buckets in a fixed
// order, so results come out the same on every run.

import { unitDef } from '../shared/data/units';
import type { Unit } from './state';

const CELL = 4;

export interface SpatialIndex {
  buckets: Map<number, Unit[]>;
}

const key = (cx: number, cz: number): number => (cx + 4096) * 8192 + (cz + 4096);

export function buildIndex(units: readonly Unit[]): SpatialIndex {
  const buckets = new Map<number, Unit[]>();
  for (const u of units) {
    if (u.dead) continue;
    const k = key(Math.floor(u.x / CELL), Math.floor(u.z / CELL));
    const b = buckets.get(k);
    if (b) b.push(u);
    else buckets.set(k, [u]);
  }
  return { buckets };
}

/** Call `fn` for every unit whose position may lie within `r` of (x, z). Callers check the exact distance. */
export function forNear(idx: SpatialIndex, x: number, z: number, r: number, fn: (u: Unit) => void): void {
  const c0 = Math.floor((x - r) / CELL), c1 = Math.floor((x + r) / CELL);
  const r0 = Math.floor((z - r) / CELL), r1 = Math.floor((z + r) / CELL);
  for (let cx = c0; cx <= c1; cx++) {
    for (let cz = r0; cz <= r1; cz++) {
      const b = idx.buckets.get(key(cx, cz));
      if (b) for (const u of b) fn(u);
    }
  }
}

/** Enemies of `team` that spells can hit (not structures), within `r` of a point (to their edge), in id order. */
export function enemiesNear(idx: SpatialIndex, team: number, x: number, z: number, r: number): Unit[] {
  const out: Unit[] = [];
  forNear(idx, x, z, r + 3, (o) => {
    if (o.dead || o.team === team || unitDef(o.kind).category === 'structure') return;
    if (Math.hypot(o.x - x, o.z - z) - unitDef(o.kind).radius <= r) out.push(o);
  });
  return out.sort((a, b) => a.id - b.id);
}

// Fog of war: what each team can see.
//
// Each team's vision is a grid over the map, one byte per cell: 1 where at
// least one of its units can see, 0 elsewhere. The backend works it out every
// tick (it decides what bots know and what goes in the player's snapshot);
// the frontend draws the fog and the minimap from the copy in the snapshot.

import { unitDef, type UnitCategory } from './data/units';
import type { MapSpec } from './map/spec';
import type { FogState } from './protocol';

/** Size of a vision cell, in world units. */
export const VISION_CELL = 1;

/** How far each kind of unit sees. */
const SIGHT: Record<UnitCategory, number> = { hero: 11, creep: 8, structure: 10, neutral: 0 };
const SIGHT_KIND: Record<string, number> = { core: 13, guard: 7, hexWard: 7 };

export const sightOf = (kind: string): number => SIGHT_KIND[kind] ?? SIGHT[unitDef(kind).category];

/** One team's vision: the same shape as the fog the snapshot carries. */
export type VisionGrid = FogState;

export function newVision(map: Pick<MapSpec, 'w' | 'h'>): VisionGrid {
  const w = Math.ceil(map.w / VISION_CELL), h = Math.ceil(map.h / VISION_CELL);
  return { w, h, x0: -map.w / 2, z0: -map.h / 2, cell: VISION_CELL, data: new Uint8Array(w * h) };
}

// Half-widths of a disc's rows, by radius in cells.
const discs = new Map<number, Int16Array>();
function disc(r: number): Int16Array {
  let d = discs.get(r);
  if (!d) {
    d = new Int16Array(2 * r + 1);
    for (let dz = -r; dz <= r; dz++) d[dz + r] = Math.floor(Math.sqrt(r * r + r - dz * dz));
    discs.set(r, d);
  }
  return d;
}

/** Mark what a unit standing at (x, z) with the given sight can see. */
export function reveal(g: VisionGrid, x: number, z: number, sight: number): void {
  if (sight <= 0) return;
  const cx = Math.floor((x - g.x0) / g.cell), cz = Math.floor((z - g.z0) / g.cell);
  const r = Math.round(sight / g.cell), d = disc(r);
  for (let dz = -r; dz <= r; dz++) {
    const iz = cz + dz;
    if (iz < 0 || iz >= g.h) continue;
    const half = d[dz + r]!, a = Math.max(0, cx - half), b = Math.min(g.w, cx + half + 1);
    if (a < b) g.data.fill(1, iz * g.w + a, iz * g.w + b);
  }
}

export function canSee(g: VisionGrid, x: number, z: number): boolean {
  const ix = Math.floor((x - g.x0) / g.cell), iz = Math.floor((z - g.z0) / g.cell);
  return ix >= 0 && iz >= 0 && ix < g.w && iz < g.h && g.data[iz * g.w + ix] === 1;
}

// The navigation grid: which cells a unit's centre may occupy.
//
// Obstacles are inflated by NAV_CLEARANCE when the grid is built, so a unit
// whose centre stays on open cells keeps roughly that much distance from walls.

import { structureRadius } from '../data/units';
import { pointInRect, type MapSpec } from './spec';

export const NAV_CLEARANCE = 0.45;

export interface NavGrid {
  cols: number;
  rows: number;
  cell: number;
  /** World position of the corner of cell (0, 0). */
  ox: number;
  oz: number;
  /** 1 = blocked, 0 = open. Index = row * cols + col. */
  blocked: Uint8Array;
}

export function buildNavGrid(spec: MapSpec, clearance = NAV_CLEARANCE): NavGrid {
  const cols = Math.round(spec.w / spec.cell), rows = Math.round(spec.h / spec.cell);
  const g: NavGrid = { cols, rows, cell: spec.cell, ox: -spec.w / 2, oz: -spec.h / 2, blocked: new Uint8Array(cols * rows) };
  const hw = spec.w / 2 - clearance, hh = spec.h / 2 - clearance;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = g.ox + (c + 0.5) * g.cell, z = g.oz + (r + 0.5) * g.cell;
      let b = Math.abs(x) > hw || Math.abs(z) > hh;
      for (let i = 0; !b && i < spec.obstacles.length; i++) b = pointInRect(spec.obstacles[i]!, x, z, clearance);
      g.blocked[r * cols + c] = b ? 1 : 0;
    }
  }
  // Circles are stamped onto just the cells they cover: maps have hundreds of trees.
  for (const k of spec.blockers) stampCircle(g, k.x, k.z, k.r + clearance);
  for (const s of spec.structures) stampCircle(g, s.x, s.z, structureRadius(s.kind) + clearance);
  return g;
}

function stampCircle(g: NavGrid, x: number, z: number, r: number): void {
  const c0 = Math.max(0, colOf(g, x - r)), c1 = Math.min(g.cols - 1, colOf(g, x + r));
  const r0 = Math.max(0, rowOf(g, z - r)), r1 = Math.min(g.rows - 1, rowOf(g, z + r));
  for (let row = r0; row <= r1; row++) {
    for (let c = c0; c <= c1; c++) {
      if ((cellX(g, c) - x) ** 2 + (cellZ(g, row) - z) ** 2 <= r * r) g.blocked[row * g.cols + c] = 1;
    }
  }
}

export const colOf = (g: NavGrid, x: number): number => Math.floor((x - g.ox) / g.cell);
export const rowOf = (g: NavGrid, z: number): number => Math.floor((z - g.oz) / g.cell);
export const cellX = (g: NavGrid, c: number): number => g.ox + (c + 0.5) * g.cell;
export const cellZ = (g: NavGrid, r: number): number => g.oz + (r + 0.5) * g.cell;

export function cellBlocked(g: NavGrid, c: number, r: number): boolean {
  return c < 0 || r < 0 || c >= g.cols || r >= g.rows || g.blocked[r * g.cols + c] === 1;
}

/** Whether a unit centred at (x, z) would be in a blocked cell. Outside the map counts as blocked. */
export function isBlocked(g: NavGrid, x: number, z: number): boolean {
  return cellBlocked(g, colOf(g, x), rowOf(g, z));
}

/** Whether a unit can walk straight from one point to another. */
export function lineOfSight(g: NavGrid, x0: number, z0: number, x1: number, z1: number): boolean {
  const dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz);
  // Sample at a quarter cell: fine enough that a straight line can't slip
  // diagonally between two blocked cells unnoticed.
  const n = Math.max(1, Math.ceil(len / (g.cell * 0.25)));
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    if (isBlocked(g, x0 + dx * t, z0 + dz * t)) return false;
  }
  return true;
}

/** The centre of the open cell nearest to (x, z), or null if the whole grid is blocked. */
export function nearestOpen(g: NavGrid, x: number, z: number): { x: number; z: number } | null {
  const c0 = colOf(g, x), r0 = rowOf(g, z);
  if (!cellBlocked(g, c0, r0)) return { x, z };
  const maxR = Math.max(g.cols, g.rows);
  for (let ring = 1; ring < maxR; ring++) {
    let best: { x: number; z: number } | null = null, bestD = Infinity;
    for (let dr = -ring; dr <= ring; dr++) {
      for (let dc = -ring; dc <= ring; dc++) {
        if (Math.max(Math.abs(dr), Math.abs(dc)) !== ring) continue;
        const c = c0 + dc, r = r0 + dr;
        if (cellBlocked(g, c, r)) continue;
        const cx = cellX(g, c), cz = cellZ(g, r), d = (cx - x) ** 2 + (cz - z) ** 2;
        if (d < bestD) {
          bestD = d;
          best = { x: cx, z: cz };
        }
      }
    }
    if (best) return best;
  }
  return null;
}

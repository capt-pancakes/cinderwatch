// The full map: three lanes, a river and a jungle.
//
// Team 0's base is at the bottom left (-x, +z), team 1's at the top right.
// Lanes are numbered 0 (top: up the left side, then along the top), 1 (mid,
// the diagonal) and 2 (bottom: along the bottom, then up the right side).
// The river runs along the other diagonal, from top left to bottom right.
//
// Like the one-lane map, the layout is point-symmetric through the centre:
// team 0's half is generated and mirrored with (x, z) -> (-x, -z). Mirroring
// maps the top lane onto the bottom lane (run backwards) and mid onto itself,
// so team 1's tower in lane L is the mirror of team 0's in lane 2 - L.

import { fbm } from '../noise';
import { rngCreate, rngFloat, rngRange, type RngState } from '../rng';
import { catmull, polyAt, polyLength, polyNearest, relax, resample, segDist, type P2 } from './curve';
import { LANE_STEP } from './lane';
import type { CampSize, CampSpec, Circle, MapSpec, StructureSpec } from './spec';

const SIZE = 96;
const W = SIZE / 2;
/** Each core sits at (-BASE, +BASE) or (+BASE, -BASE). */
const BASE = 38;
/** Keep this clear of trees on each side of a lane. */
const LANE_CLEAR = 4.5;
/** Towers stand this far along their lane from their core: inner, then outer. */
const TOWER_AT = [16, 34];
const RIVER_HALF = 1.7;
/** Camps keep this far from lanes, and from each other. */
const CAMP_LANE = 9;
const CAMP_GAP = 13;
/** The boss pit sits at (PIT, PIT), in a clearing this wide. */
const PIT = 15;
const PIT_CLEAR = 6;

export const mirror = ([x, z]: P2): P2 => [-x, -z];
export const flat = (poly: readonly P2[]): number[] => poly.flatMap(([x, z]) => [x, z]);

/** The measurements the river and forest builders need: shared with the two-lane map. */
export interface Geo {
  /** Half the map's width. */
  W: number;
  /** Cores at (-BASE, +BASE) and (+BASE, -BASE). */
  BASE: number;
  laneClear: number;
  riverHalf: number;
  pitClear: number;
  /** Bases are kept this clear of trees. */
  baseClear: number;
}
const GEO: Geo = { W, BASE, laneClear: LANE_CLEAR, riverHalf: RIVER_HALF, pitClear: PIT_CLEAR, baseClear: 12 };

export function mobaMap(seed: number): MapSpec {
  const rng = rngCreate(seed * 6271 + 29);
  const top = sideLane(rng);
  const mid = midLane(rng);
  const bot = top.map(mirror).reverse();
  const lanes = [top, mid, bot];
  const river = makeRiver(rng, W);

  // Towers beside each lane, on team 0's right as it walks toward the enemy.
  const structures: StructureSpec[] = [{ kind: 'core', team: 0, x: -BASE, z: BASE, tier: 3 }];
  lanes.forEach((lane, li) => {
    const len = polyLength(lane);
    TOWER_AT.forEach((d, k) => {
      const p = polyAt(lane, d / len), side = 2.6;
      structures.push({ kind: 'tower', team: 0, x: p.x + p.dz * side, z: p.z - p.dx * side, tier: 2 - k, lane: li });
    });
  });
  for (const s of [...structures]) structures.push({ ...s, team: 1, x: -s.x, z: -s.z, ...(s.lane === undefined ? {} : { lane: 2 - s.lane }) });

  const pit = bossPit(lanes);
  const camps0 = makeCamps(rng, lanes, river, pit);
  const camps: CampSpec[] = [...camps0, ...camps0.map((c) => ({ ...c, x: -c.x, z: -c.z })), { x: pit[0], z: pit[1], size: 'boss' }];
  // Heroes spawn (and heal, and command) behind the core, out toward the corner, away from the lanes.
  const spawn0: P2 = [-BASE - 3.5, BASE + 3.5];

  return {
    name: 'three lanes',
    seed,
    w: SIZE,
    h: SIZE,
    cell: 0.5,
    obstacles: [],
    blockers: makeTrees(rng, seed, GEO, lanes, river, camps0, pit),
    lanes: lanes.map((l) => ({ pts: flat(l) })),
    structures,
    spawns: [
      { x: spawn0[0], z: spawn0[1] },
      { x: -spawn0[0], z: -spawn0[1] },
    ],
    camps,
    river: { pts: flat(river), half: RIVER_HALF },
  };
}

/** Smooth a control polygon into an evenly spaced lane. */
export const smoothLane = (ctrl: P2[]): P2[] => resample(relax(catmull(ctrl, 0.5), 6), LANE_STEP);

/** Mid: core to core along the diagonal, wandering a little; its far half mirrors its near half. */
function midLane(rng: RngState): P2[] {
  const half: P2[] = [];
  const n = 4;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const x = -BASE * (1 - t), z = BASE * (1 - t);
    const w = i === 0 || i === n ? 0 : rngRange(rng, -4, 4);
    half.push([x + w * 0.7071, z + w * 0.7071]);
  }
  return smoothLane([...half, ...half.slice(0, -1).reverse().map(mirror)]);
}

/** Top: up the left edge from team 0's core, round the corner, along the top to team 1's. */
function sideLane(rng: RngState): P2[] {
  const j = () => rngRange(rng, -2.5, 2.5);
  const e = -BASE; // the lane keeps to x = -BASE, then z = -BASE
  const ctrl: P2[] = [
    [-BASE, BASE],
    [e + j(), BASE * 0.45],
    [e + j(), 0],
    [e + j(), -BASE * 0.5],
    [e + 3, e + 3], // round the corner
    [-BASE * 0.5, e + j()],
    [0, e + j()],
    [BASE * 0.45, e + j()],
    [BASE, -BASE],
  ];
  return smoothLane(ctrl);
}

/** The river: corner to corner along the x = z diagonal, through the centre, symmetric. */
export function makeRiver(rng: RngState, W: number): P2[] {
  const half: P2[] = [];
  const n = 5;
  for (let i = 0; i <= n; i++) {
    const t = i / n, d = (-W - 2) * (1 - t); // from beyond the top-left corner to the centre
    const w = i === 0 || i === n ? 0 : rngRange(rng, -3, 3);
    half.push([d + w * 0.7071, d - w * 0.7071]);
  }
  return resample(relax(catmull([...half, ...half.slice(0, -1).reverse().map(mirror)], 0.5), 4), 1);
}

export const nearAny = (polys: readonly (readonly P2[])[], x: number, z: number): number => Math.min(...polys.map((p) => polyNearest(p, x, z).d));

/**
 * Team 0's camps, in its half of the jungle: two in the wedge between the top
 * lane and mid, one between mid and the bottom lane. Small nearest home.
 */
/**
 * The boss pit: by the river between mid and the bottom lane, on the x = z
 * diagonal, so it is exactly as far from one base as from the other.
 */
function bossPit(lanes: P2[][]): P2 {
  // Slide it toward the centre if a lane wanders too close.
  for (let d = PIT; d > 8; d -= 0.5) if (nearAny(lanes, d, d) > 8) return [d, d];
  return [PIT, PIT];
}

function makeCamps(rng: RngState, lanes: P2[][], river: P2[], pit: P2): CampSpec[] {
  const out: { x: number; z: number }[] = [];
  const wedges = [-1, -1, 1]; // sign of x + z
  for (const wedge of wedges) {
    for (let tries = 0; tries < 4000; tries++) {
      const x = rngRange(rng, -W + 8, W - 8), z = rngRange(rng, -W + 8, W - 8);
      if (Math.sign(x + z) !== wedge || Math.abs(x + z) < 8) continue;
      if (polyNearest(river, x, z).d < RIVER_HALF + 5) continue;
      if (z - x < 0) continue; // team 0's half
      if (nearAny(lanes, x, z) < CAMP_LANE) continue;
      if (Math.hypot(x + BASE, z - BASE) < 18) continue;
      if (Math.hypot(x - pit[0], z - pit[1]) < CAMP_GAP || Math.hypot(x + pit[0], z + pit[1]) < CAMP_GAP) continue;
      if (out.some((c) => Math.hypot(c.x - x, c.z - z) < CAMP_GAP)) continue;
      out.push({ x, z });
      break;
    }
  }
  const sizes: CampSize[] = ['small', 'medium', 'large'];
  return out
    .sort((a, b) => Math.hypot(a.x + BASE, a.z - BASE) - Math.hypot(b.x + BASE, b.z - BASE))
    .map((c, k) => ({ ...c, size: sizes[Math.min(k, 2)]! }));
}

/** Forest between the lanes, with clearings for the camps and a trail from each camp to its nearest lane. */
export function makeTrees(rng: RngState, seed: number, g: Geo, lanes: P2[][], river: P2[], camps: readonly { x: number; z: number }[], pit: P2): Circle[] {
  const { W, BASE } = g;
  // A trail from each camp to the nearest point of the nearest lane.
  const trails: [P2, P2][] = camps.map((c) => {
    let best: P2 = [c.x, c.z], bd = Infinity;
    for (const l of lanes) {
      const { i, d } = polyNearest(l, c.x, c.z);
      if (d < bd) {
        bd = d;
        best = l[i]!;
      }
    }
    return [[c.x, c.z], best];
  });
  const half: Circle[] = [];
  const fits = (x: number, z: number, r: number): boolean => {
    if (Math.abs(x) > W - 1 || Math.abs(z) > W - 1) return false;
    if (nearAny(lanes, x, z) < g.laneClear + r) return false;
    if (polyNearest(river, x, z).d < g.riverHalf + 1.5 + r) return false;
    if (Math.hypot(x + BASE, z - BASE) < g.baseClear || Math.hypot(x - BASE, z + BASE) < g.baseClear) return false;
    for (const c of camps) if (Math.hypot(c.x - x, c.z - z) < 4.5 + r) return false;
    // The pit's clearing, and (to keep the forest symmetric) its empty twin.
    if (Math.hypot(pit[0] - x, pit[1] - z) < g.pitClear + r || Math.hypot(pit[0] + x, pit[1] + z) < g.pitClear + r) return false;
    for (const [a, b] of trails) if (segDist(x, z, a[0], a[1], b[0], b[1]) < 1.6 + r) return false;
    for (const c of half) if ((c.x - x) ** 2 + (c.z - z) ** 2 < (c.r + r + 1.0) ** 2) return false;
    return true;
  };
  // The same density of attempts per area as the 96-wide map.
  for (let tries = 0, n = Math.round(14000 * (W / 48) ** 2); tries < n; tries++) {
    const x = rngRange(rng, -W, W), z = rngRange(rng, -W, W);
    if (z - x < 0) continue;
    if (fbm(x * 0.07, z * 0.07, seed, 3) < 0.5) continue;
    const r = 0.6 + rngFloat(rng) * 0.7;
    if (fits(x, z, r)) half.push({ x, z, r });
  }
  return [...half, ...half.map((c) => ({ x: -c.x, z: -c.z, r: c.r }))];
}

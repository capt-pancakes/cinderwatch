// The one-lane map for milestone M2.
//
// Team 0's base is at the bottom left (-x, +z), team 1's at the top right. The
// layout is point-symmetric through the centre, so both sides are identical:
// everything is generated for team 0's half and mirrored with (x, z) -> (-x, -z).

import { fbm } from '../noise';
import { rngCreate, rngFloat, rngRange, type RngState } from '../rng';
import { catmull, polyAt, polyNearest, relax, resample, type P2 } from './curve';
import type { Circle, MapSpec, StructureSpec } from './spec';

const SIZE = 80;
const BASE = 30; // each core sits at (-BASE, +BASE) or (+BASE, -BASE)
/** Keep this clear of trees on each side of the lane. */
const LANE_CLEAR = 4.5;
/** Waypoint spacing along the lane. */
export const LANE_STEP = 2;

const mirror = ([x, z]: P2): P2 => [-x, -z];

export function laneMap(seed: number): MapSpec {
  const rng = rngCreate(seed * 7919 + 13);
  const lane = makeLane(rng);
  const pts = lane.flatMap(([x, z]) => [x, z]);

  // Towers sit beside the lane, on team 0's right as it walks toward the enemy.
  const structures: StructureSpec[] = [{ kind: 'core', team: 0, x: -BASE, z: BASE, tier: 3 }];
  for (const [f, tier] of [[0.36, 1], [0.2, 2]] as const) {
    const p = polyAt(lane, f), side = 2.6;
    structures.push({ kind: 'tower', team: 0, x: p.x + p.dz * side, z: p.z - p.dx * side, tier });
  }
  for (const s of [...structures]) structures.push({ ...s, team: 1, x: -s.x, z: -s.z });

  // Heroes spawn (and heal, and command) behind the core, out toward the corner, away from the lane.
  const spawn0 = { x: -BASE - 3.5, z: BASE + 3.5 };
  return {
    name: 'one lane',
    seed,
    w: SIZE,
    h: SIZE,
    cell: 0.5,
    obstacles: [],
    blockers: makeTrees(rng, seed, lane),
    lanes: [{ pts }],
    structures,
    spawns: [
      { x: spawn0.x, z: spawn0.z },
      { x: -spawn0.x, z: -spawn0.z },
    ],
  };
}

/** A gently winding lane from core to core, symmetric through the centre. */
function makeLane(rng: RngState): P2[] {
  // Control points for team 0's half; the far half is its mirror image.
  const half: P2[] = [];
  const n = 4;
  for (let i = 0; i <= n; i++) {
    const t = i / n; // 0 at team 0's core, 1 at the centre
    const x = -BASE * (1 - t), z = BASE * (1 - t);
    // Wander perpendicular to the diagonal; pinned at the core and at the centre.
    const w = i === 0 || i === n ? 0 : rngRange(rng, -7, 7);
    half.push([x + w * 0.7071, z + w * 0.7071]);
  }
  const ctrl = [...half, ...half.slice(0, -1).reverse().map(mirror)];
  const smooth = relax(catmull(ctrl, 0.5), 6);
  return resample(smooth, LANE_STEP);
}

/** Forest clumps and clearings, kept off the lane and out of the bases. */
function makeTrees(rng: RngState, seed: number, lane: P2[]): Circle[] {
  const half: Circle[] = [];
  const all = (): Circle[] => [...half, ...half.map((c) => ({ x: -c.x, z: -c.z, r: c.r }))];
  const fits = (x: number, z: number, r: number): boolean => {
    if (Math.abs(x) > SIZE / 2 - 1 || Math.abs(z) > SIZE / 2 - 1) return false;
    if (polyNearest(lane, x, z).d < LANE_CLEAR + r) return false;
    if (Math.hypot(x + BASE, z - BASE) < 10 || Math.hypot(x - BASE, z + BASE) < 10) return false;
    // Too close to the centre line would collide with its own mirror image.
    if (Math.abs(x - z) / Math.SQRT2 < r + 0.4) return false;
    for (const c of half) if ((c.x - x) ** 2 + (c.z - z) ** 2 < (c.r + r + 1.0) ** 2) return false;
    return true;
  };
  for (let tries = 0; tries < 6000; tries++) {
    // Team 0's half: the side of the x = z diagonal its base is on.
    const x = rngRange(rng, -SIZE / 2, SIZE / 2), z = rngRange(rng, -SIZE / 2, SIZE / 2);
    if (z - x < 0) continue;
    // Noise gathers trees into clumps with walkable clearings between.
    if (fbm(x * 0.07, z * 0.07, seed, 3) < 0.54) continue;
    const r = 0.6 + rngFloat(rng) * 0.7;
    if (fits(x, z, r)) half.push({ x, z, r });
  }
  return all();
}

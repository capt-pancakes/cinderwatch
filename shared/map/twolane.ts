// The Commander map (docs/spawn/ADAPTATION.md, S2): two lanes, three towers
// per lane per side, a jungle between the lanes and the Frost Jotun's pit at
// the centre.
//
// The cores face each other across the map, team 0's on the left (-x), team
// 1's on the right. Both lanes leave each core and fork at once: lane 0 turns
// up (-z) and lane 1 down (+z), and they run side by side about 38 units
// apart (some 12 seconds' walk straight across, longer through the trees)
// before turning in to the enemy core. Picking a lane, or the jungle between
// them, is a commitment: changing your mind costs real time. A river runs
// across the middle, through the pit.
//
// The spec asks for a 35-unit jungle (22 at our scale); we make it wider on
// purpose, so that the choice of lane matters (see the adaptation doc). Like
// the other maps it is point-symmetric through the centre: (x, z) -> (-x, -z)
// swaps the bases and maps lane 0 onto lane 1 run backwards.

import { fbm } from '../noise';
import { rngCreate, rngFloat, rngRange, type RngState } from '../rng';
import { catmull, polyAt, polyLength, polyNearest, relax, resample, segDist, type P2 } from './curve';
import { flat, mirror, nearAny, smoothLane } from './moba';
import type { CampBuff, CampSize, CampSpec, Circle, MapSpec, StructureSpec } from './spec';
import { laneMap } from './lane';
import { mobaMap } from './moba';

// Room behind each base (where heroes spawn) for forest, so the camera never looks off the edge of the world from home.
const SIZE = 98;
const W = SIZE / 2;
/** Cores at (-CORE, 0) and (+CORE, 0). */
const CORE = 27;
/** The lanes' straight runs are at z = -SPREAD and z = +SPREAD. */
const SPREAD = 19;
/**
 * Towers stand this far along their lane from their own core: T3 (innermost),
 * T2, T1. The last stretch to the core is the shortest, and the outer towers
 * leave a tower-free stretch in the middle of the lane. T3 stands far enough
 * past the fork that the other lane's T3 can't reach the core: clear one lane
 * and the core is open, as the spec means.
 */
const TOWER_AT = [11, 21, 31];
const LANE_CLEAR = 4;
const RIVER_HALF = 1.5;
const PIT_CLEAR = 5;
/** Heroes spawn, heal and command this far behind their core: the pool's front edge stays behind the core, so defenders in it can't reach the core's front, and attackers must choose to dive. */
const BEHIND = 9;
/** The base is kept clear of trees this far around each core. */
const BASE_CLEAR = 9;
/** Camps keep this far from the lanes. */
const CAMP_LANE = 6;

export interface TwoLaneOptions {
  /**
   * The jungle patrols: a pair of golems a side walking a loop through the
   * jungle, near both lanes (S4). Off for now (playtesting found them dull,
   * and too close to the lanes); the code stays, for tests and a later return.
   */
  patrols?: boolean;
}

export function twoLaneMap(seed: number, o: TwoLaneOptions = {}): MapSpec {
  const rng = rngCreate(seed * 7919 + 41);
  const lane0 = forkedLane(rng);
  const lane1 = lane0.map(mirror).reverse();
  const lanes = [lane0, lane1];
  const river = crossRiver(rng);

  // Towers beside each lane, on team 0's right as it walks toward the enemy; tier 1 is the outer tower.
  const structures: StructureSpec[] = [{ kind: 'core', team: 0, x: -CORE, z: 0, tier: TOWER_AT.length + 1 }];
  lanes.forEach((lane, li) => {
    const len = polyLength(lane);
    TOWER_AT.forEach((d, k) => {
      const p = polyAt(lane, d / len), side = 2.2;
      structures.push({ kind: 'tower', team: 0, x: p.x + p.dz * side, z: p.z - p.dx * side, tier: TOWER_AT.length - k, lane: li });
    });
  });
  for (const s of [...structures]) structures.push({ ...s, team: 1, x: -s.x, z: -s.z, ...(s.lane === undefined ? {} : { lane: lanes.length - 1 - s.lane }) });

  const pit: P2 = [0, 0];
  const camps0 = makeCamps(rng, lanes, river);
  // Each side's patrol walks a loop through its half of the jungle, passing close to the middle of both lanes.
  const route0 = patrolRoute(rng);
  const patrol = (route: P2[]): CampSpec => ({ x: route.reduce((a, p) => a + p[0], 0) / route.length, z: route.reduce((a, p) => a + p[1], 0) / route.length, size: 'patrol', buff: 'ironhide', path: flat(route) });
  const camps: CampSpec[] = [
    ...camps0, ...camps0.map((c) => ({ ...c, x: -c.x, z: -c.z })), { x: pit[0], z: pit[1], size: 'boss' },
    ...(o.patrols ? [patrol(route0), patrol(route0.map(mirror))] : []),
  ];
  // Heroes spawn, heal and command from behind the core, away from the lanes: attackers at the core
  // don't fight on top of the spawn and its healing pool.
  const spawn0: P2 = [-CORE - BEHIND, 0];

  return {
    name: 'two lanes',
    seed,
    w: SIZE,
    h: SIZE,
    cell: 0.5,
    obstacles: [],
    blockers: makeForest(rng, seed, lanes, river, camps0, pit, o.patrols ? route0 : []),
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

/** Lane 0: out of team 0's core, up to the top run, along it, and back down into team 1's core. */
function forkedLane(rng: RngState): P2[] {
  const j = () => rngRange(rng, -1.2, 1.2);
  const top = -SPREAD;
  return smoothLane([
    [-CORE, 0],
    [-CORE + 3, top * 0.45],
    [-CORE + 9, top + 1.5],
    [-9, top + j()],
    [0, top + j()],
    [9, top + j()],
    [CORE - 9, top + 1.5],
    [CORE - 3, top * 0.45],
    [CORE, 0],
  ]);
}

/** The river: across the map from top to bottom through the centre, wandering a little, symmetric. */
function crossRiver(rng: RngState): P2[] {
  const half: P2[] = [];
  const n = 5;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    half.push([i === 0 || i === n ? 0 : rngRange(rng, -2.5, 2.5), (-W - 2) * (1 - t)]);
  }
  return resample(relax(catmull([...half, ...half.slice(0, -1).reverse().map(mirror)], 0.5), 4), 1);
}

/**
 * Team 0's camps, in its half of the jungle between the lanes: a small one
 * nearer home and a medium one further out, on opposite sides of the middle
 * line. Each is jittered a little, and kept only where clear of lanes and river.
 */
function makeCamps(rng: RngState, lanes: P2[][], river: P2[]): CampSpec[] {
  // Each spot's buff is fixed (spec 11.3): Fleet nearer home, Might further out; the patrols give Ironhide.
  const spots: [number, number, CampSize, CampBuff][] = [[-17, 5, 'small', 'fleet'], [-8, -6, 'medium', 'might']];
  return spots.map(([x0, z0, size, buff]) => {
    const clear = (x: number, z: number) => nearAny(lanes, x, z) >= CAMP_LANE && polyNearest(river, x, z).d >= RIVER_HALF + 3 && Math.hypot(x, z) >= PIT_CLEAR + 4;
    let p: P2 = [x0, z0];
    for (let tries = 0; tries < 40; tries++) {
      const x = x0 + rngRange(rng, -2.5, 2.5), z = z0 + rngRange(rng, -2.5, 2.5);
      if (clear(x, z)) {
        p = [x, z];
        break;
      }
    }
    return { x: p[0], z: p[1], size, buff };
  });
}

/**
 * Team 0's patrol route: a loop through its half of the jungle, down the
 * middle side (by the river, nearest the enemy half) from near lane 0 to near
 * lane 1, then back up the home side. A closed loop of points about a unit apart.
 */
function patrolRoute(rng: RngState): P2[] {
  const j = () => rngRange(rng, -0.8, 0.8);
  const ctrl: P2[] = [[-4.5 + j(), -SPREAD + 5], [-4.5 + j(), 0], [-4.5 + j(), SPREAD - 5], [-12 + j(), SPREAD - 4], [-14 + j(), 0], [-12 + j(), -SPREAD + 4]];
  // Close the loop: walk it round twice and keep the middle lap, so the joins are as smooth as the rest.
  const lap = catmull([...ctrl, ...ctrl, ...ctrl], 0.5);
  const third = Math.floor(lap.length / 3);
  const loop = resample(lap.slice(third, 2 * third + 1), 1);
  return loop.slice(0, -1);
}

/**
 * Forest everywhere off the lanes: thick in the margins outside them, and in
 * the jungle a wood with clearings for the camps and the pit, and trails from
 * every camp out to both lanes.
 */
function makeForest(rng: RngState, seed: number, lanes: P2[][], river: P2[], camps: readonly { x: number; z: number }[], pit: P2, route: readonly P2[]): Circle[] {
  const trails: [P2, P2][] = [];
  // The patrol's beaten track, all the way round (when there are patrols).
  for (let k = 0; k < route.length; k++) trails.push([route[k]!, route[(k + 1) % route.length]!]);
  for (const c of camps) {
    for (const l of lanes) trails.push([[c.x, c.z], l[polyNearest(l, c.x, c.z).i]!]);
  }
  const half: Circle[] = [];
  const fits = (x: number, z: number, r: number): boolean => {
    if (Math.abs(x) > W - 1 || Math.abs(z) > W - 1) return false;
    if (nearAny(lanes, x, z) < LANE_CLEAR + r) return false;
    if (polyNearest(river, x, z).d < RIVER_HALF + 1.2 + r) return false;
    // The base: around the core, and the spawn behind it.
    if (Math.hypot(x + CORE, z) < BASE_CLEAR || Math.hypot(x - CORE, z) < BASE_CLEAR || Math.hypot(x + CORE + BEHIND, z) < BASE_CLEAR - 2 || Math.hypot(x - CORE - BEHIND, z) < BASE_CLEAR - 2) return false;
    for (const c of camps) if (Math.hypot(c.x - x, c.z - z) < 4.5 + r || Math.hypot(c.x + x, c.z + z) < 4.5 + r) return false;
    if (Math.hypot(pit[0] - x, pit[1] - z) < PIT_CLEAR + r) return false;
    for (const [a, b] of trails) if (segDist(x, z, a[0], a[1], b[0], b[1]) < 1.6 + r || segDist(-x, -z, a[0], a[1], b[0], b[1]) < 1.6 + r) return false;
    for (const c of half) if ((c.x - x) ** 2 + (c.z - z) ** 2 < (c.r + r + 0.9) ** 2) return false;
    return true;
  };
  for (let tries = 0; tries < 24000; tries++) {
    // Team 0's half (x < 0, and the centre line's upper half), mirrored after.
    const x = rngRange(rng, -W, 0.5), z = rngRange(rng, -W, W);
    if (x > 0 && z > 0) continue;
    // Outside the lanes the forest is thick; inside, a little patchier.
    const outside = Math.abs(z) > SPREAD + 2;
    if (!outside && fbm(x * 0.09, z * 0.09, seed, 3) < 0.38) continue;
    const r = 0.6 + rngFloat(rng) * 0.7;
    if (fits(x, z, r)) half.push({ x, z, r });
  }
  return [...half, ...half.map((c) => ({ x: -c.x, z: -c.z, r: c.r }))];
}

/** The maps a match can be played on. 'two' is the Commander map (two lanes, three towers a side per lane); 'three' the old three-lane map; 'lane' one lane, for practice. */
export type MapName = 'two' | 'three' | 'lane';
export const MAP_NAMES: readonly MapName[] = ['two', 'three', 'lane'];
export function buildMap(name: MapName, seed: number): MapSpec {
  return name === 'lane' ? laneMap(seed) : name === 'three' ? mobaMap(seed) : twoLaneMap(seed);
}

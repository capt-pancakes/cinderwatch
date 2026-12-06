// The Commander map (docs/spawn/ADAPTATION.md, S2): two lanes, three towers
// per lane per side, a jungle between the lanes and the Frost Jotun's pit at
// the centre.
//
// Team 0's base is at the top left (-x, +z... the same corners as the
// three-lane map), team 1's at the bottom right. Both lanes run core to core,
// bowing apart through the middle: lane 0 bows toward the top-left of the
// board, lane 1 toward the bottom-right. Between them is the jungle, and the
// river crosses both lanes at their midpoints.
//
// The spec's sizes are scaled by 0.62 (our heroes walk at about 3.1 units a
// second, its at 5.1): an 80-unit lane becomes about 64 here, and the jungle,
// 35 wide at the middle, about 22. Like the other maps it is point-symmetric
// through the centre: (x, z) -> (-x, -z) swaps the bases and maps lane 0 onto
// lane 1 run backwards.

import { rngCreate, rngRange, type RngState } from '../rng';
import { polyAt, polyLength, polyNearest, type P2 } from './curve';
import { flat, makeRiver, makeTrees, mirror, nearAny, smoothLane, type Geo } from './moba';
import type { CampSize, CampSpec, MapSpec, StructureSpec } from './spec';
import { laneMap } from './lane';
import { mobaMap } from './moba';

const SIZE = 68;
const W = SIZE / 2;
/** Cores at (-BASE, +BASE) and (+BASE, -BASE): about 59 apart in a straight line. */
const BASE = 21;
/** How far each lane bows out from the straight line between the cores, at the middle. */
const BOW = 11;
/**
 * Towers stand this far along their lane from their own core: T3 (innermost),
 * T2, T1. The last stretch to the core is the shortest, and the outer towers
 * leave a tower-free stretch in the middle of the lane.
 */
const TOWER_AT = [8, 15.5, 23];
const LANE_CLEAR = 4;
const RIVER_HALF = 1.5;
const PIT_CLEAR = 5;
/** Camps keep this far from the lanes. */
const CAMP_LANE = 5;

const GEO: Geo = { W, BASE, laneClear: LANE_CLEAR, riverHalf: RIVER_HALF, pitClear: PIT_CLEAR, baseClear: 10 };

export function twoLaneMap(seed: number): MapSpec {
  const rng = rngCreate(seed * 7919 + 41);
  const lane0 = bowedLane(rng);
  const lane1 = lane0.map(mirror).reverse();
  const lanes = [lane0, lane1];
  const river = makeRiver(rng, W);

  // Towers beside each lane, on team 0's right as it walks toward the enemy; tier 1 is the outer tower.
  const structures: StructureSpec[] = [{ kind: 'core', team: 0, x: -BASE, z: BASE, tier: TOWER_AT.length + 1 }];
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
  const camps: CampSpec[] = [...camps0, ...camps0.map((c) => ({ ...c, x: -c.x, z: -c.z })), { x: pit[0], z: pit[1], size: 'boss' }];
  const spawn0: P2 = [-BASE + 3, BASE - 3];

  return {
    name: 'two lanes',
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

/**
 * Lane 0: from team 0's core to team 1's, bowing toward the top-left corner.
 * `u` runs along the line between the cores, `v` across it (positive toward
 * the bottom-right).
 */
function bowedLane(rng: RngState): P2[] {
  const len = BASE * 2 * Math.SQRT2, d: P2 = [Math.SQRT1_2, -Math.SQRT1_2], n: P2 = [Math.SQRT1_2, Math.SQRT1_2];
  const at = (u: number, v: number): P2 => [-BASE + d[0] * u + n[0] * v, BASE + d[1] * u + n[1] * v];
  const ctrl: P2[] = [];
  const steps = 8;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps, u = t * len;
    const wobble = i === 0 || i === steps ? 0 : rngRange(rng, -1.2, 1.2);
    ctrl.push(at(u, -BOW * Math.sin(Math.PI * t) ** 0.8 + wobble));
  }
  return smoothLane(ctrl);
}

/** A point in the frame of the line between the cores: `u` along it from team 0's core, `v` across (positive toward the bottom-right). */
function frame(u: number, v: number): P2 {
  return [-BASE + Math.SQRT1_2 * (u + v), BASE + Math.SQRT1_2 * (v - u)];
}

/**
 * Team 0's camps, between the lanes in its half of the jungle: a small one
 * nearer home on lane 1's side, a medium one further out on lane 0's. Each is
 * jittered a little, and kept only where it is clear of the lanes and river.
 */
function makeCamps(rng: RngState, lanes: P2[][], river: P2[]): CampSpec[] {
  const len = BASE * 2 * Math.SQRT2;
  const spots: [number, number, CampSize][] = [[0.27, 3.5, 'small'], [0.4, -4.5, 'medium']];
  return spots.map(([t, v, size]) => {
    const clear = (p: P2) => nearAny(lanes, p[0], p[1]) >= CAMP_LANE && polyNearest(river, p[0], p[1]).d >= RIVER_HALF + 2;
    let p = frame(t * len, v);
    for (let tries = 0; tries < 40; tries++) {
      const q = frame(t * len + rngRange(rng, -2, 2), v + rngRange(rng, -1.5, 1.5));
      if (clear(q)) {
        p = q;
        break;
      }
    }
    return { x: p[0], z: p[1], size };
  });
}

/** The maps a match can be played on. 'two' is the Commander map (two lanes, three towers a side per lane); 'three' the old three-lane map; 'lane' one lane, for practice. */
export type MapName = 'two' | 'three' | 'lane';
export const MAP_NAMES: readonly MapName[] = ['two', 'three', 'lane'];
export function buildMap(name: MapName, seed: number): MapSpec {
  return name === 'lane' ? laneMap(seed) : name === 'three' ? mobaMap(seed) : twoLaneMap(seed);
}

// A map's static description. Both sides build from it: the backend derives
// its navigation grid, the frontend its terrain. It never changes during a match.
//
// World coordinates: x to the right, z toward the viewer, y up. The map is
// centred on the origin and spans [-w/2, w/2] x [-h/2, h/2].

import type { Team } from '../protocol';

export interface Rect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

export interface Circle {
  x: number;
  z: number;
  r: number;
}

/** A lane as a polyline from team 0's base to team 1's base, as flat [x, z, ...]. */
export interface LaneSpec {
  pts: number[];
}

export interface StructureSpec {
  kind: 'tower' | 'core';
  team: Team;
  x: number;
  z: number;
  /**
   * 1 = outer tower, 2 = inner tower, 3 = core. A tower can't be harmed while
   * its team's tower of the tier below in the same lane stands; a core, while
   * every lane still has a tower of its team standing.
   */
  tier: number;
  /** The lane a tower guards (index into `lanes`). Absent for cores. */
  lane?: number;
}

/** 'boss': the Frost Jotun's pit, an objective for either side (see sim/boss.ts). 'patrol': a group walking a loop. */
export type CampSize = 'small' | 'medium' | 'large' | 'boss' | 'patrol';

/** What clearing a camp gives the hero who lands the last blow (RULES.campBuffs). */
export type CampBuff = 'might' | 'fleet' | 'ironhide';

/** A jungle camp: where its neutral monsters stand and come back to. */
export interface CampSpec {
  x: number;
  z: number;
  size: CampSize;
  /** The buff its killer gets, if any. */
  buff?: CampBuff;
  /** A patrol's route: a closed loop as flat [x, z, ...] it walks round and round. (x, z) is its middle. */
  path?: number[];
}

/** A shallow river, walkable: drawn as water, with no effect on play. */
export interface RiverSpec {
  /** Centre line as flat [x, z, ...]. */
  pts: number[];
  /** Half-width. */
  half: number;
}

export interface MapSpec {
  name: string;
  seed: number;
  w: number;
  h: number;
  /** Navigation grid cell size, in world units. */
  cell: number;
  /** Solid areas units cannot enter. Rects for walls and cliffs, circles for trees and rocks. */
  obstacles: Rect[];
  blockers: Circle[];
  lanes: LaneSpec[];
  structures: StructureSpec[];
  /** Where each team's heroes and creeps appear, indexed by team. */
  spawns: { x: number; z: number }[];
  camps?: CampSpec[];
  river?: RiverSpec;
}

/** A small arena with a wall down the middle, for tests and the M1 demo. */
export function arenaMap(): MapSpec {
  return {
    name: 'arena',
    seed: 0,
    w: 40,
    h: 40,
    cell: 0.5,
    obstacles: [
      { x0: -0.75, z0: -12, x1: 0.75, z1: 12 }, // central wall, open at both ends
      { x0: -12, z0: 6, x1: -6, z1: 8 },
      { x0: 6, z0: -8, x1: 12, z1: -6 },
    ],
    blockers: [],
    lanes: [],
    structures: [],
    spawns: [
      { x: -17, z: 0 },
      { x: 17, z: 0 },
    ],
  };
}

export function pointInRect(r: Rect, x: number, z: number, pad = 0): boolean {
  return x >= r.x0 - pad && x <= r.x1 + pad && z >= r.z0 - pad && z <= r.z1 + pad;
}

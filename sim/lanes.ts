// Joining a lane from anywhere: the nearest lane and waypoint, and the order
// that walks a creep down it toward the enemy. Low in the import graph, so
// buffs, abilities and orders can all use it.

import { rngRange } from '../shared/rng';
import type { Team } from '../shared/protocol';
import type { Order, State } from './state';

/** The lane nearest (x, z), and its waypoint nearest there; lane -1 on a map without lanes. */
export function nearestLane(state: State, x: number, z: number): { lane: number; i: number } {
  let lane = -1, i = 0, best = Infinity;
  state.map.lanes.forEach((l, li) => {
    for (let k = 0; k < l.pts.length / 2; k++) {
      const d = Math.hypot(l.pts[2 * k]! - x, l.pts[2 * k + 1]! - z);
      if (d < best) {
        best = d;
        lane = li;
        i = k;
      }
    }
  });
  return { lane, i };
}

/** Orders that take a creep at (x, z) to the nearest lane and down it for `team` (none without lanes). */
export function joinLane(state: State, team: Team, x: number, z: number): Order[] {
  const { lane, i } = nearestLane(state, x, z);
  if (lane < 0) return [];
  return [{ t: 'lane', lane, dir: team === 0 ? 1 : -1, i, off: rngRange(state.rng, -0.8, 0.8) }];
}

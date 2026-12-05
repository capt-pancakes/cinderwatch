// Walking along a planned path.
//
// Facing convention (shared with the frontend): facing 0 looks along +z, and
// the unit's forward direction is (sin(facing), cos(facing)).

import { angDiff, clamp } from '../../shared/math';
import { lineOfSight } from '../../shared/map/grid';
import { unitDef } from '../../shared/data/units';
import { findPath } from '../nav';
import type { Unit } from '../state';
import { moveSpeed } from '../stats';
import type { Ctx } from '../world';

/** Turn further than this from the way you want to go and you stop to turn first. */
const TURN_IN_PLACE = 1.2;

export const facingTo = (u: Unit, x: number, z: number): number => Math.atan2(x - u.x, z - u.z);

/** Turn toward `want` at the unit's turn rate. Returns how far off it still is (radians, unsigned). */
export function turnToward(u: Unit, want: number, dt: number): number {
  const rate = unitDef(u.kind).turnRate * dt;
  const d = angDiff(u.facing, want);
  u.facing += clamp(d, -rate, rate);
  return Math.abs(angDiff(u.facing, want));
}

export function clearPath(u: Unit): void {
  u.path = null;
  u.pathI = 0;
  u.stuckT = 0;
}

export interface MoveOpts {
  /** Close enough to count as there. */
  arrive: number;
  /** Plan again once the goal has moved this far from where the path was planned to. */
  repath: number;
}

/**
 * Take one tick's step toward (x, z). Returns 'arrived' once there, once the
 * path runs out (goal blocked or unreachable), or when stuck in a crowd near the goal.
 */
export function moveToward(ctx: Ctx, u: Unit, x: number, z: number, o: MoveOpts): 'arrived' | 'moving' {
  const { grid } = ctx.world, speed = moveSpeed(u), dt = ctx.dt;
  const dist0 = Math.hypot(x - u.x, z - u.z);
  if (dist0 <= o.arrive) return 'arrived';

  if (!u.path || u.pathI * 2 >= u.path.length || Math.hypot(x - u.pathGx, z - u.pathGz) > o.repath) {
    u.path = lineOfSight(grid, u.x, u.z, x, z) ? [x, z] : findPath(grid, u.x, u.z, x, z);
    u.pathI = 0;
    u.pathGx = x;
    u.pathGz = z;
    if (u.path.length === 0) {
      clearPath(u);
      return 'arrived';
    }
  }
  const path = u.path;

  const wx = path[u.pathI * 2]!, wz = path[u.pathI * 2 + 1]!;
  if (turnToward(u, facingTo(u, wx, wz), dt) > TURN_IN_PLACE) return 'moving';

  let left = speed * dt;
  while (left > 0 && u.pathI * 2 < path.length) {
    const px = path[u.pathI * 2]!, pz = path[u.pathI * 2 + 1]!;
    const dx = px - u.x, dz = pz - u.z, seg = Math.hypot(dx, dz);
    if (seg <= left) {
      u.x = px;
      u.z = pz;
      left -= seg;
      u.pathI++;
    } else {
      u.x += (dx / seg) * left;
      u.z += (dz / seg) * left;
      left = 0;
    }
  }
  ctx.moved.add(u.id);

  // Crowds: if we are barely getting anywhere, accept "close enough" near the
  // goal, and plan a fresh route if we are stuck further away.
  const dist1 = Math.hypot(x - u.x, z - u.z);
  if (dist0 - dist1 < speed * dt * 0.3) u.stuckT += dt;
  else u.stuckT = Math.max(0, u.stuckT - dt);
  if (u.stuckT > 0.6 && dist1 < 1.5) {
    clearPath(u);
    return 'arrived';
  }
  if (u.stuckT > 2) clearPath(u);

  if (dist1 <= o.arrive) return 'arrived';
  if (u.path && u.pathI * 2 >= u.path.length) {
    // Reached the end of the path without reaching the goal: it was blocked
    // or out of reach, and this is as close as we can get for now.
    const endX = u.path[u.path.length - 2]!, endZ = u.path[u.path.length - 1]!;
    clearPath(u);
    if (Math.hypot(endX - x, endZ - z) > o.arrive) return 'arrived';
  }
  return 'moving';
}

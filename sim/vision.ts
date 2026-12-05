// Each team's fog of war, worked out from where its units stand (see shared/vision.ts).

import { unitDef } from '../shared/data/units';
import type { Team } from '../shared/protocol';
import { canSee, newVision, reveal, sightOf, type VisionGrid } from '../shared/vision';
import type { State, Unit } from './state';
import type { Ctx } from './world';

/** Vision for teams 0 and 1. */
export function computeVision(state: State): VisionGrid[] {
  const out = [newVision(state.map), newVision(state.map)];
  for (const u of state.units) if (!u.dead && (u.team === 0 || u.team === 1)) reveal(out[u.team]!, u.x, u.z, sightOf(u.kind));
  return out;
}

/** Whether `team` can see `u`: its own units, every structure (their places are known), and whatever its vision covers. */
export function isSeen(vision: readonly VisionGrid[], team: number, u: Pick<Unit, 'team' | 'kind' | 'x' | 'z'>): boolean {
  if (u.team === team || unitDef(u.kind).category === 'structure') return true;
  const g = vision[team as Team];
  return !g || canSee(g, u.x, u.z);
}

export const seen = (ctx: Ctx, team: number, u: Unit): boolean => isSeen(ctx.vision, team, u);

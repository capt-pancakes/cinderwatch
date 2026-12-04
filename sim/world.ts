import type { EntityId, SimEvent } from '../shared/protocol';
import { buildNavGrid, type NavGrid } from '../shared/map/grid';
import type { MapSpec } from '../shared/map/spec';
import type { SpatialIndex } from './spatial';
import type { State } from './state';

/** Data derived from the state that never changes in a match. Rebuilt on restore, never serialized. */
export interface World {
  grid: NavGrid;
}

export function buildWorld(map: MapSpec): World {
  return { grid: buildNavGrid(map) };
}

/** What every system gets for one tick. */
export interface Ctx {
  state: State;
  world: World;
  events: SimEvent[];
  dt: number;
  /** Units that moved under their own power this tick. Pushing gives way to them less. */
  moved: Set<EntityId>;
  /** Where units were at the start of the tick. */
  index: SpatialIndex;
  /** Structures that can't be harmed this tick. */
  invulnerable: Set<EntityId>;
}

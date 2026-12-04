import type { EntityId, PlayerState, UnitState } from '../shared/protocol';
import type { RngState } from '../shared/rng';

/**
 * The backend's entire state. Plain data only: no class instances, no
 * functions, no references between objects (use EntityId). That is what lets
 * it be serialized, restored, hashed, and later sent from a server.
 */
export interface State {
  version: 1;
  seed: number;
  tick: number;
  rng: RngState;
  nextId: EntityId;
  units: UnitState[];
  players: PlayerState[];
}

export const STATE_VERSION = 1;

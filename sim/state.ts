import type { AnimState, DamageKind, EntityId, PlayerId, PlayerState, Team } from '../shared/protocol';
import type { MapSpec } from '../shared/map/spec';
import type { RngState } from '../shared/rng';

/**
 * The backend's entire state. Plain data only: no class instances, no
 * functions, no references between objects (use EntityId). That is what lets
 * it be serialized, restored, hashed, and later sent from a server.
 *
 * Anything derived from it (the navigation grid) lives outside, in `World`,
 * and is rebuilt on restore.
 */
export interface State {
  version: typeof STATE_VERSION;
  seed: number;
  tick: number;
  rng: RngState;
  nextId: EntityId;
  map: MapSpec;
  /** Kept in id order, so every system visits units in the same order on every run. */
  units: Unit[];
  projectiles: Projectile[];
  players: PlayerState[];
}

export const STATE_VERSION = 2;

export type Order =
  | { t: 'move'; x: number; z: number }
  | { t: 'attackMove'; x: number; z: number }
  /** `auto`: picked by the unit itself (idle or attack-move), so it gives up if the target runs off. */
  | { t: 'attack'; target: EntityId; auto: boolean }
  | { t: 'hold' };

/** 0 = not attacking, 1 = winding up, 2 = recovering. */
export type AttackPhase = 0 | 1 | 2;
export const ATK_NONE = 0, ATK_WINDUP = 1, ATK_BACKSWING = 2;

export interface Unit {
  id: EntityId;
  kind: string;
  team: Team;
  owner: PlayerId | null;
  x: number;
  z: number;
  facing: number;
  hp: number;
  /** orders[0] is being carried out; the rest are shift-queued. Empty = idle. */
  orders: Order[];

  /** Current waypoints as flat [x, z, ...], and the next one to head for. */
  path: number[] | null;
  pathI: number;
  /** Where the current path was planned to, to decide when to plan again. */
  pathGx: number;
  pathGz: number;
  /** Seconds spent making little progress toward the current goal. */
  stuckT: number;

  atkPhase: AttackPhase;
  /** Time left in the current attack phase. */
  atkT: number;
  atkTarget: EntityId;
  /** Time until the next attack may start. */
  cd: number;

  anim: AnimState;
  animT: number;
  /** Set once hp reaches 0. The unit is removed at the end of that tick. */
  dead: boolean;
}

export interface Projectile {
  id: EntityId;
  src: EntityId;
  team: Team;
  target: EntityId;
  x: number;
  z: number;
  /** Last known target position, in case the target is removed mid-flight. */
  tx: number;
  tz: number;
  speed: number;
  damage: number;
  kind: DamageKind;
}

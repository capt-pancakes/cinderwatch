import type { Gear } from '../shared/data/items';
import type { AnimState, DamageKind, EntityId, PlayerId, PlayerState, Team, UnitTeam } from '../shared/protocol';
import type { MapSpec } from '../shared/map/spec';
import type { RngState } from '../shared/rng';
import type { BotLevel } from '../shared/data/bots';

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
  /** Ability effects waiting to land (a lobbed bomb, a fall of fire). */
  effects: Effect[];
  /** The bot players' private state, in player order. See sim/bots.ts. */
  bots: BotState[];
  winner: Team | null;
  /** The tick the boss next wakes, or null while it is up (or the map has no pit). */
  bossAt: number | null;
  /** For each map camp: the tick it (re)fills, once empty. */
  campAt: number[];
  /** Whose fog the snapshots respect (SimConfig.viewer); absent: no fog. */
  viewer?: Team;
}

export const STATE_VERSION = 9;

/** What a bot remembers between decisions. */
export interface BotState {
  player: PlayerId;
  level: BotLevel;
  /** Its own random numbers, so adding a bot doesn't change anything else in the match. */
  rng: RngState;
  /** The tick of its next decision. */
  next: number;
  /** The lane it plays. */
  lane: number;
  /** Going home to heal; stays set until healed. */
  retreating: boolean;
  /** How far through its build it has bought. */
  built: number;
}

/**
 * Something on a unit for a while. One struct for every kind, keyed by `key`;
 * the fields a kind doesn't use stay 0. What each key does is in sim/buffs.ts.
 */
export interface Buff {
  key: string;
  /** Who put it there, and whose player gets the credit for damage it does. */
  src: EntityId;
  owner: PlayerId | null;
  /** The tick it ends on. */
  until: number;
  /** Slow fraction, burn damage per second, shield left, armor bonus. */
  value: number;
  /** Forced movement (charge, knockback), units per second. */
  vx: number;
  vz: number;
  /** Charge: who has been hit already. */
  hit: EntityId[];
  level: number;
}

export interface Effect {
  id: EntityId;
  ability: string;
  src: EntityId;
  owner: PlayerId | null;
  team: UnitTeam;
  level: number;
  x: number;
  z: number;
  /** The tick it lands on. */
  at: number;
}

export type Order =
  | { t: 'move'; x: number; z: number }
  | { t: 'attackMove'; x: number; z: number }
  /**
   * `auto`: picked by the unit itself (idle, attack-move, lane), so it gives
   * up if the target runs off. `until`: a tick after which it gives up anyway
   * (creeps and towers drawn onto a hero only stay angry for a while).
   */
  | { t: 'attack'; target: EntityId; auto: boolean; until?: number }
  /** Neutrals at home: stand at their camp (index into map.camps), walking back and healing if away. */
  | { t: 'camp'; camp: number; x: number; z: number }
  /** A patrol on its rounds: heading for waypoint `i` of its camp's path, then the next, round the loop. */
  | { t: 'patrol'; camp: number; i: number }
  /** Creeps walking their lane: `i` is the waypoint they head for, `dir` +1 toward team 1's base, -1 back. */
  | { t: 'lane'; lane: number; dir: 1 | -1; i: number; off: number }
  | { t: 'hold' }
  /** Cast the ability in `slot` at a unit or a point (abilities with no target use the caster's position). */
  | { t: 'cast'; slot: number; target: EntityId; x: number; z: number };

/** 0 = not attacking, 1 = winding up, 2 = recovering. */
export type AttackPhase = 0 | 1 | 2;
export const ATK_NONE = 0, ATK_WINDUP = 1, ATK_BACKSWING = 2;

export interface Unit {
  id: EntityId;
  kind: string;
  team: UnitTeam;
  owner: PlayerId | null;
  /** Structures only: 1 outer tower, 2 inner tower, 3 core. 0 for everything else. */
  tier: number;
  /** Towers: the lane they guard. -1 for everything else. */
  lane: number;
  /** Neutrals: their camp (index into map.camps). -1 for everything else. */
  camp: number;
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

  /** Heroes: their level. 0 for everything else. */
  level: number;
  /** Creeps: health and damage multiplier. 1 for everything else. */
  power: number;
  /** Creeps: extra health and damage multipliers (Reinforced waves). Absent: 1. */
  hpMul?: number;
  dmgMul?: number;
  /** The Commander whose order spawned it (or who Dominates it), if any; and that order. */
  by?: PlayerId;
  from?: string;
  /** Looks only (shared/data/flair.ts): the Commander kind that dressed it, and its piece of flair (1-based; absent: none). */
  skin?: string;
  flair?: number;
  /** Heroes: what their player's items add (see sim/items.ts). Absent: nothing. */
  gear?: Gear;
  mana: number;
  buffs: Buff[];
  /** Time left before the cast in progress goes off; 0 when not casting. */
  castT: number;
  /** Grave Rot: the unit this one's rot is on (it leaves when the attacks move on). */
  rotOn?: EntityId;
  /** The boss: the tick of its next stomp, while it fights. */
  stompAt?: number;
  /** Summons vanish on this tick. */
  expiresAt: number | null;

  anim: AnimState;
  animT: number;
  /** Set once hp reaches 0. The unit is removed at the end of that tick. */
  dead: boolean;
}

export interface Projectile {
  id: EntityId;
  src: EntityId;
  team: UnitTeam;
  target: EntityId;
  x: number;
  z: number;
  /** Last known target position, in case the target is removed mid-flight. */
  tx: number;
  tz: number;
  speed: number;
  damage: number;
  kind: DamageKind;
  /** Who gets the gold if it lands the killing blow, even if the shooter has died since. */
  owner: PlayerId | null;
  /** A reaping shot (Reap): the ability level. */
  reap?: number;
}

/** Who did something (damage, a buff): a unit, or what is left of one (its id and player) once it has gone. */
export interface Attacker {
  id: EntityId;
  owner: PlayerId | null;
}

// Lookups live here, at the bottom of the import graph, so any module can find
// a unit without importing units.ts (and what units.ts imports).

/** Binary search: units are kept sorted by id. */
export function findUnit(state: State, id: EntityId): Unit | undefined {
  const us = state.units;
  let lo = 0, hi = us.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1, u = us[mid]!;
    if (u.id === id) return u;
    if (u.id < id) lo = mid + 1;
    else hi = mid - 1;
  }
  return undefined;
}

/** A live unit with this id, or undefined. */
export function findLive(state: State, id: EntityId): Unit | undefined {
  const u = findUnit(state, id);
  return u && !u.dead ? u : undefined;
}

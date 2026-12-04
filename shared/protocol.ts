// The contract between the frontend and the backend.
//
// Commands go in, snapshots and events come out. Everything here must be plain,
// JSON-serializable data: one day these exact types travel over a network.
// See docs/PLAN.md, sections 2 and 4.

export type EntityId = number;
export type PlayerId = number;
export type Team = 0 | 1;

/** Backend ticks per second. The backend never sees real time, only ticks. */
export const TICK_RATE = 30;
export const TICK = 1 / TICK_RATE;

// ---------------------------------------------------------------- commands

export type Command =
  | { t: 'move'; unit: EntityId; x: number; z: number; queue?: boolean }
  | { t: 'attackMove'; unit: EntityId; x: number; z: number; queue?: boolean }
  | { t: 'attack'; unit: EntityId; target: EntityId; queue?: boolean }
  | { t: 'cast'; unit: EntityId; slot: number; target?: EntityId; x?: number; z?: number }
  | { t: 'stop'; unit: EntityId }
  | { t: 'hold'; unit: EntityId };

/** A command as the backend receives it: who sent it. */
export interface CommandEnvelope {
  player: PlayerId;
  cmd: Command;
}

// ------------------------------------------------------------------ events

export type DamageKind = 'physical' | 'magic' | 'pure';

export type SimEvent =
  | { t: 'spawn'; id: EntityId }
  | { t: 'attack'; src: EntityId; dst: EntityId }
  | { t: 'launch'; src: EntityId; proj: EntityId }
  | { t: 'hit'; src: EntityId; dst: EntityId; amount: number; kind: DamageKind }
  | { t: 'death'; id: EntityId; killer?: EntityId; bounty?: number }
  | { t: 'cast'; src: EntityId; ability: string; x: number; z: number; target?: EntityId }
  | { t: 'gold'; player: PlayerId; amount: number; x: number; z: number }
  | { t: 'level'; id: EntityId; level: number }
  | { t: 'rejected'; player: PlayerId; reason: string }
  | { t: 'victory'; team: Team };

// --------------------------------------------------------------- snapshots

export type AnimState = 'idle' | 'move' | 'attack' | 'cast' | 'stun' | 'dead';

export interface UnitState {
  id: EntityId;
  /** The player who can command it, or null for creeps and neutrals. */
  owner: PlayerId | null;
  /** Key into the unit or hero data tables. */
  kind: string;
  team: Team;
  x: number;
  z: number;
  facing: number;
  hp: number;
  hpMax: number;
  /** Decided by the backend: attack timing is gameplay, so animation follows it. */
  anim: AnimState;
  /** Seconds since `anim` last changed. */
  animT: number;
  /** Structures protected by a living structure in front of them. */
  invulnerable: boolean;
}

export interface ProjectileState {
  id: EntityId;
  src: EntityId;
  target: EntityId;
  x: number;
  z: number;
}

export interface PlayerState {
  id: PlayerId;
  team: Team;
  /** The hero this player plays, and its unit while alive. */
  heroKind: string | null;
  hero: EntityId | null;
  /** Tick at which a dead hero comes back, or null. */
  respawnAt: number | null;
  gold: number;
  /** Creeps (and other units) this player's hero landed the killing blow on. */
  lastHits: number;
}

/** What the frontend sees after each tick. */
export interface Snapshot {
  tick: number;
  units: UnitState[];
  projectiles: ProjectileState[];
  players: PlayerState[];
  /** Set once a core falls. The match is over and the backend stops. */
  winner: Team | null;
}

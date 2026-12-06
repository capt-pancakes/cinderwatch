// The contract between the frontend and the backend.
//
// Commands go in, snapshots and events come out. Everything here must be plain,
// JSON-serializable data: one day these exact types travel over a network.
// See docs/PLAN.md, sections 2 and 4.

import type { BotLevel } from './data/bots';

export type EntityId = number;
export type PlayerId = number;
/** The two sides. */
export type Team = 0 | 1;
/** Jungle monsters: enemies of both sides, and nobody's to command. */
export const NEUTRAL = 2;
/** A unit's side: one of the teams, or neutral. */
export type UnitTeam = Team | typeof NEUTRAL;

/** Backend ticks per second. The backend never sees real time, only ticks. */
export const TICK_RATE = 30;
export const TICK = 1 / TICK_RATE;

// ---------------------------------------------------------------- commands

export type Command =
  | { t: 'move'; unit: EntityId; x: number; z: number; queue?: boolean }
  | { t: 'attackMove'; unit: EntityId; x: number; z: number; queue?: boolean }
  | { t: 'attack'; unit: EntityId; target: EntityId; queue?: boolean }
  | { t: 'cast'; unit: EntityId; slot: number; target?: EntityId; x?: number; z?: number; queue?: boolean }
  | { t: 'stop'; unit: EntityId }
  | { t: 'hold'; unit: EntityId }
  /** Spend a skill point on the ability in `slot` (0-3: Q, W, E, R). */
  | { t: 'levelUp'; unit: EntityId; slot: number }
  /** Shop: buy an item, or sell the one in an inventory slot (at your base, or while dead). */
  | { t: 'buy'; item: string }
  | { t: 'sell'; slot: number }
  /** Use the item in an inventory slot (0-5), if it has a use. */
  | { t: 'use'; unit: EntityId; slot: number }
  /** Dead: pay to come back now (see buybackCost). */
  | { t: 'buyback' }
  /**
   * Commanders: give one of its orders (shared/data/orders.ts), down a lane or
   * at a unit, as the order needs.
   */
  | { t: 'order'; key: string; lane?: number; target?: EntityId };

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
  /** `over`: part of damage over time (a burn), not a blow. `absorbed`: what a shield took. */
  | { t: 'hit'; src: EntityId; dst: EntityId; amount: number; kind: DamageKind; over?: boolean; absorbed?: number }
  | { t: 'death'; id: EntityId; killer?: EntityId; bounty?: number }
  /** An ability went off (at the end of its cast point). */
  | { t: 'cast'; src: EntityId; ability: string; x: number; z: number; target?: EntityId }
  /**
   * An ability's effect landed somewhere other than its cast: a delayed blast,
   * a chain of jumps (`ids` in order), a dash's end.
   */
  | { t: 'impact'; src: EntityId; ability: string; x: number; z: number; ids?: EntityId[] }
  | { t: 'buff'; dst: EntityId; buff: string; on: boolean }
  | { t: 'gold'; player: PlayerId; amount: number; x: number; z: number }
  | { t: 'level'; id: EntityId; level: number }
  | { t: 'item'; player: PlayerId; item: string; action: 'buy' | 'sell' | 'use' }
  /** A player paid to bring its hero back early. Everyone hears of it. */
  | { t: 'buyback'; player: PlayerId; cost: number }
  /** A jungle camp or patrol was cleared by `team` (`player`'s hero landing the last blow, and getting `buff`). That side hears of it. */
  | { t: 'camp'; camp: number; team: Team; player: PlayerId | null; buff?: string; x: number; z: number }
  /** A Commander sent a wave (or a beacon's mobs). Its side hears of it. */
  /** A Commander gave an order (`lane` -1 when it has none), from (x, z) or at `target`. */
  | { t: 'order'; player: PlayerId; team: Team; key: string; lane: number; x: number; z: number; target?: EntityId }
  | { t: 'rejected'; player: PlayerId; reason: string }
  /** The boss woke in its pit, or fell (to `team`). Everyone hears of it. */
  | { t: 'boss'; action: 'spawn' | 'slain'; x: number; z: number; team?: Team }
  | { t: 'victory'; team: Team };

// --------------------------------------------------------------- snapshots

export type AnimState = 'idle' | 'move' | 'attack' | 'cast' | 'stun' | 'dead';

export interface UnitState {
  id: EntityId;
  /** The player who can command it, or null for creeps and neutrals. */
  owner: PlayerId | null;
  /** Key into the unit or hero data tables. */
  kind: string;
  team: UnitTeam;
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
  /** 0 for units without mana. */
  mana: number;
  manaMax: number;
  /** Hero level; 0 for everything else. */
  level: number;
  /** Active buff keys (stun, slow, burn, shield, ...), for drawing. */
  buffs: string[];
  /** Stacks of Grave Rot, if any. */
  rot?: number;
  /** The ability being cast (during its cast point), or null. */
  casting: string | null;
  /**
   * Units a player commands: what they are attacking now (chosen or picked
   * up on the way), and where they are walking or attack-moving to.
   */
  target?: EntityId;
  goal?: { t: 'move' | 'attackMove'; x: number; z: number };
  /** Units a player commands: how fast they move right now, buffs and items included (for the client's prediction). */
  speed?: number;
  /** Looks only (shared/data/flair.ts): the Commander kind that dressed a lane creep, and its flair (1-based). */
  skin?: string;
  flair?: number;
}

export interface ProjectileState {
  id: EntityId;
  src: EntityId;
  target: EntityId;
  x: number;
  z: number;
  /** A reaping shot. */
  reap?: true;
}

export interface AbilityState {
  key: string;
  /** 0 = not learned yet. */
  level: number;
  /** Seconds until it can be cast again. */
  cd: number;
}

export interface ItemState {
  key: string;
  /** Consumables: how many are left. */
  charges: number;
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
  /** Enemy heroes this player's units killed, and times this player's hero died. */
  kills: number;
  deaths: number;
  /** Damage this player's units dealt to enemy heroes and to enemy structures (for the match summary). */
  heroDamage: number;
  buildingDamage: number;
  /** The tick from which the player may buy back again. */
  buybackAt: number;
  /** Hero experience and level. They survive the hero's death. */
  xp: number;
  level: number;
  /** Unspent skill points. */
  points: number;
  /** The hero's abilities, in slot order Q, W, E, R. */
  abilities: AbilityState[];
  /** Inventory: INVENTORY_SIZE slots, empty ones null. Kept through death. */
  items: (ItemState | null)[];
  /** A bot's difficulty, or null for a person. */
  bot: BotLevel | null;
  /** A person who has lost their connection: their hero goes home and holds there, hard to kill, until they come back (RULES.session). */
  away?: boolean;
  /**
   * Commanders: for each order, the tick it is ready again; for each lane,
   * the tick it can take another of this Commander's spawns; the Boneherd's
   * corpses. Absent for Fighters.
   */
  command?: { ready: Record<string, number>; laneAt: number[]; corpses: number };
}

/** What the frontend sees after each tick. */
export interface Snapshot {
  tick: number;
  units: UnitState[];
  projectiles: ProjectileState[];
  players: PlayerState[];
  /** Set once a core falls. The match is over and the backend stops. */
  winner: Team | null;
  /**
   * The viewer's fog of war, when the snapshot is for one team: 1 where it
   * can see. Units it can't see are left out of `units` and `projectiles`.
   */
  fog?: FogState;
}

export interface FogState {
  /** Cells across and down, from the world position (x0, z0), each `cell` units wide. */
  w: number;
  h: number;
  x0: number;
  z0: number;
  cell: number;
  data: Uint8Array;
}

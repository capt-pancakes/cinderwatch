// Unit stats. Distances are in world units (the legacy board was 36 wide),
// times in seconds, speeds in units per second.

import type { DamageKind } from '../protocol';

export interface AttackDef {
  damage: number;
  kind: DamageKind;
  /** Reach, measured between the edges of attacker and target. */
  range: number;
  /** From the start of the swing to the moment it lands or fires. Cancelling a move during this loses the attack. */
  windup: number;
  /** Recovery after the hit. Can be cancelled by any order without loss. */
  backswing: number;
  /** Minimum time between the starts of two attacks. */
  interval: number;
  /** Ranged attacks fire a homing projectile at this speed; melee lands instantly. */
  projectileSpeed?: number;
}

export type UnitCategory = 'hero' | 'creep' | 'structure';

export interface UnitDef {
  name: string;
  category: UnitCategory;
  hp: number;
  /** Health regained per second. */
  regen: number;
  armor: number;
  /** 0 for structures: they never move. */
  speed: number;
  /** Radians per second. */
  turnRate: number;
  radius: number;
  /** Idle and attack-moving units pick fights with enemies this close. */
  acquireRange: number;
  /** Absent for units that can't attack (the core). */
  attack?: AttackDef;
  /** Gold for the player whose unit lands the killing blow. */
  bounty: number;
}

export const UNITS = {
  warden: {
    name: 'Warden', category: 'hero',
    hp: 620, regen: 1.5, armor: 3, speed: 3.2, turnRate: 12, radius: 0.4, acquireRange: 5, bounty: 200,
    attack: { damage: 52, kind: 'physical', range: 0.7, windup: 0.3, backswing: 0.35, interval: 1.1 },
  },
  footman: {
    name: 'Footman', category: 'creep',
    hp: 220, regen: 0, armor: 2, speed: 2.4, turnRate: 8, radius: 0.32, acquireRange: 5, bounty: 40,
    attack: { damage: 14, kind: 'physical', range: 0.5, windup: 0.4, backswing: 0.4, interval: 1.0 },
  },
  archer: {
    name: 'Archer', category: 'creep',
    hp: 150, regen: 0, armor: 0, speed: 2.4, turnRate: 8, radius: 0.3, acquireRange: 6, bounty: 45,
    attack: { damage: 16, kind: 'physical', range: 5, windup: 0.5, backswing: 0.3, interval: 1.0, projectileSpeed: 12 },
  },
  tower: {
    name: 'Tower', category: 'structure',
    hp: 1300, regen: 0, armor: 5, speed: 0, turnRate: 1000, radius: 1.1, acquireRange: 7, bounty: 150,
    attack: { damage: 70, kind: 'physical', range: 7, windup: 0.2, backswing: 0.2, interval: 1.0, projectileSpeed: 16 },
  },
  core: {
    name: 'Core', category: 'structure',
    hp: 2200, regen: 0, armor: 8, speed: 0, turnRate: 0, radius: 2.0, acquireRange: 0, bounty: 0,
  },
} satisfies Record<string, UnitDef>;

export type UnitKind = keyof typeof UNITS;

export function unitDef(kind: string): UnitDef {
  const d = (UNITS as Record<string, UnitDef>)[kind];
  if (!d) throw new Error(`unknown unit kind "${kind}"`);
  return d;
}

export const structureRadius = (kind: 'tower' | 'core'): number => UNITS[kind].radius;

/** Physical damage multiplier for an armor value (the Dota curve: 6% per point, diminishing). */
export function armorMultiplier(armor: number): number {
  return 1 - (0.06 * armor) / (1 + 0.06 * Math.abs(armor));
}

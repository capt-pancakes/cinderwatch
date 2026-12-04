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

export interface UnitDef {
  name: string;
  hp: number;
  armor: number;
  speed: number;
  /** Radians per second. */
  turnRate: number;
  radius: number;
  /** Idle and attack-moving units pick fights with enemies this close. */
  acquireRange: number;
  attack: AttackDef;
  /** Gold for the killer. */
  bounty: number;
  hero?: boolean;
}

export const UNITS = {
  warden: {
    name: 'Warden', hero: true,
    hp: 620, armor: 3, speed: 3.2, turnRate: 12, radius: 0.4, acquireRange: 5, bounty: 200,
    attack: { damage: 42, kind: 'physical', range: 0.7, windup: 0.3, backswing: 0.35, interval: 1.1 },
  },
  footman: {
    name: 'Footman',
    hp: 220, armor: 2, speed: 2.4, turnRate: 8, radius: 0.32, acquireRange: 5, bounty: 20,
    attack: { damage: 14, kind: 'physical', range: 0.5, windup: 0.4, backswing: 0.4, interval: 1.0 },
  },
  archer: {
    name: 'Archer',
    hp: 150, armor: 0, speed: 2.4, turnRate: 8, radius: 0.3, acquireRange: 6, bounty: 22,
    attack: { damage: 16, kind: 'physical', range: 5, windup: 0.5, backswing: 0.3, interval: 1.0, projectileSpeed: 12 },
  },
} satisfies Record<string, UnitDef>;

export type UnitKind = keyof typeof UNITS;

export function unitDef(kind: string): UnitDef {
  const d = (UNITS as Record<string, UnitDef>)[kind];
  if (!d) throw new Error(`unknown unit kind "${kind}"`);
  return d;
}

/** Physical damage multiplier for an armor value (the Dota curve: 6% per point, diminishing). */
export function armorMultiplier(armor: number): number {
  return 1 - (0.06 * armor) / (1 + 0.06 * Math.abs(armor));
}

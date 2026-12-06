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
  /**
   * Against heroes, this damage instead. Towers hit heroes far harder than
   * creeps (spec 11.1): diving one without a wave to soak its shots is deadly.
   */
  vsHero?: number;
  /** Lane creeps: against structures, this multiplier instead of RULES.mobsVsStructures. */
  vsStructure?: number;
}

/** Neutrals are the jungle's monsters: they keep to their camp until something hits them. */
export type UnitCategory = 'hero' | 'creep' | 'structure' | 'neutral';

/** The Commanders' kinds, each with its own orders (shared/data/orders.ts). */
export type Archetype = 'bastion' | 'skirmisher' | 'boneherd' | 'puppeteer';

/** What a hero gains per level after the first, and what it can do. */
export interface HeroDef {
  mana: number;
  manaRegen: number;
  growth: { hp: number; regen: number; mana: number; manaRegen: number; damage: number; armor: number };
  /** Slots Q, W, E, R, as many as the hero has. A fourth is the ultimate. */
  abilities: readonly string[];
  /**
   * 'commander': the side's Commander (docs/spawn/ADAPTATION.md, 4.1). Its
   * player's gold is the side's war chest, which buys the creep waves.
   */
  role?: 'commander';
  /** Commanders: which kit of orders it has (shared/data/orders.ts). */
  archetype?: Archetype;
  /** One line for the hero picker. */
  blurb: string;
}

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
  /** Structures: health by tier (tier 1 first), instead of `hp`. */
  hpByTier?: readonly number[];
  /** Gold for the player whose unit lands the killing blow. */
  bounty: number;
  /** Experience shared by enemy heroes nearby when it dies. */
  xp: number;
  hero?: HeroDef;
}

export const UNITS = {
  warden: {
    name: 'Warden', category: 'hero',
    hp: 650, regen: 1.5, armor: 3, speed: 3.2, turnRate: 12, radius: 0.4, acquireRange: 5, bounty: 200, xp: 100,
    attack: { damage: 48, kind: 'physical', range: 0.7, windup: 0.3, backswing: 0.35, interval: 1.1 },
    hero: {
      mana: 260, manaRegen: 1.0,
      growth: { hp: 70, regen: 0.2, mana: 20, manaRegen: 0.08, damage: 3, armor: 0.4 },
      abilities: ['shieldBash', 'rally', 'bulwark', 'charge'],
      blurb: 'A shield-knight. Stuns, shields the lane, and charges through the line.',
    },
  },
  stormcaller: {
    name: 'Stormcaller', category: 'hero',
    hp: 510, regen: 1.0, armor: 2, speed: 3.1, turnRate: 12, radius: 0.38, acquireRange: 6, bounty: 200, xp: 100,
    attack: { damage: 40, kind: 'physical', range: 5.5, windup: 0.4, backswing: 0.4, interval: 1.3, projectileSpeed: 14 },
    hero: {
      mana: 380, manaRegen: 1.4,
      growth: { hp: 45, regen: 0.1, mana: 32, manaRegen: 0.12, damage: 2.5, armor: 0.25 },
      abilities: ['chainLightning', 'firebomb', 'callGuard', 'cinderfall'],
      blurb: 'A battle-mage from the storm spires. Lightning, fire, and guards on call.',
    },
  },
  ranger: {
    name: 'Ranger', category: 'hero',
    hp: 520, regen: 1.0, armor: 1, speed: 3.3, turnRate: 13, radius: 0.36, acquireRange: 6, bounty: 200, xp: 100,
    attack: { damage: 38, kind: 'physical', range: 5.0, windup: 0.3, backswing: 0.35, interval: 1.2, projectileSpeed: 18 },
    hero: {
      mana: 300, manaRegen: 1.2,
      growth: { hp: 48, regen: 0.1, mana: 22, manaRegen: 0.1, damage: 3.0, armor: 0.3 },
      abilities: ['piercingShot', 'vault', 'quickdraw', 'deadeye'],
      blurb: 'A forest archer. Long shots, quick feet, and one arrow that never misses.',
    },
  },
  /** The spec's melee Fighter (11.1, 11.5, converted): tough, short reach, a dash in and a stance to hold. */
  vanguard: {
    name: 'Vanguard', category: 'hero',
    hp: 640, regen: 2.4, armor: 4, speed: 3.2, turnRate: 12, radius: 0.4, acquireRange: 5, bounty: 200, xp: 100,
    attack: { damage: 58, kind: 'physical', range: 0.8, windup: 0.3, backswing: 0.35, interval: 1.1 },
    hero: {
      mana: 240, manaRegen: 1.0,
      growth: { hp: 62, regen: 0.18, mana: 18, manaRegen: 0.08, damage: 3.2, armor: 0.4 },
      abilities: ['shoulderCharge', 'bulwarkStance', 'thickSkin'],
      blurb: 'A front-line brawler. Charges in, digs in, and grows tougher with every tower its side brings down.',
    },
  },
  /**
   * The Commanders: they hold the base and buy the waves. Weaker in a fight
   * than a Fighter, and slower, but worth more to kill (RULES.commander.killGold).
   */
  bastion: {
    name: 'Bastion', category: 'hero',
    hp: 540, regen: 1.5, armor: 3, speed: 2.9, turnRate: 12, radius: 0.4, acquireRange: 5, bounty: 150, xp: 120,
    attack: { damage: 30, kind: 'physical', range: 4.5, windup: 0.4, backswing: 0.4, interval: 1.4, projectileSpeed: 14 },
    hero: {
      mana: 300, manaRegen: 1.4,
      growth: { hp: 50, regen: 0.15, mana: 25, manaRegen: 0.1, damage: 2, armor: 0.3 },
      abilities: ['chillingGround', 'mendingRain', 'fortifiedWaves'],
      role: 'commander', archetype: 'bastion',
      blurb: 'Commander, the fortifier. Shieldbearers and Reinforced waves; overcharges towers and rallies Fighters.',
    },
  },
  skirmisher: {
    name: 'Skirmisher', category: 'hero',
    hp: 500, regen: 1.2, armor: 2, speed: 3.1, turnRate: 13, radius: 0.38, acquireRange: 5, bounty: 150, xp: 120,
    attack: { damage: 30, kind: 'physical', range: 4.5, windup: 0.4, backswing: 0.4, interval: 1.3, projectileSpeed: 14 },
    hero: {
      mana: 300, manaRegen: 1.4,
      growth: { hp: 45, regen: 0.12, mana: 25, manaRegen: 0.1, damage: 2, armor: 0.25 },
      abilities: ['staticLash', 'blightedGround', 'lightOnFoot'],
      role: 'commander', archetype: 'skirmisher',
      blurb: 'Commander, the raider. Wolf Riders and big warbands; War Drums speed a lane up; a beacon calls mobs anywhere.',
    },
  },
  boneherd: {
    name: 'Boneherd', category: 'hero',
    hp: 510, regen: 1.2, armor: 2, speed: 3.0, turnRate: 12, radius: 0.38, acquireRange: 5, bounty: 150, xp: 120,
    attack: { damage: 30, kind: 'magic', range: 4.5, windup: 0.4, backswing: 0.4, interval: 1.4, projectileSpeed: 13 },
    hero: {
      mana: 300, manaRegen: 1.4,
      growth: { hp: 45, regen: 0.12, mana: 25, manaRegen: 0.1, damage: 2, armor: 0.25 },
      abilities: ['boneSpear', 'harvest', 'graveyard'],
      role: 'commander', archetype: 'boneherd',
      blurb: 'Commander, the necromancer. Every enemy its side kills fills the graveyard: raise skeletons, then a Corpse Ogre.',
    },
  },
  puppeteer: {
    name: 'Puppeteer', category: 'hero',
    hp: 540, regen: 1.2, armor: 2, speed: 3.1, turnRate: 13, radius: 0.38, acquireRange: 5, bounty: 150, xp: 120,
    attack: { damage: 28, kind: 'magic', range: 4.5, windup: 0.4, backswing: 0.4, interval: 1.3, projectileSpeed: 14 },
    hero: {
      mana: 320, manaRegen: 1.5,
      growth: { hp: 45, regen: 0.12, mana: 28, manaRegen: 0.12, damage: 2, armor: 0.25 },
      abilities: ['puppetStrings', 'hexWard', 'marionette'],
      role: 'commander', archetype: 'puppeteer',
      blurb: "Commander, the controller. Dominates the enemy's own creeps, yanks heroes out of place, and wards the map.",
    },
  },
  gravecaller: {
    name: 'Gravecaller', category: 'hero',
    hp: 600, regen: 1.5, armor: 3, speed: 3.0, turnRate: 12, radius: 0.38, acquireRange: 6, bounty: 200, xp: 100,
    attack: { damage: 42, kind: 'physical', range: 5.0, windup: 0.4, backswing: 0.4, interval: 1.3, projectileSpeed: 12 },
    hero: {
      mana: 340, manaRegen: 1.5,
      growth: { hp: 55, regen: 0.15, mana: 28, manaRegen: 0.12, damage: 2.4, armor: 0.3 },
      abilities: ['soulDrain', 'reap', 'graveRot', 'deathlyShroud'],
      blurb: 'A necromancer. Rots one foe with every attack, reaps the rot in one blow, and lets no ally die.',
    },
  },
  /**
   * The lane mob (spec 11.1's "T1 mob", converted: health and damage x0.65,
   * distances x0.62; its reach stays short of a melee hero's, as in the spec). Two tower shots kill one; five of them take about 42%
   * of a fresh outer tower's health before the tower kills them all.
   */
  footman: {
    name: 'Footman', category: 'creep',
    hp: 78, regen: 0, armor: 0, speed: 2.2, turnRate: 8, radius: 0.27, acquireRange: 5, bounty: 22, xp: 30,
    attack: { damage: 11.7, kind: 'physical', range: 0.5, windup: 0.4, backswing: 0.4, interval: 1.0 },
  },
  /**
   * The cannon: every third timed wave brings one at its tail. Slow and
   * tough, it lobs shells from behind its wave, hard on towers (like every
   * lane mob, more so against structures).
   */
  cannon: {
    name: 'Cannon', category: 'creep',
    hp: 210, regen: 0, armor: 1, speed: 1.9, turnRate: 6, radius: 0.42, acquireRange: 5, bounty: 40, xp: 50,
    attack: { damage: 26, kind: 'physical', range: 4, windup: 0.5, backswing: 0.5, interval: 2.0, projectileSpeed: 9 },
  },
  // Commanders' units (shared/data/orders.ts). Lane creeps like the footman, each with a job.
  /** Bastion: walks in front and soaks tower shots. Hits softly. */
  shieldbearer: {
    name: 'Shieldbearer', category: 'creep',
    hp: 170, regen: 0, armor: 4, speed: 2.2, turnRate: 8, radius: 0.3, acquireRange: 5, bounty: 26, xp: 32,
    attack: { damage: 8, kind: 'physical', range: 0.5, windup: 0.4, backswing: 0.4, interval: 1.2 },
  },
  /** Skirmisher: fast, hunts the enemy's creeps; poor against towers. */
  wolfRider: {
    name: 'Wolf Rider', category: 'creep',
    hp: 120, regen: 0, armor: 1, speed: 3.6, turnRate: 10, radius: 0.38, acquireRange: 6, bounty: 26, xp: 30,
    attack: { damage: 18, kind: 'physical', range: 0.6, windup: 0.3, backswing: 0.3, interval: 0.9, vsStructure: 0.6 },
  },
  /** Boneherd: cheap, frail fodder raised from corpses. */
  skeleton: {
    name: 'Skeleton', category: 'creep',
    hp: 55, regen: 0, armor: 0, speed: 2.4, turnRate: 8, radius: 0.27, acquireRange: 5, bounty: 8, xp: 12,
    attack: { damage: 10, kind: 'physical', range: 0.5, windup: 0.35, backswing: 0.35, interval: 1.0 },
  },
  /** Boneherd: a slow giant stitched from the graveyard, built to break towers. */
  corpseOgre: {
    name: 'Corpse Ogre', category: 'creep',
    hp: 1300, regen: 0, armor: 3, speed: 2.0, turnRate: 5, radius: 0.7, acquireRange: 5, bounty: 120, xp: 120,
    attack: { damage: 55, kind: 'physical', range: 0.8, windup: 0.5, backswing: 0.5, interval: 1.7, vsStructure: 1.6 },
  },
  /** Puppeteer's Hex Ward: sees around it and slows enemies near it. Never moves or attacks; two blows break it. */
  hexWard: {
    name: 'Hex Ward', category: 'creep',
    hp: 60, regen: 0, armor: 0, speed: 0, turnRate: 0, radius: 0.25, acquireRange: 0, bounty: 20, xp: 10,
  },
  /** Summoned by Call the Guard. Worth little: killing summons shouldn't pay like a wave. */
  guard: {
    name: 'Guard', category: 'creep',
    hp: 260, regen: 0, armor: 3, speed: 2.8, turnRate: 8, radius: 0.32, acquireRange: 5, bounty: 15, xp: 15,
    // No siege bonus: summons fight, waves break towers.
    attack: { damage: 18, kind: 'physical', range: 0.5, windup: 0.35, backswing: 0.35, interval: 1.0, vsStructure: 1 },
  },
  archer: {
    name: 'Archer', category: 'creep',
    hp: 150, regen: 0, armor: 0, speed: 2.4, turnRate: 8, radius: 0.3, acquireRange: 6, bounty: 45, xp: 50,
    attack: { damage: 16, kind: 'physical', range: 5, windup: 0.5, backswing: 0.3, interval: 1.0, projectileSpeed: 12 },
  },
  // Jungle neutrals. acquireRange 0: they never start a fight; they answer whoever hits one of them.
  wolf: {
    name: 'Wolf', category: 'neutral',
    hp: 320, regen: 0, armor: 1, speed: 3.4, turnRate: 10, radius: 0.35, acquireRange: 0, bounty: 38, xp: 45,
    attack: { damage: 20, kind: 'physical', range: 0.5, windup: 0.3, backswing: 0.3, interval: 1.0 },
  },
  spider: {
    name: 'Spider', category: 'neutral',
    hp: 230, regen: 0, armor: 0, speed: 3.0, turnRate: 10, radius: 0.32, acquireRange: 0, bounty: 28, xp: 35,
    attack: { damage: 15, kind: 'physical', range: 0.5, windup: 0.3, backswing: 0.3, interval: 0.9 },
  },
  golem: {
    name: 'Rock Golem', category: 'neutral',
    hp: 1100, regen: 0, armor: 5, speed: 2.4, turnRate: 6, radius: 0.6, acquireRange: 0, bounty: 110, xp: 140,
    attack: { damage: 48, kind: 'physical', range: 0.6, windup: 0.5, backswing: 0.5, interval: 1.4 },
  },
  /** The boss. It never starts a fight; see RULES.stomp and RULES.bossReward. */
  jotun: {
    name: 'Frost Jotun', category: 'neutral',
    hp: 4200, regen: 0, armor: 6, speed: 2.6, turnRate: 5, radius: 1.0, acquireRange: 0, bounty: 300, xp: 500,
    attack: { damage: 72, kind: 'physical', range: 0.8, windup: 0.6, backswing: 0.6, interval: 1.7 },
  },
  /**
   * Spec 11.1, converted: 200 a shot against heroes (280 x 0.65 = 182, a little
   * more so that a lone melee fighter, the Vanguard and the Warden, falls in 4
   * as the spec means, even with the regeneration it gets meanwhile), 58.5 against
   * everything else (a mob in 2).
   * Its shot is nearly instant (the spec's is hitscan).
   */
  tower: {
    name: 'Tower', category: 'structure',
    hp: 1170, hpByTier: [1170, 1560, 2080], regen: 0, armor: 6.7, speed: 0, turnRate: 1000, radius: 1.1, acquireRange: 5.6, bounty: 150, xp: 150,
    attack: { damage: 58.5, vsHero: 200, kind: 'physical', range: 5.6, windup: 0.2, backswing: 0.2, interval: 1.6, projectileSpeed: 40 },
  },
  core: {
    name: 'Core', category: 'structure',
    hp: 3900, regen: 0, armor: 10, speed: 0, turnRate: 0, radius: 2.0, acquireRange: 0, bounty: 0, xp: 0,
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

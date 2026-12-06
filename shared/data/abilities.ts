// Ability data. Shared so the frontend can show costs, ranges and tooltips
// without asking the backend. What each ability does is in sim/abilities.ts.
//
// Per-level numbers are arrays indexed by ability level - 1. Basic abilities
// have 4 levels, ultimates 3.

export type Targeting =
  /** Cast at once, on yourself or around you. */
  | 'none'
  /** An enemy unit. */
  | 'unit'
  /** A friendly unit (the caster included); never a structure. */
  | 'ally'
  /** A spot on the ground. */
  | 'point'
  /** Always on once learned: can't be cast. */
  | 'passive';

export interface AbilityDef {
  name: string;
  targeting: Targeting;
  /** Ultimates are learned at hero levels 6, 9 and 12. */
  ult?: boolean;
  /** Innate passives (spec "innate"): on from the start, at their one level, never learned. */
  innate?: boolean;
  /** How far away a target or point may be (centre to edge for units, centre to point for points). */
  range: number;
  /** Area of effect, for indicators. For a `line`, its half-width. */
  radius?: number;
  /**
   * Aimed in a direction: it goes off at once wherever the click, reaching up
   * to `range` toward it (the caster doesn't walk into range first).
   */
  direction?: boolean;
  /** Drawn as a line from the caster rather than a circle at the point. */
  line?: boolean;
  /** Ally-targeted: only a creep (never a hero) at or below this fraction of its health. */
  creepBelow?: number;
  /** Seconds from starting the cast to the effect. Another order in this time cancels it, free. */
  castPoint: number;
  cooldown: readonly number[];
  mana: readonly number[];
  /** Ability-specific numbers, per level. */
  values: Readonly<Record<string, readonly number[]>>;
  /** For the tooltip. `{name}` is replaced with values[name] at the current level. */
  text: string;
}

export const ABILITIES = {
  // ---------------------------------------------------------------- Warden
  shieldBash: {
    name: 'Shield Bash', targeting: 'unit', range: 1.2, castPoint: 0.25,
    cooldown: [10, 9, 8, 7], mana: [70, 75, 80, 85],
    values: { damage: [60, 100, 140, 180], stun: [1.0, 1.25, 1.5, 1.75] },
    text: 'Slams an enemy with the shield for {damage} damage, stunning it for {stun} s.',
  },
  rally: {
    name: 'Rally', targeting: 'none', range: 0, radius: 6, castPoint: 0.2,
    cooldown: [18, 16, 14, 12], mana: [80, 90, 100, 110],
    values: { shield: [70, 120, 170, 220], duration: [6, 6, 6, 6] },
    text: 'Shields you and allies within reach. Each shield soaks {shield} damage for {duration} s.',
  },
  bulwark: {
    name: 'Bulwark Aura', targeting: 'passive', range: 0, radius: 7, castPoint: 0,
    cooldown: [0, 0, 0, 0], mana: [0, 0, 0, 0],
    values: { armor: [2, 3, 4, 5] },
    text: 'Allies near you have {armor} more armor.',
  },
  charge: {
    name: 'Charge', targeting: 'point', ult: true, range: 9, radius: 1.3, castPoint: 0.3,
    cooldown: [60, 50, 40], mana: [100, 125, 150],
    values: { damage: [120, 190, 260], speed: [16, 16, 16], knock: [3, 3.5, 4], stun: [0.6, 0.8, 1.0] },
    text: 'Charges to a spot, hitting enemies in the way for {damage} damage, throwing them aside and stunning them for {stun} s.',
  },

  // ----------------------------------------------------------- Stormcaller
  chainLightning: {
    name: 'Chain Lightning', targeting: 'unit', range: 7, radius: 4, castPoint: 0.35,
    cooldown: [9, 8, 7, 6], mana: [90, 100, 110, 120],
    values: { damage: [80, 110, 140, 170], jumps: [3, 4, 5, 6], slow: [0.3, 0.3, 0.35, 0.35], slowTime: [1.5, 1.75, 2, 2.25] },
    text: 'Lightning hits an enemy for {damage} damage and jumps to {jumps} more nearby, slowing each by {slow} for {slowTime} s.',
  },
  firebomb: {
    name: 'Firebomb', targeting: 'point', range: 8, radius: 2.2, castPoint: 0.3,
    cooldown: [12, 11, 10, 9], mana: [100, 110, 120, 130],
    values: { damage: [50, 80, 110, 140], burn: [15, 25, 35, 45], burnTime: [3, 3, 3, 3], delay: [0.7, 0.7, 0.7, 0.7] },
    text: 'Lobs a shell that bursts for {damage} damage and sets enemies burning for {burn} per second for {burnTime} s.',
  },
  callGuard: {
    name: 'Call the Guard', targeting: 'point', range: 5, castPoint: 0.4,
    cooldown: [30, 28, 26, 24], mana: [110, 120, 130, 140],
    values: { count: [1, 1, 2, 2], duration: [20, 20, 25, 25] },
    text: 'Calls {count} guards to the spot. They fight for {duration} s.',
  },
  cinderfall: {
    name: 'Cinderfall', targeting: 'point', ult: true, range: 10, radius: 3.2, castPoint: 0.5,
    cooldown: [70, 60, 50], mana: [150, 200, 250],
    values: { damage: [220, 330, 440], delay: [1.2, 1.2, 1.2], knock: [2.5, 3, 3.5] },
    text: 'After {delay} s, fire falls on the spot for {damage} damage, hurling enemies outward.',
  },

  // ---------------------------------------------------------------- Ranger
  // The Ranger plays the spec's Longshot (11.5): its Piercing Shot is the spec's, and Vault carries Disengage's empowered shot.
  piercingShot: {
    name: 'Piercing Shot', targeting: 'point', direction: true, line: true, range: 5.9, radius: 0.6, castPoint: 0.25,
    cooldown: [6, 4.5, 3], mana: [35, 35, 35],
    values: { damage: [62, 62, 62], targets: [3, 3, 3] },
    text: 'Looses an arrow down a line, hitting the first {targets} enemies in its path for {damage} damage each.',
  },
  vault: {
    name: 'Vault', targeting: 'point', direction: true, range: 5, castPoint: 0.05,
    cooldown: [16, 14, 12, 10], mana: [50, 50, 50, 50],
    values: { haste: [0.25, 0.3, 0.35, 0.4], hasteTime: [2.5, 2.5, 2.5, 2.5], empower: [0.5, 0.5, 0.5, 0.5], empowerTime: [2, 2, 2, 2] },
    text: 'Leaps up to 5 units and runs {haste} faster for {hasteTime} s; the next attack within {empowerTime} s deals {empower} more damage.',
  },
  quickdraw: {
    name: 'Quickdraw', targeting: 'passive', range: 0, castPoint: 0,
    cooldown: [0, 0, 0, 0], mana: [0, 0, 0, 0],
    values: { attackSpeed: [0.08, 0.14, 0.2, 0.26] },
    text: 'Attacks {attackSpeed} faster.',
  },
  deadeye: {
    name: 'Deadeye', targeting: 'unit', ult: true, range: 14, castPoint: 1.0,
    cooldown: [70, 60, 50], mana: [150, 200, 250],
    values: { damage: [250, 350, 450] },
    text: 'Takes careful aim, then fires a shot that never misses, for {damage} damage. Moving or being stunned while aiming spoils it.',
  },

  // ------------------------------------------------------------ Gravecaller
  soulDrain: {
    name: 'Soul Drain', targeting: 'unit', range: 6, radius: 4, castPoint: 0.3,
    cooldown: [9, 8, 7, 6], mana: [80, 90, 100, 110],
    values: { damage: [85, 115, 145, 175], targets: [1, 2, 3, 4] },
    text: 'A ghastly skull tears the life from up to {targets} enemies, leaping from one to the next, for {damage} damage each. Heals you as much as it takes from the first, and half that from the rest.',
  },
  reap: {
    name: 'Reap', targeting: 'none', range: 0, castPoint: 0.1,
    cooldown: [10, 9, 8, 7], mana: [60, 70, 80, 90],
    values: { base: [40, 60, 80, 100], perStack: [25, 35, 45, 55], window: [6, 6, 6, 6] },
    text: 'Your next attack within {window} s reaps what it hits: {base} damage, plus {perStack} for each stack of Grave Rot it tears away.',
  },
  graveRot: {
    name: 'Grave Rot', targeting: 'passive', range: 0, castPoint: 0,
    cooldown: [0, 0, 0, 0], mana: [0, 0, 0, 0],
    values: { dps: [4, 6, 8, 10], stacks: [3, 4, 5, 6], duration: [4, 4, 4, 4] },
    text: 'Your attacks rot what they hit: each adds a stack, up to {stacks}, and every stack deals {dps} damage a second for {duration} s. Turn on another target and the rot leaves the last.',
  },
  deathlyShroud: {
    name: 'Deathly Shroud', targeting: 'none', ult: true, range: 0, radius: 7, castPoint: 0.2,
    cooldown: [80, 70, 60], mana: [150, 175, 200],
    values: { duration: [3, 4, 5] },
    text: 'Wraps you and your allies nearby in grave-cloth. For {duration} s, nothing can bring them below 1 health.',
  },

  // ---------------------------------------------------------------- Vanguard (spec 11.5, converted: distances x0.62, damage x0.65)
  shoulderCharge: {
    name: 'Shoulder Charge', targeting: 'point', direction: true, line: true, range: 2.8, radius: 0.6, castPoint: 0.1,
    cooldown: [9, 7, 5], mana: [40, 40, 40],
    values: { damage: [72, 72, 72], slow: [0.3, 0.3, 0.3], slowTime: [1.5, 1.5, 1.5], speed: [14, 14, 14] },
    text: 'Dashes up to 2.8 units, slamming the first enemy in the way for {damage} damage and slowing it by {slow} for {slowTime} s.',
  },
  bulwarkStance: {
    name: 'Bulwark Stance', targeting: 'none', range: 0, castPoint: 0,
    cooldown: [14, 11, 8], mana: [50, 50, 50],
    values: { reduction: [0.4, 0.4, 0.4], duration: [2, 2, 2] },
    text: 'Plants its feet for up to {duration} s: it takes {reduction} less damage, but can neither move nor attack. Any order ends it.',
  },
  thickSkin: {
    name: 'Thick Skin', targeting: 'passive', innate: true, range: 0, castPoint: 0,
    cooldown: [0], mana: [0],
    values: { perTower: [0.08], cap: [0.32] },
    text: 'Its maximum health grows by {perTower} for each enemy tower its side has destroyed, up to {cap}.',
  },

  // ---------------------------------------------------------------- Commanders (spec 11.4, converted)
  chillingGround: {
    name: 'Chilling Ground', targeting: 'point', range: 8, radius: 2.5, castPoint: 0.25,
    cooldown: [12, 9, 6], mana: [45, 45, 45],
    values: { slow: [0.35, 0.35, 0.35], duration: [3, 3, 3] },
    text: 'Frost spreads over the ground: enemies there are slowed by {slow} for {duration} s.',
  },
  mendingRain: {
    name: 'Mending Rain', targeting: 'point', range: 8, radius: 2.5, castPoint: 0.25,
    cooldown: [16, 13, 10], mana: [55, 55, 55],
    values: { heal: [16, 16, 16], duration: [5, 5, 5] },
    text: 'A healing rain: allies there, heroes and mobs, heal {heal} health a second for {duration} s.',
  },
  fortifiedWaves: {
    name: 'Fortified Waves', targeting: 'passive', innate: true, range: 0, castPoint: 0,
    cooldown: [0], mana: [0],
    values: { armor: [1.7] },
    text: 'Every mob it sends has {armor} more armor (about a tenth less damage taken).',
  },
  staticLash: {
    name: 'Static Lash', targeting: 'unit', range: 6, castPoint: 0.2,
    cooldown: [8, 6, 4], mana: [35, 35, 35],
    values: { damage: [45, 45, 45], attackSlow: [0.25, 0.25, 0.25], duration: [2.5, 2.5, 2.5] },
    text: 'A bolt for {damage} damage that slows its target\'s attacks by {attackSlow} for {duration} s.',
  },
  blightedGround: {
    name: 'Blighted Ground', targeting: 'point', range: 8, radius: 2.2, castPoint: 0.25,
    cooldown: [15, 12, 9], mana: [50, 50, 50],
    values: { dps: [16, 16, 16], duration: [5, 5, 5] },
    text: 'Poisons enemies there for {dps} damage a second for {duration} s. Casting again refreshes it; it does not stack.',
  },
  lightOnFoot: {
    name: 'Light on Foot', targeting: 'passive', innate: true, range: 0, castPoint: 0,
    cooldown: [0], mana: [0],
    values: { haste: [0.08], beaconCdr: [1] },
    text: 'Moves {haste} faster, and every camp or patrol its side clears takes {beaconCdr} s off the beacon.',
  },
  // The Boneherd: a necromancer Commander that turns the dead into an army (see orders.ts: Raise Dead, Corpse Ogre).
  boneSpear: {
    name: 'Bone Spear', targeting: 'unit', range: 7, castPoint: 0.25,
    cooldown: [9, 7, 5], mana: [40, 40, 40],
    values: { damage: [55, 55, 55], slow: [0.25, 0.25, 0.25], duration: [1.5, 1.5, 1.5] },
    text: 'A shard of bone for {damage} damage that slows its target by {slow} for {duration} s.',
  },
  harvest: {
    name: 'Harvest', targeting: 'ally', range: 7, castPoint: 0.15, creepBelow: 0.5,
    cooldown: [6, 5, 4], mana: [0, 0, 0],
    values: { corpses: [2, 2, 2], mana: [30, 30, 30] },
    text: 'Deny one of your own creeps at half health or less: it dies at once, the enemy gets nothing for it, and the graveyard gains {corpses} corpses. Restores {mana} mana.',
  },
  graveyard: {
    name: 'Graveyard', targeting: 'passive', innate: true, range: 0, castPoint: 0,
    cooldown: [0], mana: [0],
    values: { perKill: [1], cap: [60] },
    text: 'Every enemy creep or jungle monster its side kills leaves {perKill} corpse in the graveyard (up to {cap}). Corpses raise skeletons and the Corpse Ogre.',
  },
  // The Puppeteer: a Commander that takes the enemy's own units and pulls their heroes out of place.
  puppetStrings: {
    name: 'Puppet Strings', targeting: 'unit', range: 7, castPoint: 0.25,
    cooldown: [14, 11, 8], mana: [60, 60, 60],
    values: { damage: [30, 30, 30], pull: [2.5, 2.5, 2.5] },
    text: 'Hooks an enemy for {damage} damage and yanks it {pull} units toward the Puppeteer.',
  },
  hexWard: {
    name: 'Hex Ward', targeting: 'point', range: 8, radius: 2.5, castPoint: 0.3,
    cooldown: [20, 16, 12], mana: [50, 50, 50],
    values: { slow: [0.25, 0.25, 0.25], duration: [40, 40, 40], sight: [7, 7, 7] },
    text: 'Plants a ward that sees {sight} units around it and slows enemies within its circle by {slow}. Lasts {duration} s, or until it is broken.',
  },
  marionette: {
    name: 'Marionette', targeting: 'passive', innate: true, range: 0, castPoint: 0,
    cooldown: [0], mana: [0],
    values: { damage: [0.25] },
    text: 'Units it Dominates are healed in full and deal {damage} more damage while they serve it.',
  },
} as const satisfies Record<string, AbilityDef>;

export type AbilityKey = keyof typeof ABILITIES;

/** Whether an ability is cast at a unit (an enemy or an ally) rather than a point or nothing. */
export const targetsUnit = (def: AbilityDef): boolean => def.targeting === 'unit' || def.targeting === 'ally';

export function abilityDef(key: string): AbilityDef {
  const d = (ABILITIES as Record<string, AbilityDef>)[key];
  if (!d) throw new Error(`unknown ability "${key}"`);
  return d;
}

/** A per-level number, clamped to the levels that exist. `level` is 1-based. */
export function atLevel(values: readonly number[], level: number): number {
  return values[Math.max(0, Math.min(values.length - 1, level - 1))]!;
}

export const maxAbilityLevel = (def: AbilityDef): number => def.cooldown.length;

/** Tooltip text with the numbers for `level` filled in. */
export function abilityText(key: string, level: number): string {
  const def = abilityDef(key);
  return def.text.replace(/\{(\w+)\}/g, (_, k: string) => {
    if (k === 'range') return String(def.range);
    const v = def.values[k];
    if (!v) return `{${k}}`;
    const n = atLevel(v, Math.max(1, level));
    return k === 'slow' || k === 'haste' || k === 'attackSpeed' || (k === 'damage' && n < 1) ? `${Math.round(n * 100)}%` : String(n);
  });
}

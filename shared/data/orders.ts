// Commander orders: what a Commander buys from its side's war chest (or, for
// the Boneherd, from its graveyard of corpses). Each Commander kind has its own
// kit. Shared so the HUD can show costs and reasons without asking the backend;
// what each order does is in sim/orders.ts.
//
// Units come down a lane from the base: a lane-spawn order is only possible in
// the Commander's base zone, and each lane takes one of a Commander's spawns
// every RULES.commander.laneCooldown seconds (no banking one huge swarm).
// Everything else works wherever the Commander stands, within `range` of it
// where the order names a range.

import type { Archetype } from './units';

export type OrderTargeting =
  /** Down a lane: the order is given with a lane. */
  | 'lane'
  /** At the Commander, wherever it stands. */
  | 'self'
  /** One of its side's towers, anywhere on the map. */
  | 'tower'
  /** An allied hero (itself included) within `range`. */
  | 'ally'
  /** An enemy creep within `range` (from `values.neutralLevel`, a jungle monster too). */
  | 'enemy';

export interface OrderDef {
  name: string;
  /** The Commander kinds that have it, in panel order. */
  who: readonly Archetype[];
  targeting: OrderTargeting;
  /** War-chest gold, or for `corpses` orders, corpses from the Boneherd's graveyard. */
  cost: number;
  resource?: 'corpses';
  /** Seconds before it can be given again (on top of the lane's own cooldown). By level, like the beacon: indexed by `rank`. */
  cooldown: readonly number[];
  /** Spawns units down a lane: only from the base zone, and subject to the lane cooldown. */
  spawn?: boolean;
  /** For targeted orders: how far from the Commander (centre to edge). 0: anywhere. */
  range?: number;
  /** The Commander level it unlocks at. */
  level?: number;
  /** Levels at which it ranks up (cooldown index); absent: one rank. */
  ranks?: readonly number[];
  /** Units it spawns, in column order. */
  units?: readonly string[];
  /** Order-specific numbers. */
  values?: Readonly<Record<string, number>>;
  /** For the tooltip. */
  text: string;
}

export const ORDERS = {
  wave: {
    name: 'Wave', who: ['bastion', 'skirmisher', 'boneherd', 'puppeteer'], targeting: 'lane', cost: 150, cooldown: [0], spawn: true,
    units: ['footman', 'footman', 'footman', 'footman', 'footman'],
    text: 'Five footmen down a lane, on top of the timed waves.',
  },
  // -------------------------------------------------------------- Bastion
  shieldbearers: {
    name: 'Shieldbearers', who: ['bastion'], targeting: 'lane', cost: 160, cooldown: [0], spawn: true,
    units: ['shieldbearer', 'shieldbearer', 'shieldbearer'],
    text: 'Three heavily armored Shieldbearers: they walk in front and soak tower shots for the wave behind.',
  },
  reinforced: {
    name: 'Reinforced Wave', who: ['bastion'], targeting: 'lane', cost: 280, cooldown: [0], spawn: true,
    units: ['footman', 'footman', 'footman', 'footman', 'footman'], values: { hp: 1.4, damage: 1.2 },
    text: 'Five footmen with 40% more health and 20% more damage.',
  },
  overcharge: {
    name: 'Overcharge', who: ['bastion'], targeting: 'tower', cost: 100, cooldown: [30],
    values: { attackSpeed: 0.5, reduction: 0.4, duration: 8 },
    text: 'One of your towers, anywhere: attacks 50% faster and takes 40% less damage for 8 s.',
  },
  banner: {
    name: 'Rallying Banner', who: ['bastion'], targeting: 'ally', cost: 80, cooldown: [20], range: 10,
    values: { armor: 3, regen: 8, duration: 10 },
    text: 'An allied hero within 10: +3 armor and 8 health a second for 10 s.',
  },
  // ----------------------------------------------------------- Skirmisher
  wolfRiders: {
    name: 'Wolf Riders', who: ['skirmisher'], targeting: 'lane', cost: 150, cooldown: [0], spawn: true,
    units: ['wolfRider', 'wolfRider', 'wolfRider'],
    text: 'Three fast Wolf Riders that hunt the enemy wave; poor against towers.',
  },
  warband: {
    name: 'Warband', who: ['skirmisher'], targeting: 'lane', cost: 280, cooldown: [0], spawn: true,
    units: ['footman', 'footman', 'footman', 'footman', 'footman', 'footman', 'footman'],
    text: 'Seven footmen down a lane.',
  },
  warDrums: {
    name: 'War Drums', who: ['skirmisher'], targeting: 'lane', cost: 90, cooldown: [30],
    values: { haste: 0.3, attackSpeed: 0.3, duration: 10 },
    text: 'Every one of your creeps in a lane, wherever it is: 30% faster, and attacking 30% faster, for 10 s.',
  },
  beacon: {
    name: 'Vanguard Beacon', who: ['skirmisher'], targeting: 'self', cost: 70, cooldown: [20, 16, 12], level: 3, ranks: [3, 5, 7],
    units: ['footman', 'footman'], values: { cap: 4 },
    text: 'Two footmen where the Skirmisher stands, anywhere; they join the nearest lane. At most 4 alive at once.',
  },
  // ------------------------------------------------------------- Boneherd
  raiseDead: {
    name: 'Raise Dead', who: ['boneherd'], targeting: 'lane', cost: 12, resource: 'corpses', cooldown: [0], spawn: true,
    units: ['skeleton', 'skeleton', 'skeleton', 'skeleton'],
    text: 'Four skeletons from 12 corpses.',
  },
  corpseOgre: {
    name: 'Corpse Ogre', who: ['boneherd'], targeting: 'lane', cost: 35, resource: 'corpses', cooldown: [90], spawn: true,
    units: ['corpseOgre'], values: { cap: 1 },
    text: 'A huge ogre stitched from 35 corpses, built to break towers. One at a time.',
  },
  // ------------------------------------------------------------ Puppeteer
  dominate: {
    name: 'Dominate', who: ['puppeteer'], targeting: 'enemy', cost: 60, cooldown: [20, 16, 12], range: 9, ranks: [1, 5, 8],
    values: { duration: 15, neutralLevel: 5 },
    text: 'Takes an enemy creep within 9 for 15 s: it turns and fights for you. From level 5, a jungle monster too.',
  },
} as const satisfies Record<string, OrderDef>;

export type OrderKey = keyof typeof ORDERS;
export const ORDER_KEYS = Object.keys(ORDERS) as OrderKey[];

export function orderDef(key: string): OrderDef | undefined {
  return (ORDERS as Record<string, OrderDef>)[key];
}

/** The orders a Commander kind has, in panel order. */
export const ordersOf = (arch: Archetype | undefined): OrderKey[] => (arch ? ORDER_KEYS.filter((k) => (ORDERS[k].who as readonly string[]).includes(arch)) : []);

/** An order's rank at a Commander level (0: not unlocked yet). */
export function orderRank(def: OrderDef, level: number): number {
  if (level < (def.level ?? 1)) return 0;
  return def.ranks ? Math.max(1, def.ranks.filter((l) => level >= l).length) : 1;
}

/** Its cooldown at that level, in seconds. */
export const orderCooldown = (def: OrderDef, level: number): number => def.cooldown[Math.max(0, Math.min(def.cooldown.length, orderRank(def, level)) - 1)] ?? 0;

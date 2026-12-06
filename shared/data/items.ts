// Items: bought at your base's shop, carried in six slots, kept through death.
// Shared so the frontend can show the shop; the backend applies them.

/** What items add to a hero. Every field is a flat bonus unless noted. */
export interface Gear {
  damage: number;
  armor: number;
  hp: number;
  mana: number;
  /** Health and mana per second. */
  regen: number;
  manaRegen: number;
  /** World units per second. */
  speed: number;
  /** Fraction: 0.2 = attacks 20% more often. */
  attackSpeed: number;
  /** Fraction: 0.15 = abilities deal 15% more damage. */
  spellAmp: number;
}

export const NO_GEAR: Readonly<Gear> = { damage: 0, armor: 0, hp: 0, mana: 0, regen: 0, manaRegen: 0, speed: 0, attackSpeed: 0, spellAmp: 0 };

/** A consumable's effect when used: a buff on the hero. */
export interface UseDef {
  /** Buff key (see sim/buffs.ts). */
  buff: 'salve' | 'clarity';
  /** Per second, for `duration` seconds. */
  value: number;
  duration: number;
}

export type ItemTier = 'consumable' | 'basic' | 'advanced';

export interface ItemDef {
  name: string;
  tier: ItemTier;
  cost: number;
  /** One line for the shop. */
  blurb: string;
  gear?: Partial<Gear>;
  /** Consumables: what using one does. Charges stack in one slot. */
  use?: UseDef;
  maxCharges?: number;
}

export const ITEMS = {
  salve: {
    name: 'Healing Salve', tier: 'consumable', cost: 90, blurb: 'Use: heal 360 health over 8 s.',
    use: { buff: 'salve', value: 45, duration: 8 }, maxCharges: 5,
  },
  clarity: {
    name: 'Clarity Draught', tier: 'consumable', cost: 60, blurb: 'Use: restore 150 mana over 10 s.',
    use: { buff: 'clarity', value: 15, duration: 10 }, maxCharges: 5,
  },

  ironBlade: { name: 'Iron Blade', tier: 'basic', cost: 350, blurb: '+9 damage.', gear: { damage: 9 } },
  cuirass: { name: 'Leather Cuirass', tier: 'basic', cost: 300, blurb: '+3 armor.', gear: { armor: 3 } },
  rubyCharm: { name: 'Ruby Charm', tier: 'basic', cost: 325, blurb: '+160 health.', gear: { hp: 160 } },
  sapphire: { name: 'Sapphire Shard', tier: 'basic', cost: 300, blurb: '+125 mana, +0.8 mana regen.', gear: { mana: 125, manaRegen: 0.8 } },
  vigorRing: { name: 'Ring of Vigor', tier: 'basic', cost: 275, blurb: '+2.5 health regen.', gear: { regen: 2.5 } },
  swiftBoots: { name: 'Swift Boots', tier: 'basic', cost: 450, blurb: '+0.4 move speed.', gear: { speed: 0.4 } },
  quickGloves: { name: 'Quickening Gloves', tier: 'basic', cost: 450, blurb: '+18% attack speed.', gear: { attackSpeed: 0.18 } },

  emberBlade: { name: 'Ember Greatsword', tier: 'advanced', cost: 1500, blurb: '+28 damage, +10% attack speed.', gear: { damage: 28, attackSpeed: 0.1 } },
  wardplate: { name: 'Wardplate', tier: 'advanced', cost: 1600, blurb: '+7 armor, +250 health.', gear: { armor: 7, hp: 250 } },
  stormcrown: { name: 'Stormcrown', tier: 'advanced', cost: 1450, blurb: '+300 mana, +2.5 mana regen, +15% spell damage.', gear: { mana: 300, manaRegen: 2.5, spellAmp: 0.15 } },
  bloodheart: { name: 'Bloodheart', tier: 'advanced', cost: 1900, blurb: '+450 health, +6 health regen.', gear: { hp: 450, regen: 6 } },
  windTreads: { name: 'Windstrider Treads', tier: 'advanced', cost: 1150, blurb: '+0.7 move speed, +15% attack speed.', gear: { speed: 0.7, attackSpeed: 0.15 } },
} satisfies Record<string, ItemDef>;

export type ItemKey = keyof typeof ITEMS;

export const isItem = (k: unknown): k is ItemKey => typeof k === 'string' && k in ITEMS;

export function itemDef(key: string): ItemDef {
  const d = (ITEMS as Record<string, ItemDef>)[key];
  if (!d) throw new Error(`Unknown item: ${key}`);
  return d;
}

/** Inventory slots per player. */
export const INVENTORY_SIZE = 6;

/** The total bonus from a set of items. */
export function gearOf(items: readonly ({ key: string } | null)[]): Gear {
  const g: Gear = { ...NO_GEAR };
  for (const it of items) {
    if (!it) continue;
    const add = itemDef(it.key).gear;
    if (add) for (const k of Object.keys(add) as (keyof Gear)[]) g[k] += add[k] ?? 0;
  }
  return g;
}

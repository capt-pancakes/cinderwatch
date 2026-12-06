// The shop and inventories: buying, selling, using, and what items add to a hero.

import { gearOf, INVENTORY_SIZE, itemDef, isItem } from '../shared/data/items';
import { RULES } from '../shared/data/rules';
import { TICK_RATE, type PlayerState } from '../shared/protocol';
import { addBuff } from './buffs';
import type { Unit } from './state';
import { maxHp, maxMana } from './stats';
import { findLive } from './units';
import type { Ctx } from './world';

export const emptyInventory = (): PlayerState['items'] => Array.from({ length: INVENTORY_SIZE }, () => null);

/** The player's hero, if it is alive. */
const heroOf = (ctx: Ctx, p: PlayerState): Unit | undefined => (p.hero === null ? undefined : findLive(ctx.state, p.hero));

/** Whether a player can shop now: its hero is near its base, or dead. */
export function atShop(ctx: Ctx, p: PlayerState): boolean {
  const h = heroOf(ctx, p), home = ctx.state.map.spawns[p.team];
  if (!h || !home) return true;
  return Math.hypot(h.x - home.x, h.z - home.z) <= RULES.shopRadius;
}

/**
 * Put the player's items onto its hero. Health and mana keep their fraction
 * of the maximum, so buying a health item doesn't leave the hero hurt.
 */
export function refreshGear(ctx: Ctx, p: PlayerState): void {
  const h = heroOf(ctx, p);
  if (!h) return;
  const hpf = h.hp / maxHp(h), mpf = maxMana(h) > 0 ? h.mana / maxMana(h) : 1;
  const g = gearOf(p.items);
  if (Object.values(g).every((v) => v === 0)) delete h.gear;
  else h.gear = g;
  h.hp = hpf * maxHp(h);
  h.mana = mpf * maxMana(h);
}

/** Why the player can't buy `key` now, or null. */
export function buyProblem(ctx: Ctx, p: PlayerState, key: string): string | null {
  if (!isItem(key)) return `no item ${key}`;
  const def = itemDef(key);
  if (!atShop(ctx, p)) return 'go back to your base to shop';
  if (p.gold < def.cost) return 'not enough gold';
  const stack = def.maxCharges ? p.items.find((it) => it?.key === key && it.charges < def.maxCharges!) : undefined;
  if (!stack && !p.items.includes(null)) return 'inventory full';
  return null;
}

export function buy(ctx: Ctx, p: PlayerState, key: string): string | null {
  const why = buyProblem(ctx, p, key);
  if (why) return why;
  const def = itemDef(key);
  p.gold -= def.cost;
  const stack = def.maxCharges ? p.items.find((it) => it?.key === key && it.charges < def.maxCharges!) : undefined;
  if (stack) stack.charges++;
  else p.items[p.items.indexOf(null)] = { key, charges: def.maxCharges ? 1 : 0 };
  ctx.events.push({ t: 'item', player: p.id, item: key, action: 'buy' });
  refreshGear(ctx, p);
  return null;
}

/** Sell a whole slot (all its charges) for part of what it cost. */
export function sell(ctx: Ctx, p: PlayerState, slot: number): string | null {
  const it = p.items[slot];
  if (!it) return 'nothing to sell there';
  if (!atShop(ctx, p)) return 'go back to your base to shop';
  const def = itemDef(it.key);
  p.gold += Math.floor(def.cost * Math.max(1, it.charges) * RULES.sellBack);
  p.items[slot] = null;
  ctx.events.push({ t: 'item', player: p.id, item: it.key, action: 'sell' });
  refreshGear(ctx, p);
  return null;
}

export function useItem(ctx: Ctx, p: PlayerState, u: Unit, slot: number): string | null {
  const it = p.items[slot];
  if (!it) return 'no item there';
  const use = itemDef(it.key).use;
  if (!use) return `${itemDef(it.key).name} has no use`;
  addBuff(ctx, u, { key: use.buff, src: u, duration: use.duration, value: use.value });
  if (--it.charges <= 0) p.items[slot] = null;
  ctx.events.push({ t: 'item', player: p.id, item: it.key, action: 'use' });
  return null;
}

/** Everyone's gold trickles in once a second. */
export function passiveGold(ctx: Ctx): void {
  const { state } = ctx;
  if (state.tick === 0 || state.tick % TICK_RATE !== 0) return;
  // Commanders' gold is the war chest, with its own income (commander.ts).
  for (const p of state.players) if (p.heroKind && !p.command) p.gold += RULES.goldPerSecond;
}

// Spending gold: what each hero buys, buying back when the base is in danger,
// and drinking potions.
//
// A new hero gets its build here, as a BUILDS entry; without one it buys
// DEFAULT_BUILD.

import { itemDef, type ItemKey } from '../../shared/data/items';
import { buybackCost, RULES } from '../../shared/data/rules';
import { unitDef } from '../../shared/data/units';
import type { Command, PlayerState } from '../../shared/protocol';
import { NEUTRAL, TICK_RATE } from '../../shared/protocol';
import { atShop } from '../items';
import type { BotState, Unit } from '../state';
import { maxHp, maxMana } from '../stats';
import { seen } from '../vision';
import { buybackProblem } from '../waves';
import type { Ctx } from '../world';

/** What each hero buys, in order. Consumables come first; the rest stay. */
const BUILDS: Record<string, readonly ItemKey[]> = {
  warden: ['salve', 'swiftBoots', 'cuirass', 'rubyCharm', 'ironBlade', 'wardplate', 'emberBlade', 'bloodheart'],
  ranger: ['salve', 'swiftBoots', 'quickGloves', 'ironBlade', 'rubyCharm', 'emberBlade', 'windTreads', 'bloodheart'],
  gravecaller: ['salve', 'clarity', 'swiftBoots', 'quickGloves', 'rubyCharm', 'windTreads', 'stormcrown', 'bloodheart'],
  stormcaller: ['clarity', 'salve', 'swiftBoots', 'sapphire', 'rubyCharm', 'stormcrown', 'bloodheart', 'windTreads'],
};
const DEFAULT_BUILD: readonly ItemKey[] = ['salve', 'swiftBoots', 'rubyCharm', 'cuirass', 'ironBlade', 'wardplate', 'bloodheart', 'emberBlade'];

/**
 * At the shop with gold to spare: the next item of the build. A full
 * inventory makes room by selling the cheapest basic item (or a spent stack
 * of consumables) for an advanced one.
 */
export function shop(ctx: Ctx, b: BotState, p: PlayerState): Command[] {
  const build = BUILDS[p.heroKind ?? ''] ?? DEFAULT_BUILD;
  if (p.hero === null || b.built >= build.length || !atShop(ctx, p)) return [];
  const key = build[b.built]!, def = itemDef(key);
  const out: Command[] = [];
  let gold = p.gold;
  if (!p.items.includes(null) && !(def.maxCharges && p.items.some((it) => it?.key === key && it.charges < def.maxCharges!))) {
    if (def.tier === 'consumable') {
      b.built++; // No room: skip it.
      return [];
    }
    let slot = -1, worth = Infinity;
    p.items.forEach((it, i) => {
      if (!it) return;
      const d = itemDef(it.key);
      const w = d.tier === 'advanced' ? Infinity : d.cost * Math.max(1, it.charges);
      if (w < worth) {
        slot = i;
        worth = w;
      }
    });
    if (slot < 0) return [];
    const sold = p.items[slot]!;
    gold += Math.floor(itemDef(sold.key).cost * Math.max(1, sold.charges) * RULES.sellBack);
    if (gold < def.cost) return [];
    out.push({ t: 'sell', slot });
  }
  if (gold < def.cost) return out;
  out.push({ t: 'buy', item: key });
  b.built++;
  return out;
}

/** How long a wait for respawn a bot won't sit through while its base is under attack. */
const BUYBACK_WAIT = 15;

/** Dead, with a long wait, while enemies are at our base: buy back, if there's gold to spare. */
export function rebuy(ctx: Ctx, p: PlayerState): Command[] {
  const { state } = ctx;
  if (p.respawnAt === null || p.hero !== null || (p.respawnAt - state.tick) / TICK_RATE < BUYBACK_WAIT) return [];
  if (buybackProblem(ctx, p) || p.gold < buybackCost(p.level, state.tick) + 150) return [];
  const core = state.units.find((u) => u.kind === 'core' && u.team === p.team && !u.dead);
  if (!core) return [];
  let threat = 0;
  for (const u of state.units) {
    if (u.dead || u.team === p.team || u.team === NEUTRAL || !seen(ctx, p.team, u)) continue;
    if (Math.hypot(u.x - core.x, u.z - core.z) > 25) continue;
    threat += unitDef(u.kind).category === 'hero' ? 3 : 1;
  }
  return threat >= 4 ? [{ t: 'buyback' }] : [];
}

/** Drink a salve when hurt, a clarity when low on mana; one of each at a time. */
export function drink(p: PlayerState, me: Unit): Command[] {
  const out: Command[] = [];
  const has = (k: string) => me.buffs.some((x) => x.key === k);
  const slot = (k: string) => p.items.findIndex((it) => it?.key === k);
  const s = slot('salve'), c = slot('clarity');
  if (s >= 0 && !has('salve') && me.hp / maxHp(me) < 0.55) out.push({ t: 'use', unit: me.id, slot: s });
  if (c >= 0 && !has('clarity') && maxMana(me) > 0 && me.mana / maxMana(me) < 0.4) out.push({ t: 'use', unit: me.id, slot: c });
  return out;
}

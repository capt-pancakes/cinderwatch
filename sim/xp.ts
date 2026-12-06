// Experience and levels: a player's hero learns, and grows with each level.

import { levelForXp } from '../shared/data/rules';
import type { PlayerState } from '../shared/protocol';
import { findLive } from './state';
import { maxHp, maxMana } from './stats';
import type { Ctx } from './world';

/** Give a player's hero experience, levelling it up as far as that goes. */
export function addXp(ctx: Ctx, p: PlayerState, amount: number): void {
  p.xp += amount;
  const lvl = levelForXp(p.xp);
  if (lvl <= p.level) return;
  p.points += lvl - p.level;
  p.level = lvl;
  const h = p.hero === null ? undefined : findLive(ctx.state, p.hero);
  if (h) {
    // Gains in maximum health and mana come with the level.
    const hp0 = maxHp(h), mp0 = maxMana(h);
    h.level = lvl;
    h.hp += maxHp(h) - hp0;
    h.mana += maxMana(h) - mp0;
    ctx.events.push({ t: 'level', id: h.id, level: lvl });
  }
}

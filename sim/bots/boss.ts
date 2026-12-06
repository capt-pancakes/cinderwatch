// Joining a teammate who is fighting the boss.

import { BOSS } from '../boss';
import type { Unit } from '../state';
import { maxHp } from '../stats';
import { findLive } from '../units';
import { seen } from '../vision';
import type { View } from './view';

/** How far a bot will walk to help a teammate fight the boss. */
const BOSS_HELP = 30;

/** The boss, if a teammate is fighting it near enough to join, and we're fit to. */
export function bossFight(v: View): Unit | undefined {
  const { ctx, me } = v;
  if (me.hp / maxHp(me) < v.t.retreatHp + 0.2) return undefined;
  for (const p of ctx.state.players) {
    if (p.team !== me.team || p.hero === null || p.hero === me.id) continue;
    const ally = findLive(ctx.state, p.hero), o = ally?.orders[0];
    if (!ally || o?.t !== 'attack' || Math.hypot(ally.x - me.x, ally.z - me.z) > BOSS_HELP) continue;
    const boss = findLive(ctx.state, o.target);
    if (boss?.kind === BOSS && seen(ctx, me.team, boss)) return boss;
  }
  return undefined;
}

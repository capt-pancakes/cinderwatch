// Buffs' turn: each buff's onTick (damage over time, healing, forced movement),
// then expiry and onExpire. What each key does is its entry in BUFFS (buffs.ts).

import { buffDef, removeBuff, type BuffEnv } from '../buffs';
import { maxHp, maxMana } from '../stats';
import { dealDamage } from '../units';
import type { Ctx } from '../world';

/** What buff hooks may call. */
const ENV: BuffEnv = { dealDamage, maxHp, maxMana };

/** Runs once a tick, after units act. Units in id order, each one's buffs in the order they were put on. */
export function updateBuffs(ctx: Ctx): void {
  const { state } = ctx;
  for (const u of state.units) {
    if (u.dead || u.buffs.length === 0) continue;
    for (const b of [...u.buffs]) {
      if (u.dead) break;
      const def = buffDef(b.key);
      def?.onTick?.(ctx, u, b, ENV);
      if (state.tick + 1 >= b.until) {
        removeBuff(ctx, u, b.key);
        def?.onExpire?.(ctx, u, b);
      }
    }
  }
}

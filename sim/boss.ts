// The boss: the Frost Jotun in the river pit. It sleeps until `bossFirst`,
// fights like any neutral (it never starts a fight, and leashes to its pit),
// stomps every few seconds while fighting, and rewards the side that fells it.
// Waking and stomping are its turn, in systems/boss.ts; this file is what the
// rest of the backend needs to know (dealDamage calls bossSlain), and imports
// nothing that deals damage.

import { RULES } from '../shared/data/rules';
import { NEUTRAL, TICK_RATE, type Team } from '../shared/protocol';
import { addBuff } from './buffs';
import { findLive, findUnit, type State, type Unit } from './state';
import type { Ctx } from './world';

export const BOSS = 'jotun';
/** Buff key for the reward (see BUFFS in buffs.ts). */
export const BOSS_BUFF = 'jotunsFrost';

export const pitIndex = (state: State): number => state.map.camps?.findIndex((c) => c.size === 'boss') ?? -1;

/** When the boss first wakes on this map, or null if it has no pit. */
export const firstBossTick = (state: State): number | null => (pitIndex(state) >= 0 ? Math.round(RULES.bossFirst * TICK_RATE) : null);

/**
 * The boss has fallen to `killer`'s side: every player there gets gold, and
 * every hero of theirs alive the Jotun's Frost. Then the pit waits to refill.
 */
export function bossSlain(ctx: Ctx, boss: Unit, killer: number): void {
  const { state } = ctx;
  state.bossAt = state.tick + Math.round(RULES.bossRespawn * TICK_RATE);
  const k = findUnit(state, killer);
  const owner = k?.owner ?? null;
  const team = (k && k.team !== NEUTRAL ? k.team : state.players.find((p) => p.id === owner)?.team) as Team | undefined;
  ctx.events.push({ t: 'boss', action: 'slain', x: boss.x, z: boss.z, ...(team === undefined ? {} : { team }) });
  if (team === undefined) return;
  const r = RULES.bossReward;
  for (const p of state.players) {
    if (p.team !== team || !p.heroKind) continue;
    p.gold += r.gold;
    ctx.events.push({ t: 'gold', player: p.id, amount: r.gold, x: boss.x, z: boss.z });
    const h = p.hero === null ? undefined : findLive(state, p.hero);
    if (h) addBuff(ctx, h, { key: BOSS_BUFF, src: boss, duration: r.duration, value: 1 });
  }
}

// The boss: the Frost Jotun in the river pit. It sleeps until `bossFirst`,
// fights like any neutral (it never starts a fight, and leashes to its pit),
// stomps every few seconds while fighting, and rewards the side that fells it.

import { RULES } from '../shared/data/rules';
import { unitDef } from '../shared/data/units';
import { NEUTRAL, TICK_RATE, type Team } from '../shared/protocol';
import { addBuff } from './buffs';
import type { State, Unit } from './state';
import { dealDamage, findLive, findUnit, spawnUnit } from './units';
import type { Ctx } from './world';

export const BOSS = 'jotun';
/** Buff key for the reward (see stats.ts). */
export const BOSS_BUFF = 'jotunsFrost';

const pitIndex = (state: State): number => state.map.camps?.findIndex((c) => c.size === 'boss') ?? -1;

/** When the boss first wakes on this map, or null if it has no pit. */
export const firstBossTick = (state: State): number | null => (pitIndex(state) >= 0 ? Math.round(RULES.bossFirst * TICK_RATE) : null);

/** Wake the boss when its time comes. */
export function spawnBoss(ctx: Ctx): void {
  const { state } = ctx;
  if (state.bossAt === null || state.tick < state.bossAt) return;
  const i = pitIndex(state), pit = state.map.camps?.[i];
  if (!pit) return;
  state.bossAt = null;
  // Facing the centre of the map.
  spawnUnit(state, { kind: BOSS, team: NEUTRAL, x: pit.x, z: pit.z, camp: i, facing: Math.atan2(-pit.x, -pit.z), orders: [{ t: 'camp', camp: i, x: pit.x, z: pit.z }] }, ctx.events);
  ctx.events.push({ t: 'boss', action: 'spawn', x: pit.x, z: pit.z });
}

/** The boss's stomp: every few seconds of a fight, everything near it is hurt and stunned. */
export function bossStomps(ctx: Ctx): void {
  const { state } = ctx, s = RULES.stomp;
  for (const u of state.units) {
    if (u.dead || u.kind !== BOSS) continue;
    if (u.orders[0]?.t !== 'attack') {
      delete u.stompAt;
      continue;
    }
    if (u.stompAt === undefined) u.stompAt = state.tick + Math.round(s.windup * TICK_RATE);
    if (state.tick < u.stompAt) continue;
    u.stompAt = state.tick + Math.round(s.every * TICK_RATE);
    ctx.events.push({ t: 'impact', src: u.id, ability: 'stomp', x: u.x, z: u.z });
    for (const v of [...state.units]) {
      if (v.dead || v.team === NEUTRAL || unitDef(v.kind).category === 'structure') continue;
      if (Math.hypot(v.x - u.x, v.z - u.z) > s.radius + unitDef(v.kind).radius) continue;
      addBuff(ctx, v, { key: 'stun', src: u, duration: s.stun });
      dealDamage(ctx, u, v, s.damage, 'magic');
    }
  }
}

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

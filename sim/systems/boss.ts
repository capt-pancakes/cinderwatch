// The boss's turn: waking when its time comes, and stomping while it fights.
// What it is and what felling it gives are in sim/boss.ts.

import { RULES } from '../../shared/data/rules';
import { unitDef } from '../../shared/data/units';
import { NEUTRAL, TICK_RATE } from '../../shared/protocol';
import { BOSS, pitIndex } from '../boss';
import { addBuff } from '../buffs';
import { dealDamage, spawnUnit } from '../units';
import type { Ctx } from '../world';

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

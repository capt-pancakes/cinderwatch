// Jungle camps and patrols, as objectives (spec Milestone 4): when the last
// monster of one falls, the camp comes back after its respawn time, the
// killer's side's Commander is paid, and the hero who landed the last blow
// gets the camp's buff. Camp buffs don't stack: a new one replaces the last.

import { RULES } from '../shared/data/rules';
import { unitDef } from '../shared/data/units';
import { TICK_RATE, type EntityId } from '../shared/protocol';
import { addBuff, removeBuff } from './buffs';
import { toChest } from './roles';
import { findLive, findUnit, type Unit } from './state';
import type { Ctx } from './world';

export const CAMP_BUFFS = ['might', 'fleet', 'ironhide'] as const;

/** The hero a blow counts for: the attacker if it is a hero, else its player's hero (a summon's). */
function heroOf(ctx: Ctx, attacker: Unit | undefined): Unit | undefined {
  if (!attacker) return undefined;
  if (unitDef(attacker.kind).category === 'hero') return attacker;
  const p = attacker.owner === null ? undefined : ctx.state.players.find((q) => q.id === attacker.owner);
  return p?.hero == null ? undefined : findLive(ctx.state, p.hero);
}

/** A camp's last monster was just killed by `killerId` (whose side is `team`). */
export function campCleared(ctx: Ctx, camp: number, killerId: EntityId, team: number | undefined): void {
  const { state } = ctx, c = state.map.camps?.[camp];
  if (!c || c.size === 'boss') return;
  state.campAt[camp] = state.tick + Math.round((c.path ? RULES.patrolRespawn : RULES.campRespawn) * TICK_RATE);
  if (team === undefined) return;
  toChest(state, team, c.path ? RULES.commander.killGold.patrol : RULES.commander.killGold.camp);
  const hero = heroOf(ctx, findUnit(state, killerId));
  const player = hero ? state.players.find((p) => p.hero === hero.id) : undefined;
  if (hero && c.buff) {
    for (const k of CAMP_BUFFS) removeBuff(ctx, hero, k);
    addBuff(ctx, hero, { key: c.buff, src: hero, duration: RULES.campBuffs.duration, value: RULES.campBuffs[c.buff] });
  }
  ctx.events.push({ t: 'camp', camp, team: team as 0 | 1, player: player?.id ?? null, ...(hero && c.buff ? { buff: c.buff } : {}), x: c.x, z: c.z });
}

// Jungle camps and patrols, as objectives (spec Milestone 4): when the last
// monster of one falls, the camp comes back after its respawn time, the
// killer's side's Commander is paid, and the hero who landed the last blow
// gets the camp's buff. Camp buffs don't stack: a new one replaces the last.

import { ABILITIES, atLevel } from '../shared/data/abilities';
import { RULES } from '../shared/data/rules';
import { TICK_RATE, type EntityId } from '../shared/protocol';
import { addBuff, removeBuff } from './buffs';
import { heroOf, toChest } from './roles';
import { addXp } from './xp';
import { findUnit } from './state';
import type { Ctx } from './world';

export const CAMP_BUFFS = ['might', 'fleet', 'ironhide'] as const;

/** A camp's last monster was just killed by `killerId` (whose side is `team`). */
export function campCleared(ctx: Ctx, camp: number, killerId: EntityId, team: number | undefined): void {
  const { state } = ctx, c = state.map.camps?.[camp];
  if (!c || c.size === 'boss') return;
  state.campAt[camp] = state.tick + Math.round((c.path ? RULES.patrolRespawn : RULES.campRespawn) * TICK_RATE);
  if (team === undefined) return;
  toChest(state, team, c.path ? RULES.commander.killGold.patrol : RULES.commander.killGold.camp);
  const hero = heroOf(state, findUnit(state, killerId));
  const player = hero ? state.players.find((p) => p.hero === hero.id) : undefined;
  // The spec's camp experience goes to the hero that landed the last blow.
  if (player) addXp(ctx, player, RULES.xp.camp);
  // Light on Foot: every clear by its side takes a little off the Skirmisher's beacon.
  const cmd = state.players.find((p) => p.team === team && p.command && p.abilities.some((a) => a.key === 'lightOnFoot' && a.level > 0));
  if (cmd?.command?.ready['beacon'] !== undefined) cmd.command.ready['beacon'] -= Math.round(atLevel(ABILITIES.lightOnFoot.values.beaconCdr, 1) * TICK_RATE);
  if (hero && c.buff) {
    for (const k of CAMP_BUFFS) removeBuff(ctx, hero, k);
    addBuff(ctx, hero, { key: c.buff, src: hero, duration: RULES.campBuffs.duration, value: RULES.campBuffs[c.buff] });
  }
  ctx.events.push({ t: 'camp', camp, team: team as 0 | 1, player: player?.id ?? null, ...(hero && c.buff ? { buff: c.buff } : {}), x: c.x, z: c.z });
}

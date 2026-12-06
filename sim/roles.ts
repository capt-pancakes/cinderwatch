// Who plays what (a side's Commander, if it has one), and its war chest.
// Kept apart from commander.ts, which sends waves, so that the wave and unit
// code can use these without an import cycle.

import { RULES } from '../shared/data/rules';
import { unitDef } from '../shared/data/units';
import type { PlayerState, Team } from '../shared/protocol';
import type { State, Unit } from './state';

const C = RULES.commander;

export const isCommanderKind = (kind: string | null): boolean => !!kind && unitDef(kind).hero?.role === 'commander';

/** A side's Commander player, if it has one. */
export function commanderOf(state: State, team: Team): PlayerState | undefined {
  return state.players.find((p) => p.team === team && isCommanderKind(p.heroKind));
}

/** Add to a side's war chest (if it has a Commander). */
export function toChest(state: State, team: number, amount: number): void {
  if (team !== 0 && team !== 1) return;
  const c = commanderOf(state, team);
  if (c) c.gold += amount;
}

/** A kill pays the killer's side: a mob, a Fighter, a Commander. */
export function killIncome(state: State, killerTeam: number, dead: Unit): void {
  if (killerTeam === dead.team) return;
  const def = unitDef(dead.kind);
  if (def.category === 'creep') toChest(state, killerTeam, C.killGold.mob);
  else if (def.category === 'hero') toChest(state, killerTeam, def.hero?.role === 'commander' ? C.killGold.commander : C.killGold.fighter);
}

/** The hero a blow counts for: the attacker if it is a hero, else its player's hero (a summon's). */
export function heroOf(state: State, attacker: Unit | undefined): Unit | undefined {
  if (!attacker) return undefined;
  if (unitDef(attacker.kind).category === 'hero') return attacker;
  const p = attacker.owner === null ? undefined : state.players.find((q) => q.id === attacker.owner);
  return p?.hero == null ? undefined : state.units.find((u) => u.id === p.hero && !u.dead);
}

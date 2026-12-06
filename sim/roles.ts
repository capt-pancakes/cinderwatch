// Who plays what (a side's Commander, if it has one), and its war chest.
// Kept apart from commander.ts, which sends waves, so that the wave and unit
// code can use these without an import cycle.

import { ABILITIES, atLevel } from '../shared/data/abilities';
import { DRESSED, rollFlair, SKINNED } from '../shared/data/flair';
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

/**
 * The Boneherd's graveyard: every enemy creep or jungle monster (not the
 * boss, not a ward) its side kills leaves a corpse there, up to the cap.
 */
export function harvestCorpse(state: State, killerTeam: number, dead: Unit): void {
  if ((killerTeam !== 0 && killerTeam !== 1) || killerTeam === dead.team) return;
  const cat = unitDef(dead.kind).category;
  if ((cat !== 'creep' && cat !== 'neutral') || dead.kind === 'jotun' || dead.kind === 'hexWard') return;
  addCorpses(state, killerTeam, atLevel(ABILITIES.graveyard.values.perKill, 1));
}

/** Corpses into a side's Boneherd's graveyard, if it has one, up to the cap. */
export function addCorpses(state: State, team: number, n: number): void {
  const c = team === 0 || team === 1 ? commanderOf(state, team) : undefined;
  if (!c?.command || unitDef(c.heroKind!).hero?.archetype !== 'boneherd') return;
  c.command.corpses = Math.min(atLevel(ABILITIES.graveyard.values.cap, 1), c.command.corpses + n);
}

/**
 * Dress a fresh lane creep for its side's Commander, if it has one: its skin
 * (the Commander's kind) and, by the Commander's level, perhaps a piece of
 * flair (shared/data/flair.ts). Looks only.
 */
export function dress(state: State, u: Unit): void {
  if (!DRESSED.includes(u.kind) || (u.team !== 0 && u.team !== 1)) return;
  const c = commanderOf(state, u.team), arch = c?.heroKind ? unitDef(c.heroKind).hero?.archetype : undefined;
  if (!c || !arch) return;
  if (SKINNED.includes(u.kind)) u.skin = arch;
  const f = rollFlair(u.id, state.seed, arch, c.level);
  if (f) u.flair = f;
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

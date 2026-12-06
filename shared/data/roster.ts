// Who can play what: the Fighters (heroes) and the Commanders, and how a side
// of three is made up (spec 1: one Commander and two Fighters).

import { UNITS, unitDef } from './units';

const HEROES = Object.keys(UNITS).filter((k) => !!unitDef(k).hero);
export const isCommander = (kind: string): boolean => unitDef(kind).hero?.role === 'commander';
export const FIGHTERS: readonly string[] = HEROES.filter((k) => !isCommander(k));
export const COMMANDERS: readonly string[] = HEROES.filter(isCommander);

/**
 * A side of three: a Commander and two different Fighters. `want` puts a
 * given hero in its slot (a Commander or a Fighter); the rest are chosen
 * from `seed`, so the two sides differ.
 */
export function sideOfThree(seed: number, team: number, want?: string): [string, string, string] {
  const k = seed + team * 3;
  // The two sides' Commanders differ (with two kinds: one each, swapping with the seed).
  const commander = want && isCommander(want) ? want : COMMANDERS[(seed + team) % COMMANDERS.length]!;
  const first = want && !isCommander(want) ? want : FIGHTERS[k % FIGHTERS.length]!;
  const second = FIGHTERS.filter((f) => f !== first)[(k + 1) % (FIGHTERS.length - 1)]!;
  return [commander, first, second];
}

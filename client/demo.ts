// The match the page starts: you, as the hero you picked, on the three-lane
// map (or the one-lane map), against a bot, or with two bot allies against
// three, or against nobody.

import type { BotLevel } from '../shared/data/bots';
import { buildMap, type MapName } from '../shared/map/twolane';
import { UNITS, unitDef } from '../shared/data/units';
import type { SimConfig } from '../sim';

export interface Match {
  seed: number;
  /** The hero you play. */
  hero: string;
  /** Start at this level (practice). */
  level?: number;
  /** The bots' difficulty; null: nobody on the other side (and no allies). */
  bot: BotLevel | null;
  /** The hero the main enemy bot plays. */
  foe: string;
  /** Heroes per side. */
  size?: 1 | 3;
  /** Which map (the two-lane Commander map by default). */
  map?: MapName;
}

/** Every hero, so a side's bots can mix them. */
const HEROES = Object.keys(UNITS).filter((k) => !!unitDef(k).hero);
/** The `i`th hero counting on from `k` (so a side of three is three different heroes). */
const nth = (k: string, i: number): string => HEROES[(HEROES.indexOf(k) + i) % HEROES.length] ?? k;

export function demoScenario(m: Match): SimConfig {
  const size = m.bot ? (m.size ?? 1) : 1;
  const players: NonNullable<SimConfig['players']> = [{ id: 0, team: 0, hero: m.hero, level: m.level ?? 1 }];
  // Each side's heroes all differ (while there are enough heroes).
  for (let i = 1; i < size; i++) players.push({ id: i, team: 0, hero: nth(m.hero, i), bot: m.bot! });
  if (m.bot) for (let i = 0; i < size; i++) players.push({ id: size + i, team: 1, hero: nth(m.foe, i), bot: m.bot });
  return {
    seed: m.seed,
    viewer: 0,
    map: buildMap(m.map ?? 'two', m.seed),
    players,
  };
}

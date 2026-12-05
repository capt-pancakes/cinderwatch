// The match the page starts: you, as the hero you picked, on the three-lane
// map (or the one-lane map), against a bot, or with two bot allies against
// three, or against nobody.

import type { BotLevel } from '../shared/data/bots';
import { laneMap } from '../shared/map/lane';
import { mobaMap } from '../shared/map/moba';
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
  oneLane?: boolean;
}

/** Every hero, so a side's bots can mix them. */
const HEROES = Object.keys(UNITS).filter((k) => !!unitDef(k).hero);
/** A hero other than `k`, if there is one. */
const other = (k: string): string => HEROES.find((h) => h !== k) ?? k;

export function demoScenario(m: Match): SimConfig {
  const size = m.bot ? (m.size ?? 1) : 1;
  const players: NonNullable<SimConfig['players']> = [{ id: 0, team: 0, hero: m.hero, level: m.level ?? 1 }];
  // Allies: the other heroes first, so a side isn't all one kind.
  for (let i = 1; i < size; i++) players.push({ id: i, team: 0, hero: i % 2 ? other(m.hero) : m.hero, bot: m.bot! });
  if (m.bot) for (let i = 0; i < size; i++) players.push({ id: size + i, team: 1, hero: i % 2 ? other(m.foe) : m.foe, bot: m.bot });
  return {
    seed: m.seed,
    viewer: 0,
    map: m.oneLane ? laneMap(m.seed) : mobaMap(m.seed),
    players,
  };
}

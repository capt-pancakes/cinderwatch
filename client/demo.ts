// The match the page starts: you, as the hero (or Commander) you picked, on
// the two-lane map by default, against a bot, or three a side with bot allies,
// or against nobody.

import type { BotLevel } from '../shared/data/bots';
import { buildMap, type MapName } from '../shared/map/twolane';
import { COMMANDERS, isCommander, sideOfThree } from '../shared/data/roster';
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

/**
 * One-on-one: your hero against `foe`, timed waves for both. Three a side:
 * each side is a Commander and two Fighters (you play your pick; bots the
 * rest). Picking a Commander always makes it three a side.
 */
export function demoScenario(m: Match): SimConfig {
  const commander = isCommander(m.hero);
  const size = m.bot ? (commander ? 3 : (m.size ?? 1)) : 1;
  const players: NonNullable<SimConfig['players']> = [];
  if (size === 1) {
    players.push({ id: 0, team: 0, hero: m.hero, level: m.level ?? 1 });
    if (m.bot) players.push({ id: 1, team: 1, hero: m.foe, bot: m.bot });
  } else {
    const ours = sideOfThree(m.seed, 0, m.hero), theirs = sideOfThree(m.seed, 1, isCommander(m.foe) ? undefined : m.foe);
    // Their Commander is the other kind from ours.
    if (theirs[0] === ours[0]) theirs[0] = COMMANDERS.find((c) => c !== ours[0]) ?? theirs[0];
    // You are player 0, in your hero's slot; bots fill the rest of your side, then theirs.
    const mine = ours.indexOf(m.hero);
    players.push({ id: 0, team: 0, hero: m.hero, level: m.level ?? 1 });
    ours.forEach((hero, i) => i !== mine && players.push({ id: players.length, team: 0, hero, bot: m.bot! }));
    for (const hero of theirs) players.push({ id: players.length, team: 1, hero, bot: m.bot! });
  }
  return {
    seed: m.seed,
    viewer: 0,
    map: buildMap(m.map ?? 'two', m.seed),
    players,
  };
}

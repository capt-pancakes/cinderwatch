// What match a server hosts: which seats are for people and which are bots,
// on which map.

import type { BotLevel } from '../shared/data/bots';
import { FIGHTERS, sideOfThree } from '../shared/data/roster';
import { buildMap, type MapName } from '../shared/map/twolane';
import type { Team } from '../shared/protocol';
import type { SimConfig } from '../sim';

export interface MatchOptions {
  seed: number;
  map: MapName;
  /** Heroes per side. */
  size: number;
  /** Seats for people on each side; the rest are bots. */
  humans: [number, number];
  bot: BotLevel;
  /** In three a side, whether people take the Fighter slots first (default) or the Commander's. */
  seats?: 'fighter' | 'commander';
}

/**
 * Three a side: each side a Commander and two Fighters, with the people's
 * seats first in each side's order (`seats`: which slot people take first).
 * Other sizes: Fighters only, with timed waves.
 */
export function matchConfig(o: MatchOptions): SimConfig {
  const players: NonNullable<SimConfig['players']> = [];
  for (const team of [0, 1] as Team[]) {
    const lineup = o.size === 3 ? sideOfThree(o.seed, team) : FIGHTERS.slice(team * o.size).concat(FIGHTERS).slice(0, o.size);
    // People take the Fighter slots first unless asked for the Commander's.
    const order = o.size === 3 ? (o.seats === 'commander' ? [0, 1, 2] : [1, 2, 0]) : lineup.map((_, i) => i);
    order.forEach((slot, k) => players.push({ id: players.length, team, hero: lineup[slot]!, ...(k < o.humans[team] ? {} : { bot: o.bot }) }));
  }
  return { seed: o.seed, map: buildMap(o.map, o.seed), players };
}

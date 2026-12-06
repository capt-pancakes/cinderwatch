// What match a server hosts: which seats are for people and which are bots,
// on which map.

import type { BotLevel } from '../shared/data/bots';
import { UNITS, unitDef } from '../shared/data/units';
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
}

const HEROES = Object.keys(UNITS).filter((k) => !!unitDef(k).hero);

/** Players are numbered team 0 first; each side's heroes all differ while there are enough. */
export function matchConfig(o: MatchOptions): SimConfig {
  const players: NonNullable<SimConfig['players']> = [];
  for (const team of [0, 1] as Team[]) {
    for (let i = 0; i < o.size; i++) {
      const hero = HEROES[(i + team * 2 + o.seed) % HEROES.length]!;
      players.push({ id: players.length, team, hero, ...(i < o.humans[team] ? {} : { bot: o.bot }) });
    }
  }
  return { seed: o.seed, map: buildMap(o.map, o.seed), players };
}

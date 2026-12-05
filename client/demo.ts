// The match the page starts: you, as the hero you picked, on the three-lane
// map (or the one-lane map, with `lane`), against a bot (or nobody).

import type { BotLevel } from '../shared/data/bots';
import { laneMap } from '../shared/map/lane';
import { mobaMap } from '../shared/map/moba';
import type { SimConfig } from '../sim';

export interface Opponent {
  hero: string;
  bot: BotLevel;
}

export function demoScenario(seed: number, hero = 'warden', level = 1, foe: Opponent | null = null, oneLane = false): SimConfig {
  return {
    seed,
    viewer: 0,
    map: oneLane ? laneMap(seed) : mobaMap(seed),
    players: [{ id: 0, team: 0, hero, level }, ...(foe ? [{ id: 1, team: 1 as const, hero: foe.hero, bot: foe.bot }] : [])],
  };
}

// The match the page starts: you, as the hero you picked, on the one-lane map.

import { laneMap } from '../shared/map/lane';
import type { SimConfig } from '../sim';

export function demoScenario(seed: number, hero = 'warden', level = 1): SimConfig {
  return { seed, map: laneMap(seed), players: [{ id: 0, team: 0, hero, level }] };
}

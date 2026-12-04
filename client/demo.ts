// The M1 debug scenario: your hero and a squad against enemy squads in the arena.

import { arenaMap } from '../shared/map/spec';
import type { SimConfig, UnitSpawn } from '../sim';

export function demoScenario(seed: number): SimConfig {
  const squad = (team: 0 | 1, x: number, z: number, foot: number, arch: number): UnitSpawn[] => [
    ...Array.from({ length: foot }, (_, i) => ({ kind: 'footman', team, x: x + (i % 2) * 0.9, z: z + Math.floor(i / 2) * 0.9 })),
    ...Array.from({ length: arch }, (_, i) => ({ kind: 'archer', team, x: x + (team === 0 ? -2 : 2), z: z + i * 1.1 })),
  ];
  return {
    seed,
    map: arenaMap(),
    units: [
      { kind: 'warden', team: 0, x: -15, z: 0, owner: 0, facing: Math.PI / 2 },
      ...squad(0, -12, 3, 4, 2),
      ...squad(1, 8, 14, 4, 2),
      ...squad(1, 10, -15, 3, 3),
      ...squad(1, 14, 0, 2, 0),
    ],
  };
}

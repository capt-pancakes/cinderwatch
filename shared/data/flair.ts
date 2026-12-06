// Cosmetic variety in a side's lane army: no stats, only looks.
//
// A side's Commander dresses its foot soldiers: with a Boneherd they are
// skeletons, with a Bastion gilded men-at-arms, and so on (their `skin`). And
// as the Commander levels, a growing share of them come with a piece of flair
// (a horned helm, a flaming bow...), more kinds unlocking as it goes.
//
// The backend stamps each unit with its skin and flair when it spawns, so
// every player sees the same army; the frontend turns them into gear
// (client/engine/rigs.ts). The roll is a hash of the unit's id and the match
// seed, not the match's random numbers, so it changes nothing else.

import type { Archetype } from './units';

/** Unit kinds a Commander dresses. */
export const DRESSED: readonly string[] = ['footman', 'skeleton'];

/** Unit kinds that wear their Commander's skin (a skeleton is a skeleton already). */
export const SKINNED: readonly string[] = ['footman'];

/** The chance of a piece of flair, from these Commander levels on. */
export const FLAIR_CHANCE: readonly (readonly [level: number, chance: number])[] = [[3, 0.15], [6, 0.25], [9, 0.35]];

export interface FlairDef {
  /** A key the frontend draws. */
  key: string;
  name: string;
  /** The Commander level it unlocks at. */
  level: number;
}

/** Each Commander's flair, in unlock order. A unit's `flair` is 1 + its index here (0: none). */
export const FLAIR: Record<Archetype, readonly FlairDef[]> = {
  bastion: [
    { key: 'plume', name: 'Plumed helm', level: 3 },
    { key: 'towerShield', name: 'Tower shield', level: 3 },
    { key: 'banner', name: 'Standard', level: 6 },
    { key: 'gilded', name: 'Gilded plate', level: 9 },
  ],
  skirmisher: [
    { key: 'horns', name: 'Horned helm', level: 3 },
    { key: 'pelt', name: 'Wolf pelt', level: 3 },
    { key: 'warpaint', name: 'War paint', level: 6 },
    { key: 'banner', name: 'War banner', level: 9 },
  ],
  boneherd: [
    { key: 'horns', name: 'Horned helm', level: 3 },
    { key: 'fireBow', name: 'Flaming bow', level: 3 },
    { key: 'soulEyes', name: 'Soulfire eyes', level: 6 },
    { key: 'banner', name: 'Tattered banner', level: 9 },
  ],
  puppeteer: [
    { key: 'mask', name: 'Porcelain mask', level: 3 },
    { key: 'strings', name: 'Strings', level: 3 },
    { key: 'lantern', name: 'Hex lantern', level: 6 },
    { key: 'crown', name: 'Jester crown', level: 9 },
  ],
};

/** A number in [0, 1) from a unit id, the match seed and a salt: the same everywhere, every time. */
function hash01(id: number, seed: number, salt: number): number {
  let h = Math.imul(id ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(seed + salt * 0x27d4eb2d, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** The chance of flair at a Commander level. */
export const flairChance = (level: number): number => FLAIR_CHANCE.filter(([l]) => level >= l).reduce((_, [, c]) => c, 0);

/** The flair a unit gets (1 + index into FLAIR[arch], or 0 for none), given its Commander's level when it spawned. */
export function rollFlair(id: number, seed: number, arch: Archetype, level: number): number {
  if (hash01(id, seed, 1) >= flairChance(level)) return 0;
  const open = FLAIR[arch].map((f, i) => [f, i] as const).filter(([f]) => level >= f.level);
  if (!open.length) return 0;
  return open[Math.floor(hash01(id, seed, 2) * open.length)]![1] + 1;
}

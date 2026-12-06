// The map themes: the renderer's five biomes (client/engine/legacy/29-biome.js,
// in the same order), with the colours the minimap draws each in. Looks only:
// the match plays the same in all of them.

export interface Biome {
  name: string;
  /** One line for the picker. */
  blurb: string;
  minimap: { ground: string; tree: string; road: string; river: string };
}

export const BIOMES: readonly Biome[] = [
  { name: 'Ashen Pass', blurb: 'Grey hills under a cold moon', minimap: { ground: '#2b3326', tree: '#1a2316', road: '#8c7c5f', river: '#3f6690' } },
  { name: 'Frostfall', blurb: 'Snow, pines and frozen water', minimap: { ground: '#7d8898', tree: '#22392f', road: '#a9b0bc', river: '#9fc0e0' } },
  { name: 'Mirefen', blurb: 'A green swamp, thick with willows', minimap: { ground: '#33452a', tree: '#1c3018', road: '#6c6a56', river: '#2c4a2a' } },
  { name: 'Emberscar', blurb: 'Burnt land over glowing rock', minimap: { ground: '#3a2a24', tree: '#5a2a16', road: '#7a5a48', river: '#c85a20' } },
  { name: 'Duskmesa', blurb: 'Red sand and palms at dusk', minimap: { ground: '#6a5040', tree: '#2c3a22', road: '#a08060', river: '#3f6690' } },
];

// Spawn skins and flair (shared/data/flair.ts): looks only, stamped by the
// backend, the same for everyone, and changing nothing else in the match.

import { describe, expect, it } from 'vitest';
import { FLAIR, flairChance, rollFlair } from '../shared/data/flair';
import { RULES } from '../shared/data/rules';
import { twoLaneMap } from '../shared/map/twolane';
import { TICK_RATE } from '../shared/protocol';
import { createSim, type Sim } from './index';
import type { State } from './state';
import { attackDamage, armor, maxHp } from './stats';

const map = twoLaneMap(3);
const S = (sim: Sim) => sim.state as State;
const run = (sim: Sim, s: number) => {
  for (let i = 0; i < Math.round(s * TICK_RATE); i++) sim.step();
};
/** Team 0 led by `a` at `level`; team 1 by `b` (or no Commander). */
function sides(a: string, level: number, b?: string): Sim {
  return createSim({ seed: 3, map, players: [{ id: 0, team: 0, hero: a, level }, { id: 1, team: 1, hero: b ?? 'warden' }] });
}

describe('flair: the roll', () => {
  it('none below level 3; then 15%, 25%, 35% of a large army; pieces only once unlocked', () => {
    expect(flairChance(1)).toBe(0);
    expect(flairChance(3)).toBe(0.15);
    expect(flairChance(6)).toBe(0.25);
    expect(flairChance(9)).toBe(0.35);
    for (const [level, want] of [[2, 0], [3, 0.15], [6, 0.25], [9, 0.35]] as const) {
      let n = 0;
      const seen = new Set<number>();
      for (let id = 1; id <= 20_000; id++) {
        const f = rollFlair(id, 7, 'boneherd', level);
        if (f) {
          n++;
          seen.add(f);
          expect(FLAIR.boneherd[f - 1]!.level).toBeLessThanOrEqual(level);
        }
      }
      expect(Math.abs(n / 20_000 - want)).toBeLessThan(0.01);
      expect(seen.size).toBe(FLAIR.boneherd.filter((p) => p.level <= level).length);
    }
  });

  it('is the same every time for the same unit and match, and differs between matches', () => {
    const a = Array.from({ length: 500 }, (_, i) => rollFlair(i, 11, 'bastion', 9));
    expect(Array.from({ length: 500 }, (_, i) => rollFlair(i, 11, 'bastion', 9))).toEqual(a);
    expect(Array.from({ length: 500 }, (_, i) => rollFlair(i, 12, 'bastion', 9))).not.toEqual(a);
  });
});

describe('flair: in the match', () => {
  it("a Boneherd's side marches in its skin; a side without a Commander is plain; flair only once it has levelled", () => {
    const sim = sides('boneherd', 1);
    run(sim, RULES.firstWave + 0.1);
    const mine = S(sim).units.filter((u) => u.kind === 'footman' && u.team === 0), theirs = S(sim).units.filter((u) => u.kind === 'footman' && u.team === 1);
    expect(mine.length).toBeGreaterThan(0);
    for (const u of mine) expect(u.skin).toBe('boneherd');
    for (const u of mine) expect(u.flair).toBeUndefined();
    for (const u of theirs) expect(u.skin ?? u.flair).toBeUndefined();
    // In the snapshot, for the frontend.
    const snap = sim.snapshot();
    expect(snap.units.find((u) => u.id === mine[0]!.id)?.skin).toBe('boneherd');
  });

  it('a level 9 Commander dresses about a third of its army, and the snapshot carries it', () => {
    const sim = sides('puppeteer', 9, 'bastion');
    run(sim, RULES.firstWave + 6 * RULES.waveInterval + 0.1);
    const all = S(sim).units.filter((u) => u.kind === 'footman');
    const flaired = all.filter((u) => u.flair);
    expect(flaired.length).toBeGreaterThan(0);
    for (const u of flaired) expect(u.team).toBe(0); // the Bastion is level 1: none for its side
    for (const u of S(sim).units.filter((x) => x.kind === 'footman' && x.team === 1)) expect(u.skin).toBe('bastion');
    const snap = sim.snapshot();
    expect(snap.units.find((u) => u.id === flaired[0]!.id)?.flair).toBe(flaired[0]!.flair);
  });

  it('looks only: a dressed army fights exactly like a plain one, and the match plays out the same', () => {
    const plain = sides('boneherd', 1), dressed = sides('boneherd', 9);
    // Same match but for the Commander's level (and so the flair); level changes its hero, so compare creeps only.
    run(plain, RULES.firstWave + 0.1);
    run(dressed, RULES.firstWave + 0.1);
    const a = S(plain).units.filter((u) => u.kind === 'footman'), b = S(dressed).units.filter((u) => u.kind === 'footman');
    expect(b.map((u) => [u.id, u.x, u.z, maxHp(u), armor(u), attackDamage(u)])).toEqual(a.map((u) => [u.id, u.x, u.z, maxHp(u), armor(u), attackDamage(u)]));
    expect(S(dressed).rng).toEqual(S(plain).rng);
  });
});

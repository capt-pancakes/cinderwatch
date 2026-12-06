// Milestone S7 tuning rules: late waves grow stronger so a stalemate breaks,
// and summons fight but don't siege.

import { describe, expect, it } from 'vitest';
import { RULES } from '../shared/data/rules';
import { armorMultiplier, unitDef } from '../shared/data/units';
import { twoLaneMap } from '../shared/map/twolane';
import { TICK_RATE } from '../shared/protocol';
import { createSim } from './index';
import type { State } from './state';
import { armor, attackDamage, maxHp } from './stats';
import { dealDamage, spawnUnit } from './units';
import { buildIndex } from './spatial';
import { computeVision } from './vision';
import { buildWorld, type Ctx } from './world';
import { nextWaveTick, wavePower } from './waves';

const minute = (m: number) => Math.round(m * 60 * TICK_RATE);

describe('S7: late waves', () => {
  it('timed waves are as they were until minute 10, then 6% stronger a minute, up to double', () => {
    const G = RULES.waveGrowth;
    expect(wavePower(minute(5))).toBe(1);
    expect(wavePower(minute(G.from))).toBe(1);
    expect(wavePower(minute(G.from + 5))).toBeCloseTo(1 + 5 * G.perMinute);
    expect(wavePower(minute(60))).toBe(1 + G.max);
  });

  it('in the match: the first wave after minute 15 has the health and damage that says', () => {
    const sim = createSim({ seed: 3, map: twoLaneMap(3), players: [{ id: 0, team: 0, hero: 'bastion' }] });
    const S = sim.state as State;
    const at = nextWaveTick(minute(15));
    S.tick = at - 1;
    sim.step();
    sim.step();
    const fresh = S.units.filter((u) => u.kind === 'footman' && u.team === 1);
    expect(fresh.length).toBeGreaterThan(0);
    const p = wavePower(at);
    expect(p).toBeGreaterThan(1.29);
    for (const u of fresh) expect(maxHp(u)).toBeCloseTo(unitDef('footman').hp * p);
    expect(attackDamage(fresh[0]!)).toBeCloseTo(unitDef('footman').attack!.damage * p);
  });
});

describe('S7: summons', () => {
  it("Call the Guard's guards hit towers for their plain damage; a lane footman gets the siege bonus", () => {
    const sim = createSim({ seed: 3, map: twoLaneMap(3), players: [] });
    const S = sim.state as State, tower = S.units.find((u) => u.kind === 'tower' && u.team === 1)!;
    const guard = spawnUnit(S, { kind: 'guard', team: 0, x: 0, z: 0 }, []), foot = spawnUnit(S, { kind: 'footman', team: 0, x: 0, z: 1 }, []);
    expect(attackDamage(guard, tower)).toBe(unitDef('guard').attack!.damage);
    expect(attackDamage(foot, tower)).toBeCloseTo(unitDef('footman').attack!.damage * RULES.mobsVsStructures);
  });
});

describe('S7: structures early and late', () => {
  const ctxOf = (S: State): Ctx => ({ state: S, world: buildWorld(S.map), events: [], dt: 1 / TICK_RATE, moved: new Set(), index: buildIndex(S.units), invulnerable: new Set(), vision: computeVision(S) });

  it('towers take 40% less damage until minute 8, then the full amount', () => {
    const sim = createSim({ seed: 3, map: twoLaneMap(3), players: [] });
    const S = sim.state as State, tower = S.units.find((u) => u.kind === 'tower' && u.team === 1 && u.tier === 1)!;
    const hit = () => {
      const hp = tower.hp;
      dealDamage(ctxOf(S), { id: 0, owner: null }, tower, 100, 'pure');
      return hp - tower.hp;
    };
    expect(hit()).toBeCloseTo(100 * (1 - RULES.structures.fortified));
    S.tick = minute(RULES.structures.fortifiedUntil);
    expect(hit()).toBeCloseTo(100);
  });

  it("each tower a side loses takes 1.5 off its core's armor; with all six gone the core takes about 1.5 times the damage", () => {
    const sim = createSim({ seed: 3, map: twoLaneMap(3), players: [] });
    const S = sim.state as State, core = S.units.find((u) => u.kind === 'core' && u.team === 1)!;
    const base = armor(core);
    const towers = S.units.filter((u) => u.kind === 'tower' && u.team === 1);
    towers.forEach((t, i) => {
      dealDamage(ctxOf(S), { id: 0, owner: null }, t, 1e6, 'pure');
      expect(armor(core)).toBeCloseTo(base - (i + 1) * RULES.structures.coreArmorPerTower);
    });
    expect(armorMultiplier(armor(core)) / armorMultiplier(base)).toBeGreaterThan(1.45);
    // The other side's core is untouched.
    expect(armor(S.units.find((u) => u.kind === 'core' && u.team === 0)!)).toBe(base);
  });
});

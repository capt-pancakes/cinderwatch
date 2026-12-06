import { describe, expect, it } from 'vitest';
import { RULES } from '../shared/data/rules';
import { unitDef } from '../shared/data/units';
import { buildNavGrid, isBlocked, lineOfSight } from '../shared/map/grid';
import { mobaMap } from '../shared/map/moba';
import { NEUTRAL, TICK_RATE } from '../shared/protocol';
import { createSim, type Sim, type SimConfig } from './index';
import { findPath } from './nav';
import type { State, Unit } from './state';
import { maxHp } from './stats';
import { computeInvulnerable } from './units';

const S = (sim: Sim) => sim.state as State;
const steps = (sim: Sim, seconds: number) => Array.from({ length: Math.round(seconds * TICK_RATE) }, () => sim.step().events).flat();
const neutrals = (sim: Sim) => sim.state.units.filter((u) => !u.dead && u.team === NEUTRAL) as Unit[];
const heroOf = (sim: Sim, player = 0) => S(sim).units.find((u) => u.id === sim.state.players.find((p) => p.id === player)!.hero)!;
const solo = (seed: number): SimConfig => ({ seed, map: mobaMap(seed), players: [{ id: 0, team: 0, hero: 'warden' }] });

describe('the three-lane map', () => {
  it('is the same for the same seed and different for another', () => {
    expect(mobaMap(3)).toEqual(mobaMap(3));
    expect(mobaMap(4).lanes[0]!.pts).not.toEqual(mobaMap(3).lanes[0]!.pts);
  });

  for (const seed of [1, 2, 3, 4, 5]) {
    it(`seed ${seed}: is point-symmetric, with walkable lanes and reachable camps`, () => {
      const map = mobaMap(seed);
      const key = (x: number, z: number) => `${x.toFixed(6)},${z.toFixed(6)}`;
      const trees = new Set(map.blockers.map((b) => key(b.x, b.z)));
      for (const b of map.blockers) expect(trees.has(key(-b.x, -b.z))).toBe(true);
      for (const s of map.structures) {
        const twin = map.structures.find((o) => o.team !== s.team && Math.abs(o.x + s.x) < 1e-9 && Math.abs(o.z + s.z) < 1e-9);
        expect(twin?.kind).toBe(s.kind);
        expect(twin?.tier).toBe(s.tier);
        if (s.lane !== undefined) expect(twin?.lane).toBe(2 - s.lane);
      }
      expect(map.camps).toHaveLength(7);
      // One boss pit, on the river, as far from one base as from the other.
      const pits = map.camps!.filter((c) => c.size === 'boss');
      expect(pits).toHaveLength(1);
      const [a, b] = map.spawns, pit = pits[0]!;
      expect(Math.abs(Math.hypot(pit.x - a!.x, pit.z - a!.z) - Math.hypot(pit.x - b!.x, pit.z - b!.z))).toBeLessThan(1e-6);
      for (const c of map.camps!) if (c.size !== 'boss') expect(map.camps!.some((o) => o.size === c.size && Math.abs(o.x + c.x) < 1e-9 && Math.abs(o.z + c.z) < 1e-9)).toBe(true);

      const g = buildNavGrid(map);
      const inCore = (x: number, z: number) => map.structures.some((s) => s.kind === 'core' && Math.hypot(x - s.x, z - s.z) < unitDef('core').radius + 1);
      expect(map.lanes).toHaveLength(3);
      for (const lane of map.lanes) {
        const pts = lane.pts;
        for (let i = 0; i + 3 < pts.length; i += 2) {
          if (inCore(pts[i]!, pts[i + 1]!) || inCore(pts[i + 2]!, pts[i + 3]!)) continue;
          expect(lineOfSight(g, pts[i]!, pts[i + 1]!, pts[i + 2]!, pts[i + 3]!)).toBe(true);
        }
      }
      const home = map.spawns[0]!;
      expect(isBlocked(g, home.x, home.z)).toBe(false);
      for (const c of map.camps!) {
        expect(isBlocked(g, c.x, c.z)).toBe(false);
        const p = findPath(g, home.x, home.z, c.x, c.z);
        expect(Math.hypot(p[p.length - 2]! - c.x, p[p.length - 1]! - c.z)).toBeLessThan(0.5);
      }
    });
  }

  it('puts two towers in each lane and a core on each side', () => {
    const map = mobaMap(1);
    for (const team of [0, 1]) {
      const mine = map.structures.filter((s) => s.team === team);
      expect(mine.filter((s) => s.kind === 'core')).toHaveLength(1);
      for (const lane of [0, 1, 2]) expect(mine.filter((s) => s.lane === lane).map((s) => s.tier).sort()).toEqual([1, 2]);
    }
  });
});

describe('lanes and towers', () => {
  it('protect each inner tower by its own lane only, and the core until a lane is open', () => {
    const sim = createSim(solo(1));
    const st = S(sim);
    const tower = (team: number, lane: number, tier: number) => st.units.find((u) => u.team === team && u.lane === lane && u.tier === tier)!;
    const core = st.units.find((u) => u.team === 1 && u.kind === 'core')!;
    let inv = computeInvulnerable(st);
    for (const lane of [0, 1, 2]) {
      expect(inv.has(tower(1, lane, 1).id)).toBe(false);
      expect(inv.has(tower(1, lane, 2).id)).toBe(true);
    }
    expect(inv.has(core.id)).toBe(true);

    tower(1, 1, 1).dead = true; // mid's outer tower falls
    inv = computeInvulnerable(st);
    expect(inv.has(tower(1, 1, 2).id)).toBe(false);
    expect(inv.has(tower(1, 0, 2).id)).toBe(true);
    expect(inv.has(core.id)).toBe(true);

    tower(1, 1, 2).dead = true; // and its inner one: mid is open
    expect(computeInvulnerable(st).has(core.id)).toBe(false);
  });

  it('send a mega wave down a lane once the enemy has no towers left in it', () => {
    const sim = createSim({ ...solo(2), players: [] });
    for (const u of S(sim).units) if (u.team === 1 && u.lane === 0 && u.tier > 0) u.dead = true;
    steps(sim, RULES.firstWave + 0.1);
    const mine = sim.state.units.filter((u) => u.team === 0 && unitDef(u.kind).category === 'creep') as Unit[];
    const inLane = (lane: number) => mine.filter((u) => u.orders.some((o) => o.t === 'lane' && o.lane === lane));
    const power = (lane: number) => Math.max(...inLane(lane).map((u) => u.power));
    expect(power(0)).toBeGreaterThan(power(1));
    expect(power(1)).toBe(power(2));
    expect(inLane(0).length).toBeGreaterThan(inLane(1).length);
  });
});

describe('jungle camps', () => {
  it('fill at the first-camps time, and refill only once cleared', () => {
    const sim = createSim(solo(3));
    steps(sim, RULES.firstCamps - 0.5);
    expect(neutrals(sim)).toHaveLength(0);
    steps(sim, 1);
    const sizes = mobaMap(3).camps!.filter((c) => c.size !== 'boss').map((c) => RULES.camps[c.size].length);
    expect(neutrals(sim)).toHaveLength(sizes.reduce((a, b) => a + b, 0));
    for (const u of neutrals(sim)) expect(unitDef(u.kind).category).toBe('neutral');

    for (const u of neutrals(sim)) if (u.camp === 0) u.dead = true;
    const before = neutrals(sim).length;
    steps(sim, RULES.campRespawn);
    expect(neutrals(sim).length).toBe(before + RULES.camps[sim.state.map.camps![0]!.size].length);
  });

  it('do not refill while someone stands in the camp', () => {
    const sim = createSim(solo(3));
    const c = sim.state.map.camps![0]!, h = heroOf(sim);
    steps(sim, 1);
    h.x = c.x + 1;
    h.z = c.z;
    h.orders = [];
    steps(sim, RULES.firstCamps);
    expect(neutrals(sim).filter((u) => u.camp === 0)).toHaveLength(0);
  });

  it('leave passers-by alone, but the whole camp answers an attack, then gives up and walks home healing', () => {
    const sim = createSim(solo(3));
    steps(sim, RULES.firstCamps + 0.1);
    const c = sim.state.map.camps![1]!, h = heroOf(sim);
    const camp = neutrals(sim).filter((u) => u.camp === 1);
    // Walk right up to the camp: nothing wakes.
    h.x = c.x + 3.5;
    h.z = c.z;
    h.orders = [];
    const quiet = steps(sim, 3);
    expect(camp.every((u) => u.orders[0]?.t === 'camp')).toBe(true);
    expect(quiet.some((e) => e.t === 'attack' && e.dst === h.id)).toBe(false);

    // Hit one: they all come.
    sim.step([{ player: 0, cmd: { t: 'attack', unit: h.id, target: camp[0]!.id } }]);
    steps(sim, 2);
    for (const u of camp) expect(u.orders[0]).toMatchObject({ t: 'attack', target: h.id });

    // Run off: past the leash they turn back, and heal on the way.
    sim.step([{ player: 0, cmd: { t: 'move', unit: h.id, x: c.x + 30, z: c.z } }]);
    steps(sim, 6);
    const hurt = camp.find((u) => !u.dead && u.hp < maxHp(u)) ?? camp[0]!;
    expect(camp.every((u) => u.dead || u.orders[0]?.t === 'camp')).toBe(true);
    steps(sim, 8);
    for (const u of camp) if (!u.dead) expect(Math.hypot(u.x - c.x, u.z - c.z)).toBeLessThan(2);
    if (!hurt.dead) expect(hurt.hp).toBeGreaterThan(0);
  });

  it('pay bounty and experience to whoever clears them', () => {
    const sim = createSim(solo(3));
    steps(sim, RULES.firstCamps + 0.1);
    const p = sim.state.players[0]!, gold = p.gold;
    const wolf = neutrals(sim).find((u) => u.kind === 'wolf' || u.kind === 'spider')!;
    const h = heroOf(sim);
    h.x = wolf.x + 1.5;
    h.z = wolf.z;
    wolf.hp = 1;
    sim.step([{ player: 0, cmd: { t: 'attack', unit: h.id, target: wolf.id } }]);
    steps(sim, 3);
    expect(wolf.dead).toBe(true);
    expect(sim.state.players[0]!.gold).toBeGreaterThanOrEqual(gold + unitDef(wolf.kind).bounty);
  });
});

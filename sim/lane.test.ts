import { describe, expect, it } from 'vitest';
import { RULES } from '../shared/data/rules';
import { unitDef } from '../shared/data/units';
import { buildNavGrid, isBlocked, lineOfSight } from '../shared/map/grid';
import { laneMap } from '../shared/map/lane';
import type { MapSpec } from '../shared/map/spec';
import { TICK_RATE, type Command } from '../shared/protocol';
import { createSim, type Sim, type SimConfig } from './index';
import { findPath } from './nav';
import type { State, Unit } from './state';
import { nextWaveTick } from './waves';

const map = laneMap(4);
const solo: SimConfig = { seed: 4, map, players: [{ id: 0, team: 0, hero: 'warden' }] };
const steps = (sim: Sim, n: number) => Array.from({ length: n }, () => sim.step().events).flat();
const unitsOf = (sim: Sim, kind: string, team?: number) => sim.state.units.filter((u) => u.kind === kind && (team === undefined || u.team === team));
/** Tests may poke the state directly to set up a situation. */
const mutable = (sim: Sim) => sim.state as State;

/** A bare field: no lanes, no trees, just the given structures. */
function field(structures: MapSpec['structures'] = []): MapSpec {
  return { name: 'field', seed: 0, w: 60, h: 60, cell: 0.5, obstacles: [], blockers: [], lanes: [], structures, spawns: [{ x: -25, z: 0 }, { x: 25, z: 0 }] };
}

describe('the one-lane map', () => {
  it('is the same for the same seed and different for another', () => {
    expect(laneMap(4)).toEqual(laneMap(4));
    expect(laneMap(5).lanes[0]!.pts).not.toEqual(laneMap(4).lanes[0]!.pts);
  });

  it('is point-symmetric, so neither side has an advantage', () => {
    const key = (x: number, z: number) => `${x.toFixed(6)},${z.toFixed(6)}`;
    const trees = new Set(map.blockers.map((b) => key(b.x, b.z)));
    for (const b of map.blockers) expect(trees.has(key(-b.x, -b.z))).toBe(true);
    for (const s of map.structures) expect(map.structures.some((o) => o.kind === s.kind && o.tier === s.tier && o.team !== s.team && Math.abs(o.x + s.x) < 1e-9 && Math.abs(o.z + s.z) < 1e-9)).toBe(true);
  });

  it('has a walkable lane joining the two spawns', () => {
    const g = buildNavGrid(map), pts = map.lanes[0]!.pts;
    // The lane runs from core centre to core centre; the cores themselves are solid.
    const inCore = (x: number, z: number) => map.structures.some((s) => s.kind === 'core' && Math.hypot(x - s.x, z - s.z) < unitDef('core').radius + 1);
    for (let i = 0; i + 3 < pts.length; i += 2) {
      if (inCore(pts[i]!, pts[i + 1]!) || inCore(pts[i + 2]!, pts[i + 3]!)) continue;
      expect(lineOfSight(g, pts[i]!, pts[i + 1]!, pts[i + 2]!, pts[i + 3]!)).toBe(true);
    }
    const [a, b] = map.spawns as [{ x: number; z: number }, { x: number; z: number }];
    expect(isBlocked(g, a.x, a.z) || isBlocked(g, b.x, b.z)).toBe(false);
    const p = findPath(g, a.x, a.z, b.x, b.z);
    expect(Math.hypot(p[p.length - 2]! - b.x, p[p.length - 1]! - b.z)).toBeLessThan(0.1);
  });

  it('puts two towers and a core on each side', () => {
    for (const team of [0, 1]) {
      expect(map.structures.filter((s) => s.team === team).map((s) => `${s.kind}${s.tier}`).sort()).toEqual(['core3', 'tower1', 'tower2']);
    }
  });
});

describe('creep waves', () => {
  it('spawn for both teams on schedule', () => {
    const sim = createSim(solo);
    const first = Math.round(RULES.firstWave * TICK_RATE);
    steps(sim, first);
    expect(unitsOf(sim, 'footman')).toHaveLength(0);
    steps(sim, 1);
    for (const team of [0, 1]) expect(sim.state.units.filter((u) => u.team === team && unitDef(u.kind).category === 'creep')).toHaveLength(RULES.wave.length);
    expect(nextWaveTick(first + 1)).toBe(first + Math.round(RULES.waveInterval * TICK_RATE));
  });

  it('walk their lanes and meet near the middle', () => {
    const sim = createSim({ ...solo, players: [] });
    let firstClash: Unit | undefined;
    for (let i = 0; i < 40 * TICK_RATE && !firstClash; i++) {
      const hit = sim.step().events.find((e) => e.t === 'hit');
      if (hit && hit.t === 'hit') firstClash = sim.state.units.find((u) => u.id === hit.dst);
    }
    expect(firstClash).toBeDefined();
    expect(Math.hypot(firstClash!.x, firstClash!.z)).toBeLessThan(8);
  });

  it('without heroes, hold each other off: no winner, no pile-up', () => {
    const sim = createSim({ ...solo, players: [] });
    let most = 0;
    for (let i = 0; i < 6 * 60 * TICK_RATE; i++) {
      sim.step();
      most = Math.max(most, sim.state.units.length);
    }
    expect(sim.state.winner).toBeNull();
    expect(most).toBeLessThan(40);
  });
});

describe('structures', () => {
  it('an inner tower and the core cannot be harmed while the tower in front stands', () => {
    const sim = createSim(solo);
    steps(sim, 1);
    const inner = unitsOf(sim, 'tower', 1).find((u) => u.tier === 2)!;
    const outer = unitsOf(sim, 'tower', 1).find((u) => u.tier === 1)!;
    expect(sim.snapshot().units.find((u) => u.id === inner.id)!.invulnerable).toBe(true);
    const hero = sim.state.players[0]!.hero!;
    const { events } = sim.step([{ player: 0, cmd: { t: 'attack', unit: hero, target: inner.id } }]);
    expect(events).toContainEqual({ t: 'rejected', player: 0, reason: 'target is invulnerable' });
    // Knock down the outer tower and the inner one becomes fair game.
    mutable(sim).units = sim.state.units.filter((u) => u.id !== outer.id);
    sim.step();
    expect(sim.snapshot().units.find((u) => u.id === inner.id)!.invulnerable).toBe(false);
  });

  it('towers shoot the closest enemy, hero or creep (spec M2: a wave in front soaks the shots)', () => {
    for (const [heroX, footX, want] of [[-3, -5, 2], [-5, -3, 3]] as const) {
      const sim = createSim({
        seed: 1,
        map: field([{ kind: 'tower', team: 1, x: 0, z: 0, tier: 1 }]),
        players: [{ id: 0, team: 0 }],
        units: [
          { kind: 'warden', team: 0, x: heroX, z: 0, owner: 0, orders: [{ t: 'hold' }] },
          { kind: 'footman', team: 0, x: footX, z: 0.5, orders: [{ t: 'hold' }] },
        ],
      });
      const first = steps(sim, 60).find((e) => e.t === 'hit' && e.src === 1);
      expect(first && first.t === 'hit' && first.dst).toBe(want);
    }
  });

  it('destroying the core wins the match and stops the clock', () => {
    const sim = createSim({
      seed: 1,
      map: field([{ kind: 'core', team: 1, x: 0, z: 0, tier: 3 }]),
      players: [{ id: 0, team: 0 }],
      units: [{ kind: 'warden', team: 0, x: -3, z: 0, owner: 0 }],
    });
    sim.step([{ player: 0, cmd: { t: 'attack', unit: 2, target: 1 } }]);
    const events = steps(sim, 300 * TICK_RATE); // (slow: a lone hero, and the core fortified in the first minutes)
    expect(events).toContainEqual({ t: 'victory', team: 0 });
    expect(sim.state.winner).toBe(0);
    const tick = sim.state.tick;
    steps(sim, 10);
    expect(sim.state.tick).toBe(tick);
  });
});

describe('heroes', () => {
  it('get gold and a last hit for landing the killing blow, and only then', () => {
    const sim = createSim({
      seed: 1,
      map: field(),
      players: [{ id: 0, team: 0 }],
      units: [
        { kind: 'warden', team: 0, x: -1, z: 0, owner: 0 },
        { kind: 'footman', team: 1, x: 0.2, z: 0 },
      ],
    });
    (sim.state.units[1] as Unit).hp = 1; // one hit from dying
    const events = steps(sim, 60);
    expect(events).toContainEqual(expect.objectContaining({ t: 'gold', player: 0, amount: unitDef('footman').bounty }));
    expect(sim.state.players[0]!.gold).toBe(unitDef('footman').bounty);
    expect(sim.state.players[0]!.lastHits).toBe(1);
  });

  it('come back at their base after the respawn time', () => {
    const sim = createSim(solo);
    sim.step();
    const p = sim.state.players[0]!, first = p.hero!;
    (sim.state.units.find((u) => u.id === first) as Unit).hp = 0.001;
    // Let an enemy finish it off: simplest is to kill it directly.
    (sim.state.units.find((u) => u.id === first) as Unit).dead = true;
    sim.step();
    expect(p.hero).toBeNull();
    const wait = Math.round((RULES.respawn + RULES.respawnPerLevel * p.level) * TICK_RATE);
    expect(p.respawnAt).toBe(sim.state.tick - 1 + wait);
    steps(sim, wait);
    expect(p.hero).not.toBeNull();
    expect(p.hero).not.toBe(first);
    const h = sim.state.units.find((u) => u.id === p.hero)!;
    expect(Math.hypot(h.x - map.spawns[0]!.x, h.z - map.spawns[0]!.z)).toBeLessThan(1.5);
  });

  it('heal quickly near their own core', () => {
    const sim = createSim(solo);
    const h = sim.state.units.find((u) => u.id === sim.state.players[0]!.hero) as Unit;
    h.hp = 100;
    steps(sim, 2 * TICK_RATE);
    expect(h.hp).toBeGreaterThan(100 + 2 * unitDef('warden').hp * RULES.fountainHeal * 0.9);
  });

  it('ordering an attack on an enemy hero turns that hero’s nearby creeps on you, for a while', () => {
    const sim = createSim({
      seed: 1,
      map: field(),
      players: [{ id: 0, team: 0 }, { id: 1, team: 1 }],
      units: [
        { kind: 'warden', team: 0, x: -1, z: 0, owner: 0 },
        { kind: 'warden', team: 1, x: 0.2, z: 0, owner: 1 },
        { kind: 'footman', team: 1, x: 4, z: 3.5 }, // close to its hero, just beyond picking a fight with ours
        { kind: 'footman', team: 1, x: 18, z: 0 }, // too far away to care
      ],
    });
    sim.step([{ player: 0, cmd: { t: 'attack', unit: 1, target: 2 } }]);
    // The hero turns to face its target, then starts the swing.
    for (let i = 0; i < 15 && !steps(sim, 1).some((e) => e.t === 'attack' && e.src === 1); i++);
    const near = sim.state.units.find((u) => u.id === 3)!, far = sim.state.units.find((u) => u.id === 4)!;
    expect(near.orders[0]).toMatchObject({ t: 'attack', target: 1, auto: true });
    expect(far.orders).toEqual([]);
    // Walk away: the anger wears off, rather than lasting as long as the chase.
    sim.step([{ player: 0, cmd: { t: 'move', unit: 1, x: -20, z: 0 } }]);
    steps(sim, Math.round((RULES.aggroTime + 0.5) * TICK_RATE));
    expect(near.orders.some((o) => o.t === 'attack' && o.target === 1 && o.until !== undefined)).toBe(false);
  });
});

describe('a whole match', () => {
  it('a hero pushing with its creeps and retreating to heal wins', () => {
    const sim = createSim(solo);
    const core1 = map.structures.find((s) => s.kind === 'core' && s.team === 1)!;
    let healing = false;
    for (let i = 0; i < 20 * 60 * TICK_RATE && sim.state.winner === null; i++) {
      const p = sim.state.players[0]!, h = sim.state.units.find((u) => u.id === p.hero);
      const cmds: { player: number; cmd: Command }[] = [];
      if (h && i % 15 === 0) {
        const f = h.hp / unitDef('warden').hp;
        if (!healing && f < 0.35) {
          healing = true;
          // Home to the healing pool, at the spawn behind the core.
          cmds.push({ player: 0, cmd: { t: 'move', unit: h.id, x: map.spawns[0]!.x, z: map.spawns[0]!.z } });
        } else if (healing && f > 0.95) healing = false;
        if (!healing && h.orders.length === 0) cmds.push({ player: 0, cmd: { t: 'attackMove', unit: h.id, x: core1.x, z: core1.z } });
      }
      sim.step(cmds);
    }
    expect(sim.state.winner).toBe(0);
    expect(sim.state.players[0]!.lastHits).toBeGreaterThan(5);
  });
});

// Milestone S2 (spec Milestone 2): two lanes, three towers a side per lane,
// mob waves, and towers that make diving without a wave deadly. Numbers are
// the spec's converted to our scale (docs/spawn/ADAPTATION.md, section 3).

import { describe, expect, it } from 'vitest';
import { RULES } from '../shared/data/rules';
import { armorMultiplier, unitDef } from '../shared/data/units';
import { polyAt, polyLength, type P2 } from '../shared/map/curve';
import type { MapSpec, StructureSpec } from '../shared/map/spec';
import { twoLaneMap } from '../shared/map/twolane';
import { buildNavGrid } from '../shared/map/grid';
import { findPath } from './nav';
import { TICK_RATE, type SimEvent } from '../shared/protocol';
import { createSim, type Sim } from './index';
import type { State, Unit } from './state';
import { computeInvulnerable, edgeDist, spawnUnit } from './units';
import { Room } from '../server/room';
import type { ServerMsg } from '../shared/net';

const S = (sim: Sim) => sim.state as State;
const run = (sim: Sim, seconds: number): SimEvent[] => {
  const out: SimEvent[] = [];
  for (let i = 0; i < Math.round(seconds * TICK_RATE); i++) out.push(...sim.step().events);
  return out;
};
const tower = unitDef('tower');
const shotAt = (kind: string) => (unitDef(kind).category === 'hero' ? tower.attack!.vsHero! : tower.attack!.damage) * armorMultiplier(unitDef(kind).armor);
const lanePts = (m: MapSpec, l: number): P2[] => {
  const p: P2[] = [], pts = m.lanes[l]!.pts;
  for (let i = 0; i < pts.length; i += 2) p.push([pts[i]!, pts[i + 1]!]);
  return p;
};
/** An open field with one enemy (team 1) tower at the origin, and no lanes: no waves but the test's own. */
const field = (structures: StructureSpec[] = [{ kind: 'tower', team: 1, x: 0, z: 0, tier: 1, lane: 0 }]): MapSpec => ({
  name: 'field', seed: 0, w: 80, h: 80, cell: 0.5, obstacles: [], blockers: [], lanes: [], structures, spawns: [{ x: -30, z: 0 }, { x: 30, z: 0 }],
});
/** A field sim with no waves and no camps: only what the test puts there. */
function arena(units: Parameters<typeof createSim>[0]['units'], structures?: StructureSpec[]): Sim {
  const sim = createSim({ seed: 1, map: field(structures), players: [{ id: 0, team: 0 }], units });
  return sim;
}
/**
 * The same, past the first minutes, when towers are no longer fortified
 * (RULES.structures: ours, not the spec's). Spec 11.1's wave-against-tower
 * numbers are for towers as they stand from then on.
 */
function lateArena(units: Parameters<typeof createSim>[0]['units']): Sim {
  const sim = arena(units);
  (sim.state as State).tick = RULES.structures.fortifiedUntil * 60 * TICK_RATE;
  return sim;
}
/** Team 1 mobs walking toward team 0's side, `n` of them. */
const enemyColumn = (n: number, x0: number): NonNullable<Parameters<typeof createSim>[0]['units']> =>
  Array.from({ length: n }, (_, k) => ({ kind: 'footman', team: 1 as const, x: x0 + k * 0.9, z: 0, orders: [{ t: 'attackMove' as const, x: -30, z: 0 }] }));
/** A column of mobs walking a lane at the tower (as a wave would), `n` of them. */
const column = (n: number, x0 = -8): NonNullable<Parameters<typeof createSim>[0]['units']> =>
  Array.from({ length: n }, (_, k) => ({ kind: 'footman', team: 0 as const, x: x0 - k * 0.9, z: 0, orders: [{ t: 'attackMove' as const, x: 10, z: 0 }] }));

describe('S2 unit: tower damage', () => {
  it('hits heroes much harder than mobs: a lone melee hero in 4, the ranged one in 3, a mob in 2', () => {
    expect(tower.attack!.vsHero).not.toBe(tower.attack!.damage);
    const hits = (kind: string) => unitDef(kind).hp / shotAt(kind);
    expect(hits('warden')).toBeGreaterThan(3.8); // spec: 4.0
    expect(hits('warden')).toBeLessThanOrEqual(4);
    expect(Math.ceil(hits('warden'))).toBe(4);
    expect(Math.ceil(hits('vanguard'))).toBe(4); // the spec's melee Fighter
    expect(hits('ranger')).toBeGreaterThan(2.5); // spec: about 2.7
    expect(Math.ceil(hits('ranger'))).toBe(3);
    expect(hits('footman')).toBeCloseTo(1.33, 1); // spec: 1.33, so 2
    expect(Math.ceil(hits('footman'))).toBe(2);
  });

  it('in the sim: a lone level-1 Warden standing under a tower dies to its fourth shot', () => {
    const sim = arena([{ kind: 'warden', team: 0, x: -4, z: 0, owner: 0, orders: [{ t: 'hold' }] }]);
    const ev = run(sim, 10);
    const shots = ev.filter((e) => e.t === 'hit' && e.src === 1);
    const death = ev.findIndex((e) => e.t === 'death' && e.id === 2);
    expect(death).toBeGreaterThan(0);
    expect(ev.slice(0, death).filter((e) => e.t === 'hit' && e.src === 1)).toHaveLength(4);
    expect(shots.length).toBeGreaterThanOrEqual(4);
  });
});

describe('S2 unit: lane mobs', () => {
  it('attack a hero standing in their path, but go for enemy mobs first', () => {
    // A hero alone in the lane: the enemy column turns on it.
    const alone = arena([{ kind: 'warden', team: 0, x: -10, z: 0, owner: 0, orders: [{ t: 'hold' }] }, ...enemyColumn(3, -2)], []);
    const ev = run(alone, 4);
    expect(ev.some((e) => e.t === 'attack' && e.dst === 1)).toBe(true);
    // The same, with a friendly mob beside the hero: they take the mob first.
    const both = arena([{ kind: 'warden', team: 0, x: -10, z: 0, owner: 0, orders: [{ t: 'hold' }] }, { kind: 'footman', team: 0, x: -10, z: 0.8, orders: [{ t: 'hold' }] }, ...enemyColumn(3, -2)], []);
    // Once both are in reach, the leading enemy mob is on the friendly mob, not the hero.
    // (Reach is judged at the start of a tick, so look one tick after it comes in reach.)
    let pick: number | undefined, inReach = 0;
    for (let i = 0; i < 4 * TICK_RATE && pick === undefined; i++) {
      both.step();
      const lead = S(both).units.find((u) => u.team === 1)!, mob = S(both).units.find((u) => u.id === 2)!;
      const o = lead.orders[0];
      if (edgeDist(lead, mob) <= unitDef('footman').acquireRange) inReach++;
      if (o?.t === 'attack' && inReach >= 2) pick = o.target;
    }
    expect(pick).toBe(2);
  });
});

describe('S2 unit: structures fall in order', () => {
  const m = twoLaneMap(3);
  const fresh = () => createSim({ seed: 3, map: m, players: [] });
  const byTier = (sim: Sim, team: number, lane: number, tier: number) => S(sim).units.find((u) => u.kind === 'tower' && u.team === team && u.lane === lane && u.tier === tier)!;
  const core = (sim: Sim, team: number) => S(sim).units.find((u) => u.kind === 'core' && u.team === team)!;

  it('has two lanes of three towers a side, about 76 units long, and a core behind them', () => {
    expect(m.lanes).toHaveLength(2);
    for (const l of [0, 1]) expect(polyLength(lanePts(m, l))).toBeGreaterThan(70);
    for (const team of [0, 1]) for (const lane of [0, 1]) expect(m.structures.filter((s) => s.kind === 'tower' && s.team === team && s.lane === lane).map((s) => s.tier).sort()).toEqual([1, 2, 3]);
  });

  it('keeps the lanes far apart: switching lanes through the jungle costs a hero at least 10 s', () => {
    // Choosing a lane (or the jungle) should be a commitment, not a free hop.
    for (const seed of [1, 2, 3, 4, 5]) {
      const map = twoLaneMap(seed), g = buildNavGrid(map), [a, b] = [lanePts(map, 0), lanePts(map, 1)];
      for (const t of [0.3, 0.4, 0.5, 0.6, 0.7]) {
        const p = polyAt(a, t), q = polyAt(b, 1 - t), path = findPath(g, p.x, p.z, q.x, q.z);
        let d = 0, x = p.x, z = p.z;
        for (let i = 0; i < path.length; i += 2) {
          d += Math.hypot(path[i]! - x, path[i + 1]! - z);
          x = path[i]!;
          z = path[i + 1]!;
        }
        expect(d / unitDef('warden').speed).toBeGreaterThan(10);
      }
    }
  });

  it("puts the healing pool behind the core: from inside it no hero can reach a mob hitting the core, so attackers must dive to fight there", () => {
    const heroes = ['warden', 'stormcaller', 'ranger', 'gravecaller', 'vanguard', 'bastion', 'skirmisher'];
    const reach = Math.max(...heroes.map((k) => unitDef(k).attack!.range + unitDef(k).radius + unitDef('footman').radius));
    for (const seed of [1, 2, 3]) {
      const m = twoLaneMap(seed), home = m.spawns[0]!, core = m.structures.find((st) => st.kind === 'core' && st.team === 0)!;
      // Where mobs stand to hit the core: in reach of its edge, on the lanes' last stretch.
      const ring = unitDef('core').radius + unitDef('footman').attack!.range + unitDef('footman').radius;
      for (let l = 0; l < m.lanes.length; l++) {
        const pts = lanePts(m, l), from = l === 0 ? pts : [...pts].reverse();
        const at = from.find((p) => Math.hypot(p[0] - core.x, p[1] - core.z) >= ring)!;
        const gap = Math.hypot(at[0] - home.x, at[1] - home.z) - RULES.fountainRadius;
        expect(gap).toBeGreaterThan(reach);
      }
      // ...and its front edge stays behind the core's back.
      expect(home.x + RULES.fountainRadius).toBeLessThan(core.x - unitDef('core').radius);
    }
  });

  it('only the outer tower can be hurt, then the next, then the last; T2 and T3 have more health', () => {
    const sim = fresh();
    let inv = computeInvulnerable(S(sim));
    expect(inv.has(byTier(sim, 1, 0, 1).id)).toBe(false);
    expect(inv.has(byTier(sim, 1, 0, 2).id)).toBe(true);
    expect(inv.has(byTier(sim, 1, 0, 3).id)).toBe(true);
    byTier(sim, 1, 0, 1).dead = true;
    inv = computeInvulnerable(S(sim));
    expect(inv.has(byTier(sim, 1, 0, 2).id)).toBe(false);
    expect(inv.has(byTier(sim, 1, 0, 3).id)).toBe(true);
    expect(byTier(sim, 1, 0, 2).hp).toBe(tower.hpByTier![1]);
    expect(byTier(sim, 1, 0, 3).hp).toBe(tower.hpByTier![2]);
  });

  it('the core cannot be hurt while every lane has a tower; once one lane is clear, it can', () => {
    const sim = fresh();
    // Two towers down in each lane: still a tower in both, so still safe.
    for (const lane of [0, 1]) for (const tier of [1, 2]) byTier(sim, 1, lane, tier).dead = true;
    expect(computeInvulnerable(S(sim)).has(core(sim, 1).id)).toBe(true);
    byTier(sim, 1, 1, 3).dead = true;
    expect(computeInvulnerable(S(sim)).has(core(sim, 1).id)).toBe(false);
    // The other side's core is untouched by any of that.
    expect(computeInvulnerable(S(sim)).has(core(sim, 0).id)).toBe(true);
  });
});

describe('S2 integration: waves and towers', () => {
  it('an unopposed wave walks its lane and reaches the enemy outer tower in the expected time', () => {
    const m = twoLaneMap(5);
    // Only team 0's waves matter; team 1's are taken away as they appear.
    const sim = createSim({ seed: 5, map: m, players: [] });
    const lane = lanePts(m, 0), len = polyLength(lane);
    const t1 = m.structures.find((s) => s.kind === 'tower' && s.team === 1 && s.lane === 0 && s.tier === 1)!;
    // Walking distance: spawn to the lane, then along it to beside the tower (it stands 2.2 off the lane).
    let along = 0, best = Infinity;
    for (let k = 0; k <= 400; k++) {
      const p = polyAt(lane, k / 400), d = Math.hypot(p.x - t1.x, p.z - t1.z);
      if (d < best) {
        best = d;
        along = (k / 400) * len;
      }
    }
    // In reach of the tower: within its range of its edge, so about this far short of beside it.
    const reach = tower.attack!.range + tower.radius + unitDef('footman').radius;
    const expected = RULES.firstWave + (along - Math.sqrt(reach * reach - 2.2 * 2.2)) / unitDef('footman').speed;
    let reached = -1;
    for (let i = 0; i < 90 * TICK_RATE && reached < 0; i++) {
      sim.step();
      for (const u of S(sim).units) if (u.kind === 'footman' && (u.team === 1 || u.orders.some((o) => o.t === 'lane' && o.lane === 1))) u.dead = true;
      if (S(sim).units.some((u) => u.team === 0 && u.kind === 'footman' && u.orders.some((o) => o.t === 'lane' && o.lane === 0) && Math.hypot(u.x - t1.x, u.z - t1.z) <= reach)) reached = sim.state.tick / TICK_RATE;
    }
    expect(reached).toBeGreaterThan(expected * 0.9);
    expect(reached).toBeLessThan(expected * 1.2);
  });

  it("a five-mob wave against a fresh outer tower dies there, leaving it at about 58% (spec 11.1's simulation)", () => {
    const sim = lateArena(column(5));
    const t = S(sim).units.find((u) => u.kind === 'tower')!;
    run(sim, 30);
    expect(S(sim).units.filter((u) => u.kind === 'footman')).toHaveLength(0);
    const left = t.hp / tower.hpByTier![0]!;
    expect(left).toBeGreaterThan(0.5);
    expect(left).toBeLessThan(0.66);
  });

  it('an under-strength wave (two mobs) barely scratches it; waves every 25 s take it down in about three', () => {
    const weak = lateArena(column(2));
    run(weak, 20);
    expect(S(weak).units.find((u) => u.kind === 'tower')!.hp / tower.hpByTier![0]!).toBeGreaterThan(0.85);

    const sim = lateArena(column(5));
    const t = S(sim).units.find((u) => u.kind === 'tower')!;
    let waves = 1, fell = -1;
    for (let i = 1; i <= 8 * 25 * TICK_RATE && fell < 0; i++) {
      sim.step();
      if (i % (25 * TICK_RATE) === 0) {
        for (const u of column(5)) spawnUnit(S(sim), u, []);
        waves++;
      }
      if (t.dead) fell = i / TICK_RATE;
    }
    // Spec: about 53 s, after three waves.
    expect(fell).toBeGreaterThan(40);
    expect(fell).toBeLessThan(80);
    expect(waves).toBeLessThanOrEqual(4);
  });

  it('a fighter diving a tower alone dies long before it falls', () => {
    for (const hero of ['warden', 'ranger']) {
      const sim = arena([{ kind: hero, team: 0, x: -10, z: 0, owner: 0 }]);
      const t = S(sim).units.find((u) => u.kind === 'tower')!, h = S(sim).units.find((u) => u.kind === hero)!;
      sim.step([{ player: 0, cmd: { t: 'attack', unit: h.id, target: t.id } }]);
      run(sim, 30);
      expect(h.dead).toBe(true);
      expect(t.dead).toBe(false);
      expect(t.hp / tower.hpByTier![0]!).toBeGreaterThan(0.7);
    }
  });

  it('a fighter with waves to soak the shots takes the tower down and lives', () => {
    const sim = arena([...column(5), { kind: 'ranger', team: 0, x: -14, z: 0, owner: 0 }]);
    const t = S(sim).units.find((u) => u.kind === 'tower')!, h = S(sim).units.find((u) => u.kind === 'ranger')!;
    sim.step([{ player: 0, cmd: { t: 'attack', unit: h.id, target: t.id } }]);
    let shotHero = 0;
    for (let i = 1; i <= 60 * TICK_RATE && !t.dead; i++) {
      // The fighter keeps behind its wave: it attacks the tower only while mobs are in front.
      const front = S(sim).units.some((u) => u.kind === 'footman' && u.team === 0 && Math.hypot(u.x - t.x, u.z - t.z) < Math.hypot(h.x - t.x, h.z - t.z));
      const ev = sim.step(front ? [] : [{ player: 0, cmd: { t: 'move', unit: h.id, x: t.x - 9, z: 0 } }]).events;
      shotHero += ev.filter((e) => e.t === 'hit' && e.src === t.id && e.dst === h.id).length;
      if (i % (25 * TICK_RATE) === 0) {
        for (const u of column(5)) spawnUnit(S(sim), u, []);
        sim.step([{ player: 0, cmd: { t: 'attack', unit: h.id, target: t.id } }]);
      }
      if (!front && S(sim).units.some((u) => u.kind === 'footman' && u.team === 0)) sim.step([{ player: 0, cmd: { t: 'attack', unit: h.id, target: t.id } }]);
    }
    expect(t.dead).toBe(true);
    expect(h.dead).toBe(false);
    expect(shotHero).toBeLessThan(3);
  });
});

describe('S2 playtest: whole matches, no players', () => {
  it('waves alone grind to a stalemate or a slow push, not a runaway', () => {
    for (const seed of [1, 2, 3]) {
      const sim = createSim({ seed, map: twoLaneMap(seed), players: [] });
      run(sim, 3 * 60);
      const towers = (team: number) => S(sim).units.filter((u) => u.kind === 'tower' && u.team === team).length;
      expect(towers(0) + towers(1)).toBeGreaterThanOrEqual(10); // nothing much falls early
      run(sim, 7 * 60);
      expect(sim.state.winner).toBeNull();
      expect(Math.min(towers(0), towers(1))).toBeGreaterThanOrEqual(2);
    }
  }, 120_000);

  it('a wave and one escorting fighter push a lane all the way, and every client hears of the win', () => {
    const m = twoLaneMap(4);
    // Player 1 is connected (to hear the result) but fields no hero: the lane is undefended but for its towers.
    const room = new Room({ seed: 4, map: m, players: [{ id: 0, team: 0, hero: 'ranger', level: 12 }, { id: 1, team: 1 }] });
    const got: ServerMsg[][] = [[], []];
    const conn0 = { send: (msg: ServerMsg) => got[0]!.push(msg) };
    room.join(conn0);
    room.join({ send: (msg) => got[1]!.push(msg) });
    const sim = room.sim;
    // Team 1's waves are taken away as they appear; so are team 0's in the other lane. The only way in
    // is the escorted lane.
    const hero = () => S(sim).units.find((u) => u.id === sim.state.players[0]!.hero);
    let won = false;
    for (let i = 0; i < 15 * 60 * TICK_RATE && !won; i++) {
      for (const u of S(sim).units) if (u.kind === 'footman' && (u.team === 1 || u.orders.some((o) => o.t === 'lane' && o.lane === 1))) u.dead = true;
      const h = hero();
      // Every half second, the escort: fight the next enemy structure while mobs stand in front of it;
      // with none in front, step back out of its reach and wait for the next wave.
      if (h && i % (TICK_RATE / 2) === 0) {
        const inv = computeInvulnerable(S(sim));
        const next = S(sim).units
          .filter((u) => u.team === 1 && (u.kind === 'core' || (u.kind === 'tower' && u.lane === 0)) && !inv.has(u.id))
          .reduce<Unit | undefined>((a, u) => (!a || Math.hypot(u.x - h.x, u.z - h.z) < Math.hypot(a.x - h.x, a.z - h.z) ? u : a), undefined);
        if (next) {
          const dh = Math.hypot(h.x - next.x, h.z - next.z);
          const front = S(sim).units.filter((u) => u.team === 0 && u.kind === 'footman' && Math.hypot(u.x - next.x, u.z - next.z) < Math.min(dh, 4));
          const home = m.spawns[0]!, hl = Math.hypot(home.x - next.x, home.z - next.z);
          const back = { x: next.x + ((home.x - next.x) / hl) * 9.5, z: next.z + ((home.z - next.z) / hl) * 9.5 };
          const cmd = front.length >= 2 ? { t: 'attack' as const, unit: h.id, target: next.id } : { t: 'move' as const, unit: h.id, ...back };
          room.receive(conn0, { t: 'cmd', seq: i, cmd });
        }
      }
      room.tick();
      won = sim.state.winner !== null;
    }
    expect(sim.state.winner).toBe(0);
    for (const msgs of got) expect(msgs.some((msg) => msg.t === 'tick' && msg.events.some((e) => e.t === 'victory' && e.team === 0))).toBe(true);
    // Every one of the lane's towers fell on the way.
    expect(S(sim).units.some((u) => u.kind === 'tower' && u.team === 1 && u.lane === 0)).toBe(false);
    expect(S(sim).units.filter((u) => u.kind === 'tower' && u.team === 1 && u.lane === 1)).toHaveLength(3);
  }, 120_000);
});

import { describe, expect, it } from 'vitest';
import { armorMultiplier, unitDef } from '../shared/data/units';
import { isBlocked } from '../shared/map/grid';
import { arenaMap } from '../shared/map/spec';
import { TICK } from '../shared/protocol';
import { createSim, type SimConfig, type UnitSpawn } from './index';
import { runSim, type LoggedEvent, type ScriptedCommand } from './harness';
import type { State } from './state';
import { buildWorld } from './world';

const map = arenaMap();
const grid = buildWorld(map).grid;
const cfg = (...units: UnitSpawn[]): SimConfig => ({ seed: 1, map, units });
const of = <T extends LoggedEvent['t']>(events: LoggedEvent[], t: T) => events.filter((e): e is Extract<LoggedEvent, { t: T }> => e.t === t);

describe('melee', () => {
  it('two footmen within reach fight until one dies', () => {
    const r = runSim(cfg({ kind: 'footman', team: 0, x: -0.5, z: -15, facing: Math.PI / 2 }, { kind: 'footman', team: 1, x: 0.5, z: -15, facing: -Math.PI / 2 }), [], 900);
    const deaths = of(r.events, 'death');
    expect(deaths).toHaveLength(1);
    expect(r.sim.state.units).toHaveLength(1);
    expect(deaths[0]!.killer).toBe(r.sim.state.units[0]!.id);
  });

  it('lands the first blow when the windup ends, reduced by armor', () => {
    const r = runSim(cfg({ kind: 'footman', team: 0, x: -0.5, z: -15, facing: Math.PI / 2 }, { kind: 'footman', team: 1, x: 0.5, z: -15, facing: -Math.PI / 2 }), [], 60);
    const first = of(r.events, 'hit')[0]!;
    const windupTicks = Math.round(unitDef('footman').attack!.windup / TICK);
    expect(first.tick).toBe(windupTicks - 1); // the swing starts on tick 0
    const f = unitDef('footman');
    expect(first.amount).toBeCloseTo(f.attack!.damage * armorMultiplier(f.armor));
  });

  it('paths around the wall to reach a target on the other side, then kills it', () => {
    let wallHits = 0, maxZ = 0;
    const r = runSim(
      cfg({ kind: 'warden', team: 0, x: -4, z: 0, owner: 0 }, { kind: 'footman', team: 1, x: 4, z: 0 }),
      [{ tick: 0, cmd: { t: 'attack', unit: 1, target: 2 } }],
      1200,
      (sim) => {
        for (const u of sim.state.units) {
          if (isBlocked(grid, u.x, u.z)) wallHits++;
          maxZ = Math.max(maxZ, Math.abs(u.z));
        }
      },
    );
    expect(wallHits).toBe(0);
    expect(maxZ).toBeGreaterThan(12); // went round the end of the wall
    expect(of(r.events, 'death').map((d) => d.id)).toEqual([2]);
  });
});

describe('ranged', () => {
  it('fires projectiles that land after a flight', () => {
    const r = runSim(cfg({ kind: 'archer', team: 0, x: -2, z: -15, facing: Math.PI / 2 }, { kind: 'warden', team: 1, x: 2.5, z: -15, owner: null }), [], 120);
    const launch = of(r.events, 'launch')[0]!;
    const hit = of(r.events, 'hit').find((h) => h.src === 1)!;
    expect(launch).toBeDefined();
    expect(hit.tick).toBeGreaterThan(launch.tick);
  });

  it('a projectile in flight is not lost when its archer dies', () => {
    const sim = createSim(cfg({ kind: 'archer', team: 0, x: -3, z: -15, facing: Math.PI / 2 }, { kind: 'footman', team: 1, x: 3, z: -15 }));
    let launched = false;
    for (let i = 0; i < 60 && !launched; i++) launched = sim.step().events.some((e) => e.t === 'launch');
    expect(launched).toBe(true);
    (sim.state.units[0] as { dead: boolean }).dead = true; // the archer drops dead the instant it fires
    const events = Array.from({ length: 30 }, () => sim.step().events).flat();
    expect(events.some((e) => e.t === 'hit' && e.src === 1)).toBe(true);
  });
});

describe('orders', () => {
  const duel = cfg({ kind: 'warden', team: 0, x: -0.6, z: -15, owner: 0, facing: Math.PI / 2 }, { kind: 'footman', team: 1, x: 0.6, z: -15 });

  it('moving away during the windup cancels the blow', () => {
    // Attack, then move away two ticks into a 0.3 s windup.
    const script: ScriptedCommand[] = [
      { tick: 0, cmd: { t: 'attack', unit: 1, target: 2 } },
      { tick: 3, cmd: { t: 'move', unit: 1, x: -10, z: -15 } },
    ];
    const r = runSim(duel, script, 9);
    expect(of(r.events, 'attack').some((e) => e.src === 1)).toBe(true);
    expect(of(r.events, 'hit').some((e) => e.src === 1)).toBe(false);
  });

  it('attack-move fights what it meets, then carries on to the destination', () => {
    const r = runSim(
      cfg({ kind: 'warden', team: 0, x: -10, z: -15, owner: 0 }, { kind: 'footman', team: 1, x: -2, z: -15 }),
      [{ tick: 0, cmd: { t: 'attackMove', unit: 1, x: 10, z: -15 } }],
      1500,
    );
    expect(of(r.events, 'death').map((d) => d.id)).toEqual([2]);
    const hero = r.sim.state.units[0]!;
    expect(Math.hypot(hero.x - 10, hero.z + 15)).toBeLessThan(0.2);
  });

  it('a plain move walks past enemies without fighting back', () => {
    // 20 units at 3.2/s takes about 188 ticks. Once there and idle, it is
    // allowed to fight back, so only look at the walk itself.
    const r = runSim(
      // A player's archer (lane mobs leave heroes alone unless provoked).
      cfg({ kind: 'warden', team: 0, x: -10, z: -15, owner: 0 }, { kind: 'archer', team: 1, x: 0, z: -13, owner: 1 }),
      [{ tick: 0, cmd: { t: 'move', unit: 1, x: 10, z: -15 } }],
      180,
    );
    expect(of(r.events, 'hit').some((e) => e.dst === 1)).toBe(true); // it was shot at on the way
    expect(of(r.events, 'attack').some((e) => e.src === 1)).toBe(false);
  });

  it('hold position stands still and only hits what comes within reach', () => {
    const r = runSim(
      cfg({ kind: 'warden', team: 0, x: -2, z: -15, owner: 0 }, { kind: 'footman', team: 1, x: 2, z: -15, owner: 1 }),
      [{ tick: 0, cmd: { t: 'hold', unit: 1 } }],
      300,
    );
    const hero = r.sim.state.units.find((u) => u.id === 1)!;
    expect(hero.x).toBeCloseTo(-2, 0);
    expect(of(r.events, 'hit').some((e) => e.src === 1)).toBe(true); // the footman walked up and got hit
  });

  it('runs shift-queued orders in sequence', () => {
    let visitedFirst = false;
    const r = runSim(
      cfg({ kind: 'warden', team: 0, x: -10, z: -15, owner: 0 }),
      [
        { tick: 0, cmd: { t: 'move', unit: 1, x: -10, z: -10 } },
        { tick: 0, cmd: { t: 'move', unit: 1, x: -5, z: -10, queue: true } },
      ],
      150,
      (s) => {
        const u = s.state.units[0]!;
        if (Math.hypot(u.x + 10, u.z + 10) < 0.06) visitedFirst = true;
      },
    );
    const u = r.sim.state.units[0]!;
    expect(visitedFirst).toBe(true);
    expect(Math.hypot(u.x + 5, u.z + 10)).toBeLessThan(0.06);
    expect(u.orders).toEqual([]);
  });

  it('rejects commands for units you do not own, and attacks on allies', () => {
    const sim = createSim(cfg({ kind: 'warden', team: 0, x: 0, z: -15, owner: 0 }, { kind: 'footman', team: 0, x: 2, z: -15 }, { kind: 'footman', team: 1, x: 0, z: 15 }));
    const { events } = sim.step([
      { player: 0, cmd: { t: 'move', unit: 2, x: 0, z: 0 } },
      { player: 1, cmd: { t: 'move', unit: 1, x: 0, z: 0 } },
      { player: 0, cmd: { t: 'attack', unit: 1, target: 2 } },
      { player: 0, cmd: { t: 'move', unit: 1, x: Number.NaN, z: 0 } },
    ]);
    expect(events.filter((e) => e.t === 'rejected').map((e) => (e as { reason: string }).reason)).toEqual([
      'unit 2 is not yours',
      'unit 1 is not yours',
      'cannot attack an ally',
      'bad position',
    ]);
  });
});

describe('crowds', () => {
  it('units spawned on top of each other spread out and stay out of walls', () => {
    const units: UnitSpawn[] = Array.from({ length: 8 }, () => ({ kind: 'footman', team: 0, x: -1.3, z: 0 }));
    const r = runSim(cfg(...units), [], 90);
    const us = r.sim.state.units, rad = unitDef('footman').radius;
    for (const u of us) expect(isBlocked(grid, u.x, u.z)).toBe(false);
    for (let i = 0; i < us.length; i++)
      for (let j = i + 1; j < us.length; j++) expect(Math.hypot(us[i]!.x - us[j]!.x, us[i]!.z - us[j]!.z)).toBeGreaterThan(rad * 2 * 0.85);
  });
});

describe('the match summary tallies', () => {
  it('count damage to enemy heroes and structures for the attacker\'s player', () => {
    const sim = createSim({
      seed: 1, map, players: [{ id: 0, team: 0, hero: 'warden' }, { id: 1, team: 1, hero: 'warden' }],
      units: [{ kind: 'tower', team: 1, x: -15, z: -14 }],
    });
    const me = sim.state.players[0]!, foe = sim.state.players[1]!;
    const st = sim.state as State;
    const mine = st.units.find((u) => u.id === me.hero)!, theirs = st.units.find((u) => u.id === foe.hero)!;
    mine.x = 5; mine.z = 0;
    theirs.x = 5.9; theirs.z = 0;
    for (let i = 0; i < 60; i++) sim.step([{ player: 0, cmd: { t: 'attack', unit: mine.id, target: theirs.id } }]);
    expect(me.heroDamage).toBeGreaterThan(0);
    expect(foe.heroDamage).toBeGreaterThan(0); // it hits back
    expect(me.buildingDamage).toBe(0);
    const tower = st.units.find((u) => u.kind === 'tower')!;
    mine.x = tower.x + 1.7; mine.z = tower.z;
    for (let i = 0; i < 60; i++) sim.step([{ player: 0, cmd: { t: 'attack', unit: mine.id, target: tower.id } }]);
    expect(me.buildingDamage).toBeGreaterThan(0);
  });
});

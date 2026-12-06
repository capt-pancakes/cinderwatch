import { describe, expect, it } from 'vitest';
import { BOT_LEVELS, type BotLevel } from '../shared/data/bots';
import { RULES } from '../shared/data/rules';
import { unitDef } from '../shared/data/units';
import { laneMap } from '../shared/map/lane';
import { mobaMap } from '../shared/map/moba';
import type { MapSpec } from '../shared/map/spec';
import { TICK_RATE, type SimEvent } from '../shared/protocol';
import { createSim, type Sim, type SimConfig } from './index';
import type { State, Unit } from './state';
import { attackDamage, maxHp } from './stats';
import { spawnUnit } from './units';
import { nextWaveTick } from './waves';

const S = (sim: Sim) => sim.state as State;
const hero = (sim: Sim, player = 0): Unit | undefined => {
  const id = sim.state.players.find((p) => p.id === player)?.hero;
  return S(sim).units.find((u) => u.id === id);
};
function run(sim: Sim, seconds: number, until?: () => boolean): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < seconds * TICK_RATE && sim.state.winner === null; i++) {
    out.push(...sim.step().events);
    if (until?.()) break;
  }
  return out;
}
/** A bare field: no lanes, no trees, no structures, with the spawns given. */
const field = (a: number, b: number): MapSpec => ({ name: 'field', seed: 0, w: 60, h: 60, cell: 0.5, obstacles: [], blockers: [], lanes: [], structures: [], spawns: [{ x: a, z: 0 }, { x: b, z: 0 }] });
/** A one-lane match: player 0 on team 0, player 1 on team 1; null leaves a side without a hero. */
function match(seed: number, a: [string, BotLevel | undefined] | null, b: [string, BotLevel | undefined] | null): SimConfig {
  return {
    seed, map: laneMap(seed),
    players: [
      { id: 0, team: 0, ...(a ? { hero: a[0], bot: a[1] } : {}) },
      { id: 1, team: 1, ...(b ? { hero: b[0], bot: b[1] } : {}) },
    ],
  };
}

describe('bots', () => {
  it('spend their skill points, on the ultimate whenever they can', () => {
    const sim = createSim({ seed: 1, map: field(-25, 25), players: [{ id: 0, team: 0, hero: 'stormcaller', level: 6, bot: 'normal' }] });
    run(sim, 1);
    const p = sim.state.players[0]!;
    expect(p.points).toBe(0);
    expect(p.abilities.map((a) => a.level)).toEqual([2, 2, 1, 1]);
  });

  it('go home to heal when hurt, and come back once healed', () => {
    const sim = createSim(match(2, ['warden', 'normal'], null));
    run(sim, 20); // out into the lane
    const h = hero(sim)!, home = sim.state.map.spawns[0]!;
    const away = Math.hypot(h.x - home.x, h.z - home.z);
    expect(away).toBeGreaterThan(RULES.fountainRadius);
    h.hp = maxHp(h) * 0.2;
    run(sim, 60, () => Math.hypot(h.x - home.x, h.z - home.z) < 3);
    expect(Math.hypot(h.x - home.x, h.z - home.z)).toBeLessThan(3);
    run(sim, 30, () => Math.hypot(h.x - home.x, h.z - home.z) > RULES.fountainRadius + 2);
    expect(h.hp / maxHp(h)).toBeGreaterThanOrEqual(BOT_LEVELS.normal.returnHp);
    expect(Math.hypot(h.x - home.x, h.z - home.z)).toBeGreaterThan(RULES.fountainRadius + 2);
  });

  it('back out of an enemy tower’s reach when nothing else draws its fire', () => {
    const sim = createSim(match(3, ['stormcaller', 'hard'], null));
    const tower = S(sim).units.find((u) => u.kind === 'tower' && u.team === 1 && u.tier === 1)!;
    const h = hero(sim)!;
    // Before the first wave: drop the hero right next to the tower.
    h.x = tower.x - 2;
    h.z = tower.z + 2;
    const reach = unitDef('tower').attack!.range + unitDef('tower').radius + unitDef('stormcaller').radius;
    run(sim, 2.5);
    expect(Math.hypot(h.x - tower.x, h.z - tower.z)).toBeGreaterThan(reach);
  });

  it('last-hit creeps', () => {
    const sim = createSim(match(4, ['stormcaller', 'hard'], null));
    run(sim, 180);
    // Six waves of four; our own creeps and tower take their share.
    expect(sim.state.players[0]!.lastHits).toBeGreaterThanOrEqual(8);
  });

  it('use their abilities on an enemy hero in reach', () => {
    const sim = createSim({ seed: 5, map: field(-3, 3), players: [{ id: 0, team: 0, hero: 'stormcaller', level: 6, bot: 'hard' }, { id: 1, team: 1, hero: 'warden' }] });
    const victim = hero(sim, 1)!;
    const events = run(sim, 6);
    const casts = events.filter((e) => e.t === 'cast' && e.src === hero(sim)?.id);
    expect(casts.length).toBeGreaterThanOrEqual(2);
    expect(victim.dead || victim.hp < maxHp(victim) * 0.6).toBe(true);
  });

  it('only give commands a person could, and play the same way every time', () => {
    const cfg = match(6, ['warden', 'normal'], ['stormcaller', 'hard']);
    const a = createSim(cfg), b = createSim(cfg);
    const ea = run(a, 300);
    run(b, 300);
    expect(ea.filter((e) => e.t === 'rejected')).toEqual([]);
    expect(a.hash()).toBe(b.hash());
    // Both heroes got stuck in: levels, kills or deaths, last hits.
    for (const p of a.state.players) {
      expect(p.level).toBeGreaterThanOrEqual(3);
      expect(p.lastHits).toBeGreaterThan(3);
    }
  });

  it('push down an undefended lane and destroy the core', () => {
    const sim = createSim(match(7, ['warden', 'normal'], null));
    run(sim, 15 * 60);
    expect(sim.state.winner).toBe(0);
  });

  it('a hard bot beats an easy one', () => {
    const sim = createSim(match(9, ['stormcaller', 'easy'], ['stormcaller', 'hard']));
    run(sim, 30 * 60);
    expect(sim.state.winner).toBe(1);
  });
});

describe('waves over a match', () => {
  it('creeps deal reduced damage to structures', () => {
    const sim = createSim(match(9, null, null));
    run(sim, RULES.firstWave + 0.1);
    const f = S(sim).units.find((u) => u.kind === 'footman')!, tower = S(sim).units.find((u) => u.kind === 'tower' && u.team !== f.team)!;
    expect(attackDamage(f, tower)).toBeCloseTo(attackDamage(f) * RULES.creepVsStructure);
    expect(attackDamage(hero(createSim(match(9, ['warden', undefined], null)))!, tower)).toBe(unitDef('warden').attack!.damage);
  });

  it('grow stronger with time, and turn into mega waves against a side with no towers left', () => {
    const sim = createSim(match(10, null, null));
    const later = nextWaveTick(RULES.waveGrowthEvery * TICK_RATE);
    S(sim).tick = later;
    S(sim).units = S(sim).units.filter((u) => !(u.kind === 'tower' && u.team === 1));
    sim.step();
    const fresh = (team: number) => S(sim).units.filter((u) => u.team === team && unitDef(u.kind).category === 'creep');
    expect(fresh(0).length).toBe(RULES.wave.length + 1);
    expect(fresh(1).length).toBe(RULES.wave.length);
    expect(fresh(1)[0]!.power).toBeCloseTo(1 + RULES.waveGrowth);
    expect(fresh(0)[0]!.power).toBeCloseTo((1 + RULES.waveGrowth) * RULES.megaPower);
    expect(fresh(0)[0]!.hp).toBeCloseTo(unitDef('footman').hp * fresh(0)[0]!.power);
  });
});

describe('3v3', () => {
  const H = ['warden', 'stormcaller', 'warden'];
  const three = (seed: number, humans = 0): SimConfig => ({
    seed, map: mobaMap(seed),
    players: [0, 1, 2, 3, 4, 5].map((id) => ({ id, team: (id < 3 ? 0 : 1) as 0 | 1, hero: H[id % 3]!, ...(id < humans ? {} : { bot: 'normal' as const }) })),
  });

  it('bots spread over the lanes, leaving mid to a person', () => {
    const lanes = (cfg: SimConfig) => createSim(cfg).state.bots.map((b) => `${b.player}:${b.lane}`);
    expect(lanes(three(1))).toEqual(['0:1', '1:0', '2:2', '3:1', '4:0', '5:2']);
    expect(lanes(three(1, 1))).toEqual(['1:0', '2:2', '3:1', '4:0', '5:2']);
  });

  it('six bots play out the opening without a refused order, each in its own lane', () => {
    const sim = createSim(three(3));
    const nearestLane = (x: number, z: number) => {
      const d = sim.state.map.lanes.map((l) => {
        let m = Infinity;
        for (let i = 0; i < l.pts.length; i += 2) m = Math.min(m, Math.hypot(l.pts[i]! - x, l.pts[i + 1]! - z));
        return m;
      });
      return d.indexOf(Math.min(...d));
    };
    let checked = 0;
    for (let s = 0; s < 150; s += 5) {
      expect(run(sim, 5).filter((e) => e.t === 'rejected')).toEqual([]);
      for (const b of sim.state.bots) {
        const p = sim.state.players.find((q) => q.id === b.player)!, h = S(sim).units.find((u) => u.id === p.hero);
        const home = sim.state.map.spawns[p.team]!;
        // Out in the field and not walking home to heal: in its own lane.
        if (!h || b.retreating || Math.hypot(h.x - home.x, h.z - home.z) < 16) continue;
        expect(nearestLane(h.x, h.z), `player ${b.player} at ${s + 5} s`).toBe(b.lane);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(60);
  });
});

describe('bot buyback', () => {
  it('buys back when its base is under attack and the wait is long, not otherwise', () => {
    const setup = (attack: boolean) => {
      const sim = createSim({ seed: 2, map: mobaMap(2), players: [{ id: 0, team: 0, hero: 'warden', bot: 'normal' }], units: [] });
      const st = S(sim), p = st.players[0]!;
      hero(sim)!.dead = true;
      sim.step();
      p.respawnAt = st.tick + 40 * TICK_RATE;
      p.gold = 2000;
      if (attack) {
        const core = st.units.find((u) => u.kind === 'core' && u.team === 0)!;
        for (let i = 0; i < 4; i++) spawnUnit(st, { kind: 'footman', team: 1, x: core.x + 5 + i, z: core.z - 5, orders: [{ t: 'hold' }] }, []);
      }
      const events = run(sim, 2);
      return { p, events };
    };
    const calm = setup(false);
    expect(calm.events.some((e) => e.t === 'buyback')).toBe(false);
    const pressed = setup(true);
    expect(pressed.events.some((e) => e.t === 'buyback')).toBe(true);
    expect(pressed.p.hero).not.toBeNull();
  });
});

// Milestone S3 (spec Milestone 3): the Commander's economy and waves.

import { describe, expect, it } from 'vitest';
import { RULES } from '../shared/data/rules';
import { unitDef } from '../shared/data/units';
import { twoLaneMap } from '../shared/map/twolane';
import { TICK_RATE, type Command, type PlayerState, type SimEvent, type Team } from '../shared/protocol';
import { createSim, type Sim } from './index';
import type { State, Unit } from './state';
import { maxHp, armor, attackDamage } from './stats';
import { dealDamage } from './units';
import { buildIndex } from './spatial';
import { computeVision } from './vision';
import { computeInvulnerable } from './units';
import type { Ctx } from './world';
import { buildWorld } from './world';
import { Room } from '../server/room';
import type { ServerMsg } from '../shared/net';

const C = RULES.commander;
const S = (sim: Sim) => sim.state as State;
const map = twoLaneMap(3);

/** Two Commanders (team 0: `a`, team 1: `b`), no Fighters, auto off unless asked. */
function duel(a = 'bastion', b = 'skirmisher', auto = false): Sim {
  const sim = createSim({ seed: 3, map, players: [{ id: 0, team: 0, hero: a }, { id: 1, team: 1, hero: b }] });
  for (const p of S(sim).players) p.command!.auto = auto;
  return sim;
}
const P = (sim: Sim, id = 0): PlayerState => S(sim).players[id]!;
const hero = (sim: Sim, id = 0): Unit => S(sim).units.find((u) => u.id === P(sim, id).hero)!;
const send = (sim: Sim, cmd: Command, player = 0): SimEvent[] => sim.step([{ player, cmd }]).events;
const run = (sim: Sim, seconds: number): SimEvent[] => {
  const out: SimEvent[] = [];
  for (let i = 0; i < Math.round(seconds * TICK_RATE); i++) out.push(...sim.step().events);
  return out;
};
const towers = (sim: Sim, team: number) => S(sim).units.filter((u) => !u.dead && u.kind === 'tower' && u.team === team);
const mobs = (sim: Sim, team: number) => S(sim).units.filter((u) => !u.dead && u.kind === 'footman' && u.team === team);
const ctxOf = (sim: Sim): Ctx => ({ state: S(sim), world: buildWorld(map), events: [], dt: 1 / TICK_RATE, moved: new Set(), index: buildIndex(S(sim).units), invulnerable: computeInvulnerable(S(sim)), vision: computeVision(S(sim)) });
const rejected = (ev: SimEvent[]) => ev.filter((e): e is Extract<SimEvent, { t: 'rejected' }> => e.t === 'rejected').map((e) => e.reason);

describe('S3 unit: income', () => {
  it('passive income: the base rate plus 2 a second per standing tower, every second', () => {
    const sim = duel();
    const g0 = P(sim).gold;
    expect(g0).toBe(C.startGold);
    run(sim, 10);
    sim.step(); // the 10th second's payment lands on tick 300
    expect(P(sim).gold).toBe(g0 + 10 * (C.income + C.perTower * 6));
  });

  it('losing a tower lowers the income from the next payment on', () => {
    const sim = duel();
    run(sim, 2);
    towers(sim, 0)[0]!.dead = true;
    sim.step(); // the dead are removed
    const g = P(sim).gold;
    for (let i = 0; i < TICK_RATE; i++) sim.step();
    expect(P(sim).gold).toBe(g + C.income + C.perTower * 5);
  });

  it('kills pay the killer side exactly: a mob 4, a Fighter 25, a Commander 40, a cleared camp 30', () => {
    const sim = createSim({ seed: 3, map, players: [{ id: 0, team: 0, hero: 'bastion' }, { id: 1, team: 1, hero: 'skirmisher' }, { id: 2, team: 1, hero: 'warden' }] });
    for (const p of S(sim).players) if (p.command) p.command.auto = false;
    const ctx = ctxOf(sim), me = hero(sim, 0), chest = () => P(sim, 0).gold;
    const kill = (u: Unit) => {
      u.hp = 0.5;
      dealDamage(ctx, me, u, 10, 'magic');
      expect(u.dead).toBe(true);
    };
    let g = chest();
    // A mob of theirs.
    const theirs = sendWaveNow(sim, 1);
    kill(theirs);
    expect(chest() - g).toBe(C.killGold.mob + unitDef('footman').bounty);
    g = chest();
    kill(hero(sim, 2));
    expect(chest() - g).toBe(C.killGold.fighter + unitDef('warden').bounty + 10);
    g = chest();
    kill(hero(sim, 1));
    expect(chest() - g).toBe(C.killGold.commander + unitDef('skirmisher').bounty + 10);
  });

  it('a cleared camp pays its killer side once, on the last monster', () => {
    const sim = duel();
    run(sim, RULES.firstCamps + 0.2);
    const ctx = ctxOf(sim), me = hero(sim, 0);
    const camp = S(sim).units.filter((u) => u.camp === 0 && !u.dead);
    expect(camp.length).toBeGreaterThan(1);
    const bounties = camp.reduce((s, u) => s + unitDef(u.kind).bounty, 0);
    const g = P(sim).gold;
    for (const u of camp) {
      u.hp = 0.5;
      dealDamage(ctx, me, u, 10, 'magic');
    }
    expect(P(sim).gold - g).toBe(bounties + C.killGold.camp);
  });
});

/** Put a wave of team `team` down lane 0 now, and return its first mob. */
function sendWaveNow(sim: Sim, team: Team): Unit {
  const p = S(sim).players.find((q) => q.team === team && q.command)!;
  p.gold = Math.max(p.gold, C.manualCost);
  send(sim, { t: 'wave', lane: 0 }, p.id);
  return mobs(sim, team)[0]!;
}

describe('S3 unit: spending', () => {
  it('auto-spawn buys a wave the moment the chest holds the price, and not a coin before', () => {
    const sim = duel();
    P(sim).command!.auto = true;
    P(sim).gold = C.autoCost - 1;
    const below = sim.step().events;
    expect(below.some((e) => e.t === 'wave')).toBe(false);
    expect(mobs(sim, 0)).toHaveLength(0);
    P(sim).gold = C.autoCost;
    const at = sim.step().events;
    expect(at).toContainEqual(expect.objectContaining({ t: 'wave', player: 0, kind: 'auto', cost: C.autoCost }));
    expect(P(sim).gold).toBe(0);
    expect(mobs(sim, 0)).toHaveLength(C.waveSize);
  });

  it("a Bastion's manual wave: five Reinforced mobs (+40% health, +20% damage), Fortified like all its mobs", () => {
    const sim = duel('bastion');
    P(sim).gold = C.manualCost;
    send(sim, { t: 'wave', lane: 1 });
    const ms = mobs(sim, 0);
    expect(ms).toHaveLength(C.waveSize);
    const base = unitDef('footman');
    for (const m of ms) {
      expect(maxHp(m)).toBeCloseTo(base.hp * 1.4);
      expect(attackDamage(m)).toBeCloseTo(base.attack!.damage * 1.2);
      expect(armor(m)).toBeCloseTo(base.armor + C.fortifiedArmor);
      expect(m.orders[0]).toMatchObject({ t: 'lane', lane: 1 });
    }
    expect(P(sim).gold).toBe(0);
    expect(rejected(send(sim, { t: 'wave', lane: 0 }))).toContain('not enough gold');
  });

  it("a Skirmisher's manual wave: seven plain mobs", () => {
    const sim = duel('skirmisher', 'bastion');
    P(sim).gold = C.manualCost;
    send(sim, { t: 'wave', lane: 0 });
    const ms = mobs(sim, 0);
    expect(ms).toHaveLength(C.skirmishWave);
    for (const m of ms) expect(maxHp(m)).toBe(unitDef('footman').hp);
  });

  it('spawning works on the edge of the base zone, and not a step beyond', () => {
    const sim = duel();
    const home = map.spawns[0]!, h = hero(sim);
    P(sim).gold = 10_000;
    const at = (r: number) => {
      h.x = home.x + r;
      h.z = home.z;
      h.orders = [{ t: 'hold' }];
    };
    at(C.baseRadius);
    expect(rejected(send(sim, { t: 'wave', lane: 0 }))).toEqual([]);
    at(C.baseRadius + 0.05);
    expect(rejected(send(sim, { t: 'wave', lane: 0 }))).toContain('go back to your base to send waves');
    // Auto-spawn holds off out there too, gold or no gold.
    P(sim).command!.auto = true;
    const before = mobs(sim, 0).length;
    at(C.baseRadius + 0.05);
    sim.step();
    expect(mobs(sim, 0)).toHaveLength(before);
  });

  it('only a Commander sends waves; a Fighter is refused', () => {
    const sim = createSim({ seed: 3, map, players: [{ id: 0, team: 0, hero: 'warden' }, { id: 1, team: 1, hero: 'bastion' }] });
    S(sim).players[0]!.gold = 10_000;
    expect(rejected(send(sim, { t: 'wave', lane: 0 }))).toContain('only Commanders send waves');
    expect(rejected(send(sim, { t: 'autoSpawn', on: true, lane: 0 }))).toContain('only Commanders send waves');
  });

  it('the beacon: a Skirmisher at level 3 or more, anywhere, on its cooldown, for gold, up to a cap', () => {
    const sim = duel('skirmisher', 'bastion');
    const p = P(sim), h = hero(sim);
    p.gold = 10_000;
    expect(rejected(send(sim, { t: 'beacon' }))).toContain(`the beacon comes at level ${C.beacon.level}`);
    p.level = 3;
    // Far from base, out in the jungle near lane 1.
    h.x = -6;
    h.z = 12;
    h.orders = [{ t: 'hold' }];
    const ev = send(sim, { t: 'beacon' });
    expect(ev).toContainEqual(expect.objectContaining({ t: 'wave', kind: 'beacon', lane: 1, cost: C.beacon.cost }));
    const called = mobs(sim, 0);
    expect(called).toHaveLength(C.beacon.mobs);
    for (const m of called) expect(Math.hypot(m.x - h.x, m.z - h.z)).toBeLessThan(2);
    expect(p.gold).toBe(10_000 - C.beacon.cost);
    // Straight away again: cooling down.
    expect(rejected(send(sim, { t: 'beacon' })).some((r) => r.startsWith('the beacon is ready in'))).toBe(true);
    p.command!.beaconAt = 0;
    send(sim, { t: 'beacon' });
    expect(mobs(sim, 0)).toHaveLength(2 * C.beacon.mobs);
    // At the cap (4 alive), the next is refused until some die.
    p.command!.beaconAt = 0;
    expect(rejected(send(sim, { t: 'beacon' }))).toContain('too many beacon mobs already');
    // A Bastion has no beacon.
    expect(rejected(send(sim, { t: 'beacon' }, 1))).toContain('only a Skirmisher has the beacon');
  });
});

describe('S3 tweaks: timed waves for everyone, cannons, the lane cooldown', () => {
  it('timed waves come for both sides even with Commanders; every third brings a cannon at its tail', () => {
    const sim = duel();
    const count = (kind: string) => S(sim).units.filter((u) => u.kind === kind && u.team === 0).length;
    run(sim, RULES.firstWave + 0.1);
    expect(count('footman')).toBe(RULES.wave.length * map.lanes.length);
    expect(count('cannon')).toBe(0);
    const spawned: string[][] = [];
    for (let w = 1; w < 6; w++) {
      const seen = new Set(S(sim).units.map((u) => u.id));
      run(sim, RULES.waveInterval);
      spawned.push(S(sim).units.filter((u) => !seen.has(u.id) && u.team === 0 && u.owner === null).map((u) => u.kind));
    }
    // Waves 2..6: the third and sixth (indices 1 and 4 here) carry one cannon a lane.
    spawned.forEach((kinds, i) => expect(kinds.filter((k) => k === 'cannon')).toHaveLength(i === 1 || i === 4 ? map.lanes.length : 0));
  });

  it('a lane takes one Commander wave every laneCooldown seconds; the other lane is free meanwhile', () => {
    const sim = duel();
    P(sim).gold = 100_000;
    const waves = (ev: SimEvent[]) => ev.filter((e) => e.t === 'wave').length;
    expect(waves(send(sim, { t: 'wave', lane: 0 }))).toBe(1);
    const ev = send(sim, { t: 'wave', lane: 0 });
    expect(waves(ev)).toBe(0);
    expect(rejected(ev).some((r) => r.startsWith('that lane takes another wave in'))).toBe(true);
    expect(waves(send(sim, { t: 'wave', lane: 1 }))).toBe(1);
    run(sim, C.laneCooldown - 0.2);
    expect(waves(send(sim, { t: 'wave', lane: 0 }))).toBe(0);
    run(sim, 0.3);
    expect(waves(send(sim, { t: 'wave', lane: 0 }))).toBe(1);
  });

  it('banked gold cannot become one swarm: on auto, a rich chest sends at most one wave a lane per cooldown', () => {
    const sim = duel('bastion', 'skirmisher', true);
    P(sim).gold = 100_000;
    const ev = run(sim, 3 * C.laneCooldown);
    const mine = ev.filter((e) => e.t === 'wave' && e.player === 0);
    expect(mine).toHaveLength(3 * map.lanes.length);
    expect(new Set(mine.map((e) => (e.t === 'wave' ? e.lane : -1)))).toEqual(new Set([0, 1]));
  });
});

describe('S3 integration', () => {
  it('five minutes, nobody acting: the chest is exactly the hand count (income, and its share of what the timed waves kill)', () => {
    const sim = duel();
    // The timed waves fight on their own; tally what their kills pay each side, from the death events.
    const share = [0, 0];
    for (let i = 0; i <= 300 * TICK_RATE; i++) {
      const before = new Map(S(sim).units.map((u) => [u.id, { kind: u.kind, team: u.team, owner: u.owner }]));
      for (const e of sim.step().events) {
        if (e.t !== 'death' || e.killer === undefined) continue;
        const dead = before.get(e.id)!, killer = before.get(e.killer);
        if (!killer || killer.team === dead.team || (killer.team !== 0 && killer.team !== 1)) continue;
        const cat = unitDef(dead.kind).category;
        if (cat === 'creep') share[killer.team]! += C.killGold.mob;
        else if (cat === 'hero') share[killer.team]! += unitDef(dead.kind).hero?.role === 'commander' ? C.killGold.commander : C.killGold.fighter;
        // A Commander's own last hits pay its bounty into the chest too.
        if (killer.owner !== null && P(sim, killer.owner).command) share[killer.team]! += e.bounty ?? 0;
      }
    }
    // (No tower falls in five idle minutes, so every one paid every second.)
    expect(towers(sim, 0)).toHaveLength(6);
    expect(towers(sim, 1)).toHaveLength(6);
    expect(share[0]).toBeGreaterThan(0);
    expect(P(sim).gold).toBe(C.startGold + 300 * (C.income + C.perTower * 6) + share[0]!);
    expect(P(sim, 1).gold).toBe(C.startGold + 300 * (C.income + C.perTower * 6) + share[1]!);
  });

  it('leave the base, try, return, try: only the in-base orders spawn, with nothing slipping through on the way', () => {
    const sim = duel();
    const home = map.spawns[0]!, h = hero(sim);
    P(sim).gold = 100_000;
    const accepted: number[] = [];
    // Walk straight out and back, ordering a wave every tick.
    send(sim, { t: 'move', unit: h.id, x: home.x + 12, z: home.z });
    let outFor = 0;
    for (let i = 0; i < 12 * TICK_RATE; i++) {
      const inside = Math.hypot(h.x - home.x, h.z - home.z) <= C.baseRadius;
      P(sim).command!.laneAt = []; // (the lane cooldown is tested on its own)
      const ev = sim.step([{ player: 0, cmd: { t: 'wave', lane: 0 } }]).events;
      const ok = ev.some((e) => e.t === 'wave');
      // An order is judged where the Commander stood when it arrived (before this tick's step).
      expect(ok).toBe(inside);
      if (ok) accepted.push(i);
      if (!inside) outFor++;
      if (outFor === 2 * TICK_RATE) send(sim, { t: 'move', unit: h.id, x: home.x, z: home.z });
    }
    expect(outFor).toBeGreaterThan(TICK_RATE);
    expect(mobs(sim, 0).length + S(sim).units.filter((u) => u.dead && u.kind === 'footman' && u.team === 0).length).toBeGreaterThan(0);
    expect(accepted.length).toBeGreaterThan(0);
  });

  it('beacon mobs walk to the nearest lane and fight like any wave', () => {
    const sim = duel('skirmisher', 'bastion');
    const p = P(sim), h = hero(sim);
    p.gold = 10_000;
    p.level = 3;
    h.x = 0;
    h.z = 12;
    h.orders = [{ t: 'hold' }];
    send(sim, { t: 'beacon' });
    const called = mobs(sim, 0);
    // An enemy wave down the same lane, toward them.
    P(sim, 1).gold = C.manualCost;
    send(sim, { t: 'wave', lane: 1 }, 1);
    const ev = run(sim, 40);
    const lane1 = map.lanes[1]!.pts;
    let near = Infinity;
    for (let k = 0; k < lane1.length; k += 2) near = Math.min(near, Math.hypot(lane1[k]! - called[0]!.x, lane1[k + 1]! - called[0]!.z));
    const fought = ev.some((e) => e.t === 'attack' && called.some((m) => m.id === e.src));
    expect(fought || called.some((m) => m.dead)).toBe(true);
    expect(called.every((m) => m.dead) || near < 3).toBe(true);
  });
});

describe('S3 playtest: bot Commanders', () => {
  it('one on auto, one banking for manual waves: both send waves at a steady pace, and no chest ever goes negative', () => {
    const sim = createSim({ seed: 5, map: twoLaneMap(5), players: [{ id: 0, team: 0, hero: 'bastion', bot: 'normal' }, { id: 1, team: 1, hero: 'skirmisher', bot: 'hard' }] });
    const waves: SimEvent[][] = [[], []];
    let lowest = Infinity;
    for (let i = 0; i < 3 * 60 * TICK_RATE; i++) {
      for (const e of sim.step().events) if (e.t === 'wave') waves[e.team]!.push(e);
      for (const p of sim.state.players) lowest = Math.min(lowest, p.gold);
    }
    expect(lowest).toBeGreaterThanOrEqual(0);
    const auto = waves[0]!.filter((e) => e.t === 'wave' && e.kind === 'auto'), manual = waves[1]!.filter((e) => e.t === 'wave' && e.kind === 'manual');
    // Auto: about one wave per 150 gold of income (8 + 12 a second): every 7.5 s or so.
    expect(auto.length).toBeGreaterThan(15);
    expect(auto.length).toBeLessThan(30);
    // Manual: one per 280 gold, about every 14 s.
    expect(manual.length).toBeGreaterThan(8);
    expect(manual.length).toBeLessThan(16);
    // The banker sends no auto waves (but the one that goes out before its first think: Commanders start on auto).
    expect(waves[1]!.filter((e) => e.t === 'wave' && e.kind === 'auto').length).toBeLessThanOrEqual(1);
  }, 60_000);

  it("over the network: a Fighter's seat can't send waves, a Commander's can", () => {
    const room = new Room({ seed: 3, map, players: [{ id: 0, team: 0, hero: 'bastion' }, { id: 1, team: 0, hero: 'warden' }, { id: 2, team: 1, hero: 'skirmisher', bot: 'easy' }] });
    const got: SimEvent[][] = [[], []];
    const conns = [0, 1].map((k) => ({ send: (m: ServerMsg) => m.t === 'tick' && got[k]!.push(...m.events) }));
    for (const c of conns) room.join(c);
    for (const p of room.sim.state.players) if (p.command && p.id === 0) p.command.auto = false;
    (room.sim.state as State).players[0]!.gold = 1000;
    room.receive(conns[1]!, { t: 'cmd', seq: 1, cmd: { t: 'wave', lane: 0 } });
    room.receive(conns[0]!, { t: 'cmd', seq: 1, cmd: { t: 'wave', lane: 0 } });
    room.tick();
    expect(got[1]!).toContainEqual({ t: 'rejected', player: 1, reason: 'only Commanders send waves' });
    expect(got[0]!.some((e) => e.t === 'wave' && e.player === 0)).toBe(true);
  });
});

describe('line-ups', () => {
  it('a side of three is a Commander and two different Fighters, and the two sides field different Commanders', async () => {
    const { sideOfThree, isCommander } = await import('../shared/data/roster');
    for (let seed = 0; seed < 8; seed++) {
      const [a, b] = [sideOfThree(seed, 0), sideOfThree(seed, 1)];
      for (const side of [a, b]) {
        expect(isCommander(side[0])).toBe(true);
        expect(isCommander(side[1]) || isCommander(side[2])).toBe(false);
        expect(side[1]).not.toBe(side[2]);
      }
      expect(a[0]).not.toBe(b[0]);
    }
  });
});

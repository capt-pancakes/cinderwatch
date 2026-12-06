// Milestone S4 (spec Milestone 4): buff camps and patrols.

import { describe, expect, it } from 'vitest';
import { RULES } from '../shared/data/rules';
import type { CampSpec } from '../shared/map/spec';
import { twoLaneMap } from '../shared/map/twolane';
import { TICK_RATE, type SimEvent } from '../shared/protocol';
import { createSim, type Sim } from './index';
import { buildIndex } from './spatial';
import type { State, Unit } from './state';
import { armor, attackDamage, moveSpeed } from './stats';
import { computeInvulnerable, dealDamage } from './units';
import { computeVision } from './vision';
import { buildWorld, type Ctx } from './world';

// With the patrols (off on the default map for now): their tests stay.
const map = twoLaneMap(3, { patrols: true });
const S = (sim: Sim) => sim.state as State;
const camps = map.camps!;
const idx = (f: (c: CampSpec) => boolean) => camps.findIndex(f);
const SMALL = idx((c) => c.size === 'small'), MEDIUM = idx((c) => c.size === 'medium'), PATROL = idx((c) => c.size === 'patrol');

/** Team 0: a Commander and a Warden; team 1 a Warden. */
function jungle(): Sim {
  return createSim({ seed: 3, map, players: [{ id: 0, team: 0, hero: 'bastion' }, { id: 1, team: 0, hero: 'warden', level: 6 }, { id: 2, team: 1, hero: 'warden', level: 6 }] });
}
const hero = (sim: Sim, id: number): Unit => S(sim).units.find((u) => u.id === S(sim).players[id]!.hero)!;
const members = (sim: Sim, camp: number) => S(sim).units.filter((u) => !u.dead && u.camp === camp);
const run = (sim: Sim, seconds: number): SimEvent[] => {
  const out: SimEvent[] = [];
  for (let i = 0; i < Math.round(seconds * TICK_RATE); i++) out.push(...sim.step().events);
  return out;
};
const ctxOf = (sim: Sim): Ctx => ({ state: S(sim), world: buildWorld(map), events: [], dt: 1 / TICK_RATE, moved: new Set(), index: buildIndex(S(sim).units), invulnerable: computeInvulnerable(S(sim)), vision: computeVision(S(sim)) });
/** `by` lands the killing blow on every monster of a camp, in turn; returns the events. */
function clear(sim: Sim, camp: number, by: Unit): SimEvent[] {
  const ctx = ctxOf(sim);
  for (const u of members(sim, camp)) {
    u.hp = 0.5;
    dealDamage(ctx, by, u, 10, 'magic');
  }
  return ctx.events;
}
const buffKeys = (u: Unit) => u.buffs.map((b) => b.key).filter((k) => k === 'might' || k === 'fleet' || k === 'ironhide');

describe('S4 map', () => {
  it('has two static camps a side (one nearer home), a patrol a side, each with a fixed buff', () => {
    for (const seed of [1, 2, 3]) {
      const cs = twoLaneMap(seed, { patrols: true }).camps!;
      expect(cs.filter((c) => c.size === 'small' || c.size === 'medium')).toHaveLength(4);
      expect(cs.filter((c) => c.size === 'patrol')).toHaveLength(2);
      for (const c of cs) if (c.size !== 'boss') expect(c.buff).toBeDefined();
      expect(cs.filter((c) => c.size === 'patrol').every((c) => (c.path?.length ?? 0) > 40)).toBe(true);
    }
  });
});

describe('S4 unit', () => {
  it('a cleared camp is empty until exactly its respawn time, then back (a patrol: its own, longer, time)', () => {
    for (const [camp, wait] of [[SMALL, RULES.campRespawn], [PATROL, RULES.patrolRespawn]] as const) {
      const sim = jungle();
      run(sim, RULES.firstCamps + 0.1);
      expect(members(sim, camp).length).toBeGreaterThan(0);
      clear(sim, camp, hero(sim, 1));
      const clearedAt = sim.state.tick;
      let back = -1;
      for (let i = 0; i < (wait + 2) * TICK_RATE && back < 0; i++) {
        sim.step();
        if (members(sim, camp).length) back = sim.state.tick;
      }
      expect(Math.abs(back - clearedAt - wait * TICK_RATE)).toBeLessThanOrEqual(1);
    }
  });

  it('a patrol walks its route when left alone', () => {
    const sim = jungle();
    run(sim, RULES.firstCamps + 0.1);
    const path = camps[PATROL]!.path!, pts: [number, number][] = [];
    for (let k = 0; k < path.length; k += 2) pts.push([path[k]!, path[k + 1]!]);
    const g = members(sim, PATROL)[0]!;
    const speed = moveSpeed(g);
    // Walked distance along the loop from its start, against where it is at each checkpoint.
    let along = 0, lastI = 0;
    for (const t of [4, 8, 12, 16]) {
      run(sim, 4);
      const near = pts.reduce((b, p, i) => (Math.hypot(p[0] - g.x, p[1] - g.z) < Math.hypot(pts[b]![0] - g.x, pts[b]![1] - g.z) ? i : b), 0);
      expect(Math.hypot(pts[near]![0] - g.x, pts[near]![1] - g.z)).toBeLessThan(1.5); // on the route
      for (let i = lastI; i !== near; i = (i + 1) % pts.length) along += Math.hypot(pts[(i + 1) % pts.length]![0] - pts[i]![0], pts[(i + 1) % pts.length]![1] - pts[i]![1]);
      lastI = near;
      // About as far round as its speed allows (some lost to turning and to its partner's elbows).
      expect(along).toBeGreaterThan(speed * t * 0.75);
      expect(along).toBeLessThan(speed * t * 1.1);
    }
  });

  it('the killer gets the camp buff: the right stat, for a minute, then it goes and the stat comes back', () => {
    const sim = jungle();
    run(sim, RULES.firstCamps + 0.1);
    const w = hero(sim, 1), dmg = attackDamage(w), spd = moveSpeed(w), arm = armor(w);
    clear(sim, MEDIUM, w); // Might
    expect(buffKeys(w)).toEqual(['might']);
    expect(attackDamage(w)).toBeCloseTo(dmg * (1 + RULES.campBuffs.might));
    clear(sim, SMALL, w); // Fleet replaces it
    expect(buffKeys(w)).toEqual(['fleet']);
    expect(attackDamage(w)).toBeCloseTo(dmg);
    expect(moveSpeed(w)).toBeCloseTo(spd * (1 + RULES.campBuffs.fleet));
    run(sim, RULES.campBuffs.duration - 1);
    expect(buffKeys(w)).toEqual(['fleet']);
    run(sim, 1.1);
    expect(buffKeys(w)).toEqual([]);
    expect(moveSpeed(w)).toBeCloseTo(spd);
    expect(armor(w)).toBeCloseTo(arm);
  });

  it("pays the killer side's Commander once per clear: 30 for a camp, 45 for a patrol", () => {
    const sim = jungle();
    run(sim, RULES.firstCamps + 0.1);
    const chest = () => S(sim).players[0]!.gold, enemyChest = () => S(sim).players[2]!.gold;
    let g = chest();
    const ev = clear(sim, SMALL, hero(sim, 1));
    expect(chest() - g).toBe(RULES.commander.killGold.camp);
    expect(ev.filter((e) => e.t === 'camp')).toHaveLength(1);
    g = chest();
    clear(sim, PATROL, hero(sim, 1));
    expect(chest() - g).toBe(RULES.commander.killGold.patrol);
    // (Team 1 has no Commander here; its Warden's own gold is untouched by the clears.)
    expect(enemyChest()).toBe(S(sim).players[2]!.gold);
  });
});

describe('S4 integration', () => {
  it('a Fighter clears a camp solo, and its blows really land harder for it', () => {
    const sim = jungle();
    run(sim, RULES.firstCamps + 0.1);
    const w = hero(sim, 1), c = camps[MEDIUM]!;
    w.x = c.x + 2;
    w.z = c.z;
    const before = attackDamage(w);
    // Fight the camp: one attack order at a time, until it is gone.
    let hits: number[] = [];
    for (let i = 0; i < 60 * TICK_RATE && members(sim, MEDIUM).length; i++) {
      const t = members(sim, MEDIUM)[0]!;
      const ev = sim.step(w.orders[0]?.t === 'attack' ? [] : [{ player: 1, cmd: { t: 'attack', unit: w.id, target: t.id } }]).events;
      hits = hits.concat(ev.filter((e) => e.t === 'hit' && e.src === w.id).map((e) => (e.t === 'hit' ? e.amount : 0)));
    }
    expect(members(sim, MEDIUM)).toHaveLength(0);
    expect(buffKeys(w)).toEqual(['might']);
    // Its next blow, on a fresh target, is 15% harder than before.
    expect(attackDamage(w)).toBeCloseTo(before * 1.15);
    const ctx = ctxOf(sim), dummy = members(sim, SMALL)[0]!, hp = dummy.hp;
    dealDamage(ctx, w, dummy, attackDamage(w), 'physical');
    expect(hp - dummy.hp).toBeGreaterThan(0);
  });

  it('two Fighters from either side race for a patrol: only the one who lands the last blow gets the buff', () => {
    const sim = jungle();
    run(sim, RULES.firstCamps + 0.1);
    const a = hero(sim, 1), b = hero(sim, 2), ctx = ctxOf(sim);
    const [g1, g2] = members(sim, PATROL);
    g1!.hp = 0.5;
    dealDamage(ctx, a, g1!, 10, 'magic'); // a takes the first
    g2!.hp = 0.5;
    dealDamage(ctx, b, g2!, 10, 'magic'); // b takes the last
    expect(buffKeys(b)).toEqual(['ironhide']);
    expect(buffKeys(a)).toEqual([]);
    expect(ctx.events.filter((e) => e.t === 'camp')).toEqual([expect.objectContaining({ t: 'camp', camp: PATROL, team: 1, player: 2, buff: 'ironhide' })]);
  });
});

describe('S4 playtest', () => {
  it('three camps in a row: each new buff replaces the last (and the clock restarts); the chest grows by 30 + 30 + 45', () => {
    const sim = jungle();
    run(sim, RULES.firstCamps + 0.1);
    const w = hero(sim, 1), chest = () => S(sim).players[0]!.gold;
    const left = () => w.buffs.find((b) => b.key === 'might' || b.key === 'fleet' || b.key === 'ironhide')!.until - sim.state.tick;
    // What each clear pays, measured right round it (the chest has its own income besides).
    let paid = 0;
    const clearPaid = (camp: number) => {
      const g = chest();
      clear(sim, camp, w);
      paid += chest() - g;
    };
    clearPaid(SMALL);
    expect(buffKeys(w)).toEqual(['fleet']);
    run(sim, 20);
    clearPaid(MEDIUM);
    expect(buffKeys(w)).toEqual(['might']);
    expect(left()).toBeGreaterThan((RULES.campBuffs.duration - 1) * TICK_RATE); // a fresh minute
    run(sim, 20);
    clearPaid(PATROL);
    expect(buffKeys(w)).toEqual(['ironhide']);
    expect(armor(w)).toBeGreaterThan(RULES.campBuffs.ironhide);
    expect(paid).toBe(RULES.commander.killGold.camp * 2 + RULES.commander.killGold.patrol);
  });
});

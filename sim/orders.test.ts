// The Commander rework: every Commander has its own kit of orders (bought
// from the war chest, or the Boneherd's graveyard) and its own spells.

import { describe, expect, it } from 'vitest';
import { ABILITIES } from '../shared/data/abilities';
import { ORDERS } from '../shared/data/orders';
import { RULES } from '../shared/data/rules';
import { unitDef } from '../shared/data/units';
import { twoLaneMap } from '../shared/map/twolane';
import { canSee } from '../shared/vision';
import { NEUTRAL, TICK_RATE, type Command, type SimEvent, type UnitTeam } from '../shared/protocol';
import { createSim, type Sim } from './index';
import type { State, Unit } from './state';
import { armor, attackDamage, attackInterval, maxHp, moveSpeed } from './stats';
import { buildIndex } from './spatial';
import { computeInvulnerable, dealDamage, spawnUnit } from './units';
import { computeVision } from './vision';
import { buildWorld, type Ctx } from './world';

const C = RULES.commander;
const map = twoLaneMap(3);
const S = (sim: Sim) => sim.state as State;
const ticks = (s: number) => Math.round(s * TICK_RATE);

/** Team 0: Commander `kind` (player 0) and a Warden (player 1); team 1: a Bastion (player 2) and a Warden (player 3). Rich, level 6. */
function match(kind: string): Sim {
  const sim = createSim({ seed: 3, map, players: [{ id: 0, team: 0, hero: kind, level: 6 }, { id: 1, team: 0, hero: 'warden', level: 6 }, { id: 2, team: 1, hero: 'bastion', level: 6 }, { id: 3, team: 1, hero: 'warden', level: 6 }] });
  for (const p of S(sim).players) p.gold = 10_000;
  return sim;
}
const P = (sim: Sim, id = 0) => S(sim).players[id]!;
const hero = (sim: Sim, id = 0): Unit => S(sim).units.find((u) => u.id === P(sim, id).hero)!;
const send = (sim: Sim, cmd: Command, player = 0): SimEvent[] => sim.step([{ player, cmd }]).events;
const order = (sim: Sim, key: string, extra: { lane?: number; target?: number } = {}, player = 0) => send(sim, { t: 'order', key, ...extra }, player);
const rejected = (ev: SimEvent[]) => ev.filter((e): e is Extract<SimEvent, { t: 'rejected' }> => e.t === 'rejected').map((e) => e.reason);
const given = (ev: SimEvent[]) => ev.filter((e) => e.t === 'order').length;
const run = (sim: Sim, seconds: number, cmds: Command[] = []): SimEvent[] => {
  const out: SimEvent[] = [];
  for (let i = 0; i < ticks(seconds); i++) out.push(...sim.step(i === 0 ? cmds.map((cmd) => ({ player: 0, cmd })) : []).events);
  return out;
};
const sent = (sim: Sim, key: string) => S(sim).units.filter((u) => !u.dead && u.from === key);
const ctxOf = (sim: Sim): Ctx => ({ state: S(sim), world: buildWorld(map), events: [], dt: 1 / TICK_RATE, moved: new Set(), index: buildIndex(S(sim).units), invulnerable: computeInvulnerable(S(sim)), vision: computeVision(S(sim)) });
/** A creep of `team` standing at (x, z), holding. */
const creep = (sim: Sim, kind: string, team: UnitTeam, x: number, z: number): Unit => spawnUnit(S(sim), { kind, team, x, z, orders: [{ t: 'hold' }] }, []);
/** Put a hero at (x, z), holding. */
const place = (u: Unit, x: number, z: number) => {
  u.x = x;
  u.z = z;
  u.orders = [{ t: 'hold' }];
};
const buff = (u: Unit, key: string) => u.buffs.some((b) => b.key === key);

describe('orders: every Commander its own kit', () => {
  it('the kits: a plain wave for everyone, and each kind its own; panel order is the registry order', async () => {
    const { ordersOf } = await import('../shared/data/orders');
    expect(ordersOf('bastion')).toEqual(['wave', 'shieldbearers', 'reinforced', 'overcharge', 'banner']);
    expect(ordersOf('skirmisher')).toEqual(['wave', 'wolfRiders', 'warband', 'warDrums', 'beacon']);
    expect(ordersOf('boneherd')).toEqual(['wave', 'raiseDead', 'corpseOgre']);
    expect(ordersOf('puppeteer')).toEqual(['wave', 'dominate']);
  });
});

describe('Bastion', () => {
  it('Shieldbearers: three armored units at the head of the column, Fortified, soaking a tower', () => {
    const sim = match('bastion');
    order(sim, 'shieldbearers', { lane: 0 });
    const sb = sent(sim, 'shieldbearers');
    expect(sb.map((u) => u.kind)).toEqual(['shieldbearer', 'shieldbearer', 'shieldbearer']);
    for (const u of sb) expect(armor(u)).toBeCloseTo(unitDef('shieldbearer').armor + C.fortifiedArmor);
    expect(P(sim).gold).toBe(10_000 - ORDERS.shieldbearers.cost);
  });

  it('Overcharge: one of its towers, from anywhere, fires faster and takes 40% less damage for 8 s; not an enemy tower', () => {
    const sim = match('bastion');
    const h = hero(sim);
    place(h, 0, 0); // far from base: still fine
    const mine = S(sim).units.find((u) => u.kind === 'tower' && u.team === 0 && u.tier === 1)!, theirs = S(sim).units.find((u) => u.kind === 'tower' && u.team === 1)!;
    expect(rejected(order(sim, 'overcharge', { target: theirs.id }))).toContain('pick one of your towers');
    const interval = attackInterval(mine);
    expect(given(order(sim, 'overcharge', { target: mine.id }))).toBe(1);
    expect(attackInterval(mine)).toBeCloseTo(interval / 1.5);
    const ctx = ctxOf(sim), hp = mine.hp;
    dealDamage(ctx, hero(sim, 3), mine, 100, 'pure');
    // 40% off, on top of the early fortification (RULES.structures).
    expect(hp - mine.hp).toBeCloseTo(100 * 0.6 * (1 - RULES.structures.fortified));
    expect(rejected(order(sim, 'overcharge', { target: mine.id })).some((r) => r.startsWith('Overcharge is ready in'))).toBe(true);
    run(sim, 8);
    expect(buff(mine, 'overcharge')).toBe(false);
    expect(attackInterval(mine)).toBeCloseTo(interval);
  });

  it('Rallying Banner: an allied hero within 10 gets +3 armor and 8 health a second; not an enemy, not out of reach', () => {
    const sim = match('bastion');
    const h = hero(sim), w = hero(sim, 1), foe = hero(sim, 3);
    place(h, -20, 0);
    place(w, -20 + 9.5, 0);
    place(foe, -20, 3);
    expect(rejected(order(sim, 'banner', { target: foe.id }))).toContain('pick an allied hero');
    const a = armor(w);
    expect(given(order(sim, 'banner', { target: w.id }))).toBe(1);
    expect(armor(w)).toBeCloseTo(a + 3);
    w.hp = 100;
    run(sim, 1);
    expect(w.hp).toBeGreaterThan(100 + 8);
    P(sim).command!.ready = {};
    place(w, -20 + 12, 0);
    expect(rejected(order(sim, 'banner', { target: w.id }))).toContain('too far away');
  });
});

describe('Skirmisher', () => {
  it('Wolf Riders: three fast hunters, weak against towers', () => {
    const sim = match('skirmisher');
    order(sim, 'wolfRiders', { lane: 1 });
    const w = sent(sim, 'wolfRiders');
    expect(w).toHaveLength(3);
    expect(moveSpeed(w[0]!)).toBeGreaterThan(moveSpeed(creep(sim, 'footman', 0, -30, 5)) * 1.5);
    const tower = S(sim).units.find((u) => u.kind === 'tower' && u.team === 1)!;
    expect(attackDamage(w[0]!, tower)).toBeCloseTo(unitDef('wolfRider').attack!.damage * 0.6);
  });

  it("War Drums: every one of its creeps in that lane, wherever they are, faster for 10 s; the other lane's are untouched", () => {
    const sim = match('skirmisher');
    run(sim, RULES.firstWave + 3); // the timed waves are out on both lanes
    const inLane = (l: number) => S(sim).units.filter((u) => !u.dead && u.team === 0 && u.kind === 'footman' && u.orders.some((o) => o.t === 'lane' && o.lane === l));
    expect(inLane(0).length).toBeGreaterThan(0);
    const speed = moveSpeed(inLane(0)[0]!);
    place(hero(sim), 0, 0); // anywhere
    expect(given(order(sim, 'warDrums', { lane: 0 }))).toBe(1);
    for (const u of inLane(0)) expect(buff(u, 'drums')).toBe(true);
    for (const u of inLane(1)) expect(buff(u, 'drums')).toBe(false);
    expect(moveSpeed(inLane(0)[0]!)).toBeCloseTo(speed * 1.3);
    run(sim, 10.1);
    expect(inLane(0).some((u) => buff(u, 'drums'))).toBe(false);
  });
});

describe('Boneherd', () => {
  it('the graveyard: each enemy creep or monster its side kills is a corpse; its own dead and the boss are not; capped at 60', () => {
    const sim = match('boneherd');
    const ctx = ctxOf(sim), w = hero(sim, 1), foe = hero(sim, 3), c = P(sim).command!;
    const kill = (by: Unit, u: Unit) => {
      u.hp = 0.5;
      dealDamage(ctx, by, u, 10, 'magic');
    };
    kill(w, creep(sim, 'footman', 1, 0, 0));
    kill(w, creep(sim, 'wolf', NEUTRAL as UnitTeam, 0, 2));
    expect(c.corpses).toBe(2);
    kill(foe, creep(sim, 'footman', 0, 0, 4)); // theirs, not ours
    kill(w, creep(sim, 'hexWard', 1, 0, 6)); // a ward is no body
    expect(c.corpses).toBe(2);
    c.corpses = 59;
    kill(w, creep(sim, 'footman', 1, 0, 8));
    kill(w, creep(sim, 'footman', 1, 0, 10));
    expect(c.corpses).toBe(60);
  });

  it('Harvest: denies one of its own creeps at half health or less for two corpses and mana; the enemy gets nothing', () => {
    const sim = match('boneherd');
    const h = hero(sim), p = P(sim);
    p.abilities[1]!.level = 1;
    place(h, -20, 0);
    const mine = creep(sim, 'footman', 0, -17, 0), hero3 = P(sim, 3);
    const castAt = (t: Unit) => run(sim, 0.5, [{ t: 'cast', unit: h.id, slot: 1, target: t.id }]);
    expect(rejected(castAt(mine))).toContain('pick one of your creeps at 50% health or less');
    expect(rejected(castAt(hero(sim, 1)))).toContain('pick one of your creeps at 50% health or less');
    mine.hp = maxHp(mine) * 0.5;
    h.mana = 0;
    const gold = hero3.gold, xp = hero3.xp;
    castAt(mine);
    expect(mine.dead).toBe(true);
    expect(p.command!.corpses).toBe(2);
    expect(h.mana).toBeGreaterThanOrEqual(30);
    expect(hero3.gold - gold).toBeLessThan(unitDef('footman').bounty);
    expect(hero3.xp).toBe(xp);
  });

  it('Raise Dead: four skeletons for 12 corpses; Corpse Ogre for 35, one at a time, and it breaks towers', () => {
    const sim = match('boneherd');
    const c = P(sim).command!;
    c.corpses = ORDERS.raiseDead.cost - 1;
    expect(rejected(order(sim, 'raiseDead', { lane: 0 }))).toContain('not enough corpses');
    c.corpses = 60;
    order(sim, 'raiseDead', { lane: 0 });
    expect(sent(sim, 'raiseDead').map((u) => u.kind)).toEqual(['skeleton', 'skeleton', 'skeleton', 'skeleton']);
    expect(c.corpses).toBe(60 - ORDERS.raiseDead.cost);
    expect(P(sim).gold).toBe(10_000);
    order(sim, 'corpseOgre', { lane: 1 });
    expect(sent(sim, 'corpseOgre')).toHaveLength(1);
    expect(c.corpses).toBe(60 - ORDERS.raiseDead.cost - ORDERS.corpseOgre.cost);
    const ogre = sent(sim, 'corpseOgre')[0]!, tower = S(sim).units.find((u) => u.kind === 'tower' && u.team === 1)!;
    expect(attackDamage(ogre, tower)).toBeCloseTo(unitDef('corpseOgre').attack!.damage * 1.6);
    // A second while the first lives: refused (cooldown first, then the cap).
    c.corpses = 60;
    expect(rejected(order(sim, 'corpseOgre', { lane: 0 })).some((r) => r.startsWith('Corpse Ogre is ready in'))).toBe(true);
    c.ready = {};
    run(sim, C.laneCooldown);
    expect(rejected(order(sim, 'corpseOgre', { lane: 0 }))).toContain('too many from Corpse Ogre already');
  });

  it('Bone Spear: damage and a slow at range', () => {
    const sim = match('boneherd');
    const h = hero(sim), foe = hero(sim, 3);
    P(sim).abilities[0]!.level = 1;
    place(h, -20, 0);
    place(foe, -14, 0);
    const hp = foe.hp;
    run(sim, 1, [{ t: 'cast', unit: h.id, slot: 0, target: foe.id }]);
    expect(foe.hp).toBeLessThan(hp - 20);
    expect(buff(foe, 'slow')).toBe(true);
  });
});

describe('Puppeteer', () => {
  it('Dominate: an enemy creep in reach fights for it for 15 s (healed, +25% damage, walking its lane), then goes home', () => {
    const sim = match('puppeteer');
    const h = hero(sim);
    place(h, -5, -17);
    const foeMob = spawnUnit(S(sim), { kind: 'footman', team: 1, x: -2, z: -19, orders: [{ t: 'lane', lane: 0, dir: -1, i: 30, off: 0 }] }, []);
    foeMob.hp = 20;
    const dmg = attackDamage(foeMob);
    expect(given(order(sim, 'dominate', { target: foeMob.id }))).toBe(1);
    expect(foeMob.team).toBe(0);
    expect(foeMob.hp).toBe(maxHp(foeMob));
    expect(attackDamage(foeMob)).toBeCloseTo(dmg * 1.25);
    expect(foeMob.orders[0]).toMatchObject({ t: 'lane', lane: 0, dir: 1 });
    expect(P(sim).gold).toBe(10_000 - ORDERS.dominate.cost);
    const b = foeMob.buffs.find((x) => x.key === 'dominated')!;
    expect(b.until - S(sim).tick).toBe(ticks(ORDERS.dominate.values.duration) - 1);
    // (Cut it short: marching on the enemy's towers for 15 s it would likely die first.)
    b.until = S(sim).tick + ticks(1);
    run(sim, 1.1);
    expect(foeMob.dead).toBe(false);
    expect(foeMob.team).toBe(1);
    // Back on its lane, its own way (perhaps already fighting someone in front of it).
    expect(foeMob.orders.find((o) => o.t === 'lane')).toMatchObject({ t: 'lane', dir: -1 });
    expect(buff(foeMob, 'dominated')).toBe(false);
  });

  it('Dominate is refused out of reach, on its own side, on heroes and the boss, and on jungle monsters below level 5', () => {
    const sim = match('puppeteer');
    const h = hero(sim);
    place(h, -5, 8);
    const far = creep(sim, 'footman', 1, 5, 8), own = creep(sim, 'footman', 0, -3, 8), wolf = creep(sim, 'wolf', NEUTRAL as UnitTeam, -3, 9);
    expect(rejected(order(sim, 'dominate', { target: far.id }))).toContain('too far away');
    expect(rejected(order(sim, 'dominate', { target: own.id }))).toContain('pick an enemy creep');
    expect(rejected(order(sim, 'dominate', { target: hero(sim, 3).id }))).toContain('pick an enemy creep');
    P(sim).level = 4;
    expect(rejected(order(sim, 'dominate', { target: wolf.id }))).toContain('jungle monsters at level 5');
    P(sim).level = 5;
    expect(given(order(sim, 'dominate', { target: wolf.id }))).toBe(1);
    expect(wolf.team).toBe(0);
  });

  it('a dominated jungle monster goes back to its camp when the spell ends', () => {
    const sim = match('puppeteer');
    run(sim, RULES.firstCamps + 0.2);
    const wolf = S(sim).units.find((u) => !u.dead && u.kind === 'wolf' && u.camp >= 0)!, camp = wolf.camp;
    place(hero(sim), wolf.x + 3, wolf.z);
    expect(given(order(sim, 'dominate', { target: wolf.id }))).toBe(1);
    run(sim, ORDERS.dominate.values.duration + 0.1);
    expect(wolf.dead).toBe(false);
    expect(wolf.team).toBe(NEUTRAL);
    expect(wolf.orders[0]).toMatchObject({ t: 'camp', camp });
  });

  it('Puppet Strings: a hook that yanks an enemy hero 2.5 toward the Puppeteer', () => {
    const sim = match('puppeteer');
    const h = hero(sim), foe = hero(sim, 3);
    P(sim).abilities[0]!.level = 1;
    place(h, -20, 0);
    place(foe, -14, 0);
    const hp = foe.hp;
    run(sim, 1, [{ t: 'cast', unit: h.id, slot: 0, target: foe.id }]);
    expect(foe.hp).toBeLessThan(hp);
    expect(foe.x).toBeCloseTo(-14 - ABILITIES.puppetStrings.values.pull[0]!, 0);
  });

  it('Hex Ward: a ward that sees around it and slows enemies near it, for 40 s, broken in two blows', () => {
    const sim = match('puppeteer');
    const h = hero(sim), foe = hero(sim, 3);
    P(sim).abilities[1]!.level = 1;
    place(h, -20, 0);
    place(foe, 0, 0);
    run(sim, 1, [{ t: 'cast', unit: h.id, slot: 1, x: -13, z: 0 }]);
    const ward = S(sim).units.find((u) => u.kind === 'hexWard' && !u.dead)!;
    expect(ward).toBeDefined();
    expect(Math.hypot(ward.x + 13, ward.z)).toBeLessThan(0.01);
    expect(canSee(computeVision(S(sim))[0]!, -13 + 6, 0)).toBe(true);
    const speed = moveSpeed(foe);
    place(foe, -12, 0);
    run(sim, 0.2);
    expect(moveSpeed(foe)).toBeCloseTo(speed * 0.75);
    place(foe, -6, 0);
    run(sim, 0.5);
    expect(moveSpeed(foe)).toBeCloseTo(speed);
    // It vanishes when its time is up.
    run(sim, 40);
    expect(ward.dead || !S(sim).units.includes(ward)).toBe(true);
    // And two blows break a fresh one.
    P(sim).abilities[1]!.cd = 0;
    h.mana = 500;
    run(sim, 1, [{ t: 'cast', unit: h.id, slot: 1, x: -13, z: 0 }]);
    const w2 = S(sim).units.find((u) => u.kind === 'hexWard' && !u.dead)!;
    const ctx = ctxOf(sim);
    dealDamage(ctx, foe, w2, 45, 'physical');
    dealDamage(ctx, foe, w2, 45, 'physical');
    expect(w2.dead).toBe(true);
  });
});

// Milestone S5 (spec Milestone 5): the Vanguard, the Ranger as Longshot, the
// Commanders' spells, and levelling by the spec's sources.

import { describe, expect, it } from 'vitest';
import { ABILITIES } from '../shared/data/abilities';
import { RULES } from '../shared/data/rules';
import type { MapSpec } from '../shared/map/spec';
import { twoLaneMap } from '../shared/map/twolane';
import { TICK_RATE, type Command, type SimEvent, type UnitTeam } from '../shared/protocol';
import { canLevel } from './abilities';
import { createSim, type Sim } from './index';
import type { State, Unit } from './state';
import { attackInterval, maxHp, moveSpeed } from './stats';
import type { UnitSpawn } from './units';
import { addXp } from './xp';
import { buildIndex } from './spatial';
import { computeInvulnerable } from './units';
import { computeVision } from './vision';
import { buildWorld, type Ctx } from './world';

const field: MapSpec = { name: 'field', seed: 0, w: 60, h: 60, cell: 0.5, obstacles: [], blockers: [], lanes: [], structures: [], spawns: [{ x: -25, z: 0 }, { x: 25, z: 0 }] };
const S = (sim: Sim) => sim.state as State;
const ticks = (s: number) => Math.round(s * TICK_RATE);
function arena(hero: string, ...units: UnitSpawn[]): Sim {
  return createSim({ seed: 3, map: field, players: [{ id: 0, team: 0, hero }], units });
}
const me = (sim: Sim): Unit => S(sim).units.find((u) => u.id === S(sim).players[0]!.hero)!;
const unit = (sim: Sim, id: number) => S(sim).units.find((u) => u.id === id);
const learn = (sim: Sim, ...levels: number[]) => levels.forEach((l, i) => (S(sim).players[0]!.abilities[i]!.level = l));
const run = (sim: Sim, n: number, cmds: Command[] = []): SimEvent[] => {
  const out: SimEvent[] = [];
  for (let i = 0; i < n; i++) out.push(...sim.step(i === 0 ? cmds.map((cmd) => ({ player: 0, cmd })) : []).events);
  return out;
};
/** A dummy that stands there: a sturdy summon-type creep (holds, hits back only in reach). */
const dummy = (x: number, z: number, team: UnitTeam = 1): UnitSpawn => ({ kind: 'guard', team, x, z, orders: [{ t: 'hold' }] });
const has = (u: Unit | undefined, key: string) => !!u?.buffs.some((b) => b.key === key);

describe('S5 unit: the numbers are the spec\'s (converted: distance x0.62, health and damage x0.65, armor /6)', () => {
  // [ability, value name, spec number, conversion]
  const D = 0.62, H = 0.65;
  const spec: [keyof typeof ABILITIES, string, number, number][] = [
    ['shoulderCharge', 'damage', 110, H], ['shoulderCharge', 'slow', 0.3, 1], ['shoulderCharge', 'slowTime', 1.5, 1],
    ['bulwarkStance', 'reduction', 0.4, 1], ['bulwarkStance', 'duration', 2, 1],
    ['thickSkin', 'perTower', 0.08, 1], ['thickSkin', 'cap', 0.32, 1],
    ['piercingShot', 'damage', 95, H], ['piercingShot', 'targets', 3, 1], ['vault', 'empower', 0.5, 1], ['vault', 'empowerTime', 2, 1],
    ['chillingGround', 'slow', 0.35, 1], ['chillingGround', 'duration', 3, 1], ['mendingRain', 'heal', 25, H], ['mendingRain', 'duration', 5, 1],
    ['staticLash', 'damage', 70, H], ['staticLash', 'attackSlow', 0.25, 1], ['staticLash', 'duration', 2.5, 1],
    ['blightedGround', 'dps', 25, H], ['blightedGround', 'duration', 5, 1], ['lightOnFoot', 'haste', 0.08, 1],
  ];
  it.each(spec)('%s %s', (key, name, raw, k) => {
    // Within half a point of the converted number (rounded to a sensible value).
    for (const v of ABILITIES[key].values[name as never] as readonly number[]) expect(Math.abs(v - raw * k)).toBeLessThanOrEqual(0.5 + 1e-9);
  });
  it('cooldowns, costs and reaches', () => {
    const cd: [keyof typeof ABILITIES, number[], number][] = [
      ['shoulderCharge', [9, 7, 5], 40], ['bulwarkStance', [14, 11, 8], 50], ['piercingShot', [6, 4.5, 3], 35],
      ['chillingGround', [12, 9, 6], 45], ['mendingRain', [16, 13, 10], 55], ['staticLash', [8, 6, 4], 35], ['blightedGround', [15, 12, 9], 50],
    ];
    for (const [key, c, mana] of cd) {
      expect([...ABILITIES[key].cooldown]).toEqual(c);
      for (const m of ABILITIES[key].mana) expect(m).toBe(mana);
    }
    expect(ABILITIES.shoulderCharge.range).toBeCloseTo(4.5 * D, 1);
    expect(ABILITIES.piercingShot.range).toBeCloseTo(9.5 * D, 1);
    // The Commanders' spells reach further than the spec's (6 and 8, not 4.3 and 3.7..): they cast from the base, behind the core.
    expect(ABILITIES.staticLash.range).toBe(6);
    for (const k of ['chillingGround', 'mendingRain', 'blightedGround'] as const) expect(ABILITIES[k].range).toBe(8);
    expect(ABILITIES.chillingGround.radius).toBeCloseTo(4 * D, 1);
    expect(ABILITIES.blightedGround.radius).toBeCloseTo(3.5 * D, 1);
  });
});

describe('S5 unit: casting and learning', () => {
  it('a cast is refused while cooling down, and at rank 0', () => {
    const sim = arena('skirmisher', dummy(-22, 0));
    expect(run(sim, 1, [{ t: 'cast', unit: me(sim).id, slot: 0, target: 2 }])).toContainEqual(expect.objectContaining({ t: 'rejected', reason: 'Static Lash is not learned' }));
    learn(sim, 1);
    run(sim, ticks(1), [{ t: 'cast', unit: me(sim).id, slot: 0, target: 2 }]);
    expect(run(sim, 1, [{ t: 'cast', unit: me(sim).id, slot: 0, target: 2 }]).some((e) => e.t === 'rejected' && e.reason.includes('not ready'))).toBe(true);
  });

  it('Commander spells are never held to the base zone (only spawning is)', () => {
    const sim = arena('bastion', dummy(-2, 0));
    const h = me(sim);
    h.x = -4; // far from home
    learn(sim, 1);
    const ev = run(sim, ticks(1), [{ t: 'cast', unit: h.id, slot: 0, x: -2, z: 0 }]);
    expect(ev.some((e) => e.t === 'impact' && e.ability === 'chillingGround')).toBe(true);
  });

  it('a skill point: refused with none, at the highest rank, or on an innate passive', () => {
    const sim = arena('vanguard');
    const p = S(sim).players[0]!;
    expect(p.abilities.map((a) => a.level)).toEqual([0, 0, 1]); // Thick Skin is innate
    expect(canLevel(p, 2)).toBe('Thick Skin is innate: there is nothing to learn');
    p.points = 0;
    expect(canLevel(p, 0)).toBe('no skill points');
    p.points = 5;
    p.level = 12;
    p.abilities[0]!.level = 3;
    expect(canLevel(p, 0)).toBe('Shoulder Charge is at its highest level');
  });
});

describe('S5 unit: experience by the spec\'s sources', () => {
  const xpRun = (hero: string, units: UnitSpawn[]) => createSim({ seed: 3, map: field, players: [{ id: 0, team: 0, hero: 'warden' }, { id: 1, team: 0, hero: 'ranger' }, { id: 2, team: 1, hero }], units });
  const ctxOf = (sim: Sim): Ctx => ({ state: S(sim), world: buildWorld(field), events: [], dt: 1 / TICK_RATE, moved: new Set(), index: buildIndex(S(sim).units), invulnerable: computeInvulnerable(S(sim)), vision: computeVision(S(sim)) });
  const hero = (sim: Sim, id: number) => S(sim).units.find((u) => u.id === S(sim).players[id]!.hero)!;

  it('a mob: 12 to the hero that lands the blow, and 6 more split between the enemy heroes near it; none for heroes far off', async () => {
    const { dealDamage } = await import('./units');
    for (const far of [false, true]) {
      const sim = xpRun('vanguard', [{ kind: 'footman', team: 1, x: -24, z: 0, orders: [{ t: 'hold' }] }]);
      const mob = S(sim).units.find((u) => u.kind === 'footman')!;
      hero(sim, 1).x = far ? 0 : -24;
      mob.hp = 1;
      dealDamage(ctxOf(sim), hero(sim, 0), mob, 50, 'physical');
      const near = far ? 1 : 2;
      expect(S(sim).players[0]!.xp).toBe(RULES.xp.mobLastHit + RULES.xp.mobNearby / near);
      expect(S(sim).players[1]!.xp).toBe(far ? 0 : RULES.xp.mobNearby / near);
      expect(S(sim).players[2]!.xp).toBe(0); // the mob's own side gets nothing
    }
  });

  it('a Fighter kill: 60 split between the killing side\'s heroes nearby; a Commander kill: 90', async () => {
    const { dealDamage } = await import('./units');
    for (const [kind, total] of [['vanguard', RULES.xp.fighterKill], ['bastion', RULES.xp.commanderKill]] as const) {
      const sim = xpRun(kind, []);
      const v = hero(sim, 2), a = hero(sim, 0), b = hero(sim, 1);
      v.x = -20;
      a.x = -21;
      b.x = -19; // both within reach of the death
      v.hp = 1;
      dealDamage(ctxOf(sim), a, v, 50, 'physical');
      expect(S(sim).players[0]!.xp).toBeCloseTo(total / 2);
      expect(S(sim).players[1]!.xp).toBeCloseTo(total / 2);
    }
  });

  it('a camp clear: 25 to the hero that lands the last blow', async () => {
    const { dealDamage } = await import('./units');
    const map = twoLaneMap(3);
    const sim = createSim({ seed: 3, map, players: [{ id: 0, team: 0, hero: 'warden' }] });
    for (let i = 0; i < ticks(RULES.firstCamps + 0.2); i++) sim.step();
    const camp = map.camps!.findIndex((c) => c.size === 'small'), h = me(sim);
    const ctx: Ctx = { state: S(sim), world: buildWorld(map), events: [], dt: 1 / TICK_RATE, moved: new Set(), index: buildIndex(S(sim).units), invulnerable: computeInvulnerable(S(sim)), vision: computeVision(S(sim)) };
    for (const u of S(sim).units.filter((x) => x.camp === camp)) {
      u.hp = 0.5;
      dealDamage(ctx, h, u, 10, 'magic');
    }
    expect(S(sim).players[0]!.xp).toBe(RULES.xp.camp);
  });

  it('level 1 to the cap by experience alone: every threshold once, one point a level, none skipped', () => {
    const sim = arena('warden');
    const p = S(sim).players[0]!, ctx = { state: S(sim), events: [] as SimEvent[] } as unknown as Ctx;
    const levels: number[] = [];
    for (let xp = 0; xp <= RULES.xpTable[RULES.xpTable.length - 1]! + 50; xp += 10) {
      const before = p.level;
      addXp(ctx, p, 10);
      if (p.level !== before) levels.push(p.level);
    }
    expect(levels).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(p.points).toBe(12);
    // The spec's thresholds to its cap of 8, exactly.
    expect(RULES.xpTable.slice(1, 8)).toEqual([120, 280, 480, 720, 1000, 1320, 1680]);
  });

  it('respawn waits 8 s + 2 s a level (spec 12.3)', () => {
    expect(RULES.respawn + RULES.respawnPerLevel * 1).toBe(10);
    expect(RULES.respawn + RULES.respawnPerLevel * 4).toBe(16);
    expect(RULES.respawn + RULES.respawnPerLevel * 8).toBe(24);
  });
});

describe('S5 integration: the Vanguard and the Ranger', () => {
  it('Shoulder Charge dashes, stops at the first enemy, hits and slows it, and leaves the one behind alone', () => {
    const sim = arena('vanguard', dummy(-23.3, 0), dummy(-22.4, 0));
    learn(sim, 1);
    const h = me(sim), first = unit(sim, 2)!, second = unit(sim, 3)!;
    const ev = run(sim, ticks(1), [{ t: 'cast', unit: h.id, slot: 0, x: -15, z: 0 }]);
    expect(ev.filter((e) => e.t === 'impact' && e.ability === 'shoulderCharge').map((e) => (e.t === 'impact' ? e.ids : []))).toEqual([[first.id]]);
    expect(first.hp).toBeLessThan(maxHp(first) - 60);
    expect(has(first, 'slow')).toBe(true);
    expect(second.hp).toBe(maxHp(second));
    expect(h.x).toBeLessThan(-23); // stopped at the first, not past it
  });

  it('Bulwark Stance: 40% less damage, rooted, and any order ends it', async () => {
    const { dealDamage } = await import('./units');
    const sim = arena('vanguard');
    learn(sim, 0, 1);
    const h = me(sim);
    run(sim, 2, [{ t: 'cast', unit: h.id, slot: 1 }]);
    expect(has(h, 'stance')).toBe(true);
    const ctx: Ctx = { state: S(sim), world: buildWorld(field), events: [], dt: 1 / TICK_RATE, moved: new Set(), index: buildIndex(S(sim).units), invulnerable: new Set(), vision: computeVision(S(sim)) };
    const hp = h.hp;
    dealDamage(ctx, { id: 999, owner: null }, h, 100, 'magic');
    expect(hp - h.hp).toBeCloseTo(60);
    run(sim, 1, [{ t: 'move', unit: h.id, x: 0, z: 0 }]);
    expect(has(h, 'stance')).toBe(false);
  });

  it('Thick Skin: 8% more health per enemy tower down, up to 32%', () => {
    const map = twoLaneMap(3);
    const sim = createSim({ seed: 3, map, players: [{ id: 0, team: 0, hero: 'vanguard' }] });
    sim.step();
    const h = me(sim), base = maxHp(h);
    const towers = S(sim).units.filter((u) => u.kind === 'tower' && u.team === 1);
    towers[0]!.dead = true;
    run(sim, 2);
    expect(maxHp(h)).toBeCloseTo(base * 1.08);
    for (const t of towers.slice(1, 6)) t.dead = true;
    run(sim, 2);
    expect(maxHp(h)).toBeCloseTo(base * 1.32);
  });

  it("Vault's next shot lands 50% harder, once", () => {
    const sim = arena('ranger', dummy(-21, 0));
    learn(sim, 0, 1);
    const h = me(sim);
    run(sim, ticks(0.4), [{ t: 'cast', unit: h.id, slot: 1, x: -26, z: 0 }]);
    expect(has(h, 'focus')).toBe(true);
    const ev = run(sim, ticks(4), [{ t: 'attack', unit: h.id, target: 2 }]);
    const hits = ev.filter((e) => e.t === 'hit' && e.src === h.id).map((e) => (e.t === 'hit' ? e.amount : 0));
    expect(hits.length).toBeGreaterThanOrEqual(2);
    expect(hits[0]! / hits[1]!).toBeCloseTo(1.5, 1);
  });
});

describe('S5 integration: Commander spells', () => {
  it('Chilling Ground slows the enemies in its circle, for its time, and nobody outside', () => {
    const sim = arena('bastion', dummy(-20, 0), dummy(-20, 3.5), dummy(-21, 0.5, 0));
    learn(sim, 1);
    const inside = unit(sim, 2)!, outside = unit(sim, 3)!, friend = unit(sim, 4)!, speed = moveSpeed(inside);
    run(sim, ticks(0.4), [{ t: 'cast', unit: me(sim).id, slot: 0, x: -20, z: 0 }]);
    expect(moveSpeed(inside)).toBeCloseTo(speed * (1 - 0.35));
    expect(moveSpeed(outside)).toBe(speed);
    expect(has(friend, 'slow')).toBe(false);
    run(sim, ticks(3));
    expect(moveSpeed(inside)).toBe(speed);
  });

  it('Mending Rain heals 16 a second for 5 s, to allies only, never past full', () => {
    // (The foe stands inside the rain, but out of the ally's reach: they don't fight.)
    const sim = arena('bastion', dummy(-21, 0, 0), dummy(-21, 2.3, 1));
    learn(sim, 0, 1);
    const ally = unit(sim, 2)!, foe = unit(sim, 3)!;
    ally.hp = 100;
    foe.hp = 100;
    run(sim, ticks(0.3), [{ t: 'cast', unit: me(sim).id, slot: 1, x: -21, z: 1 }]);
    const h0 = ally.hp;
    run(sim, ticks(2));
    expect(ally.hp - h0).toBeCloseTo(32, 0);
    expect(foe.hp).toBeLessThanOrEqual(100);
    ally.hp = maxHp(ally) - 5;
    run(sim, ticks(1));
    expect(ally.hp).toBe(maxHp(ally));
  });

  it('Blighted Ground: 16 a second for 5 s; casting again refreshes it, never doubles it', () => {
    // A golem (tough enough to outlast the whole test; only the poison's ticks are counted).
    const sim = arena('skirmisher', { kind: 'golem', team: 1, x: -19.6, z: 0, orders: [{ t: 'hold' }] });
    learn(sim, 0, 1);
    const t = unit(sim, 2)!, h = me(sim);
    h.orders = [{ t: 'hold' }];
    const poison = (ev: SimEvent[]) => ev.filter((e) => e.t === 'hit' && e.dst === t.id && e.over).reduce((a, e) => a + (e.t === 'hit' ? e.amount : 0), 0);
    run(sim, ticks(0.3), [{ t: 'cast', unit: h.id, slot: 1, x: -19.6, z: 0 }]);
    expect(poison(run(sim, ticks(1)))).toBeCloseTo(16, 0);
    run(sim, ticks(2));
    // Again before it runs out: still 16 a second, now for 5 s from here.
    S(sim).players[0]!.abilities[1]!.cd = 0;
    h.mana = 500;
    run(sim, ticks(0.3), [{ t: 'cast', unit: h.id, slot: 1, x: -19.6, z: 0 }]);
    expect(poison(run(sim, ticks(1)))).toBeCloseTo(16, 0);
    expect(t.buffs.filter((b) => b.key === 'blight')).toHaveLength(1);
    run(sim, ticks(3.5));
    expect(has(t, 'blight')).toBe(true);
    run(sim, ticks(1));
    expect(has(t, 'blight')).toBe(false);
  });

  it('Static Lash: damage, and its target attacks 25% slower for 2.5 s', () => {
    const sim = arena('skirmisher', dummy(-22, 0));
    learn(sim, 1);
    const t = unit(sim, 2)!, slow = attackInterval(t);
    run(sim, ticks(0.4), [{ t: 'cast', unit: me(sim).id, slot: 0, target: t.id }]);
    expect(t.hp).toBeLessThan(maxHp(t) - 30);
    expect(attackInterval(t)).toBeCloseTo(slow / 0.75);
  });
});

describe('S5 playtest', () => {
  it('a 3v3 at fixed levels: both Commanders cast all their spells into a fight, and every effect lands on the right side', () => {
    const map = twoLaneMap(4);
    const sim = createSim({
      seed: 4, map,
      players: [
        { id: 0, team: 0, hero: 'bastion', level: 6 }, { id: 1, team: 0, hero: 'vanguard', level: 6, bot: 'normal' }, { id: 2, team: 0, hero: 'ranger', level: 6, bot: 'normal' },
        { id: 3, team: 1, hero: 'skirmisher', level: 6 }, { id: 4, team: 1, hero: 'warden', level: 6, bot: 'normal' }, { id: 5, team: 1, hero: 'gravecaller', level: 6, bot: 'normal' },
      ],
    });
    for (const p of S(sim).players) if (p.command) {
      p.abilities[0]!.level = 1;
      p.abilities[1]!.level = 1;
    }
    sim.step();
    // Everyone to the middle of the top lane.
    const at = (id: number, x: number, z: number) => {
      const u = S(sim).units.find((q) => q.id === S(sim).players[id]!.hero)!;
      u.x = x;
      u.z = z;
      u.orders = [{ t: 'hold' }];
      return u;
    };
    // (The Commanders within their spells' reach of the fight.)
    const b = at(0, -1.5, -17), v = at(1, -2.5, -19), r = at(2, -4, -18), s = at(3, 1.5, -17), w = at(4, 2.5, -19), g = at(5, 4, -20);
    v.hp = r.hp = 200; // hurt, so the rain has something to mend
    const cast = (player: number, slot: number, c: Partial<Command>) => ({ player, cmd: { t: 'cast', unit: S(sim).players[player]!.hero!, slot, ...c } as Command });
    // Each Commander casts both its spells: the second once the first has gone off.
    const ev = sim.step([cast(0, 0, { x: w.x, z: w.z }), cast(3, 0, { target: v.id })]).events;
    for (let i = 0; i < ticks(0.5); i++) ev.push(...sim.step().events);
    ev.push(...sim.step([cast(0, 1, { x: v.x, z: v.z }), cast(3, 1, { x: v.x, z: v.z })]).events);
    for (let i = 0; i < ticks(0.5); i++) ev.push(...sim.step().events);
    const impacts = ev.filter((e): e is Extract<SimEvent, { t: 'impact' }> => e.t === 'impact');
    for (const a of ['chillingGround', 'mendingRain', 'staticLash', 'blightedGround']) expect(impacts.some((e) => e.ability === a)).toBe(true);
    // Every unit each spell touched is on the side it should be (the Fighters are bots, and move about).
    const team = (id: number) => S(sim).units.find((u) => u.id === id)?.team;
    const touched = (ability: string) => impacts.filter((e) => e.ability === ability).flatMap((e) => e.ids ?? []);
    expect(touched('chillingGround').length).toBeGreaterThan(0);
    expect(touched('chillingGround').every((id) => team(id) === 1)).toBe(true); // the Bastion's frost: on them
    expect(touched('mendingRain').every((id) => team(id) === 0)).toBe(true); // its rain: on its own
    expect(touched('blightedGround').every((id) => team(id) === 0)).toBe(true); // the Skirmisher's poison: on us
    expect(has(w, 'slow')).toBe(true);
    expect(has(v, 'mending') && has(v, 'lashed') && has(v, 'blight')).toBe(true);
    expect(has(b, 'blight') || has(s, 'blight') || has(g, 'mending')).toBe(false);
  });

  it('a Skirmisher away from base: its beacon and spells work, its spawns do not', () => {
    const sim = createSim({ seed: 3, map: twoLaneMap(3), players: [{ id: 0, team: 0, hero: 'skirmisher', level: 5 }] });
    const p = S(sim).players[0]!, h = me(sim);
    p.gold = 2000;
    p.abilities[0]!.level = 1;
    h.x = -6;
    h.z = 10;
    sim.step();
    const ev = run(sim, ticks(0.5), [{ t: 'order', key: 'beacon' }]);
    expect(ev.some((e) => e.t === 'order' && e.key === 'beacon')).toBe(true);
    expect(run(sim, 1, [{ t: 'order', key: 'wave', lane: 0 }])).toContainEqual({ t: 'rejected', player: 0, reason: 'go back to your base to send units' });
    // Blighted Ground, out here: it goes off.
    p.abilities[1]!.level = 1;
    h.mana = 500;
    const ev2 = run(sim, ticks(1), [{ t: 'cast', unit: h.id, slot: 1, x: -6, z: 12 }]);
    expect(ev2.some((e) => e.t === 'impact' && e.ability === 'blightedGround')).toBe(true);
    expect(ev2.some((e) => e.t === 'rejected')).toBe(false);
  });
});

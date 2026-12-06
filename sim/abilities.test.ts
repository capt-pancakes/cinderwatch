import { describe, expect, it } from 'vitest';
import { ABILITIES, atLevel } from '../shared/data/abilities';
import { abilityLevelCap, levelForXp, RULES } from '../shared/data/rules';
import { unitDef } from '../shared/data/units';
import type { MapSpec } from '../shared/map/spec';
import { TICK_RATE, type Command, type SimEvent } from '../shared/protocol';
import { createSim, type Sim, type UnitSpawn } from './index';
import type { State, Unit } from './state';
import { armor, maxHp, moveSpeed } from './stats';

/** A bare field: no lanes, no trees, no structures. Spawns at x = ±25. */
const field: MapSpec = { name: 'field', seed: 0, w: 60, h: 60, cell: 0.5, obstacles: [], blockers: [], lanes: [], structures: [], spawns: [{ x: -25, z: 0 }, { x: 25, z: 0 }] };

/** A hero for player 0 at the left spawn (unit 1), plus `units`. */
function arena(hero: 'warden' | 'stormcaller' | 'ranger' | 'gravecaller', ...units: UnitSpawn[]): Sim {
  return createSim({ seed: 3, map: field, players: [{ id: 0, team: 0, hero }], units });
}
const S = (sim: Sim) => sim.state as State;
const unit = (sim: Sim, id: number) => sim.state.units.find((u) => u.id === id) as Unit | undefined;
const player = (sim: Sim) => S(sim).players[0]!;
/** Set ability levels directly (and skip the skill-point bookkeeping). */
function learn(sim: Sim, ...levels: number[]): void {
  levels.forEach((l, i) => (player(sim).abilities[i]!.level = l));
}
function run(sim: Sim, ticks: number, cmds: Command[] = []): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) out.push(...sim.step(i === 0 ? cmds.map((cmd) => ({ player: 0, cmd })) : []).events);
  return out;
}
const of = <T extends SimEvent['t']>(es: SimEvent[], t: T) => es.filter((e): e is Extract<SimEvent, { t: T }> => e.t === t);
const ticks = (s: number) => Math.round(s * TICK_RATE);
// A sturdy dummy enemy: lane footmen are fragile now (spec mobs), so tests use the Stormcaller's guard.
const foe = (x: number, z: number): UnitSpawn => ({ kind: 'guard', team: 1, x, z, orders: [{ t: 'hold' }] });

describe('levels and experience', () => {
  it('maps experience to levels and caps ability levels by hero level', () => {
    expect(levelForXp(0)).toBe(1);
    expect(levelForXp(RULES.xpTable[1]!)).toBe(2);
    expect(levelForXp(1e9)).toBe(RULES.xpTable.length);
    expect([1, 2, 3, 5, 7, 12].map((l) => abilityLevelCap(l, false))).toEqual([1, 1, 2, 3, 4, 4]);
    expect([5, 6, 9, 12].map((l) => abilityLevelCap(l, true))).toEqual([0, 1, 2, 3]);
  });

  it('a hero gains experience for its last hits (spec: 12 a mob, and our share for being near), and grows with its level', () => {
    const sim = arena('warden', foe(-24, 0));
    const hp1 = maxHp(unit(sim, 1)!);
    S(sim).units[1]!.hp = 1;
    run(sim, 60, [{ t: 'attack', unit: 1, target: 2 }]);
    expect(player(sim).xp).toBe(RULES.xp.mobLastHit + RULES.xp.mobNearby);

    // Enough for level 3 in one go: two more points, and the health that comes with the levels.
    const f = arena('warden', foe(-24, 0));
    S(f).units[1]!.hp = 1;
    player(f).xp = RULES.xpTable[2]! - RULES.xp.mobLastHit;
    const ev = run(f, 60, [{ t: 'attack', unit: 1, target: 2 }]);
    expect(of(ev, 'level')).toEqual([{ t: 'level', id: 1, level: 3 }]);
    expect(player(f).points).toBe(3);
    expect(maxHp(unit(f, 1)!)).toBe(hp1 + 2 * unitDef('warden').hero!.growth.hp);
  });

  it('a hero can start at a higher level, with its points to spend', () => {
    const sim = createSim({ seed: 3, map: field, players: [{ id: 0, team: 0, hero: 'stormcaller', level: 6 }] });
    expect(player(sim)).toMatchObject({ level: 6, points: 6, xp: RULES.xpTable[5] });
    const hero = unit(sim, 1)!;
    expect(hero.level).toBe(6);
    expect(hero.hp).toBe(maxHp(hero));
    expect(maxHp(hero)).toBeGreaterThan(unitDef('stormcaller').hp);
  });

  it('heroes far away get nothing', () => {
    const sim = arena('warden', foe(10, 0), { kind: 'footman', team: 0, x: 9, z: 0 });
    const ev = run(sim, 900);
    expect(of(ev, 'death')).toHaveLength(1); // the footmen fought it out, 35 units away
    expect(player(sim).xp).toBe(0);
  });

  it('skill points go into abilities within the level limits', () => {
    const sim = arena('warden');
    const lv = (slot: number) => run(sim, 1, [{ t: 'levelUp', unit: 1, slot }]);
    expect(of(lv(3), 'rejected')[0]!.reason).toBe('Charge needs a higher hero level');
    expect(of(lv(0), 'rejected')).toHaveLength(0);
    expect(player(sim).abilities[0]!.level).toBe(1);
    expect(of(lv(1), 'rejected')[0]!.reason).toBe('no skill points');
    player(sim).points = 5;
    expect(of(lv(0), 'rejected')[0]!.reason).toBe('Shield Bash needs a higher hero level');
  });
});

describe('casting', () => {
  it('rejects casts that cannot happen', () => {
    const sim = arena('warden', foe(-24, 0), { kind: 'footman', team: 0, x: -24, z: 2 });
    const cast = (c: Partial<Extract<Command, { t: 'cast' }>>) => of(run(sim, 1, [{ t: 'cast', unit: 1, slot: 0, ...c }]), 'rejected')[0]?.reason;
    expect(cast({ target: 2 })).toBe('Shield Bash is not learned');
    learn(sim, 1, 0, 1, 0);
    expect(cast({ target: 3 })).toBe('cannot target an ally');
    expect(cast({ slot: 2 })).toBe('Bulwark Aura is passive');
    unit(sim, 1)!.mana = 10;
    expect(cast({ target: 2 })).toBe('not enough mana');
  });

  it('walks into range, waits out the cast point, then pays and starts the cooldown', () => {
    const sim = arena('warden', foe(-20, 0));
    learn(sim, 1);
    const mana0 = unit(sim, 1)!.mana;
    const ev = run(sim, 120, [{ t: 'cast', unit: 1, slot: 0, target: 2 }]);
    const c = of(ev, 'cast')[0]!;
    expect(c).toMatchObject({ src: 1, ability: 'shieldBash', target: 2 });
    // Paid once (allowing for the mana regained over the walk).
    expect(unit(sim, 1)!.mana).toBeLessThan(mana0 - ABILITIES.shieldBash.mana[0]! + 6);
    expect(player(sim).abilities[0]!.cd).toBeGreaterThan(0);
    // Too soon for another one.
    expect(of(run(sim, 1, [{ t: 'cast', unit: 1, slot: 0, target: 2 }]), 'rejected')[0]!.reason).toBe('Shield Bash is not ready');
  });

  it('another order during the cast point cancels it for free', () => {
    const sim = arena('warden', foe(-24.2, 0));
    learn(sim, 1);
    const mana0 = unit(sim, 1)!.mana;
    run(sim, 3, [{ t: 'cast', unit: 1, slot: 0, target: 2 }]);
    const ev = run(sim, 30, [{ t: 'move', unit: 1, x: -30, z: 0 }]);
    expect(of(ev, 'cast')).toHaveLength(0);
    expect(unit(sim, 1)!.mana).toBeGreaterThanOrEqual(mana0);
    expect(player(sim).abilities[0]!.cd).toBe(0);
  });
});

describe('Warden', () => {
  it('Shield Bash: damage and a stun that stops the victim acting', () => {
    const sim = arena('warden', { kind: 'guard', team: 1, x: -24.2, z: 0 });
    learn(sim, 2);
    const ev = run(sim, ticks(0.5), [{ t: 'cast', unit: 1, slot: 0, target: 2 }]);
    const hit = of(ev, 'hit').find((h) => h.src === 1)!;
    expect(hit).toMatchObject({ dst: 2, amount: ABILITIES.shieldBash.values.damage[1], kind: 'magic' });
    expect(unit(sim, 2)!.buffs.map((b) => b.key)).toContain('stun');
    // While stunned the guard, right next to the hero, never swings.
    const during = run(sim, ticks(ABILITIES.shieldBash.values.stun[1]! - 0.5) - 2);
    expect(of(during, 'attack').filter((a) => a.src === 2)).toHaveLength(0);
    expect(unit(sim, 2)!.anim).toBe('stun');
    const after = run(sim, ticks(2));
    expect(of(after, 'attack').some((a) => a.src === 2)).toBe(true);
  });

  it('Rally: shields nearby allies, and the shield soaks damage first', () => {
    const sim = arena('warden', { kind: 'footman', team: 0, x: -23, z: 0 }, { kind: 'footman', team: 0, x: -10, z: 0 });
    learn(sim, 0, 1);
    run(sim, ticks(0.4), [{ t: 'cast', unit: 1, slot: 1 }]);
    const keys = (id: number) => unit(sim, id)!.buffs.map((b) => b.key);
    expect(keys(1)).toContain('shield');
    expect(keys(2)).toContain('shield');
    expect(keys(3)).not.toContain('shield');
    // An enemy archer shoots the shielded footman: no health lost until the shield is gone.
    S(sim).units.push({ ...structuredClone(S(sim).units[1]!), id: 99, kind: 'archer', team: 1, x: -20, z: 0, buffs: [], orders: [{ t: 'attack', target: 2, auto: false }] });
    const hp = unit(sim, 2)!.hp;
    const ev = run(sim, ticks(2));
    const h = of(ev, 'hit').find((e) => e.dst === 2)!;
    expect(h.absorbed).toBeGreaterThan(0);
    expect(unit(sim, 2)!.hp).toBe(hp);
  });

  it('Bulwark Aura: more armor for allies in range, gone shortly after leaving', () => {
    const sim = arena('warden', { kind: 'footman', team: 0, x: -22, z: 0, orders: [{ t: 'hold' }] });
    const base = armor(unit(sim, 2)!);
    learn(sim, 0, 0, 3);
    run(sim, 2);
    expect(armor(unit(sim, 2)!)).toBe(base + ABILITIES.bulwark.values.armor[2]!);
    expect(armor(unit(sim, 1)!)).toBeGreaterThan(unitDef('warden').armor);
    run(sim, ticks(5), [{ t: 'move', unit: 1, x: -40, z: 20 }]);
    expect(armor(unit(sim, 2)!)).toBe(base);
  });

  it('Charge: dashes to the spot, hitting, throwing aside and stunning enemies in the way', () => {
    const sim = arena('warden', foe(-20, 0.3), foe(-17, -0.3), foe(-20, 6));
    learn(sim, 0, 0, 0, 1);
    const ev = run(sim, ticks(1.5), [{ t: 'cast', unit: 1, slot: 3, x: -16, z: 0 }]);
    const end = of(ev, 'impact').find((i) => i.ability === 'charge')!;
    expect(Math.hypot(end.x + 16, end.z)).toBeLessThan(0.6);
    const hits = of(ev, 'hit').filter((h) => h.src === 1 && h.kind === 'magic').map((h) => h.dst);
    expect(hits.sort()).toEqual([2, 3]);
    expect(unit(sim, 2)!.z).toBeGreaterThan(1.5); // thrown to its side of the line
    expect(unit(sim, 3)!.z).toBeLessThan(-1.5);
    expect(unit(sim, 4)!.hp).toBe(maxHp(unit(sim, 4)!)); // off to the side: untouched
    expect(of(ev, 'buff').filter((b) => b.buff === 'stun' && b.on).map((b) => b.dst).sort()).toEqual([2, 3]);
  });
});

describe('Stormcaller', () => {
  it('Chain Lightning: jumps between nearby enemies, damaging and slowing each', () => {
    const sim = arena('stormcaller', foe(-20, 0), foe(-18, 1), foe(-16.5, 0), foe(-15, 1), foe(-5, 0));
    learn(sim, 1);
    const ev = run(sim, ticks(0.6), [{ t: 'cast', unit: 1, slot: 0, target: 2 }]);
    const chain = of(ev, 'impact')[0]!;
    expect(chain.ids).toEqual([2, 3, 4, 5]); // three jumps; the far one is out of reach
    for (const id of [2, 3, 4, 5]) {
      const u = unit(sim, id)!;
      expect(u.hp).toBeLessThan(maxHp(u));
      expect(moveSpeed(u)).toBeCloseTo(unitDef('guard').speed * (1 - ABILITIES.chainLightning.values.slow[0]!));
    }
    expect(unit(sim, 6)!.hp).toBe(maxHp(unit(sim, 6)!));
  });

  it('Firebomb: lands after a delay, then burns', () => {
    const sim = arena('stormcaller', foe(-20, 0), foe(-20, 4));
    learn(sim, 0, 1);
    const ev = run(sim, ticks(5), [{ t: 'cast', unit: 1, slot: 1, x: -20, z: 0 }]);
    const cast = ev.indexOf(of(ev, 'cast')[0]!), impact = ev.indexOf(of(ev, 'impact')[0]!);
    expect(impact).toBeGreaterThan(cast);
    const def = ABILITIES.firebomb;
    const onTarget = of(ev, 'hit').filter((h) => h.dst === 2);
    const burn = onTarget.filter((h) => h.over).reduce((s, h) => s + h.amount, 0);
    expect(onTarget.find((h) => !h.over)!.amount).toBe(def.values.damage[0]);
    expect(burn).toBeCloseTo(def.values.burn[0]! * def.values.burnTime[0]!, -1);
    expect(of(ev, 'hit').some((h) => h.dst === 3)).toBe(false);
  });

  it('Call the Guard: guards appear, fight on your side, and fall apart when their time is up', () => {
    const sim = arena('stormcaller');
    learn(sim, 0, 0, 2);
    const ev = run(sim, ticks(1), [{ t: 'cast', unit: 1, slot: 2, x: -22, z: 0 }]);
    const guards = sim.state.units.filter((u) => u.kind === 'guard');
    expect(guards).toHaveLength(ABILITIES.callGuard.values.count[1]!);
    expect(guards.every((g) => g.team === 0 && g.owner === null)).toBe(true);
    expect(of(ev, 'spawn')).toHaveLength(guards.length);
    const later = run(sim, ticks(ABILITIES.callGuard.values.duration[1]!));
    expect(sim.state.units.filter((u) => u.kind === 'guard')).toHaveLength(0);
    expect(of(later, 'death').filter((d) => d.killer === undefined)).toHaveLength(guards.length);
  });

  it('Cinderfall: after the delay, heavy damage and enemies hurled outward', () => {
    // Sturdy enemies (unowned Wardens), so they survive it and we can see where they land.
    const tough = (z: number): UnitSpawn => ({ kind: 'warden', team: 1, owner: null, x: -18, z, orders: [{ t: 'hold' }] });
    const sim = arena('stormcaller', tough(1), tough(-1));
    learn(sim, 0, 0, 0, 1);
    const early = run(sim, ticks(0.5) + ticks(1.0), [{ t: 'cast', unit: 1, slot: 3, x: -18, z: 0 }]);
    expect(of(early, 'impact')).toHaveLength(0);
    const ev = run(sim, ticks(1));
    expect(of(ev, 'impact')).toHaveLength(1);
    const dmg = atLevel(ABILITIES.cinderfall.values.damage, 1);
    expect(of(ev, 'hit').filter((h) => h.kind === 'magic').map((h) => h.amount)).toEqual([dmg, dmg]);
    expect(unit(sim, 2)!.z).toBeGreaterThan(2);
    expect(unit(sim, 3)!.z).toBeLessThan(-2);
  });
});

describe('casting mid-fight', () => {
  it('goes back to the attack it interrupted', () => {
    const sim = arena('warden', foe(-23.5, 0));
    learn(sim, 1, 1);
    run(sim, ticks(0.5), [{ t: 'attack', unit: 1, target: 2 }]);
    // Rally (no target) in the middle of the fight: the attack carries on after it.
    run(sim, 1, [{ t: 'cast', unit: 1, slot: 1 }]);
    expect(unit(sim, 1)!.orders.map((o) => o.t)).toEqual(['cast', 'attack']);
    const later = run(sim, ticks(3));
    expect(of(later, 'cast')).toHaveLength(1);
    expect(unit(sim, 1)!.orders[0]).toMatchObject({ t: 'attack', target: 2 });
    expect(of(later, 'hit').some((h) => h.src === 1 && h.dst === 2)).toBe(true);
  });

  it('carries on attack-moving after a cast, but a plain move is replaced', () => {
    const sim = arena('warden');
    learn(sim, 1, 1);
    run(sim, 2, [{ t: 'attackMove', unit: 1, x: 10, z: 0 }]);
    run(sim, 1, [{ t: 'cast', unit: 1, slot: 1 }]);
    expect(unit(sim, 1)!.orders.map((o) => o.t)).toEqual(['cast', 'attackMove']);
    run(sim, ticks(1));
    expect(unit(sim, 1)!.orders[0]?.t).toBe('attackMove');

    const walk = arena('warden');
    learn(walk, 1, 1);
    run(walk, 2, [{ t: 'move', unit: 1, x: -10, z: 0 }]);
    run(walk, 1, [{ t: 'cast', unit: 1, slot: 1 }]);
    expect(unit(walk, 1)!.orders.map((o) => o.t)).toEqual(['cast']);
  });
});

describe('the Ranger', () => {
  it('Piercing Shot goes off at once at any range, and hits the first three along its line (spec Longshot)', () => {
    // Four in the line, one off to the side.
    const sim = arena('ranger', foe(-22.5, 0.3), foe(-21, -0.4), foe(-20, 0.2), foe(-19.5, -0.2), foe(-21, 3));
    learn(sim, 1);
    const ev = run(sim, ticks(0.5), [{ t: 'cast', unit: 1, slot: 0, x: 20, z: 0 }]);
    const shot = of(ev, 'impact').find((e) => e.ability === 'piercingShot')!;
    expect(shot.ids).toEqual([2, 3, 4]);
    expect(Math.hypot(shot.x - unit(sim, 1)!.x, shot.z)).toBeCloseTo(ABILITIES.piercingShot.range, 0);
    for (const id of [5, 6]) expect(unit(sim, id)!.hp).toBe(maxHp(unit(sim, id)!));
    expect(unit(sim, 2)!.hp).toBeLessThan(maxHp(unit(sim, 2)!) - 40);
  });

  it('Vault leaps toward the spot (no further than its range) and leaves the Ranger faster', () => {
    const sim = arena('ranger');
    learn(sim, 0, 1);
    const h = unit(sim, 1)!, x0 = h.x, base = moveSpeed(h);
    run(sim, ticks(0.15), [{ t: 'cast', unit: 1, slot: 1, x: 20, z: 0 }]);
    expect(moveSpeed(h)).toBeCloseTo(base * (1 + atLevel(ABILITIES.vault.values.haste, 1)));
    run(sim, ticks(0.4));
    expect(h.x - x0).toBeGreaterThan(ABILITIES.vault.range - 0.5);
    expect(h.x - x0).toBeLessThan(ABILITIES.vault.range + 0.5);
  });

  it('Quickdraw shortens the time between attacks', () => {
    const count = (lvl: number) => {
      const sim = arena('ranger', { kind: 'golem', team: 2, x: -21, z: 0 });
      learn(sim, 0, 0, lvl);
      return of(run(sim, ticks(10), [{ t: 'attack', unit: 1, target: 2 }]), 'launch').length;
    };
    expect(count(4)).toBeGreaterThan(count(0) * 1.15);
  });

  it('Deadeye reaches far, never misses, and is spoiled by an order during the aim', () => {
    // A golem 13 units off, beyond the Ranger's own sight: a scout gives the side a look.
    const scene = () => createSim({ seed: 3, map: field, players: [{ id: 0, team: 0, hero: 'ranger' }], units: [{ kind: 'golem', team: 2, x: -12, z: 0 }, { kind: 'footman', team: 0, x: -14, z: 0, orders: [{ t: 'hold' }] }] });
    const spot = scene();
    learn(spot, 0, 0, 0, 1);
    let ev = run(spot, ticks(1.3), [{ t: 'cast', unit: 1, slot: 3, target: 2 }]);
    expect(of(ev, 'impact').some((e) => e.ability === 'deadeye')).toBe(true);
    expect(unit(spot, 2)!.hp).toBe(unitDef('golem').hp - atLevel(ABILITIES.deadeye.values.damage, 1));

    // Moving away mid-aim: nothing fires, nothing is spent.
    const s2 = scene();
    learn(s2, 0, 0, 0, 1);
    run(s2, ticks(0.5), [{ t: 'cast', unit: 1, slot: 3, target: 2 }]);
    ev = run(s2, ticks(1.5), [{ t: 'move', unit: 1, x: -25, z: 5 }]);
    expect(of(ev, 'impact').some((e) => e.ability === 'deadeye')).toBe(false);
    expect(player(s2).abilities[3]!.cd).toBe(0);
  });
});

describe('the Gravecaller', () => {
  const friend = (x: number, z: number): UnitSpawn => ({ kind: 'footman', team: 0, x, z, orders: [{ t: 'hold' }] });

  it('Soul Drain hurts an enemy and heals her as much', () => {
    const sim = arena('gravecaller', foe(-21, 0));
    learn(sim, 1);
    const h = unit(sim, 1)!;
    h.hp = 200;
    run(sim, ticks(0.5), [{ t: 'cast', unit: 1, slot: 0, target: 2 }]);
    const dmg = atLevel(ABILITIES.soulDrain.values.damage, 1);
    expect(unit(sim, 2)!.hp).toBeCloseTo(maxHp(unit(sim, 2)!) - dmg, 0);
    expect(h.hp).toBeGreaterThan(200 + dmg - 1);
  });

  it('Soul Drain leaps to one more enemy per rank, healing half as much from each after the first', () => {
    const foes = [foe(-21, 0), foe(-19, 1), foe(-17, 0), foe(-15, 1), foe(-13, 0)];
    const dmg = (l: number) => atLevel(ABILITIES.soulDrain.values.damage, l);
    for (const lvl of [1, 3]) {
      const sim = arena('gravecaller', ...foes);
      learn(sim, lvl);
      const h = unit(sim, 1)!;
      h.hp = 200;
      const ev = run(sim, ticks(0.5), [{ t: 'cast', unit: 1, slot: 0, target: 2 }]);
      expect(of(ev, 'impact')[0]!.ids).toEqual([2, 3, 4, 5].slice(0, lvl));
      const hurt = [2, 3, 4, 5, 6].filter((id) => unit(sim, id)!.hp < maxHp(unit(sim, id)!));
      expect(hurt).toHaveLength(lvl);
      expect(h.hp).toBeGreaterThan(200 + dmg(lvl) * (1 + (lvl - 1) / 2) - 1);
    }
  });

  const golem = (x: number, z: number): UnitSpawn => ({ kind: 'golem', team: 1, x, z, orders: [{ t: 'hold' }] });
  const rotOf = (u: Unit) => u.buffs.find((b) => b.key === 'rot')?.value ?? 0;

  it('Grave Rot stacks on what she keeps hitting, hurts over time, and leaves it when she turns away', () => {
    const sim = arena('gravecaller', golem(-21, 0), golem(-21, 3));
    learn(sim, 0, 0, 2);
    const [a, b] = [unit(sim, 2)!, unit(sim, 3)!];
    run(sim, ticks(6), [{ t: 'attack', unit: 1, target: a.id }]);
    const max = atLevel(ABILITIES.graveRot.values.stacks, 2);
    expect(rotOf(a)).toBe(max);
    // It hurts on its own, between blows.
    unit(sim, 1)!.orders = [];
    const hp = a.hp;
    run(sim, ticks(1));
    expect(hp - a.hp).toBeCloseTo(max * atLevel(ABILITIES.graveRot.values.dps, 2), 0);
    // A new target: the rot leaves the old one.
    run(sim, ticks(2), [{ t: 'attack', unit: 1, target: b.id }]);
    expect(rotOf(a)).toBe(0);
    expect(rotOf(b)).toBeGreaterThanOrEqual(1);
  });

  it('Reap: the next attack tears the rot away for a burst', () => {
    const sim = arena('gravecaller', golem(-21, 0));
    learn(sim, 0, 1, 2);
    const g = unit(sim, 2)!;
    run(sim, ticks(5), [{ t: 'attack', unit: 1, target: g.id }]);
    const stacks = rotOf(g);
    expect(stacks).toBeGreaterThanOrEqual(3);
    run(sim, ticks(0.2), [{ t: 'cast', unit: 1, slot: 1 }]);
    expect(unit(sim, 1)!.buffs.some((b) => b.key === 'reaping')).toBe(true);
    let reaped: SimEvent[] = [];
    for (let i = 0; i < ticks(3) && reaped.length === 0; i++) reaped = of(run(sim, 1), 'impact').filter((e) => e.ability === 'reap');
    expect(reaped).toHaveLength(1);
    expect(unit(sim, 1)!.buffs.some((b) => b.key === 'reaping')).toBe(false);
    // Torn away, then a fresh stack from the next blow at most.
    expect(rotOf(g)).toBe(0);
  });

  it('Deathly Shroud keeps her side above 1 health for its duration', () => {
    const sim = arena('gravecaller', friend(-23, 0), { kind: 'golem', team: 2, x: -23, z: 1.2 });
    learn(sim, 0, 0, 0, 1);
    const f = unit(sim, 2)!, g = unit(sim, 3)!;
    run(sim, ticks(0.4), [{ t: 'cast', unit: 1, slot: 3 }]);
    expect(f.buffs.some((b) => b.key === 'shroud')).toBe(true);
    // The golem beats on a footman one blow from death.
    f.hp = 30;
    g.orders = [{ t: 'attack', target: f.id, auto: false }];
    run(sim, ticks(2.5));
    expect(f.dead).toBe(false);
    expect(f.hp).toBeGreaterThanOrEqual(1);
    run(sim, ticks(3));
    expect(unit(sim, 2)).toBeUndefined();
  });
});

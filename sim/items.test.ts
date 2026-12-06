import { describe, expect, it } from 'vitest';
import { ITEMS, itemDef } from '../shared/data/items';
import { buybackCost, RULES } from '../shared/data/rules';
import { laneMap } from '../shared/map/lane';
import type { MapSpec } from '../shared/map/spec';
import { TICK_RATE, type Command, type SimEvent } from '../shared/protocol';
import { createSim, type Sim } from './index';
import type { State, Unit } from './state';
import { attackInterval, maxHp, maxMana, spellAmp } from './stats';

/** A bare field: no lanes, no structures, so no gold but the trickle. */
const field: MapSpec = { name: 'field', seed: 0, w: 80, h: 80, cell: 0.5, obstacles: [], blockers: [], lanes: [], structures: [], spawns: [{ x: -30, z: 0 }, { x: 30, z: 0 }] };
const S = (sim: Sim) => sim.state as State;
const solo = (hero = 'warden') => createSim({ seed: 1, map: field, players: [{ id: 0, team: 0, hero }] });
const me = (sim: Sim): Unit => S(sim).units.find((u) => u.id === sim.state.players[0]!.hero)!;
const p0 = (sim: Sim) => sim.state.players[0]!;
const send = (sim: Sim, ...cmds: Command[]): SimEvent[] => sim.step(cmds.map((cmd) => ({ player: 0, cmd }))).events;
const run = (sim: Sim, seconds: number) => {
  for (let i = 0; i < seconds * TICK_RATE; i++) sim.step();
};

describe('items', () => {
  it('starts every hero with gold and an empty bag; gold trickles in', () => {
    const sim = solo();
    expect(p0(sim).gold).toBe(RULES.startGold);
    expect(p0(sim).items).toEqual([null, null, null, null, null, null]);
    run(sim, 10);
    sim.step();
    expect(p0(sim).gold).toBe(RULES.startGold + 10 * RULES.goldPerSecond);
  });

  it('buys at base, adding to the hero and keeping its health fraction', () => {
    const sim = solo();
    const h = me(sim);
    h.hp = maxHp(h) / 2;
    const before = maxHp(h);
    const ev = send(sim, { t: 'buy', item: 'rubyCharm' });
    expect(ev).toContainEqual({ t: 'item', player: 0, item: 'rubyCharm', action: 'buy' });
    expect(p0(sim).gold).toBe(RULES.startGold - ITEMS.rubyCharm.cost);
    expect(p0(sim).items[0]).toEqual({ key: 'rubyCharm', charges: 0 });
    expect(maxHp(h)).toBe(before + 160);
    expect(h.hp / maxHp(h)).toBeCloseTo(0.5, 2);
  });

  it('refuses to sell or buy away from base, or without the gold', () => {
    const sim = solo();
    send(sim, { t: 'buy', item: 'cuirass' });
    me(sim).x = 0;
    let ev = send(sim, { t: 'buy', item: 'ironBlade' });
    expect(ev).toContainEqual({ t: 'rejected', player: 0, reason: 'go back to your base to shop' });
    ev = send(sim, { t: 'sell', slot: 0 });
    expect(ev).toContainEqual({ t: 'rejected', player: 0, reason: 'go back to your base to shop' });
    me(sim).x = -30;
    ev = send(sim, { t: 'buy', item: 'bloodheart' });
    expect(ev).toContainEqual({ t: 'rejected', player: 0, reason: 'not enough gold' });
  });

  it('stacks consumables, sells for half, and uses them up', () => {
    const sim = solo();
    send(sim, { t: 'buy', item: 'salve' }, { t: 'buy', item: 'salve' }, { t: 'buy', item: 'salve' });
    expect(p0(sim).items[0]).toEqual({ key: 'salve', charges: 3 });
    expect(p0(sim).items[1]).toBeNull();

    const h = me(sim);
    h.x = 0;
    h.hp = 100;
    send(sim, { t: 'use', unit: h.id, slot: 0 });
    expect(p0(sim).items[0]!.charges).toBe(2);
    run(sim, 4);
    // About 45 a second, beyond its own regen.
    expect(h.hp).toBeGreaterThan(100 + 4 * 45 - 5);

    h.x = -30;
    const gold = p0(sim).gold;
    send(sim, { t: 'sell', slot: 0 });
    expect(p0(sim).items[0]).toBeNull();
    expect(p0(sim).gold).toBe(gold + Math.floor(ITEMS.salve.cost * 2 * RULES.sellBack));
  });

  it('a full bag takes no more', () => {
    const sim = solo();
    p0(sim).gold = 10_000;
    for (let i = 0; i < 6; i++) send(sim, { t: 'buy', item: 'cuirass' });
    expect(send(sim, { t: 'buy', item: 'cuirass' })).toContainEqual({ t: 'rejected', player: 0, reason: 'inventory full' });
  });

  it('attack speed shortens the swing; spell amp raises spell damage; mana items fill the pool', () => {
    const sim = solo('stormcaller');
    const h = me(sim);
    const slow = attackInterval(h);
    p0(sim).gold = 10_000;
    send(sim, { t: 'buy', item: 'quickGloves' }, { t: 'buy', item: 'stormcrown' });
    expect(attackInterval(h)).toBeLessThan(slow);
    expect(spellAmp(h)).toBeCloseTo(1.15);
    expect(maxMana(h)).toBeGreaterThan(300);
  });

  it('items stay with the player through death', () => {
    const sim = solo();
    send(sim, { t: 'buy', item: 'rubyCharm' });
    me(sim).dead = true;
    sim.step();
    expect(p0(sim).hero).toBeNull();
    // Dead heroes can shop.
    p0(sim).gold = 1000;
    expect(send(sim, { t: 'buy', item: 'cuirass' }).some((e) => e.t === 'rejected')).toBe(false);
    run(sim, RULES.respawn + RULES.respawnPerLevel + 1);
    const h = me(sim);
    expect(h).toBeDefined();
    expect(h.gear?.hp).toBe(160);
    expect(h.gear?.armor).toBe(3);
    expect(h.hp).toBe(maxHp(h));
  });

  it('bots buy along their build as the gold comes in', () => {
    const sim = createSim({ seed: 3, map: laneMap(3), players: [{ id: 0, team: 0, hero: 'warden', bot: 'normal' }, { id: 1, team: 1, hero: 'stormcaller', bot: 'normal' }] });
    const bought: string[] = [];
    for (let i = 0; i < 6 * 60 * TICK_RATE && sim.state.winner === null; i++) {
      for (const e of sim.step().events) if (e.t === 'item' && e.action === 'buy') bought.push(e.item);
    }
    for (const p of sim.state.players) expect(p.items.filter(Boolean).length).toBeGreaterThanOrEqual(2);
    expect(bought).toContain('salve');
    expect(bought.some((k) => itemDef(k).tier === 'basic')).toBe(true);
  });
});

describe('buyback', () => {
  it('brings a dead hero back at once, for a price that grows, then waits out its cooldown', () => {
    const sim = solo();
    const p = p0(sim);
    expect(send(sim, { t: 'buyback' })).toContainEqual({ t: 'rejected', player: 0, reason: 'your hero is alive' });
    run(sim, 60);
    me(sim).dead = true;
    sim.step();
    expect(p.hero).toBeNull();
    p.gold = 0;
    expect(send(sim, { t: 'buyback' })).toContainEqual({ t: 'rejected', player: 0, reason: 'not enough gold' });

    p.gold = 1000;
    const cost = buybackCost(p.level, sim.state.tick);
    expect(cost).toBeGreaterThan(buybackCost(p.level, 0));
    const ev = send(sim, { t: 'buyback' });
    expect(ev).toContainEqual({ t: 'buyback', player: 0, cost });
    expect(p.hero).not.toBeNull();
    expect(p.respawnAt).toBeNull();
    expect(p.gold).toBe(1000 - cost);
    const h = me(sim);
    expect(Math.hypot(h.x + 30, h.z)).toBeLessThan(0.5);

    // Again, straight away: not until the cooldown is over.
    h.dead = true;
    sim.step();
    expect(send(sim, { t: 'buyback' }).some((e) => e.t === 'rejected' && e.reason.startsWith('buyback is ready in'))).toBe(true);
    S(sim).players[0]!.buybackAt = sim.state.tick;
    expect(send(sim, { t: 'buyback' }).some((e) => e.t === 'buyback')).toBe(true);
  });
});

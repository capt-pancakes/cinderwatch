import { describe, expect, it } from 'vitest';
import { RULES } from '../shared/data/rules';
import { mobaMap } from '../shared/map/moba';
import { TICK_RATE, type SimEvent } from '../shared/protocol';
import { BOSS, BOSS_BUFF } from './boss';
import { createSim, type Sim } from './index';
import type { State, Unit } from './state';
import { armor, attackDamage, hpRegen, maxHp } from './stats';

const S = (sim: Sim) => sim.state as State;
const heroOf = (sim: Sim, player = 0) => S(sim).units.find((u) => u.id === sim.state.players.find((p) => p.id === player)!.hero)!;
const boss = (sim: Sim): Unit | undefined => S(sim).units.find((u) => u.kind === BOSS && !u.dead);
const pit = (sim: Sim) => sim.state.map.camps!.find((c) => c.size === 'boss')!;
/** Skip ahead to just before the boss wakes (everything else stays as it was). */
function nearWake(sim: Sim): void {
  const st = S(sim);
  st.bossAt = st.tick + 2;
}
const steps = (sim: Sim, seconds: number): SimEvent[] => Array.from({ length: Math.round(seconds * TICK_RATE) }, () => sim.step().events).flat();
const duo = () => createSim({ seed: 2, map: mobaMap(2), viewer: 0, players: [{ id: 0, team: 0, hero: 'warden' }, { id: 1, team: 0, hero: 'stormcaller' }, { id: 2, team: 1, hero: 'warden' }] });

describe('the boss', () => {
  it('wakes in its pit at the first boss time, and every viewer hears of it', () => {
    const sim = duo();
    expect(S(sim).bossAt).toBe(RULES.bossFirst * TICK_RATE);
    nearWake(sim);
    const events = steps(sim, 0.2);
    expect(boss(sim)).toBeDefined();
    expect(Math.hypot(boss(sim)!.x - pit(sim).x, boss(sim)!.z - pit(sim).z)).toBeLessThan(0.1);
    // The viewer (team 0) can't see the pit from base, but the news reaches it.
    expect(events.some((e) => e.t === 'boss' && e.action === 'spawn')).toBe(true);
  });

  it('leaves passers-by alone, and stomps once it is fighting', () => {
    const sim = duo();
    nearWake(sim);
    steps(sim, 0.2);
    const h = heroOf(sim), b = boss(sim)!;
    h.x = b.x + 2;
    h.z = b.z;
    h.orders = [];
    steps(sim, 3);
    expect(b.hp).toBe(maxHp(b));
    expect(b.orders[0]?.t).toBe('camp');

    h.orders = [{ t: 'attack', target: b.id, auto: false }];
    let stunned = false, stomped = false;
    for (let i = 0; i < (RULES.stomp.windup + 1) * TICK_RATE; i++) {
      for (const e of sim.step().events) if (e.t === 'impact' && e.ability === 'stomp') stomped = true;
      if (h.buffs.some((x) => x.key === 'stun')) stunned = true;
    }
    expect(stomped).toBe(true);
    expect(stunned).toBe(true);
  });

  it('rewards the side that slays it, and comes back later', () => {
    const sim = duo();
    nearWake(sim);
    steps(sim, 0.2);
    const h = heroOf(sim), ally = heroOf(sim, 1), b = boss(sim)!;
    const gold = sim.state.players.map((p) => p.gold);
    const before = { dmg: attackDamage(ally), armor: armor(ally), regen: hpRegen(ally) };
    h.x = b.x + 1.6;
    h.z = b.z;
    b.hp = 1;
    h.orders = [{ t: 'attack', target: b.id, auto: false }];
    let slain: SimEvent | undefined;
    for (let i = 0; i < 3 * TICK_RATE && !slain; i++) slain = sim.step().events.find((e) => e.t === 'boss' && e.action === 'slain');
    expect(slain).toMatchObject({ t: 'boss', action: 'slain', team: 0 });
    const [p0, p1, p2] = sim.state.players;
    // The killer: its last-hit bounty and the team's share. Its ally: the share. The enemy: nothing.
    expect(p0!.gold - gold[0]!).toBeGreaterThanOrEqual(RULES.bossReward.gold + 300);
    expect(p1!.gold - gold[1]!).toBeGreaterThanOrEqual(RULES.bossReward.gold);
    expect(p1!.gold - gold[1]!).toBeLessThan(RULES.bossReward.gold + 10);
    expect(p2!.gold - gold[2]!).toBeLessThan(10);
    expect(ally.buffs.some((x) => x.key === BOSS_BUFF)).toBe(true);
    expect(heroOf(sim, 2).buffs.some((x) => x.key === BOSS_BUFF)).toBe(false);
    expect(attackDamage(ally)).toBe(before.dmg + RULES.bossReward.damage);
    expect(armor(ally)).toBe(before.armor + RULES.bossReward.armor);
    expect(hpRegen(ally)).toBe(before.regen + RULES.bossReward.regen);

    expect(S(sim).bossAt).toBe(S(sim).tick - 1 + RULES.bossRespawn * TICK_RATE);
    S(sim).bossAt = S(sim).tick + 2;
    steps(sim, 0.2);
    expect(boss(sim)).toBeDefined();
  });
});

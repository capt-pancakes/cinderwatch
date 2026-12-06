// A bot Commander. It keeps to its base (spawning only works there), fights
// whatever comes into reach, and spends the war chest on its orders: its own
// tricks when they would help (a tower under attack, a Fighter in a fight, a
// creep in reach to Dominate), then units for the lane that needs them most,
// where the enemy has the most creeps and it has the fewest. Easy bots only
// send plain waves.

import { RULES } from '../../shared/data/rules';
import type { Command, PlayerState } from '../../shared/protocol';
import { ORDERS, type OrderKey } from '../../shared/data/orders';
import { unitDef } from '../../shared/data/units';
import { orderProblem } from '../orders';
import { maxHp } from '../stats';
import type { Unit } from '../state';
import type { BotState } from '../state';
import { spell } from './spells';
import { dist, type View } from './view';
import { findLive } from '../units';
import type { Ctx } from '../world';

const C = RULES.commander;

/** The lane its side needs waves in most: enemy mobs there, minus its own. */
function neediestLane(ctx: Ctx, p: PlayerState): number {
  const lanes = ctx.state.map.lanes.length, need = new Array<number>(lanes).fill(0);
  for (const u of ctx.state.units) {
    if (u.dead || u.owner !== null || unitDef(u.kind).category !== 'creep') continue;
    const o = u.orders.find((x) => x.t === 'lane');
    if (o?.t !== 'lane') continue;
    need[o.lane] = (need[o.lane] ?? 0) + (u.team === p.team ? -1 : 1);
  }
  let best = 0;
  for (let l = 1; l < lanes; l++) if (need[l]! > need[best]!) best = l;
  return best;
}

export function decideCommander(ctx: Ctx, b: BotState, p: PlayerState, v: View | null): Command[] {
  const out: Command[] = [];
  // Spells from the base: heal its own, then hit any enemy hero in reach, then a pack of mobs.
  if (v) {
    const foe = v.foeHeroes.find((f) => dist(f, v.me) <= 8.5);
    const cast = spell(v, 'support') ?? (foe ? spell(v, 'fight', foe) : null) ?? spell(v, 'push');
    if (cast) return [cast];
  }
  const me = p.hero === null ? undefined : findLive(ctx.state, p.hero);
  // A Puppeteer with Dominate ready steps out a little to take an enemy creep coming at its base.
  const prey = me && huntFor(ctx, p, me);
  if (me && prey && Math.hypot(prey.x - me.x, prey.z - me.z) > ORDERS.dominate.range - 1) {
    if (me.orders[0]?.t !== 'move' || Math.hypot(me.orders[0].x - prey.x, me.orders[0].z - prey.z) > 2) out.push({ t: 'move', unit: me.id, x: prey.x, z: prey.z });
  } else if (me && !prey) {
    // Its body: home, and holding there (which still hits anything in reach).
    const home = ctx.state.map.spawns[p.team]!, d = Math.hypot(me.x - home.x, me.z - home.z);
    if (d > C.baseRadius * 0.5) {
      if (me.orders[0]?.t !== 'move') out.push({ t: 'move', unit: me.id, x: home.x, z: home.z });
    } else if (me.orders[0]?.t !== 'hold' && me.orders[0]?.t !== 'attack') {
      out.push({ t: 'hold', unit: me.id });
    }
  }
  const order = chooseOrder(ctx, b, p, me);
  if (order) out.push(order);
  return out;
}

/** A Puppeteer bot's prey: an enemy creep under one of its own towers (safe ground), the nearest to it, if Dominate is ready and affordable. */
function huntFor(ctx: Ctx, p: PlayerState, me: Unit): Unit | undefined {
  const { state } = ctx;
  if (unitDef(p.heroKind!).hero?.archetype !== 'puppeteer' || p.gold < ORDERS.dominate.cost || state.tick < (p.command!.ready['dominate'] ?? 0)) return undefined;
  if (me.hp < maxHp(me) * 0.5) return undefined;
  const towers = state.units.filter((t) => !t.dead && t.kind === 'tower' && t.team === p.team);
  let best: Unit | undefined, bestD = Infinity;
  for (const u of state.units) {
    if (u.dead || u.team !== 1 - p.team || u.owner !== null || unitDef(u.kind).category !== 'creep') continue;
    if (!towers.some((t) => Math.hypot(t.x - u.x, t.z - u.z) < 9)) continue;
    // Not into a fight with an enemy hero.
    if (state.units.some((h) => !h.dead && h.team === 1 - p.team && unitDef(h.kind).category === 'hero' && Math.hypot(h.x - u.x, h.z - u.z) < 8)) continue;
    const d = Math.hypot(u.x - me.x, u.z - me.z);
    if (d < bestD) {
      bestD = d;
      best = u;
    }
  }
  return best;
}

/**
 * The order to give now, if any: the Commander's own tricks first, when they
 * would help, then units for the lane that needs them, keeping a little gold
 * back for the tricks. Easy bots only send plain waves.
 */
function chooseOrder(ctx: Ctx, b: BotState, p: PlayerState, me: Unit | undefined): Command | null {
  const { state } = ctx, lane = neediestLane(ctx, p), arch = unitDef(p.heroKind!).hero?.archetype;
  const ok = (cmd: Extract<Command, { t: 'order' }>): Command | null => (orderProblem(ctx, p, cmd) ? null : cmd);
  const near = (u: Unit, team: number, r: number, cat?: string) => state.units.some((o) => !o.dead && o.team === team && (!cat || unitDef(o.kind).category === cat) && Math.hypot(o.x - u.x, o.z - u.z) <= r);
  const foe = 1 - p.team;
  if (b.level === 'easy') return ok({ t: 'order', key: 'wave', lane: state.tick % 2 });
  const reserve = 100;
  const spend = (key: OrderKey, l = lane): Command | null => (p.gold >= ORDERS[key].cost + reserve ? ok({ t: 'order', key, lane: l }) : null);
  switch (arch) {
    case 'bastion': {
      // A tower under attack.
      const tower = state.units.find((u) => !u.dead && u.kind === 'tower' && u.team === p.team && u.hp < maxHp(u) * 0.85 && near(u, foe, 6));
      const t1 = tower ? ok({ t: 'order', key: 'overcharge', target: tower.id }) : null;
      if (t1) return t1;
      // A Fighter in a fight.
      const ally = me && state.units.find((u) => !u.dead && u.team === p.team && u !== me && unitDef(u.kind).category === 'hero' && near(u, foe, 6, 'hero'));
      const t2 = ally ? ok({ t: 'order', key: 'banner', target: ally.id }) : null;
      if (t2) return t2;
      if (b.level === 'hard' && p.gold >= ORDERS.reinforced.cost + reserve) return ok({ t: 'order', key: 'reinforced', lane });
      return (state.tick / 300) % 2 < 1 ? (spend('shieldbearers') ?? spend('wave')) : (spend('wave') ?? spend('shieldbearers'));
    }
    case 'skirmisher': {
      const beacon = ok({ t: 'order', key: 'beacon' });
      if (beacon) return beacon;
      // Drums for a lane whose creeps are at an enemy tower.
      for (let l = 0; l < state.map.lanes.length; l++) {
        const mine = state.units.filter((u) => !u.dead && u.team === p.team && u.owner === null && unitDef(u.kind).category === 'creep' && u.orders.some((o) => o.t === 'lane' && o.lane === l));
        if (mine.length >= 5 && mine.some((u) => state.units.some((t) => !t.dead && t.kind === 'tower' && t.team === foe && Math.hypot(t.x - u.x, t.z - u.z) < 8))) {
          const drums = ok({ t: 'order', key: 'warDrums', lane: l });
          if (drums) return drums;
        }
      }
      if (b.level === 'hard' && p.gold >= ORDERS.warband.cost + reserve) return ok({ t: 'order', key: 'warband', lane });
      // Riders to hunt a lane the enemy is pushing hard; otherwise plain waves and riders in turn.
      const theirs = state.units.filter((u) => !u.dead && u.team === foe && u.owner === null && unitDef(u.kind).category === 'creep' && u.orders.some((o) => o.t === 'lane' && o.lane === lane)).length;
      return theirs >= 8 || (state.tick / 300) % 2 < 1 ? (spend('wolfRiders') ?? spend('wave')) : (spend('wave') ?? spend('wolfRiders'));
    }
    case 'boneherd':
      return ok({ t: 'order', key: 'corpseOgre', lane }) ?? (p.command!.corpses >= ORDERS.raiseDead.cost + (state.tick >= (p.command!.ready['corpseOgre'] ?? 0) ? 20 : 0) ? ok({ t: 'order', key: 'raiseDead', lane }) : null) ?? ok({ t: 'order', key: 'wave', lane });
    case 'puppeteer': {
      if (me) {
        // The best enemy creep in reach to take: a cannon, else the healthiest; or a jungle monster.
        let best: Unit | undefined, score = -1;
        for (const u of state.units) {
          if (u.dead || u.team === p.team || Math.hypot(u.x - me.x, u.z - me.z) > ORDERS.dominate.range + 1) continue;
          const sc = u.kind === 'cannon' ? 1000 : unitDef(u.kind).category === 'neutral' ? 500 : u.hp;
          if (sc > score && ok({ t: 'order', key: 'dominate', target: u.id })) {
            score = sc;
            best = u;
          }
        }
        if (best) return { t: 'order', key: 'dominate', target: best.id };
      }
      return spend('wave');
    }
  }
  return ok({ t: 'order', key: 'wave', lane });
}

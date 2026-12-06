// Commander orders (shared/data/orders.ts has the numbers): checking one, and
// what each does. A new order is an entry there and one in EFFECTS here.

import { ABILITIES, atLevel } from '../shared/data/abilities';
import { orderCooldown, orderDef, orderRank, ordersOf, type OrderDef, type OrderKey } from '../shared/data/orders';
import { RULES } from '../shared/data/rules';
import { unitDef } from '../shared/data/units';
import { NEUTRAL, TICK_RATE, type Command, type PlayerState, type Team } from '../shared/protocol';
import { addBuff } from './buffs';
import { inBase, laneReady, laneWait, orderWait } from './commander';
import { joinLane, nearestLane } from './lanes';
import { maxHp } from './stats';
import { findLive, type Unit } from './state';
import { edgeDist } from './units';
import { seen } from './vision';
import { sendColumn, type ColumnExtra } from './waves';
import type { Ctx } from './world';

type OrderCmd = Extract<Command, { t: 'order' }>;

const C = RULES.commander;
const archOf = (p: PlayerState) => (p.heroKind ? unitDef(p.heroKind).hero?.archetype : undefined);
const commanderHero = (ctx: Ctx, p: PlayerState): Unit | undefined => (p.hero === null ? undefined : findLive(ctx.state, p.hero));
/** How many of this Commander's units from this order are alive. */
const aliveFrom = (ctx: Ctx, p: PlayerState, key: string): number => ctx.state.units.filter((u) => !u.dead && u.by === p.id && u.from === key).length;

/** Why the order can't be given now, or null. */
export function orderProblem(ctx: Ctx, p: PlayerState, cmd: OrderCmd): string | null {
  const { state } = ctx;
  if (!p.command) return 'only Commanders give orders';
  const def = orderDef(cmd.key);
  if (!def || !ordersOf(archOf(p)).includes(cmd.key as OrderKey)) return `no order "${cmd.key}"`;
  if (orderRank(def, p.level) === 0) return `${def.name} comes at level ${def.level}`;
  const wait = orderWait(state, p, cmd.key);
  if (wait > 0) return `${def.name} is ready in ${wait} s`;
  if (def.resource === 'corpses' ? p.command.corpses < def.cost : p.gold < def.cost) return def.resource === 'corpses' ? 'not enough corpses' : 'not enough gold';
  const cap = def.values?.['cap'];
  const me = commanderHero(ctx, p);
  switch (def.targeting) {
    case 'lane': {
      const lane = cmd.lane ?? -1;
      if (!Number.isInteger(lane) || lane < 0 || lane >= state.map.lanes.length) return 'no such lane';
      if (def.spawn) {
        if (!inBase(state, p)) return 'go back to your base to send units';
        if (!laneReady(state, p, lane)) return `that lane takes another spawn in ${laneWait(state, p, lane)} s`;
      }
      break;
    }
    case 'self':
      if (!me) return 'your hero is dead';
      break;
    case 'tower': {
      const t = cmd.target === undefined ? undefined : findLive(state, cmd.target);
      if (!t || t.kind !== 'tower' || t.team !== p.team) return 'pick one of your towers';
      break;
    }
    case 'ally': {
      const t = cmd.target === undefined ? undefined : findLive(state, cmd.target);
      if (!t || t.team !== p.team || unitDef(t.kind).category !== 'hero') return 'pick an allied hero';
      if (!me) return 'your hero is dead';
      if (def.range && edgeDist(me, t) > def.range) return 'too far away';
      break;
    }
    case 'enemy': {
      const t = cmd.target === undefined ? undefined : findLive(state, cmd.target);
      if (!me) return 'your hero is dead';
      if (!t || t.team === p.team) return 'pick an enemy creep';
      const cat = unitDef(t.kind).category, neutralAt = def.values?.['neutralLevel'] ?? Infinity;
      const ok = (cat === 'creep' && t.owner === null) || (cat === 'neutral' && t.kind !== 'jotun' && p.level >= neutralAt);
      if (!ok) return cat === 'neutral' && t.kind !== 'jotun' ? `jungle monsters at level ${neutralAt}` : 'pick an enemy creep';
      if (t.buffs.some((b) => b.key === 'dominated')) return 'already dominated';
      if (!seen(ctx, p.team, t)) return 'target is not visible';
      if (def.range && edgeDist(me, t) > def.range) return 'too far away';
      break;
    }
  }
  if (cap !== undefined && aliveFrom(ctx, p, cmd.key) + (def.units?.length ?? 0) > cap) return `too many from ${def.name} already`;
  return null;
}

/** Give a Commander order: check it, pay, start its cooldowns, and carry it out. Returns why not, or null. */
export function giveOrder(ctx: Ctx, p: PlayerState, cmd: OrderCmd): string | null {
  const why = orderProblem(ctx, p, cmd);
  if (why) return why;
  const { state } = ctx, def = orderDef(cmd.key)!, c = p.command!;
  if (def.resource === 'corpses') c.corpses -= def.cost;
  else p.gold -= def.cost;
  const cd = orderCooldown(def, p.level);
  if (cd > 0) c.ready[cmd.key] = state.tick + Math.round(cd * TICK_RATE);
  if (def.spawn && cmd.lane !== undefined) c.laneAt[cmd.lane] = state.tick + Math.round(C.laneCooldown * TICK_RATE);
  const at = EFFECTS[cmd.key as OrderKey](ctx, p, def, cmd);
  ctx.events.push({ t: 'order', player: p.id, team: p.team, key: cmd.key, lane: cmd.lane ?? -1, x: at.x, z: at.z, ...(cmd.target !== undefined ? { target: cmd.target } : {}) });
  return null;
}

type Effect = (ctx: Ctx, p: PlayerState, def: OrderDef, cmd: OrderCmd) => { x: number; z: number };

/** Spawn the order's units down its lane from the base. A Bastion's are Fortified. */
const spawn = (extra: (def: OrderDef) => ColumnExtra = () => ({})): Effect => (ctx, p, def, cmd) => {
  const arch = archOf(p);
  const fort: ColumnExtra = arch === 'bastion' ? { armor: C.fortifiedArmor } : {};
  sendColumn(ctx, p.team, cmd.lane!, def.units ?? [], { ...fort, ...extra(def), by: p.id, from: cmd.key });
  return ctx.state.map.spawns[p.team]!;
};

/** The target unit, which orderProblem has checked. */
const target = (ctx: Ctx, cmd: OrderCmd): Unit => findLive(ctx.state, cmd.target!)!;
const secs = (def: OrderDef, k: string): number => def.values?.[k] ?? 0;

const EFFECTS: Record<OrderKey, Effect> = {
  wave: spawn(),
  shieldbearers: spawn(),
  reinforced: spawn((def) => ({ hpMul: secs(def, 'hp'), dmgMul: secs(def, 'damage') })),
  wolfRiders: spawn(),
  warband: spawn(),
  raiseDead: spawn(),
  corpseOgre: spawn(),

  overcharge(ctx, p, def, cmd) {
    const t = target(ctx, cmd);
    addBuff(ctx, t, { key: 'overcharge', src: { id: t.id, owner: p.id }, duration: secs(def, 'duration') });
    return t;
  },

  banner(ctx, p, def, cmd) {
    const t = target(ctx, cmd);
    addBuff(ctx, t, { key: 'rallied', src: { id: p.hero ?? t.id, owner: p.id }, duration: secs(def, 'duration') });
    return t;
  },

  warDrums(ctx, p, def, cmd) {
    const src = { id: p.hero ?? 0, owner: p.id };
    for (const u of ctx.state.units) {
      if (u.dead || u.team !== p.team || u.owner !== null || unitDef(u.kind).category !== 'creep') continue;
      if (!u.orders.some((o) => o.t === 'lane' && o.lane === cmd.lane)) continue;
      addBuff(ctx, u, { key: 'drums', src, duration: secs(def, 'duration') });
    }
    // Heard from the middle of the lane.
    const pts = ctx.state.map.lanes[cmd.lane!]!.pts, mid = Math.floor(pts.length / 4) * 2;
    return { x: pts[mid]!, z: pts[mid + 1]! };
  },

  beacon(ctx, p, def, cmd) {
    const h = commanderHero(ctx, p)!;
    const { lane } = nearestLane(ctx.state, h.x, h.z);
    if (lane >= 0) sendColumn(ctx, p.team, lane, def.units ?? [], { by: p.id, from: cmd.key, at: { x: h.x, z: h.z } });
    return h;
  },

  dominate(ctx, p, def, cmd) {
    const t = target(ctx, cmd), was = t.team;
    t.team = p.team as Team;
    t.by = p.id;
    t.from = cmd.key;
    t.atkTarget = 0;
    t.orders = joinLane(ctx.state, p.team as Team, t.x, t.z);
    t.hp = maxHp(t); // Marionette: healed in full on taking it (and hitting harder: the buff)
    addBuff(ctx, t, { key: 'dominated', src: { id: p.hero ?? t.id, owner: p.id }, duration: secs(def, 'duration'), value: was });
    return t;
  },
};

/** Every tick: Hex Wards slow the enemies near them. */
export function tickOrders(ctx: Ctx): void {
  const r = ABILITIES.hexWard.radius, slow = atLevel(ABILITIES.hexWard.values.slow, 1);
  for (const w of ctx.state.units) {
    if (w.dead || w.kind !== 'hexWard') continue;
    for (const o of ctx.state.units) {
      if (o.dead || o.team === w.team || o.team === NEUTRAL || unitDef(o.kind).category === 'structure') continue;
      if (Math.hypot(o.x - w.x, o.z - w.z) > r + unitDef(o.kind).radius) continue;
      addBuff(ctx, o, { key: 'slow', src: { id: w.id, owner: w.owner }, duration: 0.25, value: slow });
    }
  }
}

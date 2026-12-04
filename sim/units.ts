// Creating, finding, damaging and removing units.

import { RULES } from '../shared/data/rules';
import { armorMultiplier, unitDef } from '../shared/data/units';
import type { DamageKind, EntityId, PlayerId, SimEvent, Team } from '../shared/protocol';
import { TICK_RATE } from '../shared/protocol';
import { forNear } from './spatial';
import { ATK_NONE, type Order, type State, type Unit } from './state';
import type { Ctx } from './world';

export interface UnitSpawn {
  kind: string;
  team: Team;
  x: number;
  z: number;
  owner?: PlayerId | null;
  facing?: number;
  tier?: number;
  orders?: Order[];
}

export function spawnUnit(state: State, s: UnitSpawn, events: SimEvent[]): Unit {
  const def = unitDef(s.kind);
  const u: Unit = {
    id: state.nextId++,
    kind: s.kind,
    team: s.team,
    owner: s.owner ?? null,
    tier: s.tier ?? 0,
    x: s.x,
    z: s.z,
    facing: s.facing ?? 0,
    hp: def.hp,
    orders: s.orders ?? [],
    path: null,
    pathI: 0,
    pathGx: 0,
    pathGz: 0,
    stuckT: 0,
    atkPhase: ATK_NONE,
    atkT: 0,
    atkTarget: 0,
    cd: 0,
    anim: 'idle',
    animT: 0,
    dead: false,
  };
  // ids only grow, so pushing keeps the array in id order.
  state.units.push(u);
  if (def.category === 'hero' && u.owner !== null) {
    const p = state.players.find((pl) => pl.id === u.owner);
    if (p) p.hero = u.id;
  }
  events.push({ t: 'spawn', id: u.id });
  return u;
}

/** Binary search: units are kept sorted by id. */
export function findUnit(state: State, id: EntityId): Unit | undefined {
  const us = state.units;
  let lo = 0, hi = us.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1, u = us[mid]!;
    if (u.id === id) return u;
    if (u.id < id) lo = mid + 1;
    else hi = mid - 1;
  }
  return undefined;
}

/** A live unit with this id, or undefined. */
export function findLive(state: State, id: EntityId): Unit | undefined {
  const u = findUnit(state, id);
  return u && !u.dead ? u : undefined;
}

/** Distance between the edges of two units (negative if they overlap). */
export function edgeDist(a: Unit, b: Unit): number {
  return Math.hypot(a.x - b.x, a.z - b.z) - unitDef(a.kind).radius - unitDef(b.kind).radius;
}

/** Structures whose team still has a live structure of the tier below. */
export function computeInvulnerable(state: State): Set<EntityId> {
  const standing = new Set<string>();
  for (const u of state.units) if (!u.dead && u.tier > 0) standing.add(`${u.team}:${u.tier}`);
  const out = new Set<EntityId>();
  for (const u of state.units) if (u.tier > 1 && standing.has(`${u.team}:${u.tier - 1}`)) out.add(u.id);
  return out;
}

export interface Attacker {
  id: EntityId;
  owner: PlayerId | null;
}

export function dealDamage(ctx: Ctx, src: Attacker, dst: Unit, raw: number, kind: DamageKind): void {
  if (dst.dead || ctx.invulnerable.has(dst.id)) return;
  const amount = kind === 'physical' ? raw * armorMultiplier(unitDef(dst.kind).armor) : raw;
  dst.hp -= amount;
  ctx.events.push({ t: 'hit', src: src.id, dst: dst.id, amount, kind });
  if (dst.hp > 0) return;

  dst.hp = 0;
  dst.dead = true;
  dst.anim = 'dead';
  const def = unitDef(dst.kind);
  ctx.events.push({ t: 'death', id: dst.id, killer: src.id, bounty: def.bounty });

  // Last hit: the killer's player gets the bounty (never for killing your own side).
  const p = src.owner === null ? undefined : ctx.state.players.find((pl) => pl.id === src.owner);
  if (p && p.team !== dst.team && def.bounty > 0) {
    p.gold += def.bounty;
    p.lastHits++;
    ctx.events.push({ t: 'gold', player: p.id, amount: def.bounty, x: dst.x, z: dst.z });
  }
  if (dst.kind === 'core' && ctx.state.winner === null) {
    const winner = (1 - dst.team) as Team;
    ctx.state.winner = winner;
    ctx.events.push({ t: 'victory', team: winner });
  }
}

/**
 * The enemy a unit should go for within `range` (edge to edge), or undefined.
 * Heroes take the closest. Creeps and towers prefer anything over a hero.
 * Ties go to the lower id. Invulnerable structures are never chosen.
 */
export function acquireTarget(ctx: Ctx, u: Unit, range: number): Unit | undefined {
  const picky = unitDef(u.kind).category !== 'hero';
  const r = unitDef(u.kind).radius;
  let best: Unit | undefined, bestScore = Infinity;
  // The index is from the start of the tick; pad the search for units that have moved since.
  forNear(ctx.index, u.x, u.z, range + r + 3, (o) => {
    if (o.dead || o.team === u.team || ctx.invulnerable.has(o.id)) return;
    const d = edgeDist(u, o);
    if (d > range) return;
    const score = d + (picky && unitDef(o.kind).category === 'hero' ? RULES.heroAvoidance : 0);
    if (score < bestScore || (score === bestScore && best !== undefined && o.id < best.id)) {
      bestScore = score;
      best = o;
    }
  });
  return best;
}

/**
 * An enemy hero just attacked one of `victim`'s side's heroes: nearby creeps
 * and towers on the victim's side turn on the attacker for a while.
 */
export function drawAggro(ctx: Ctx, attacker: Unit, victim: Unit): void {
  const until = ctx.state.tick + Math.round(RULES.aggroTime * TICK_RATE);
  forNear(ctx.index, victim.x, victim.z, RULES.aggroRadius + 10, (o) => {
    if (o.dead || o.team !== victim.team) return;
    const def = unitDef(o.kind);
    if (!def.attack || def.category === 'hero') return;
    const reach = def.category === 'structure' ? edgeDist(o, attacker) <= def.attack.range : Math.hypot(o.x - victim.x, o.z - victim.z) <= RULES.aggroRadius;
    if (!reach) return;
    const cur = o.orders[0];
    if (cur?.t === 'attack' && cur.target === attacker.id) {
      cur.until = Math.max(cur.until ?? 0, until);
      return;
    }
    o.orders.unshift({ t: 'attack', target: attacker.id, auto: true, until });
  });
}

/** Health regeneration, and fast healing near your own core. */
export function regen(ctx: Ctx): void {
  const cores = ctx.state.map.structures.filter((s) => s.kind === 'core');
  for (const u of ctx.state.units) {
    if (u.dead) continue;
    const def = unitDef(u.kind);
    if (def.category === 'structure') continue;
    let heal = def.regen;
    const core = cores.find((c) => c.team === u.team);
    if (core && Math.hypot(u.x - core.x, u.z - core.z) <= RULES.fountainRadius) heal += def.hp * RULES.fountainHeal;
    u.hp = Math.min(def.hp, u.hp + heal * ctx.dt);
  }
}

/** Remove units that died this tick. A dead hero's player starts the respawn clock. */
export function removeDead(state: State): void {
  if (!state.units.some((u) => u.dead)) return;
  for (const p of state.players) {
    if (p.hero !== null && findUnit(state, p.hero)?.dead) {
      p.hero = null;
      p.respawnAt = state.tick + Math.round(RULES.respawn * TICK_RATE);
    }
  }
  state.units = state.units.filter((u) => !u.dead);
}

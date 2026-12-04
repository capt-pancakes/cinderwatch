// Creating, finding, damaging and removing units.

import { armorMultiplier, unitDef } from '../shared/data/units';
import type { DamageKind, EntityId, PlayerId, Team } from '../shared/protocol';
import { ATK_NONE, type State, type Unit } from './state';
import type { Ctx } from './world';

export interface UnitSpawn {
  kind: string;
  team: Team;
  x: number;
  z: number;
  owner?: PlayerId | null;
  facing?: number;
}

export function spawnUnit(state: State, s: UnitSpawn, events: { push(e: { t: 'spawn'; id: EntityId }): void }): Unit {
  const def = unitDef(s.kind);
  const u: Unit = {
    id: state.nextId++,
    kind: s.kind,
    team: s.team,
    owner: s.owner ?? null,
    x: s.x,
    z: s.z,
    facing: s.facing ?? 0,
    hp: def.hp,
    orders: [],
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
  if (def.hero && u.owner !== null) {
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

export function dealDamage(ctx: Ctx, src: EntityId, dst: Unit, raw: number, kind: DamageKind): void {
  if (dst.dead) return;
  const amount = kind === 'physical' ? raw * armorMultiplier(unitDef(dst.kind).armor) : raw;
  dst.hp -= amount;
  ctx.events.push({ t: 'hit', src, dst: dst.id, amount, kind });
  if (dst.hp <= 0) {
    dst.hp = 0;
    dst.dead = true;
    dst.anim = 'dead';
    ctx.events.push({ t: 'death', id: dst.id, killer: src, bounty: unitDef(dst.kind).bounty });
  }
}

/** The closest live enemy within `range` (edge to edge), ties going to the lower id. */
export function nearestEnemy(state: State, u: Unit, range: number): Unit | undefined {
  let best: Unit | undefined, bestD = Infinity;
  for (const o of state.units) {
    if (o.dead || o.team === u.team) continue;
    const d = edgeDist(u, o);
    if (d <= range && d < bestD) {
      bestD = d;
      best = o;
    }
  }
  return best;
}

/** Remove units that died this tick, and forget their players' heroes. */
export function removeDead(state: State): void {
  if (!state.units.some((u) => u.dead)) return;
  for (const p of state.players) {
    if (p.hero !== null && findUnit(state, p.hero)?.dead) p.hero = null;
  }
  state.units = state.units.filter((u) => !u.dead);
}

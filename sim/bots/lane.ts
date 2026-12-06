// Life in lane: last hits, clearing waves, pushing structures, and where to
// stand along the lane.

import { armorMultiplier, unitDef } from '../../shared/data/units';
import type { Command } from '../../shared/protocol';
import type { Unit } from '../state';
import { armor, attackDamage, moveSpeed } from '../stats';
import { edgeDist } from '../units';
import { attackDps } from './fight';
import { dist, hpFrac, range, SIGHT, tanked, targetOf, TOWER_PAD, towerCovering, type View } from './view';

// ------------------------------------------------------------------ farming and pushing

/** Integer hash: whether this bot fumbles the last hit on this creep is decided once, not re-rolled each think. */
function fumbles(v: View, creep: Unit): boolean {
  let h = (creep.id * 2654435761 + v.b.player * 40503 + 977) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
  h = (h ^ (h >>> 13)) >>> 0;
  return h / 4294967296 >= v.t.lastHit;
}

/**
 * A creep to last-hit: `strike` when a blow started now would land the
 * killing hit, otherwise one that soon will be, to get into range of.
 */
export function lastHit(v: View): { c: Unit; strike: boolean } | undefined {
  const { me } = v, atk = unitDef(me.kind).attack!;
  const towers = v.ctx.state.units.filter((u) => u.kind === 'tower' && u.team === me.team && !u.dead);
  let strike: Unit | undefined, soon: Unit | undefined;
  for (const c of v.foeCreeps) {
    const gap = Math.max(0, edgeDist(me, c) - atk.range);
    if (gap > 5 || fumbles(v, c)) continue;
    const tw = towerCovering(v, c.x, c.z, 0);
    if (tw && !tanked(v, tw)) continue;
    // Damage the creep will take from our side before our blow lands.
    const travel = gap / moveSpeed(me) + atk.windup + (atk.projectileSpeed ? Math.max(0, edgeDist(me, c)) / atk.projectileSpeed : 0);
    let dps = 0;
    for (const a of [...v.allyCreeps, ...towers]) if (targetOf(a) === c.id) dps += attackDps(a, c);
    const hpAtHit = c.hp - dps * travel;
    const blow = attackDamage(me) * armorMultiplier(armor(c));
    if (hpAtHit <= blow && gap <= 2.5) {
      if (!strike || c.hp < strike.hp) strike = c;
    } else if (hpAtHit <= blow * 2.5 && gap > 0.2) {
      if (!soon || c.hp < soon.hp) soon = c;
    }
  }
  if (strike) return { c: strike, strike: true };
  return soon ? { c: soon, strike: false } : undefined;
}

/** A spot just within attack range of `c`, on our side of it. */
export function besides(v: View, c: Unit): Command | null {
  const d = dist(c, v.me) || 1, keep = range(v.me) + unitDef(c.kind).radius + unitDef(v.me.kind).radius - 0.2;
  if (d <= keep) return null;
  const k = (d - keep) / d;
  return { t: 'move', unit: v.me.id, x: v.me.x + (c.x - v.me.x) * k, z: v.me.z + (c.z - v.me.z) * k };
}

/**
 * A tower close to falling that we can take down alone, comfortably before it
 * (and the creeps around) would take us down, with no enemy hero to interfere.
 */
export function canFinish(v: View, tower: Unit): boolean {
  const { me } = v;
  if (v.ctx.invulnerable.has(tower.id) || v.foeHeroes.some((h) => dist(h, me) < 10)) return false;
  if (hpFrac(me) < 0.5) return false;
  const kill = (tower.hp + 1) / Math.max(1e-6, attackDps(me, tower)) + edgeDist(me, tower) / moveSpeed(me);
  let dps = attackDps(tower, me);
  for (const c of v.foeCreeps) if (dist(c, tower) < 8) dps += attackDps(c, me) * 0.5;
  // With every enemy hero dead there's no one to punish a dive: cut it closer.
  return kill < (me.hp / dps) * (v.open ? 0.85 : 0.5);
}

/**
 * An enemy creep to hit even though it isn't a last hit: one attacking our
 * tower, or any within reach when no enemy hero is around to punish us for
 * pushing. The weakest first, so they drop quickly.
 */
export function clearTarget(v: View): Unit | undefined {
  const { me } = v;
  const towers = v.ctx.state.units.filter((u) => u.kind === 'tower' && u.team === me.team && !u.dead);
  const free = !v.foeHeroes.length;
  let best: Unit | undefined;
  for (const c of v.foeCreeps) {
    if (edgeDist(me, c) > range(me) + 3) continue;
    const tw = towerCovering(v, c.x, c.z, 0);
    if (tw && !tanked(v, tw)) continue;
    const sieging = towers.some((t) => targetOf(c) === t.id || edgeDist(c, t) <= range(t));
    if (!free && !sieging) continue;
    if (!best || c.hp < best.hp) best = c;
  }
  return best;
}

/** An enemy structure to hit: a tower our creeps are tanking, or the core, unless a healthy enemy hero defends it. */
export function pushTarget(v: View): Unit | undefined {
  const { me } = v;
  for (const s of v.foeStructures) {
    if (v.ctx.invulnerable.has(s.id) || dist(s, me) > (v.open ? SIGHT : 10)) continue;
    if (s.kind === 'tower' && !tanked(v, s)) continue;
    // A tower with its hero beside it is a fight; the core can't hit back, so only our health matters.
    const defended = v.foeHeroes.some((h) => dist(h, me) < 7 && hpFrac(h) > 0.3);
    if (defended && (s.kind === 'tower' || hpFrac(me) < 0.5)) continue;
    return s;
  }
  return undefined;
}

// ------------------------------------------------------------------ positioning

/** How far along the lane a point is, in waypoints, counted toward the enemy. */
export function progress(v: View, x: number, z: number): number {
  const pts = v.lane, n = pts.length / 2;
  if (n < 2) return 0;
  let bi = 0, bd = Infinity;
  for (let i = 0; i < n; i++) {
    const d = (pts[2 * i]! - x) ** 2 + (pts[2 * i + 1]! - z) ** 2;
    if (d < bd) {
      bd = d;
      bi = i;
    }
  }
  // Refine onto the neighbouring segment it projects onto.
  let f = bi;
  for (const j of [bi - 1, bi]) {
    if (j < 0 || j + 1 >= n) continue;
    const ax = pts[2 * j]!, az = pts[2 * j + 1]!, dx = pts[2 * j + 2]! - ax, dz = pts[2 * j + 3]! - az;
    const s = ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz);
    if (s >= 0 && s <= 1) f = j + s;
  }
  return v.dir === 1 ? f : n - 1 - f;
}

/** The point on the lane at a progress value (counted toward the enemy). */
function laneAt(v: View, f: number): { x: number; z: number } {
  const pts = v.lane, n = pts.length / 2;
  if (n < 2) return { x: v.me.x, z: v.me.z };
  const g = Math.max(0, Math.min(n - 1, v.dir === 1 ? f : n - 1 - f));
  const i = Math.min(n - 2, Math.floor(g)), s = g - i;
  return { x: pts[2 * i]! + (pts[2 * i + 2]! - pts[2 * i]!) * s, z: pts[2 * i + 1]! + (pts[2 * i + 3]! - pts[2 * i + 1]!) * s };
}

/** Walk to a progress value along the lane, unless already there. */
export function laneMove(v: View, f: number): Command | null {
  const p = laneAt(v, f);
  return dist(p, v.me) > 1 ? { t: 'move', unit: v.me.id, x: p.x, z: p.z } : null;
}

/** Back off along the lane until out of the tower's reach. */
export function stepBack(v: View, tower: Unit): Command | null {
  let f = progress(v, v.me.x, v.me.z);
  for (let k = 0; k < 20; k++) {
    f -= 0.5;
    const p = laneAt(v, f);
    if (Math.hypot(p.x - tower.x, p.z - tower.z) - unitDef(tower.kind).radius > range(tower) + TOWER_PAD + 1) break;
  }
  return laneMove(v, f);
}

/**
 * Where to wait: a little behind our creeps' front line (further back for a
 * ranged hero), or by our outermost tower when there are none. Never inside an
 * enemy tower's reach that our creeps aren't tanking.
 */
export function position(v: View): Command | null {
  const { me } = v;
  let front = -Infinity;
  for (const c of v.allyCreeps) front = Math.max(front, progress(v, c.x, c.z));
  const ranged = range(me) > 2;
  let f: number;
  // With the enemy hero dead, walk right up with the wave.
  if (front > -Infinity) f = front - (v.open ? 0.3 : ranged ? 1.6 : 0.6);
  else {
    // No wave: wait just behind our outermost standing tower, or at home.
    let tf = -Infinity;
    for (const s of v.allyTowers) tf = Math.max(tf, progress(v, s.x, s.z));
    const home = v.ctx.state.map.spawns[me.team]!;
    f = tf > -Infinity ? tf - 1 : progress(v, home.x, home.z);
  }
  for (let k = 0; k < 40; k++) {
    const p = laneAt(v, f), tw = towerCovering(v, p.x, p.z);
    if (!tw || tanked(v, tw)) break;
    f -= 0.5;
  }
  const p = laneAt(v, f);
  // Busy hitting something close to where we want to be: let it carry on.
  if (me.orders[0]?.t === 'attack' && dist(p, me) < 4) return null;
  return dist(p, me) > 1.5 ? { t: 'move', unit: me.id, x: p.x, z: p.z } : null;
}

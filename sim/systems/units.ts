// Each unit's turn: pick up fights, carry out its current order, and run the attack cycle.

import { unitDef, type AttackDef } from '../../shared/data/units';
import { removeBuff } from '../buffs';
import { ATK_BACKSWING, ATK_NONE, ATK_WINDUP, type Order, type Unit } from '../state';
import { castAim, castPoint, fireCast } from '../abilities';
import { attackLanded, attackLaunched } from '../passives';
import { RULES } from '../../shared/data/rules';
import { attackDamage, attackInterval, isDisabled, maxHp } from '../stats';
import { acquireTarget, dealDamage, drawAggro, edgeDist, findLive } from '../units';
import type { Ctx } from '../world';
import { seen } from '../vision';
import { NEUTRAL } from '../../shared/protocol';
import { clearPath, facingTo, moveToward, turnToward } from './movement';
import { forNear } from '../spatial';

/** Must face within this angle of the target to start an attack. */
const ATTACK_ARC = 0.35;
/** A swing still lands if the target slipped this much further than range during the windup. */
const RANGE_GRACE = 1.0;
/** Units that picked a fight themselves give up once the target is this far beyond acquire range. */
const AUTO_LEASH = 1.5;
/** Creeps move on to their next lane waypoint once this close to the current one. */
const WAYPOINT_REACHED = 2;

const MOVE = { arrive: 0.05, repath: 0.5 };
const CHASE = { arrive: 0, repath: 0.75 };
const LANE = { arrive: 0.3, repath: 0.5 };

export function updateUnits(ctx: Ctx): void {
  for (const u of ctx.state.units) if (!u.dead) updateUnit(ctx, u);
}

function updateUnit(ctx: Ctx, u: Unit): void {
  const def = unitDef(u.kind), dt = ctx.dt, atk = def.attack;
  u.cd = Math.max(0, u.cd - dt);
  const animBefore = u.anim;
  forgetLost(ctx, u);

  // Stunned, thrown or charging: no orders, and any swing or cast is lost.
  // The orders stay, and carry on afterwards.
  if (isDisabled(u)) {
    if (u.atkPhase === ATK_WINDUP) u.cd = 0;
    u.atkPhase = ATK_NONE;
    u.castT = 0;
    clearPath(u);
    u.anim = 'stun';
    u.animT = u.anim === animBefore ? u.animT + dt : 0;
    return;
  }
  // A cast is only in progress while it is still the current order.
  if (u.castT > 0 && u.orders[0]?.t !== 'cast') u.castT = 0;

  // Idle, attack-moving and lane-walking units pick fights with enemies that come close.
  const first = u.orders[0];
  // Only attack-moving picks on neutrals: a camp isn't drawn into a fight by a passing wave.
  if (atk && (!first || first.t === 'attackMove' || first.t === 'lane')) {
    const e = acquireTarget(ctx, u, def.speed === 0 ? atk.range : def.acquireRange, first?.t === 'attackMove');
    if (e) u.orders.unshift({ t: 'attack', target: e.id, auto: true });
  } else if (atk && first?.t === 'attack' && first.auto && first.until === undefined && u.owner === null && def.category === 'creep') {
    // A lane mob that picked a hero itself drops it for an enemy mob as soon as one comes in reach
    // (mobs first). One answering a hero that hit it (an order with an end time) stays on it.
    const cur = findLive(ctx.state, first.target);
    if (cur && unitDef(cur.kind).category === 'hero') {
      const e = acquireTarget(ctx, u, def.acquireRange, false);
      if (e && unitDef(e.kind).category === 'creep') first.target = e.id;
    }
  }

  let engaged = false;
  for (let guard = 0; guard < 4; guard++) {
    const o = u.orders[0];
    if (!o) break;
    if (o.t === 'move' || o.t === 'attackMove') {
      if (moveToward(ctx, u, o.x, o.z, MOVE) === 'arrived') nextOrder(u);
      break;
    }
    if (o.t === 'lane') {
      walkLane(ctx, u, o);
      break;
    }
    if (o.t === 'camp') {
      // Home, or walking back to it, healing on the way.
      if (Math.hypot(u.x - o.x, u.z - o.z) > 0.4) {
        moveToward(ctx, u, o.x, o.z, MOVE);
        u.hp = Math.min(maxHp(u), u.hp + maxHp(u) * RULES.campHeal * dt);
      } else clearPath(u);
      break;
    }
    if (o.t === 'patrol') {
      // On its rounds: the next waypoint of its loop, then the one after. It heals as it goes, like a camp walking home.
      const path = ctx.state.map.camps?.[o.camp]?.path;
      if (!path?.length) {
        nextOrder(u);
        continue;
      }
      const n = path.length / 2, wx = path[2 * (o.i % n)]!, wz = path[2 * (o.i % n) + 1]!;
      if (moveToward(ctx, u, wx, wz, LANE) === 'arrived') o.i = (o.i + 1) % n;
      u.hp = Math.min(maxHp(u), u.hp + maxHp(u) * RULES.campHeal * dt);
      break;
    }
    if (o.t === 'cast') {
      if (castOrder(ctx, u, o)) continue; // done or impossible: on to the next order
      break;
    }
    if (!atk) {
      nextOrder(u); // can't attack or hold: drop it
      continue;
    }
    if (o.t === 'hold') {
      const keep = findLive(ctx.state, u.atkTarget);
      const t = keep && keep.team !== u.team && !ctx.invulnerable.has(keep.id) && edgeDist(u, keep) <= atk.range ? keep : acquireTarget(ctx, u, atk.range, false);
      if (t) engaged = engage(ctx, u, atk, t, false, false);
      break;
    }
    // attack
    const t = findLive(ctx.state, o.target);
    const expired = o.until !== undefined && ctx.state.tick > o.until;
    const fled = t && o.auto && edgeDist(u, t) > (def.speed === 0 ? atk.range : def.acquireRange + AUTO_LEASH);
    // Neutrals give up once drawn too far from their camp (a patrol: from its route).
    const leashed = u.camp >= 0 && fromHome(ctx, u) > RULES.campLeash;
    if (!t || expired || fled || leashed || ctx.invulnerable.has(t.id)) {
      nextOrder(u);
      continue; // carry on with whatever was queued underneath, this same tick
    }
    engaged = engage(ctx, u, atk, t, def.speed > 0, !o.auto);
    if (!engaged && def.speed === 0) nextOrder(u); // a tower can't follow
    break;
  }

  // Doing anything other than attacking cancels the swing. A cancelled windup
  // gives the attack back (no damage, no cooldown spent); a cancelled backswing costs nothing.
  if (!engaged && u.atkPhase !== ATK_NONE) {
    if (u.atkPhase === ATK_WINDUP) u.cd = 0;
    u.atkPhase = ATK_NONE;
  }
  if (atk) runAttack(ctx, u, atk);

  u.anim = u.castT > 0 ? 'cast' : u.atkPhase !== ATK_NONE ? 'attack' : ctx.moved.has(u.id) ? 'move' : 'idle';
  u.animT = u.anim === animBefore ? u.animT + dt : 0;
}

/**
 * The target of the current attack has slipped into the fog: give up on it.
 * One the player chose is followed to where it was last seen. Checked every
 * tick, even while stunned, so "last seen" is where it actually vanished.
 * (Neutrals have no fog.)
 */
function forgetLost(ctx: Ctx, u: Unit): void {
  const o = u.orders[0];
  if (o?.t !== 'attack' || u.team === NEUTRAL) return;
  const t = findLive(ctx.state, o.target);
  if (!t || seen(ctx, u.team, t)) return;
  nextOrder(u);
  if (!o.auto && unitDef(u.kind).speed > 0) u.orders.unshift({ t: 'move', x: t.x, z: t.z });
}

/** How far a neutral is from home: its camp, or the nearest point of its patrol route. */
function fromHome(ctx: Ctx, u: Unit): number {
  const c = ctx.state.map.camps?.[u.camp];
  if (!c) return 0;
  if (!c.path) return Math.hypot(u.x - c.x, u.z - c.z);
  let best = Infinity;
  for (let k = 0; k < c.path.length; k += 2) best = Math.min(best, Math.hypot(u.x - c.path[k]!, u.z - c.path[k + 1]!));
  return best;
}

function nextOrder(u: Unit): void {
  u.orders.shift();
  clearPath(u);
}

/** Follow the lane, each creep keeping to its own line a little to one side. */
function walkLane(ctx: Ctx, u: Unit, o: Extract<Order, { t: 'lane' }>): void {
  const pts = ctx.state.map.lanes[o.lane]?.pts;
  if (!pts) return;
  const n = pts.length / 2;
  const at = (i: number) => {
    const k = Math.max(0, Math.min(n - 1, i));
    const a = Math.max(0, k - 1), b = Math.min(n - 1, k + 1);
    const dx = pts[2 * b]! - pts[2 * a]!, dz = pts[2 * b + 1]! - pts[2 * a + 1]!, l = Math.hypot(dx, dz) || 1;
    // Offset sideways from the centre line, so a wave walks as a loose column.
    return { x: pts[2 * k]! - (dz / l) * o.off, z: pts[2 * k + 1]! + (dx / l) * o.off };
  };
  const dist = (p: { x: number; z: number }) => Math.hypot(p.x - u.x, p.z - u.z);
  // After a fight the creep may have been dragged along or across the lane:
  // skip ahead past any waypoints it is already beyond.
  while (o.i + o.dir >= 0 && o.i + o.dir < n && dist(at(o.i + o.dir)) < dist(at(o.i))) o.i += o.dir;
  let p = at(o.i);
  if (dist(p) < WAYPOINT_REACHED && o.i + o.dir >= 0 && o.i + o.dir < n) {
    o.i += o.dir;
    p = at(o.i);
  }
  moveToward(ctx, u, p.x, p.z, LANE);
}

/** Melee attackers pick their spot round a target only this close to it; further off they just head for it. */
const SURROUND = 4;

/**
 * Where a melee unit should stand to hit `t`: on a ring round it at reach,
 * starting from the side it is coming from and turning either way (nearer
 * first, as far as a quarter turn) to the first spot no other unit of its
 * side already stands in. Null when it is still far off, or no spot is free.
 * (Not for structures: big enough to stand round without help.)
 */
function meleeSpot(ctx: Ctx, u: Unit, t: Unit, range: number): { x: number; z: number } | null {
  const ru = unitDef(u.kind).radius, rt = unitDef(t.kind).radius;
  const dx = u.x - t.x, dz = u.z - t.z, d = Math.hypot(dx, dz);
  if (d > rt + ru + SURROUND || d < 1e-6) return null;
  const R = rt + ru + range * 0.5, a0 = Math.atan2(dx, dz), step = 2 * Math.asin(Math.min(1, (ru + 0.04) / R));
  const taken = (x: number, z: number): boolean => {
    let hit = false;
    forNear(ctx.index, x, z, ru + 2, (o) => {
      if (hit || o === u || o.dead || o.team !== u.team || o === t) return;
      if (Math.hypot(o.x - x, o.z - z) < ru + unitDef(o.kind).radius - 0.02) hit = true;
    });
    return hit;
  };
  // The near half of the ring only: never a long walk round to the far side.
  for (let k = 0; k * step <= Math.PI / 2; k++) {
    for (const sgn of k === 0 ? [1] : [1, -1]) {
      const a = a0 + sgn * k * step, x = t.x + Math.sin(a) * R, z = t.z + Math.cos(a) * R;
      if (!taken(x, z)) return { x, z };
    }
  }
  return null;
}

/**
 * Close in on and attack `t`. Returns whether the unit is fighting it this tick.
 * `ordered`: the player chose this target (not an auto-attack). Only that draws creep aggro.
 */
function engage(ctx: Ctx, u: Unit, atk: AttackDef, t: Unit, mayChase: boolean, ordered: boolean): boolean {
  // Mid-swing: keep facing the target and let the windup finish, even if it steps back.
  if (u.atkPhase === ATK_WINDUP && u.atkTarget === t.id) {
    turnToward(u, facingTo(u, t.x, t.z), ctx.dt);
    return true;
  }
  if (edgeDist(u, t) > atk.range) {
    if (!mayChase) return false;
    // Melee, closing in: make for a free spot round the target rather than its middle, so a crowd surrounds it instead of queueing.
    const spot = atk.range < 1.5 && unitDef(t.kind).category !== 'structure' ? meleeSpot(ctx, u, t, atk.range) : null;
    moveToward(ctx, u, spot?.x ?? t.x, spot?.z ?? t.z, CHASE);
    return false; // chasing, not swinging: a backswing in progress is dropped
  }
  clearPath(u);
  const off = turnToward(u, facingTo(u, t.x, t.z), ctx.dt);
  if (u.atkPhase === ATK_NONE && u.cd <= 0 && off <= ATTACK_ARC) {
    u.atkPhase = ATK_WINDUP;
    u.atkT = atk.windup;
    u.atkTarget = t.id;
    u.cd = attackInterval(u);
    ctx.events.push({ t: 'attack', src: u.id, dst: t.id });
    if (ordered && unitDef(u.kind).category === 'hero' && unitDef(t.kind).category === 'hero') drawAggro(ctx, u, t);
  }
  return true;
}

function runAttack(ctx: Ctx, u: Unit, a: AttackDef): void {
  if (u.atkPhase === ATK_NONE) return;
  u.atkT -= ctx.dt;
  if (u.atkT > 1e-9) return;
  if (u.atkPhase === ATK_BACKSWING) {
    u.atkPhase = ATK_NONE;
    return;
  }
  // The windup is over: the blow lands or the projectile flies.
  const t = findLive(ctx.state, u.atkTarget);
  if (t && edgeDist(u, t) <= a.range + RANGE_GRACE) {
    let dmg = attackDamage(u, t);
    const reap = attackLaunched(ctx, u);
    // Vault's empowered shot rides on the next attack, and is used up by it.
    const focus = u.buffs.find((b) => b.key === 'focus');
    if (focus) {
      dmg *= 1 + focus.value;
      removeBuff(ctx, u, 'focus');
    }
    if (a.projectileSpeed) {
      const id = ctx.state.nextId++;
      ctx.state.projectiles.push({ id, src: u.id, team: u.team, owner: u.owner, target: t.id, x: u.x, z: u.z, tx: t.x, tz: t.z, speed: a.projectileSpeed, damage: dmg, kind: a.kind, ...(reap ? { reap } : {}) });
      ctx.events.push({ t: 'launch', src: u.id, proj: id });
    } else {
      dealDamage(ctx, u, t, dmg, a.kind);
      attackLanded(ctx, u.id, t, reap);
    }
  }
  u.atkPhase = ATK_BACKSWING;
  u.atkT = a.backswing;
}

/**
 * Carry out a cast order: walk into range, face the target, wait out the cast
 * point, then fire. Returns true once the order is finished (cast, or no
 * longer possible) and has been removed.
 */
function castOrder(ctx: Ctx, u: Unit, o: Extract<Order, { t: 'cast' }>): boolean {
  const aim = castAim(ctx, u, o);
  if (!aim) {
    u.castT = 0;
    nextOrder(u);
    return true;
  }
  if (u.castT <= 0 && !aim.inRange) {
    moveToward(ctx, u, aim.x, aim.z, CHASE);
    return false;
  }
  clearPath(u);
  const self = aim.x === u.x && aim.z === u.z;
  const off = self ? 0 : turnToward(u, facingTo(u, aim.x, aim.z), ctx.dt);
  if (u.castT <= 0) {
    if (off > ATTACK_ARC) return false; // still turning
    u.castT = Math.max(ctx.dt, castPoint(ctx, u, o.slot));
  }
  u.castT -= ctx.dt;
  if (u.castT > 1e-9) return false;
  u.castT = 0;
  fireCast(ctx, u, o);
  nextOrder(u);
  return true;
}

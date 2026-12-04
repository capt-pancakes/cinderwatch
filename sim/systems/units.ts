// Each unit's turn: pick up fights, carry out its current order, and run the attack cycle.

import { unitDef, type AttackDef } from '../../shared/data/units';
import { ATK_BACKSWING, ATK_NONE, ATK_WINDUP, type Order, type Unit } from '../state';
import { acquireTarget, dealDamage, drawAggro, edgeDist, findLive } from '../units';
import type { Ctx } from '../world';
import { clearPath, facingTo, moveToward, turnToward } from './movement';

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

  // Idle, attack-moving and lane-walking units pick fights with enemies that come close.
  const first = u.orders[0];
  if (atk && (!first || first.t === 'attackMove' || first.t === 'lane')) {
    const e = acquireTarget(ctx, u, def.speed === 0 ? atk.range : def.acquireRange);
    if (e) u.orders.unshift({ t: 'attack', target: e.id, auto: true });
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
    if (!atk) {
      nextOrder(u); // can't attack or hold: drop it
      continue;
    }
    if (o.t === 'hold') {
      const keep = findLive(ctx.state, u.atkTarget);
      const t = keep && keep.team !== u.team && !ctx.invulnerable.has(keep.id) && edgeDist(u, keep) <= atk.range ? keep : acquireTarget(ctx, u, atk.range);
      if (t) engaged = engage(ctx, u, atk, t, false, false);
      break;
    }
    // attack
    const t = findLive(ctx.state, o.target);
    const expired = o.until !== undefined && ctx.state.tick > o.until;
    const fled = t && o.auto && edgeDist(u, t) > (def.speed === 0 ? atk.range : def.acquireRange + AUTO_LEASH);
    if (!t || expired || fled || ctx.invulnerable.has(t.id)) {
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

  u.anim = u.atkPhase !== ATK_NONE ? 'attack' : ctx.moved.has(u.id) ? 'move' : 'idle';
  u.animT = u.anim === animBefore ? u.animT + dt : 0;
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
    moveToward(ctx, u, t.x, t.z, CHASE);
    return false; // chasing, not swinging: a backswing in progress is dropped
  }
  clearPath(u);
  const off = turnToward(u, facingTo(u, t.x, t.z), ctx.dt);
  if (u.atkPhase === ATK_NONE && u.cd <= 0 && off <= ATTACK_ARC) {
    u.atkPhase = ATK_WINDUP;
    u.atkT = atk.windup;
    u.atkTarget = t.id;
    u.cd = atk.interval;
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
    if (a.projectileSpeed) {
      const id = ctx.state.nextId++;
      ctx.state.projectiles.push({ id, src: u.id, team: u.team, owner: u.owner, target: t.id, x: u.x, z: u.z, tx: t.x, tz: t.z, speed: a.projectileSpeed, damage: a.damage, kind: a.kind });
      ctx.events.push({ t: 'launch', src: u.id, proj: id });
    } else {
      dealDamage(ctx, u, t, a.damage, a.kind);
    }
  }
  u.atkPhase = ATK_BACKSWING;
  u.atkT = a.backswing;
}

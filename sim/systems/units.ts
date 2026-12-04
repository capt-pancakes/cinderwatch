// Each unit's turn: pick up fights, carry out its current order, and run the attack cycle.

import { unitDef, type UnitDef } from '../../shared/data/units';
import { ATK_BACKSWING, ATK_NONE, ATK_WINDUP, type Unit } from '../state';
import { dealDamage, edgeDist, findLive, nearestEnemy } from '../units';
import type { Ctx } from '../world';
import { clearPath, facingTo, moveToward, turnToward } from './movement';

/** Must face within this angle of the target to start an attack. */
const ATTACK_ARC = 0.35;
/** A swing still lands if the target slipped this much further than range during the windup. */
const RANGE_GRACE = 1.0;
/** Units that picked a fight themselves give up once the target is this far beyond acquire range. */
const AUTO_LEASH = 1.5;

const MOVE = { arrive: 0.05, repath: 0.5 };
const CHASE = { arrive: 0, repath: 0.75 };

export function updateUnits(ctx: Ctx): void {
  for (const u of ctx.state.units) if (!u.dead) updateUnit(ctx, u);
}

function updateUnit(ctx: Ctx, u: Unit): void {
  const def = unitDef(u.kind), dt = ctx.dt;
  u.cd = Math.max(0, u.cd - dt);
  const animBefore = u.anim;

  // Idle and attack-moving units pick fights with enemies that come close.
  const first = u.orders[0];
  if (!first || first.t === 'attackMove') {
    const e = nearestEnemy(ctx.state, u, def.acquireRange);
    if (e) u.orders.unshift({ t: 'attack', target: e.id, auto: true });
  }

  let engaged = false;
  for (let guard = 0; guard < 4; guard++) {
    const o = u.orders[0];
    if (!o) break;
    if (o.t === 'move') {
      if (moveToward(ctx, u, o.x, o.z, MOVE) === 'arrived') nextOrder(u);
      break;
    }
    if (o.t === 'attackMove') {
      if (moveToward(ctx, u, o.x, o.z, MOVE) === 'arrived') nextOrder(u);
      break;
    }
    if (o.t === 'hold') {
      const keep = findLive(ctx.state, u.atkTarget);
      const t = keep && keep.team !== u.team && edgeDist(u, keep) <= def.attack.range ? keep : nearestEnemy(ctx.state, u, def.attack.range);
      if (t) engaged = engage(ctx, u, def, t, false);
      break;
    }
    // attack
    const t = findLive(ctx.state, o.target);
    if (!t || (o.auto && edgeDist(u, t) > def.acquireRange + AUTO_LEASH)) {
      nextOrder(u);
      continue; // carry on with whatever was queued underneath, this same tick
    }
    engaged = engage(ctx, u, def, t, true);
    break;
  }

  // Doing anything other than attacking cancels the swing. A cancelled windup
  // gives the attack back (no damage, no cooldown spent); a cancelled backswing costs nothing.
  if (!engaged && u.atkPhase !== ATK_NONE) {
    if (u.atkPhase === ATK_WINDUP) u.cd = 0;
    u.atkPhase = ATK_NONE;
  }
  runAttack(ctx, u, def);

  u.anim = u.atkPhase !== ATK_NONE ? 'attack' : ctx.moved.has(u.id) ? 'move' : 'idle';
  u.animT = u.anim === animBefore ? u.animT + dt : 0;
}

function nextOrder(u: Unit): void {
  u.orders.shift();
  clearPath(u);
}

/** Close in on and attack `t`. Returns whether the unit is fighting it this tick. */
function engage(ctx: Ctx, u: Unit, def: UnitDef, t: Unit, mayChase: boolean): boolean {
  // Mid-swing: keep facing the target and let the windup finish, even if it steps back.
  if (u.atkPhase === ATK_WINDUP && u.atkTarget === t.id) {
    turnToward(u, facingTo(u, t.x, t.z), ctx.dt);
    return true;
  }
  if (edgeDist(u, t) > def.attack.range) {
    if (!mayChase) return false;
    moveToward(ctx, u, t.x, t.z, CHASE);
    return false; // chasing, not swinging: a backswing in progress is dropped
  }
  clearPath(u);
  const off = turnToward(u, facingTo(u, t.x, t.z), ctx.dt);
  if (u.atkPhase === ATK_NONE && u.cd <= 0 && off <= ATTACK_ARC) {
    u.atkPhase = ATK_WINDUP;
    u.atkT = def.attack.windup;
    u.atkTarget = t.id;
    u.cd = def.attack.interval;
    ctx.events.push({ t: 'attack', src: u.id, dst: t.id });
  }
  return true;
}

function runAttack(ctx: Ctx, u: Unit, def: UnitDef): void {
  if (u.atkPhase === ATK_NONE) return;
  u.atkT -= ctx.dt;
  if (u.atkT > 1e-9) return;
  if (u.atkPhase === ATK_BACKSWING) {
    u.atkPhase = ATK_NONE;
    return;
  }
  // The windup is over: the blow lands or the arrow flies.
  const t = findLive(ctx.state, u.atkTarget);
  if (t && edgeDist(u, t) <= def.attack.range + RANGE_GRACE) {
    const a = def.attack;
    if (a.projectileSpeed) {
      const id = ctx.state.nextId++;
      ctx.state.projectiles.push({ id, src: u.id, team: u.team, target: t.id, x: u.x, z: u.z, tx: t.x, tz: t.z, speed: a.projectileSpeed, damage: a.damage, kind: a.kind });
      ctx.events.push({ t: 'launch', src: u.id, proj: id });
    } else {
      dealDamage(ctx, u.id, t, a.damage, a.kind);
    }
  }
  u.atkPhase = ATK_BACKSWING;
  u.atkT = def.attack.backswing;
}

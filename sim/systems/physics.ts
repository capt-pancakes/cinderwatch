// Units push each other apart so they don't stack, and projectiles fly.

import { isBlocked } from '../../shared/map/grid';
import { unitDef } from '../../shared/data/units';
import { ATK_NONE, type Unit } from '../state';
import { buildIndex, forNear } from '../spatial';
import { attackLanded } from '../passives';
import { dealDamage, findLive } from '../units';
import type { Ctx } from '../world';

/** How readily a unit gets shoved: walkers give way, fighters and holders stand firm. */
function give(ctx: Ctx, u: Unit): number {
  if (unitDef(u.kind).speed === 0) return 0; // structures never budge
  if (ctx.moved.has(u.id)) return 1;
  if (u.atkPhase !== ATK_NONE || u.orders[0]?.t === 'hold') return 0.1;
  return 0.4;
}

/**
 * Pairs that don't push each other: a hero and its own side's creeps (lane
 * mobs, summons, wards). A hero walks through its own wave instead of
 * shoving it about; enemies still block it.
 */
export function passThrough(a: Unit, b: Unit): boolean {
  if (a.team !== b.team) return false;
  const ca = unitDef(a.kind).category, cb = unitDef(b.kind).category;
  return (ca === 'hero' && cb === 'creep') || (ca === 'creep' && cb === 'hero');
}

/** The largest unit radius, so neighbour searches reach far enough. */
const MAX_RADIUS = 2;

/** Resolve overlaps between nearby units. */
export function separate(ctx: Ctx): void {
  const grid = ctx.world.grid, idx = buildIndex(ctx.state.units);
  for (const a of ctx.state.units) {
    if (a.dead) continue;
    const ra = unitDef(a.kind).radius;
    forNear(idx, a.x, a.z, ra + MAX_RADIUS, (b) => {
      // Each pair once, lower id first, in a fixed order.
      if (b.dead || b.id <= a.id || passThrough(a, b)) return;
      const min = ra + unitDef(b.kind).radius;
      let dx = b.x - a.x, dz = b.z - a.z;
      const d2 = dx * dx + dz * dz;
      if (d2 >= min * min) return;
      let d = Math.sqrt(d2);
      if (d < 1e-6) {
        // Exactly on top of each other: split along a direction fixed by their ids.
        const ang = ((a.id * 7919 + b.id * 104729) % 628) / 100;
        dx = Math.sin(ang);
        dz = Math.cos(ang);
        d = 1;
      }
      const nx = dx / d, nz = dz / d;
      // Resolve half the overlap per tick: smooth rather than snappy.
      const push = (min - Math.sqrt(d2)) * 0.5;
      const ga = give(ctx, a), gb = give(ctx, b), sum = ga + gb;
      if (sum === 0) return;
      const ax = a.x - nx * push * (ga / sum), az = a.z - nz * push * (ga / sum);
      const bx = b.x + nx * push * (gb / sum), bz = b.z + nz * push * (gb / sum);
      if (!isBlocked(grid, ax, az)) {
        a.x = ax;
        a.z = az;
      }
      if (!isBlocked(grid, bx, bz)) {
        b.x = bx;
        b.z = bz;
      }
    });
  }
}

/** Homing projectiles. If the target is gone they finish the flight and vanish. */
export function updateProjectiles(ctx: Ctx): void {
  const state = ctx.state;
  state.projectiles = state.projectiles.filter((p) => {
    const t = findLive(state, p.target);
    if (t) {
      p.tx = t.x;
      p.tz = t.z;
    }
    const dx = p.tx - p.x, dz = p.tz - p.z, d = Math.hypot(dx, dz), step = p.speed * ctx.dt;
    if (d <= step) {
      if (t) {
        dealDamage(ctx, { id: p.src, owner: p.owner }, t, p.damage, p.kind);
        attackLanded(ctx, p.src, t, p.reap ?? 0);
      }
      return false;
    }
    p.x += (dx / d) * step;
    p.z += (dz / d) * step;
    return true;
  });
}

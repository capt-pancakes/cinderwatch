// Units push each other apart so they don't stack, and projectiles fly.

import { isBlocked } from '../../shared/map/grid';
import { unitDef } from '../../shared/data/units';
import { ATK_NONE, type Unit } from '../state';
import { dealDamage, findLive } from '../units';
import type { Ctx } from '../world';

/** How readily a unit gets shoved: walkers give way, fighters and holders stand firm. */
function give(ctx: Ctx, u: Unit): number {
  if (ctx.moved.has(u.id)) return 1;
  if (u.atkPhase !== ATK_NONE || u.orders[0]?.t === 'hold') return 0.1;
  return 0.4;
}

/** Resolve overlaps between units. O(n²) for now; a spatial hash comes when unit counts need it. */
export function separate(ctx: Ctx): void {
  const us = ctx.state.units, grid = ctx.world.grid;
  for (let i = 0; i < us.length; i++) {
    const a = us[i]!;
    if (a.dead) continue;
    const ra = unitDef(a.kind).radius;
    for (let j = i + 1; j < us.length; j++) {
      const b = us[j]!;
      if (b.dead) continue;
      const min = ra + unitDef(b.kind).radius;
      let dx = b.x - a.x, dz = b.z - a.z;
      const d2 = dx * dx + dz * dz;
      if (d2 >= min * min) continue;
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
    }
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
      if (t) dealDamage(ctx, p.src, t, p.damage, p.kind);
      return false;
    }
    p.x += (dx / d) * step;
    p.z += (dz / d) * step;
    return true;
  });
}

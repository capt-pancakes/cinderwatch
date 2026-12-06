// Buffs: timed states on units. Each has a key; this file says what each key does.
//
//   stun     can't act
//   slow     moves `value` (a fraction) slower
//   burn     takes `value` magic damage per second
//   shield   soaks up to `value` damage (see dealDamage)
//   bulwark  `value` more armor (Bulwark Aura, refreshed while in range)
//   knock    thrown along (vx, vz); can't act meanwhile
//   charge   charging along (vx, vz), hitting enemies on the way; can't act meanwhile
//   salve    heals `value` health per second (Healing Salve)
//   clarity  restores `value` mana per second (Clarity Draught)
//   dash     leaping along (vx, vz) (Vault); can't act meanwhile
//   haste    moves `value` (a fraction) faster
//   quickdraw  attacks `value` (a fraction) faster (refreshed while learned)
//   rot      takes Grave Rot damage: `value` stacks at its ability `level` (see attackLanded)
//   reaping  the next attack reaps (Reap; see takeReap)
//   shroud   can't be brought below 1 health (Deathly Shroud; see dealDamage)
//   jotunsFrost  the boss's reward: more damage, armor and regen (RULES.bossReward; see stats.ts)

import { ABILITIES, atLevel } from '../shared/data/abilities';
import { isBlocked } from '../shared/map/grid';
import { TICK_RATE } from '../shared/protocol';
import type { PlayerId } from '../shared/protocol';
import { chargeHits } from './abilities';
import type { Buff, Unit } from './state';
import { maxHp, maxMana } from './stats';
import { dealDamage } from './units';
import type { Ctx } from './world';

export interface BuffSpec {
  key: string;
  src: Unit | { id: number; owner: PlayerId | null };
  /** Seconds. */
  duration: number;
  value?: number;
  vx?: number;
  vz?: number;
  level?: number;
}

/** Keys where a fresh application replaces the value outright rather than keeping the stronger. */
const REPLACE = new Set(['shield', 'knock', 'charge', 'dash']);

/**
 * Put a buff on `u`. A unit has at most one buff of each key: applying one it
 * already has extends it, and keeps the stronger value (a shield is simply renewed).
 */
export function addBuff(ctx: Ctx, u: Unit, s: BuffSpec): void {
  if (u.dead) return;
  const until = ctx.state.tick + Math.max(1, Math.round(s.duration * TICK_RATE));
  const old = u.buffs.find((b) => b.key === s.key);
  if (old) {
    old.until = REPLACE.has(s.key) ? until : Math.max(old.until, until);
    old.value = REPLACE.has(s.key) ? (s.value ?? 0) : Math.max(old.value, s.value ?? 0);
    old.src = s.src.id;
    old.owner = s.src.owner;
    if (REPLACE.has(s.key)) {
      old.vx = s.vx ?? 0;
      old.vz = s.vz ?? 0;
      old.hit = [];
    }
    return;
  }
  const b: Buff = { key: s.key, src: s.src.id, owner: s.src.owner, until, value: s.value ?? 0, vx: s.vx ?? 0, vz: s.vz ?? 0, hit: [], level: s.level ?? 0 };
  u.buffs.push(b);
  ctx.events.push({ t: 'buff', dst: u.id, buff: s.key, on: true });
}

export function removeBuff(ctx: Ctx, u: Unit, key: string): void {
  const i = u.buffs.findIndex((b) => b.key === key);
  if (i < 0) return;
  u.buffs.splice(i, 1);
  ctx.events.push({ t: 'buff', dst: u.id, buff: key, on: false });
}

/** Damage over time, forced movement, and expiry. Runs once a tick, after units act. */
export function updateBuffs(ctx: Ctx): void {
  const { state } = ctx, grid = ctx.world.grid;
  for (const u of state.units) {
    if (u.dead || u.buffs.length === 0) continue;
    for (const b of [...u.buffs]) {
      if (u.dead) break;
      if (b.key === 'burn') dealDamage(ctx, { id: b.src, owner: b.owner }, u, b.value * ctx.dt, 'magic', true);
      if (b.key === 'rot') dealDamage(ctx, { id: b.src, owner: b.owner }, u, b.value * atLevel(ABILITIES.graveRot.values.dps, b.level) * ctx.dt, 'magic', true);
      if (b.key === 'salve') u.hp = Math.min(maxHp(u), u.hp + b.value * ctx.dt);
      if (b.key === 'clarity') u.mana = Math.min(maxMana(u), u.mana + b.value * ctx.dt);
      if (b.key === 'knock' || b.key === 'charge' || b.key === 'dash') {
        const nx = u.x + b.vx * ctx.dt, nz = u.z + b.vz * ctx.dt;
        if (isBlocked(grid, nx, nz)) {
          b.until = state.tick; // hit a wall: stop here
        } else {
          u.x = nx;
          u.z = nz;
          ctx.moved.add(u.id);
        }
        if (b.key === 'charge') chargeHits(ctx, u, b);
      }
      if (state.tick + 1 >= b.until) {
        removeBuff(ctx, u, b.key);
        if (b.key === 'charge') ctx.events.push({ t: 'impact', src: u.id, ability: 'charge', x: u.x, z: u.z });
      }
    }
  }
}

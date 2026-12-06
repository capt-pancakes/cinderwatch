// What hero abilities do besides being cast: auras, and effects on the hero's
// own attacks. Each ability with such an effect is one entry in PASSIVES; the
// rest of the backend only calls the dispatchers below (auras, attackLaunched,
// attackLanded). What a cast does is CASTS, in abilities.ts.

import { ABILITIES, atLevel, type AbilityDef } from '../shared/data/abilities';
import { unitDef } from '../shared/data/units';
import { TICK_RATE } from '../shared/protocol';
import { heroPlayer } from './abilities';
import { maxHp } from './stats';
import { addBuff, removeBuff } from './buffs';
import { forNear } from './spatial';
import { findLive, type Unit } from './state';
import { dealDamage } from './units';
import type { Ctx } from './world';

/**
 * Hooks are called only for abilities the hero has learned (`lvl` > 0), in
 * ability slot order.
 *
 * An attack can carry one rider from launch to landing: a level, which a
 * projectile keeps as `Projectile.reap`. Today only Reap makes one.
 */
export interface PassiveHooks {
  /** Every tick while the hero is alive, before units act. */
  aura?(ctx: Ctx, u: Unit, lvl: number): void;
  /** One of the hero's attacks is going out. Return a rider level to send with it, or 0. */
  onAttackLaunched?(ctx: Ctx, u: Unit, lvl: number): number;
  /** One of the hero's attacks has landed on `t`, after its own damage. */
  onAttackLanded?(ctx: Ctx, u: Unit, t: Unit, lvl: number): void;
  /** An attack carrying a rider has landed, after every onAttackLanded (so it sees what they did). */
  onRiderLanded?(ctx: Ctx, u: Unit, t: Unit, rider: number): void;
}

const v = (def: AbilityDef, name: string, lvl: number): number => atLevel(def.values[name]!, lvl);

export const PASSIVES: Partial<Record<keyof typeof ABILITIES, PassiveHooks>> = {
  /** Allies near the Warden have more armor. */
  bulwark: {
    aura(ctx, u, lvl) {
      const def = ABILITIES.bulwark, armor = v(def, 'armor', lvl), r = def.radius;
      forNear(ctx.index, u.x, u.z, r + 3, (o) => {
        if (o.dead || o.team !== u.team || unitDef(o.kind).category === 'structure') return;
        if (Math.hypot(o.x - u.x, o.z - u.z) > r) return;
        addBuff(ctx, o, { key: 'bulwark', src: u, duration: 0.5, value: armor });
      });
    },
  },

  /**
   * The Vanguard's maximum health grows with each enemy tower its side has
   * brought down (it keeps the same fraction of its health as it grows).
   */
  thickSkin: {
    aura(ctx, u, lvl) {
      const def = ABILITIES.thickSkin;
      const enemyTowers = ctx.state.map.structures.filter((s) => s.kind === 'tower' && s.team !== u.team).length;
      const standing = ctx.state.units.filter((o) => !o.dead && o.kind === 'tower' && o.team !== u.team).length;
      const value = Math.min(v(def, 'cap', lvl), v(def, 'perTower', lvl) * (enemyTowers - standing));
      const had = u.buffs.find((b) => b.key === 'thickSkin')?.value ?? 0;
      if (value <= 0 && had <= 0) return;
      const before = maxHp(u);
      addBuff(ctx, u, { key: 'thickSkin', src: u, duration: 0.5, value });
      const b = u.buffs.find((x) => x.key === 'thickSkin');
      if (b) b.value = value;
      u.hp *= maxHp(u) / before;
    },
  },

  /** A Skirmisher moves a little faster (and its beacon cools quicker as its side clears camps: camps.ts). */
  lightOnFoot: {
    aura(ctx, u, lvl) {
      addBuff(ctx, u, { key: 'lightfoot', src: u, duration: 0.5, value: v(ABILITIES.lightOnFoot, 'haste', lvl) });
    },
  },

  /** The Ranger attacks faster. */
  quickdraw: {
    aura(ctx, u, lvl) {
      addBuff(ctx, u, { key: 'quickdraw', src: u, duration: 0.5, value: v(ABILITIES.quickdraw, 'attackSpeed', lvl) });
    },
  },

  /**
   * Each attack adds a stack of rot to what it hits, and takes the rot off
   * whatever the Gravecaller hit before. Not on structures.
   */
  graveRot: {
    onAttackLanded(ctx, u, t, lvl) {
      if (u.rotOn !== undefined && u.rotOn !== t.id) {
        const old = findLive(ctx.state, u.rotOn);
        if (old?.buffs.some((b) => b.key === 'rot' && b.src === u.id)) removeBuff(ctx, old, 'rot');
      }
      u.rotOn = t.id;
      const def = ABILITIES.graveRot, b = t.buffs.find((x) => x.key === 'rot');
      if (b && b.src === u.id) {
        b.value = Math.min(v(def, 'stacks', lvl), b.value + 1);
        b.level = lvl;
        b.until = ctx.state.tick + Math.round(v(def, 'duration', lvl) * TICK_RATE);
      } else {
        if (b) removeBuff(ctx, t, 'rot');
        addBuff(ctx, t, { key: 'rot', src: u, duration: v(def, 'duration', lvl), value: 1, level: lvl });
      }
    },
  },

  /**
   * The cast leaves a `reaping` buff; the next attack to go out takes it as its
   * rider, and where it lands tears away all the Grave Rot for a burst.
   */
  reap: {
    onAttackLaunched(ctx, u) {
      const b = u.buffs.find((x) => x.key === 'reaping');
      if (!b) return 0;
      removeBuff(ctx, u, 'reaping');
      return b.level;
    },
    onRiderLanded(ctx, u, t, rider) {
      const def = ABILITIES.reap, b = t.buffs.find((x) => x.key === 'rot' && x.src === u.id), stacks = b?.value ?? 0;
      if (b) removeBuff(ctx, t, 'rot');
      ctx.events.push({ t: 'impact', src: u.id, ability: 'reap', x: t.x, z: t.z, ids: [t.id] });
      dealDamage(ctx, u, t, v(def, 'base', rider) + stacks * v(def, 'perStack', rider), 'magic');
    },
  },
};

const hooks = (key: string): PassiveHooks | undefined => (PASSIVES as Partial<Record<string, PassiveHooks>>)[key];

/** Auras, refreshed every tick while in range. */
export function auras(ctx: Ctx): void {
  for (const p of ctx.state.players) {
    if (p.hero === null) continue;
    const u = findLive(ctx.state, p.hero);
    if (!u) continue;
    for (const a of p.abilities) if (a.level > 0) hooks(a.key)?.aura?.(ctx, u, a.level);
  }
}

/** An attack by `u` is going out (a blow landing now, or a projectile leaving). Returns its rider level, or 0. */
export function attackLaunched(ctx: Ctx, u: Unit): number {
  const p = heroPlayer(ctx, u);
  if (!p) return 0;
  for (const a of p.abilities) {
    const rider = a.level > 0 ? (hooks(a.key)?.onAttackLaunched?.(ctx, u, a.level) ?? 0) : 0;
    if (rider > 0) return rider;
  }
  return 0;
}

/** An attack from `srcId` has landed on `t`, after its own damage. Nothing happens to structures. */
export function attackLanded(ctx: Ctx, srcId: number, t: Unit, rider: number): void {
  const u = findLive(ctx.state, srcId);
  if (!u || t.dead || unitDef(t.kind).category === 'structure') return;
  const p = heroPlayer(ctx, u);
  if (!p) return;
  for (const a of p.abilities) if (a.level > 0) hooks(a.key)?.onAttackLanded?.(ctx, u, t, a.level);
  if (rider > 0) for (const a of p.abilities) hooks(a.key)?.onRiderLanded?.(ctx, u, t, rider);
}

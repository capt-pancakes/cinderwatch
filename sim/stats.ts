// A unit's stats as they stand: base stats, plus hero level growth, plus buffs.
// Everything that needs a number a level or a buff can change asks here.
// What each buff adds is in its entry in BUFFS (buffs.ts).

import { RULES } from '../shared/data/rules';
import { unitDef } from '../shared/data/units';
import { buffDef, STAT_BUFFS, type BuffStat } from './buffs';
import type { Unit } from './state';

/** `base` plus what the unit's buffs add to `stat`, added in BUFFS order (so the sum comes out the same every time). */
function plusBuffs(u: Unit, stat: BuffStat, base: number): number {
  if (u.buffs.length === 0) return base;
  for (const [key, f] of STAT_BUFFS[stat]) {
    const b = u.buffs.find((x) => x.key === key);
    if (b) base += f(b);
  }
  return base;
}

/** The strongest of the unit's buffs' `stat` (0 if none has it). */
function strongest(u: Unit, stat: BuffStat): number {
  let best = 0;
  for (const [key, f] of STAT_BUFFS[stat]) {
    const b = u.buffs.find((x) => x.key === key);
    if (b) best = Math.max(best, f(b));
  }
  return best;
}

const grown = (u: Unit, base: number, per: number): number => base + per * Math.max(0, u.level - 1);

export function maxHp(u: Unit): number {
  const def = unitDef(u.kind);
  if (def.hero) return (grown(u, def.hp, def.hero.growth.hp) + (u.gear?.hp ?? 0)) * (1 + plusBuffs(u, 'hpPct', 0));
  return (def.hpByTier?.[u.tier - 1] ?? def.hp) * u.power * (u.hpMul ?? 1);
}

export function maxMana(u: Unit): number {
  const h = unitDef(u.kind).hero;
  return h ? grown(u, h.mana, h.growth.mana) + (u.gear?.mana ?? 0) : 0;
}

export function hpRegen(u: Unit): number {
  const def = unitDef(u.kind);
  return plusBuffs(u, 'regen', def.hero ? grown(u, def.regen, def.hero.growth.regen) + (u.gear?.regen ?? 0) : def.regen);
}

export function manaRegen(u: Unit): number {
  const h = unitDef(u.kind).hero;
  return h ? grown(u, h.manaRegen, h.growth.manaRegen) + (u.gear?.manaRegen ?? 0) : 0;
}

/** Seconds between attacks: attack speed shortens it, down to the swing itself. */
export function attackInterval(u: Unit): number {
  const a = unitDef(u.kind).attack;
  if (!a) return Infinity;
  const speed = plusBuffs(u, 'attackSpeed', u.gear?.attackSpeed ?? 0);
  return Math.max(a.windup + a.backswing, a.interval / (1 + speed));
}

/** Abilities' damage multiplier. */
export const spellAmp = (u: Unit): number => 1 + (u.gear?.spellAmp ?? 0);

/** Damage per blow; against `target` if given (towers hit heroes harder, lane mobs hit structures harder). */
export function attackDamage(u: Unit, target?: Unit): number {
  const def = unitDef(u.kind), vsHero = def.attack?.vsHero;
  const base = vsHero !== undefined && target && unitDef(target.kind).category === 'hero' ? vsHero : (def.attack?.damage ?? 0);
  if (def.hero) return plusBuffs(u, 'damage', grown(u, base, def.hero.growth.damage) + (u.gear?.damage ?? 0)) * (1 + plusBuffs(u, 'damagePct', 0));
  const siege = target && def.category === 'creep' && u.owner === null && unitDef(target.kind).category === 'structure' ? (def.attack?.vsStructure ?? RULES.mobsVsStructures) : 1;
  return plusBuffs(u, 'damage', base * u.power * (u.dmgMul ?? 1) * siege) * (1 + plusBuffs(u, 'damagePct', 0));
}

export function armor(u: Unit): number {
  const def = unitDef(u.kind);
  return plusBuffs(u, 'armor', def.hero ? grown(u, def.armor, def.hero.growth.armor) + (u.gear?.armor ?? 0) : def.armor);
}

/** Movement speed after slows and hastes. Only the strongest of each counts. */
export function moveSpeed(u: Unit): number {
  return (unitDef(u.kind).speed + (u.gear?.speed ?? 0)) * (1 - strongest(u, 'slow')) * (1 + strongest(u, 'haste'));
}

/** Stunned, or being thrown or charging (any buff that `disables`): it can't act on its own this tick. */
export function isDisabled(u: Unit): boolean {
  return u.buffs.some((b) => buffDef(b.key)?.disables);
}

export const hasBuff = (u: Unit, key: string): boolean => u.buffs.some((b) => b.key === key);

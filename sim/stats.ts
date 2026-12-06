// A unit's stats as they stand: base stats, plus hero level growth, plus buffs.
// Everything that needs a number a level or a buff can change asks here.

import { RULES } from '../shared/data/rules';
import { unitDef } from '../shared/data/units';
import type { Unit } from './state';

/** 1 while the hero carries the boss's reward (Jotun's Frost), else 0. */
const frost = (u: Unit): number => (u.buffs.some((b) => b.key === 'jotunsFrost') ? 1 : 0);

const grown = (u: Unit, base: number, per: number): number => base + per * Math.max(0, u.level - 1);

export function maxHp(u: Unit): number {
  const def = unitDef(u.kind);
  return def.hero ? grown(u, def.hp, def.hero.growth.hp) + (u.gear?.hp ?? 0) : def.hp * u.power;
}

export function maxMana(u: Unit): number {
  const h = unitDef(u.kind).hero;
  return h ? grown(u, h.mana, h.growth.mana) + (u.gear?.mana ?? 0) : 0;
}

export function hpRegen(u: Unit): number {
  const def = unitDef(u.kind);
  return def.hero ? grown(u, def.regen, def.hero.growth.regen) + (u.gear?.regen ?? 0) + frost(u) * RULES.bossReward.regen : def.regen;
}

export function manaRegen(u: Unit): number {
  const h = unitDef(u.kind).hero;
  return h ? grown(u, h.manaRegen, h.growth.manaRegen) + (u.gear?.manaRegen ?? 0) : 0;
}

/** Seconds between attacks: attack speed shortens it, down to the swing itself. */
export function attackInterval(u: Unit): number {
  const a = unitDef(u.kind).attack;
  if (!a) return Infinity;
  let speed = u.gear?.attackSpeed ?? 0;
  for (const b of u.buffs) if (b.key === 'quickdraw') speed += b.value;
  return Math.max(a.windup + a.backswing, a.interval / (1 + speed));
}

/** Abilities' damage multiplier. */
export const spellAmp = (u: Unit): number => 1 + (u.gear?.spellAmp ?? 0);

/** Damage per blow; against `target` if given (creeps do less to structures). */
export function attackDamage(u: Unit, target?: Unit): number {
  const def = unitDef(u.kind), base = def.attack?.damage ?? 0;
  if (def.hero) return grown(u, base, def.hero.growth.damage) + (u.gear?.damage ?? 0) + frost(u) * RULES.bossReward.damage;
  const siege = target && def.category === 'creep' && unitDef(target.kind).category === 'structure' ? RULES.creepVsStructure : 1;
  return base * u.power * siege;
}

export function armor(u: Unit): number {
  const def = unitDef(u.kind);
  let a = def.hero ? grown(u, def.armor, def.hero.growth.armor) + (u.gear?.armor ?? 0) + frost(u) * RULES.bossReward.armor : def.armor;
  for (const b of u.buffs) if (b.key === 'bulwark') a += b.value;
  return a;
}

/** Movement speed after slows and hastes. Only the strongest of each counts. */
export function moveSpeed(u: Unit): number {
  let slow = 0, haste = 0;
  for (const b of u.buffs) {
    if (b.key === 'slow') slow = Math.max(slow, b.value);
    else if (b.key === 'haste') haste = Math.max(haste, b.value);
  }
  return (unitDef(u.kind).speed + (u.gear?.speed ?? 0)) * (1 - slow) * (1 + haste);
}

/** Stunned, or being thrown or charging: it can't act on its own this tick. */
export function isDisabled(u: Unit): boolean {
  return u.buffs.some((b) => b.key === 'stun' || b.key === 'knock' || b.key === 'charge' || b.key === 'dash');
}

export const hasBuff = (u: Unit, key: string): boolean => u.buffs.some((b) => b.key === key);

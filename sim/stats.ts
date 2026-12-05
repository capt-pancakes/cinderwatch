// A unit's stats as they stand: base stats, plus hero level growth, plus buffs.
// Everything that needs a number a level or a buff can change asks here.

import { unitDef } from '../shared/data/units';
import type { Unit } from './state';

const grown = (u: Unit, base: number, per: number): number => base + per * Math.max(0, u.level - 1);

export function maxHp(u: Unit): number {
  const def = unitDef(u.kind);
  return def.hero ? grown(u, def.hp, def.hero.growth.hp) : def.hp;
}

export function maxMana(u: Unit): number {
  const h = unitDef(u.kind).hero;
  return h ? grown(u, h.mana, h.growth.mana) : 0;
}

export function hpRegen(u: Unit): number {
  const def = unitDef(u.kind);
  return def.hero ? grown(u, def.regen, def.hero.growth.regen) : def.regen;
}

export function manaRegen(u: Unit): number {
  const h = unitDef(u.kind).hero;
  return h ? grown(u, h.manaRegen, h.growth.manaRegen) : 0;
}

export function attackDamage(u: Unit): number {
  const def = unitDef(u.kind), base = def.attack?.damage ?? 0;
  return def.hero ? grown(u, base, def.hero.growth.damage) : base;
}

export function armor(u: Unit): number {
  const def = unitDef(u.kind);
  let a = def.hero ? grown(u, def.armor, def.hero.growth.armor) : def.armor;
  for (const b of u.buffs) if (b.key === 'bulwark') a += b.value;
  return a;
}

/** Movement speed after slows. Only the strongest slow counts. */
export function moveSpeed(u: Unit): number {
  let slow = 0;
  for (const b of u.buffs) if (b.key === 'slow') slow = Math.max(slow, b.value);
  return unitDef(u.kind).speed * (1 - slow);
}

/** Stunned, or being thrown or charging: it can't act on its own this tick. */
export function isDisabled(u: Unit): boolean {
  return u.buffs.some((b) => b.key === 'stun' || b.key === 'knock' || b.key === 'charge');
}

export const hasBuff = (u: Unit, key: string): boolean => u.buffs.some((b) => b.key === key);

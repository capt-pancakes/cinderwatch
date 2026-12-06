// Sizing up fights: how much damage each side deals, how long each would take
// to kill the other, which enemy hero (if any) is worth fighting, and how to
// kite or trade blows.

import { abilityDef, atLevel, type AbilityDef } from '../../shared/data/abilities';
import { RULES } from '../../shared/data/rules';
import { armorMultiplier, unitDef } from '../../shared/data/units';
import type { Command } from '../../shared/protocol';
import { rngChance } from '../../shared/rng';
import type { Unit } from '../state';
import { armor, attackDamage, attackInterval, maxHp } from '../stats';
import { edgeDist } from '../units';
import type { Ctx } from '../world';
import { dist, hpFrac, range, towerCovering, type View } from './view';

/** Burst we could deal right now: ready spells plus a few blows. */
export function burst(v: View, target: Unit): number {
  let dmg = 3 * attackDamage(v.me) * armorMultiplier(armor(target));
  v.p.abilities.forEach((a) => {
    if (a.level === 0 || a.cd > 0) return;
    const def = abilityDef(a.key);
    if (def.targeting === 'passive' || v.me.mana < atLevel(def.mana, a.level)) return;
    const d = def.values['damage'];
    if (d) dmg += atLevel(d, a.level);
  });
  return dmg;
}

/** Damage per second `a` deals to `b` with its attacks. */
export function attackDps(a: Unit, b: Unit): number {
  const atk = unitDef(a.kind).attack;
  return atk ? (attackDamage(a, b) * armorMultiplier(armor(b))) / attackInterval(a) : 0;
}

/** The spells a hero has ready (learned, off cooldown, affordable), with their level. */
function readySpells(ctx: Ctx, a: Unit): { def: AbilityDef; level: number }[] {
  const p = ctx.state.players.find((pl) => pl.hero === a.id);
  const out: { def: AbilityDef; level: number }[] = [];
  for (const ab of p?.abilities ?? []) {
    if (ab.level === 0 || ab.cd > 0) continue;
    const def = abilityDef(ab.key);
    if (def.targeting !== 'passive' && a.mana >= atLevel(def.mana, ab.level)) out.push({ def, level: ab.level });
  }
  return out;
}

/**
 * A hero's damage per second over the next few seconds: blows plus the spells
 * it has ready. A stun counts as the free blows it buys.
 */
function heroDps(ctx: Ctx, a: Unit, b: Unit): number {
  let spells = 0, stun = 0;
  for (const { def, level } of readySpells(ctx, a)) {
    const d = def.values['damage'], st = def.values['stun'];
    if (d) spells += atLevel(d, level);
    if (st) stun += atLevel(st, level);
  }
  const blows = attackDps(a, b);
  return blows + (spells + stun * blows) / 4;
}

/** Health a hero can add with a ready shield. */
function readyShield(ctx: Ctx, a: Unit): number {
  let s = 0;
  for (const { def, level } of readySpells(ctx, a)) if (def.values['shield']) s += atLevel(def.values['shield'], level);
  return s;
}

/**
 * Seconds to kill `u`, with `heroes` and the creeps and towers of their side
 * around joining in. Creeps count for half: they mostly fight each other.
 */
function timeToKill(v: View, u: Unit, heroes: Unit[], creeps: Unit[], towers: Unit[]): number {
  let dps = 0;
  for (const h of heroes) dps += heroDps(v.ctx, h, u);
  for (const c of creeps) if (dist(c, u) < 5) dps += attackDps(c, u) * 0.5;
  for (const t of towers) if (edgeDist(t, u) <= range(t) + 1) dps += attackDps(t, u);
  // Healing at its own base works against us.
  const home = v.ctx.state.map.spawns[u.team];
  if (home && dist(home, u) <= RULES.fountainRadius) dps -= maxHp(u) * RULES.fountainHeal;
  const shield = (u.buffs.find((b) => b.key === 'shield')?.value ?? 0) + (unitDef(u.kind).category === 'hero' ? readyShield(v.ctx, u) : 0);
  return dps > 0 ? (u.hp + shield) / dps : Infinity;
}

/**
 * The enemy hero to fight now, or undefined if no fight is worth it: the one
 * we'd kill soonest, if we'd kill it before it and its friends kill us.
 */
export function fightTarget(v: View): Unit | undefined {
  const { me, t } = v;
  if (!v.foeHeroes.length) return undefined;
  const reach = Math.max(range(me), ...v.p.abilities.map((a) => (a.level && a.cd === 0 ? abilityDef(a.key).range : 0))) + 2;
  const ourTowers = v.ctx.state.units.filter((u) => u.kind === 'tower' && u.team === me.team && !u.dead);
  const theirTowers = v.foeStructures.filter((s) => s.kind === 'tower');
  let best: Unit | undefined, bestT = Infinity;
  for (const h of v.foeHeroes) {
    if (edgeDist(me, h) > reach) continue;
    // Friends close enough to join in count too.
    const ttk = timeToKill(v, h, [me, ...v.allyHeroes.filter((a) => dist(a, h) < 9)], v.allyCreeps, ourTowers);
    if (ttk < bestT) {
      best = h;
      bestT = ttk;
    }
  }
  if (!best) return undefined;
  // To fight it we stand where it stands: its towers reach us too.
  const near = v.foeHeroes.filter((h) => dist(h, me) < 9);
  const where = { ...me, x: best.x, z: best.z } as Unit;
  const towersOnUs = theirTowers.filter((tw) => edgeDist(tw, where) <= range(tw) + 1);
  const ourTtd = timeToKill(v, me, near, v.foeCreeps, towersOnUs);
  return bestT * (1 + misjudgement(v)) < ourTtd * t.aggression ? best : undefined;
}

/** This bot's error in sizing up fights: drifts every few seconds, the same between thinks. */
function misjudgement(v: View): number {
  let h = (Math.floor(v.ctx.state.tick / 90) * 2654435761 + v.b.player * 97 + 13) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
  h = (h ^ (h >>> 13)) >>> 0;
  return (h / 4294967296 * 2 - 1) * v.t.misjudge;
}

/**
 * Ranged against melee: between shots, step back out of reach rather than
 * stand and trade. Not mid-swing, and not when the next shot is nearly ready.
 */
export function kite(v: View, foe: Unit): Command | null {
  const { me } = v;
  if (!v.t.harass || range(me) < 2 || range(foe) > 2 || me.atkPhase !== 0 || me.cd < 0.35) return null;
  const d = dist(foe, me);
  if (d > range(foe) + 2.5) return null;
  const k = 2.5 / (d || 1);
  const x = me.x + (me.x - foe.x) * k, z = me.z + (me.z - foe.z) * k;
  if (towerCovering(v, x, z, 0)) return null;
  return { t: 'move', unit: me.id, x, z };
}

/** An enemy hero to trade a blow with, when it's safe and the bot is the harassing kind. */
export function harassTarget(v: View): Unit | undefined {
  const { me, t } = v;
  if (!t.harass || hpFrac(me) < 0.55 || !rngChance(v.b.rng, 0.3)) return undefined;
  const ranged = range(me) > 2;
  return v.foeHeroes.find((h) => {
    if (edgeDist(me, h) > range(me) + 0.5 || towerCovering(v, h.x, h.z, 0)) return false;
    // Hitting a hero turns its creeps on us; melee heroes only trade when few are near.
    const guards = v.foeCreeps.filter((c) => dist(c, h) <= RULES.aggroRadius).length;
    return ranged ? guards <= 3 && hpFrac(me) >= hpFrac(h) - 0.1 : guards <= 1;
  });
}

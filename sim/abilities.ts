// Hero abilities: learning them, checking a cast, and what each one does.
// The numbers are in shared/data/abilities.ts.

import { ABILITIES, abilityDef, atLevel, maxAbilityLevel, targetsUnit, type AbilityDef } from '../shared/data/abilities';
import { abilityLevelCap } from '../shared/data/rules';
import { unitDef } from '../shared/data/units';
import { TICK_RATE, type AbilityState, type PlayerState } from '../shared/protocol';
import { rngRange } from '../shared/rng';
import { addBuff, removeBuff } from './buffs';
import { manaRegen, maxHp, maxMana } from './stats';
import { forNear } from './spatial';
import type { Buff, Order, Unit } from './state';
import { dealDamage, edgeDist, findLive, spawnUnit } from './units';
import { seen } from './vision';
import type { Ctx } from './world';

type CastOrder = Extract<Order, { t: 'cast' }>;

/** The player whose hero `u` is, if it is one. */
export function heroPlayer(ctx: Ctx, u: Unit): PlayerState | undefined {
  if (u.owner === null) return undefined;
  const p = ctx.state.players.find((pl) => pl.id === u.owner);
  return p && p.hero === u.id ? p : undefined;
}

export function freshAbilities(heroKind: string): AbilityState[] {
  return (unitDef(heroKind).hero?.abilities ?? []).map((key) => ({ key, level: 0, cd: 0 }));
}

/** Why `slot` can't be levelled now, or null if it can. */
export function canLevel(p: PlayerState, slot: number): string | null {
  const a = p.abilities[slot];
  if (!a) return `no ability in slot ${slot}`;
  if (p.points <= 0) return 'no skill points';
  const def = abilityDef(a.key);
  if (a.level >= maxAbilityLevel(def)) return `${def.name} is at its highest level`;
  if (a.level >= abilityLevelCap(p.level, !!def.ult)) return `${def.name} needs a higher hero level`;
  return null;
}

/** Why the hero can't cast `slot` at this target right now, or null. Range is not checked: the hero walks into range. */
export function castProblem(ctx: Ctx, u: Unit, slot: number, target: number): string | null {
  const p = heroPlayer(ctx, u);
  const a = p?.abilities[slot];
  if (!p || !a) return `no ability in slot ${slot}`;
  const def = abilityDef(a.key);
  if (a.level === 0) return `${def.name} is not learned`;
  if (def.targeting === 'passive') return `${def.name} is passive`;
  if (a.cd > 0) return `${def.name} is not ready`;
  if (u.mana < atLevel(def.mana, a.level)) return 'not enough mana';
  if (def.targeting === 'ally') {
    const t = findLive(ctx.state, target);
    if (!t) return `no target ${target}`;
    if (t.team !== u.team) return 'must target an ally';
    if (unitDef(t.kind).category === 'structure') return 'cannot target a structure';
  }
  if (def.targeting === 'unit') {
    const t = findLive(ctx.state, target);
    if (!t) return `no target ${target}`;
    if (t.team === u.team) return 'cannot target an ally';
    if (!seen(ctx, u.team, t)) return 'target is not visible';
    if (unitDef(t.kind).category === 'structure') return 'cannot target a structure';
  }
  return null;
}

/** Where a cast is aimed, and how close the caster must get. */
export function castAim(ctx: Ctx, u: Unit, o: CastOrder): { x: number; z: number; inRange: boolean } | null {
  const p = heroPlayer(ctx, u), a = p?.abilities[o.slot];
  if (!a) return null;
  const def = abilityDef(a.key);
  if (targetsUnit(def)) {
    const t = findLive(ctx.state, o.target);
    if (!t) return null;
    return { x: t.x, z: t.z, inRange: edgeDist(u, t) <= def.range };
  }
  if (def.targeting === 'none') return { x: u.x, z: u.z, inRange: true };
  if (def.direction) return { x: o.x, z: o.z, inRange: true };
  return { x: o.x, z: o.z, inRange: Math.hypot(o.x - u.x, o.z - u.z) <= def.range + 1e-6 };
}

export function castPoint(ctx: Ctx, u: Unit, slot: number): number {
  const a = heroPlayer(ctx, u)?.abilities[slot];
  return a ? abilityDef(a.key).castPoint : 0;
}

/**
 * The cast point is over: pay, start the cooldown, and make it happen.
 * Returns false if it can no longer be cast (the target died, say): nothing is spent.
 */
export function fireCast(ctx: Ctx, u: Unit, o: CastOrder): boolean {
  if (castProblem(ctx, u, o.slot, o.target)) return false;
  const p = heroPlayer(ctx, u)!, a = p.abilities[o.slot]!, def = abilityDef(a.key), lvl = a.level;
  const aim = castAim(ctx, u, o);
  if (!aim) return false;
  u.mana -= atLevel(def.mana, lvl);
  a.cd = atLevel(def.cooldown, lvl);
  const t = targetsUnit(def) ? findLive(ctx.state, o.target) : undefined;
  ctx.events.push({ t: 'cast', src: u.id, ability: a.key, x: aim.x, z: aim.z, ...(t ? { target: t.id } : {}) });
  const cast = CASTS[a.key as keyof typeof CASTS];
  cast(ctx, u, lvl, def, aim.x, aim.z, t);
  return true;
}

// ------------------------------------------------------------------ helpers

const v = (def: AbilityDef, name: string, lvl: number): number => atLevel(def.values[name]!, lvl);

/** Enemies that spells can hit (not structures), within `r` of a point, in id order. */
function enemiesNear(ctx: Ctx, team: number, x: number, z: number, r: number): Unit[] {
  const out: Unit[] = [];
  forNear(ctx.index, x, z, r + 3, (o) => {
    if (o.dead || o.team === team || unitDef(o.kind).category === 'structure') return;
    if (Math.hypot(o.x - x, o.z - z) - unitDef(o.kind).radius <= r) out.push(o);
  });
  return out.sort((a, b) => a.id - b.id);
}

/** Throw `t` `dist` units along (dx, dz) over a short flight. */
function knock(ctx: Ctx, src: Unit, t: Unit, dx: number, dz: number, dist: number): void {
  const l = Math.hypot(dx, dz) || 1, T = 0.3;
  addBuff(ctx, t, { key: 'knock', src, duration: T, vx: (dx / l) * (dist / T), vz: (dz / l) * (dist / T) });
}

type CastFn = (ctx: Ctx, u: Unit, lvl: number, def: AbilityDef, x: number, z: number, t: Unit | undefined) => void;

const CASTS: Record<keyof typeof ABILITIES, CastFn> = {
  shieldBash(ctx, u, lvl, def, _x, _z, t) {
    if (!t) return;
    dealDamage(ctx, u, t, v(def, 'damage', lvl), 'magic');
    addBuff(ctx, t, { key: 'stun', src: u, duration: v(def, 'stun', lvl) });
  },

  rally(ctx, u, lvl, def) {
    const r = def.radius ?? 0;
    forNear(ctx.index, u.x, u.z, r + 3, (o) => {
      if (o.dead || o.team !== u.team || unitDef(o.kind).category === 'structure') return;
      if (Math.hypot(o.x - u.x, o.z - u.z) > r) return;
      addBuff(ctx, o, { key: 'shield', src: u, duration: v(def, 'duration', lvl), value: v(def, 'shield', lvl) });
    });
    // The caster may have moved since the index was built; make sure it is covered.
    if (!u.buffs.some((b) => b.key === 'shield')) addBuff(ctx, u, { key: 'shield', src: u, duration: v(def, 'duration', lvl), value: v(def, 'shield', lvl) });
  },

  bulwark() {
    // Passive: see auras().
  },

  charge(ctx, u, lvl, def, x, z) {
    let dx = x - u.x, dz = z - u.z;
    const d = Math.min(def.range, Math.hypot(dx, dz));
    if (d < 0.1) {
      dx = Math.sin(u.facing);
      dz = Math.cos(u.facing);
    }
    const l = Math.hypot(dx, dz), speed = v(def, 'speed', lvl);
    u.facing = Math.atan2(dx, dz);
    addBuff(ctx, u, { key: 'charge', src: u, duration: Math.max(d, 0.5) / speed, vx: (dx / l) * speed, vz: (dz / l) * speed, level: lvl });
    const b = u.buffs.find((bb) => bb.key === 'charge');
    if (b) b.level = lvl;
  },

  chainLightning(ctx, u, lvl, def, _x, _z, t) {
    if (!t) return;
    const hit = chain(ctx, u, t, v(def, 'jumps', lvl), def.radius ?? 4), ids = hit.map((o) => o.id);
    ctx.events.push({ t: 'impact', src: u.id, ability: 'chainLightning', x: t.x, z: t.z, ids });
    for (const o of hit) {
      dealDamage(ctx, u, o, v(def, 'damage', lvl), 'magic');
      addBuff(ctx, o, { key: 'slow', src: u, duration: v(def, 'slowTime', lvl), value: v(def, 'slow', lvl) });
    }
  },

  firebomb(ctx, u, lvl, def, x, z) {
    delay(ctx, u, 'firebomb', lvl, x, z, v(def, 'delay', lvl));
  },

  callGuard(ctx, u, lvl, def, x, z) {
    const n = v(def, 'count', lvl), until = ctx.state.tick + Math.round(v(def, 'duration', lvl) * TICK_RATE);
    const lanes = ctx.state.map.lanes;
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2 + rngRange(ctx.state.rng, 0, 1);
      const gx = x + Math.sin(a) * 0.7, gz = z + Math.cos(a) * 0.7;
      const orders: Order[] = [];
      // Join the nearest lane at its nearest point and push toward the enemy.
      let li = -1, i0 = 0, best = Infinity;
      lanes.forEach((lane, l) => {
        const pts = lane.pts;
        for (let i = 0; i < pts.length / 2; i++) {
          const d = Math.hypot(pts[2 * i]! - gx, pts[2 * i + 1]! - gz);
          if (d < best) {
            best = d;
            li = l;
            i0 = i;
          }
        }
      });
      if (li >= 0) orders.push({ t: 'lane', lane: li, dir: u.team === 0 ? 1 : -1, i: i0, off: rngRange(ctx.state.rng, -0.8, 0.8) });
      const g = spawnUnit(ctx.state, { kind: 'guard', team: u.team, x: gx, z: gz, facing: u.facing, orders }, ctx.events);
      g.expiresAt = until;
    }
  },

  cinderfall(ctx, u, lvl, def, x, z) {
    delay(ctx, u, 'cinderfall', lvl, x, z, v(def, 'delay', lvl));
  },

  piercingShot(ctx, u, lvl, def, x, z) {
    const d = toward(u, x, z), w = def.radius ?? 0.7;
    const ex = u.x + d.x * def.range, ez = u.z + d.z * def.range;
    // Everything whose edge the arrow's path passes within `w` of.
    const hit = enemiesNear(ctx, u.team, (u.x + ex) / 2, (u.z + ez) / 2, def.range / 2 + w).filter((o) => {
      const along = (o.x - u.x) * d.x + (o.z - u.z) * d.z;
      if (along < -0.5 || along > def.range + unitDef(o.kind).radius) return false;
      return Math.abs((o.x - u.x) * d.z - (o.z - u.z) * d.x) <= w + unitDef(o.kind).radius;
    });
    u.facing = Math.atan2(d.x, d.z);
    ctx.events.push({ t: 'impact', src: u.id, ability: 'piercingShot', x: ex, z: ez, ids: hit.map((o) => o.id) });
    for (const o of hit) dealDamage(ctx, u, o, v(def, 'damage', lvl), 'magic');
  },

  vault(ctx, u, lvl, def, x, z) {
    const d = toward(u, x, z), dist = Math.max(1.5, Math.min(def.range, Math.hypot(x - u.x, z - u.z))), T = 0.25;
    u.facing = Math.atan2(d.x, d.z);
    addBuff(ctx, u, { key: 'dash', src: u, duration: T, vx: (d.x * dist) / T, vz: (d.z * dist) / T });
    addBuff(ctx, u, { key: 'haste', src: u, duration: T + v(def, 'hasteTime', lvl), value: v(def, 'haste', lvl) });
  },

  quickdraw() {
    // Passive: see auras().
  },

  soulDrain(ctx, u, lvl, def, _x, _z, t) {
    if (!t) return;
    const hit = chain(ctx, u, t, v(def, 'targets', lvl) - 1, def.radius ?? 4), dmg = v(def, 'damage', lvl);
    ctx.events.push({ t: 'impact', src: u.id, ability: 'soulDrain', x: t.x, z: t.z, ids: hit.map((o) => o.id) });
    let heal = 0;
    hit.forEach((o, i) => {
      const before = o.hp;
      dealDamage(ctx, u, o, dmg, 'magic');
      // What it took (a shield's share included), up to the spell's damage: all of it from the first, half from the rest.
      heal += Math.min(dmg, Math.max(0, before - o.hp)) * (i === 0 ? 1 : 0.5);
    });
    if (!u.dead) u.hp = Math.min(maxHp(u), u.hp + heal);
  },

  reap(ctx, u, lvl, def) {
    addBuff(ctx, u, { key: 'reaping', src: u, duration: v(def, 'window', lvl), value: lvl, level: lvl });
  },

  graveRot() {
    // Passive: see attackLanded().
  },

  deathlyShroud(ctx, u, lvl, def) {
    const r = def.radius ?? 0, ids: number[] = [];
    for (const o of ctx.state.units) {
      if (o.dead || o.team !== u.team || unitDef(o.kind).category === 'structure') continue;
      if (Math.hypot(o.x - u.x, o.z - u.z) > r) continue;
      addBuff(ctx, o, { key: 'shroud', src: u, duration: v(def, 'duration', lvl) });
      ids.push(o.id);
    }
    ctx.events.push({ t: 'impact', src: u.id, ability: 'deathlyShroud', x: u.x, z: u.z, ids });
  },

  deadeye(ctx, u, lvl, def, _x, _z, t) {
    if (!t) return;
    ctx.events.push({ t: 'impact', src: u.id, ability: 'deadeye', x: t.x, z: t.z, ids: [t.id] });
    dealDamage(ctx, u, t, v(def, 'damage', lvl), 'magic');
  },
};

/** The unit direction from `u` toward a point (its facing, if the point is on top of it). */
function toward(u: Unit, x: number, z: number): { x: number; z: number } {
  const dx = x - u.x, dz = z - u.z, l = Math.hypot(dx, dz);
  return l < 1e-3 ? { x: Math.sin(u.facing), z: Math.cos(u.facing) } : { x: dx / l, z: dz / l };
}

function delay(ctx: Ctx, u: Unit, ability: string, level: number, x: number, z: number, seconds: number): void {
  ctx.state.effects.push({ id: ctx.state.nextId++, ability, src: u.id, owner: u.owner, team: u.team, level, x, z, at: ctx.state.tick + Math.round(seconds * TICK_RATE) });
}

/** Delayed effects whose time has come. */
export function landEffects(ctx: Ctx): void {
  const { state } = ctx;
  if (!state.effects.length) return;
  const due = state.effects.filter((e) => e.at <= state.tick);
  state.effects = state.effects.filter((e) => e.at > state.tick);
  for (const e of due) {
    const def = abilityDef(e.ability), src = { id: e.src, owner: e.owner };
    ctx.events.push({ t: 'impact', src: e.src, ability: e.ability, x: e.x, z: e.z });
    for (const o of enemiesNear(ctx, e.team, e.x, e.z, def.radius ?? 0)) {
      if (e.ability === 'firebomb') {
        dealDamage(ctx, src, o, v(def, 'damage', e.level), 'magic');
        addBuff(ctx, o, { key: 'burn', src, duration: v(def, 'burnTime', e.level), value: v(def, 'burn', e.level) });
      } else if (e.ability === 'cinderfall') {
        dealDamage(ctx, src, o, v(def, 'damage', e.level), 'magic');
        const caster = findLive(state, e.src) ?? ({ id: e.src, owner: e.owner } as Unit);
        let dx = o.x - e.x, dz = o.z - e.z;
        if (Math.hypot(dx, dz) < 1e-3) {
          dx = Math.sin((o.id * 2.39996) % (Math.PI * 2));
          dz = Math.cos((o.id * 2.39996) % (Math.PI * 2));
        }
        knock(ctx, caster, o, dx, dz, v(def, 'knock', e.level));
      }
    }
  }
}

/** Charge, each tick: hit enemies the charger runs into, once each. */
export function chargeHits(ctx: Ctx, u: Unit, b: Buff): void {
  const def = ABILITIES.charge, r = def.radius;
  for (const o of enemiesNear(ctx, u.team, u.x, u.z, r)) {
    if (b.hit.includes(o.id)) continue;
    b.hit.push(o.id);
    dealDamage(ctx, u, o, v(def, 'damage', b.level), 'magic');
    // Throw them to whichever side of the charge they are on.
    const side = Math.sign(b.vx * (o.z - u.z) - b.vz * (o.x - u.x)) || 1;
    knock(ctx, u, o, -b.vz * side, b.vx * side, v(def, 'knock', b.level));
    addBuff(ctx, o, { key: 'stun', src: u, duration: v(def, 'stun', b.level) });
  }
}

/** A chain from `first`: up to `jumps` more enemies, each the nearest within `r` of the last that isn't already in it. */
function chain(ctx: Ctx, u: Unit, first: Unit, jumps: number, r: number): Unit[] {
  const hit = [first];
  for (let j = 0; j < jumps; j++) {
    const last = hit[hit.length - 1]!;
    let best: Unit | undefined, bestD = Infinity;
    for (const o of enemiesNear(ctx, u.team, last.x, last.z, r)) {
      if (hit.includes(o) || ctx.invulnerable.has(o.id)) continue;
      const d = Math.hypot(o.x - last.x, o.z - last.z);
      if (d < bestD) {
        bestD = d;
        best = o;
      }
    }
    if (!best) break;
    hit.push(best);
  }
  return hit;
}

/** An attack about to go out: if Reap is waiting, it rides on this one (and is used up). Returns its level, or 0. */
export function takeReap(ctx: Ctx, u: Unit): number {
  const b = u.buffs.find((x) => x.key === 'reaping');
  if (!b) return 0;
  removeBuff(ctx, u, 'reaping');
  return b.level;
}

/**
 * An attack has landed on `t` (after its own damage): Grave Rot adds a stack,
 * and takes its rot off whatever the attacker hit before; a reaping attack
 * then tears all the stacks away for a burst.
 */
export function attackLanded(ctx: Ctx, srcId: number, t: Unit, reap: number): void {
  const u = findLive(ctx.state, srcId);
  if (!u || t.dead || unitDef(t.kind).category === 'structure') return;
  const p = heroPlayer(ctx, u), rot = p?.abilities.find((a) => a.key === 'graveRot');
  if (rot && rot.level > 0) {
    if (u.rotOn !== undefined && u.rotOn !== t.id) {
      const old = findLive(ctx.state, u.rotOn);
      if (old?.buffs.some((b) => b.key === 'rot' && b.src === u.id)) removeBuff(ctx, old, 'rot');
    }
    u.rotOn = t.id;
    const def = ABILITIES.graveRot, b = t.buffs.find((x) => x.key === 'rot');
    if (b && b.src === u.id) {
      b.value = Math.min(v(def, 'stacks', rot.level), b.value + 1);
      b.level = rot.level;
      b.until = ctx.state.tick + Math.round(v(def, 'duration', rot.level) * TICK_RATE);
    } else {
      if (b) removeBuff(ctx, t, 'rot');
      addBuff(ctx, t, { key: 'rot', src: u, duration: v(def, 'duration', rot.level), value: 1, level: rot.level });
    }
  }
  if (reap > 0) {
    const def = ABILITIES.reap, b = t.buffs.find((x) => x.key === 'rot' && x.src === u.id), stacks = b?.value ?? 0;
    if (b) removeBuff(ctx, t, 'rot');
    ctx.events.push({ t: 'impact', src: u.id, ability: 'reap', x: t.x, z: t.z, ids: [t.id] });
    dealDamage(ctx, u, t, v(def, 'base', reap) + stacks * v(def, 'perStack', reap), 'magic');
  }
}

/** Passive auras, refreshed every tick while in range. */
export function auras(ctx: Ctx): void {
  for (const p of ctx.state.players) {
    if (p.hero === null) continue;
    const u = findLive(ctx.state, p.hero);
    if (!u) continue;
    p.abilities.forEach((a) => {
      if (a.key === 'quickdraw' && a.level > 0) addBuff(ctx, u, { key: 'quickdraw', src: u, duration: 0.5, value: v(ABILITIES.quickdraw, 'attackSpeed', a.level) });
      if (a.key !== 'bulwark' || a.level === 0) return;
      const def = ABILITIES.bulwark, armor = v(def, 'armor', a.level), r = def.radius;
      forNear(ctx.index, u.x, u.z, r + 3, (o) => {
        if (o.dead || o.team !== u.team || unitDef(o.kind).category === 'structure') return;
        if (Math.hypot(o.x - u.x, o.z - u.z) > r) return;
        addBuff(ctx, o, { key: 'bulwark', src: u, duration: 0.5, value: armor });
      });
    });
  }
}

/** Cooldowns run down; heroes regain mana. */
export function tickHeroes(ctx: Ctx): void {
  for (const p of ctx.state.players) {
    for (const a of p.abilities) a.cd = Math.max(0, a.cd - ctx.dt);
    const u = p.hero === null ? undefined : findLive(ctx.state, p.hero);
    if (u) u.mana = Math.min(maxMana(u), u.mana + manaRegen(u) * ctx.dt);
  }
}

// Buffs: timed states on units. Each key's behaviour is one entry in BUFFS
// below: whether it stops the unit acting, what it adds to its stats (read by
// stats.ts), what it does each tick and when it ends (run by systems/buffs.ts),
// and what it does to damage coming in (run by dealDamage). A new buff is a new
// entry; nothing else needs to know its key.
//
//   stun     can't act
//   knock    thrown along (vx, vz); can't act meanwhile
//   charge   charging along (vx, vz), hitting enemies on the way; can't act meanwhile
//   dash     leaping along (vx, vz) (Vault); can't act meanwhile
//   slow     moves `value` (a fraction) slower
//   haste    moves `value` (a fraction) faster
//   quickdraw  attacks `value` (a fraction) faster (refreshed while learned)
//   jotunsFrost  the boss's reward: more damage, armor and regen (RULES.bossReward)
//   bulwark  `value` more armor (Bulwark Aura, refreshed while in range)
//   fortified  a Bastion's mobs: `value` more armor, for life
//   shoulder / stance / thickSkin  the Vanguard's charge, stance and passive
//   mending / lashed / blight / lightfoot  Commander spells: heal over time, slower attacks, poison, a light step
//   focus  Vault's empowered next shot
//   overcharge / rallied / drums  Commander orders: a tower firing faster and tougher, a hero's banner, a lane's war drums
//   dominated  fighting for the Puppeteer's side; `value` is the team it goes back to
//   idle     a disconnected player's hero: takes much less damage (RULES.session)
//   exposed  a core missing towers: `value` less armor (RULES.structures)
//   might / fleet / ironhide  camp buffs: `value` more attack damage (a fraction) / move speed (a fraction) / armor
//   burn     takes `value` magic damage per second
//   rot      takes Grave Rot damage: `value` stacks at its ability `level` (see passives.ts)
//   salve    heals `value` health per second (Healing Salve)
//   clarity  restores `value` mana per second (Clarity Draught)
//   shield   soaks up to `value` damage
//   shroud   can't be brought below 1 health (Deathly Shroud)
//   reaping  the next attack reaps (Reap; see passives.ts)
//
// This file sits low in the import graph (units.ts and stats.ts read it), so
// hooks that need to deal damage or read stats are handed them (BuffEnv).

import { ABILITIES, atLevel, type AbilityDef } from '../shared/data/abilities';
import { RULES } from '../shared/data/rules';
import { unitDef } from '../shared/data/units';
import { isBlocked } from '../shared/map/grid';
import { ORDERS } from '../shared/data/orders';
import { TICK_RATE, type DamageKind, type UnitTeam } from '../shared/protocol';
import { joinLane } from './lanes';
import { enemiesNear } from './spatial';
import type { Attacker, Buff, Unit } from './state';
import type { Ctx } from './world';

export interface BuffSpec {
  key: string;
  src: Attacker;
  /** Seconds. */
  duration: number;
  value?: number;
  vx?: number;
  vz?: number;
  level?: number;
}

/** What buff hooks may do beyond this file: passed in by the caller, so this file needn't import units.ts or stats.ts. */
export interface BuffEnv {
  dealDamage(ctx: Ctx, src: Attacker, dst: Unit, raw: number, kind: DamageKind, over?: boolean): void;
  maxHp(u: Unit): number;
  maxMana(u: Unit): number;
}

/** Damage on its way into a unit, as buffs change it. */
export interface IncomingHit {
  amount: number;
  /** How much of it a shield soaked up (reported on the hit event). */
  absorbed: number;
}

/**
 * Stats a buff changes, each from the buff. `slow` and `haste` are fractions of
 * move speed, and only the strongest of each counts; the rest add up.
 */
/** Stats buffs change. `damagePct`: attack damage, as a fraction more (summed). */
export type BuffStat = 'armor' | 'damage' | 'damagePct' | 'hpPct' | 'regen' | 'attackSpeed' | 'slow' | 'haste';

export interface BuffDef {
  /** A fresh application replaces the value (and direction) outright, rather than keeping the stronger. */
  replace?: boolean;
  /** The unit can't act on its own while it has this. */
  disables?: boolean;
  stats?: Partial<Record<BuffStat, (b: Buff) => number>>;
  /** Every tick, after units act. */
  onTick?(ctx: Ctx, u: Unit, b: Buff, env: BuffEnv): void;
  /** It ran out (not removed early), after it has been taken off. */
  onExpire?(ctx: Ctx, u: Unit, b: Buff): void;
  /** Damage is coming in (after armor): change it. */
  onDamage?(ctx: Ctx, dst: Unit, b: Buff, hit: IncomingHit): void;
}

const v = (def: AbilityDef, name: string, lvl: number): number => atLevel(def.values[name]!, lvl);

/** Knock, charge and dash: carried along (vx, vz) until a wall stops it. */
function slide(ctx: Ctx, u: Unit, b: Buff): void {
  const nx = u.x + b.vx * ctx.dt, nz = u.z + b.vz * ctx.dt;
  if (isBlocked(ctx.world.grid, nx, nz)) {
    b.until = ctx.state.tick; // hit a wall: stop here
  } else {
    u.x = nx;
    u.z = nz;
    ctx.moved.add(u.id);
  }
}

/**
 * Every buff there is. Where several touch the same thing, they act in this
 * order: the boss's armor before Bulwark's, a shield before the shroud.
 */
export const BUFFS = {
  stun: { disables: true },
  knock: { replace: true, disables: true, onTick: slide },
  charge: {
    replace: true,
    disables: true,
    onTick(ctx, u, b, env) {
      slide(ctx, u, b);
      chargeHits(ctx, u, b, env);
    },
    onExpire(ctx, u) {
      ctx.events.push({ t: 'impact', src: u.id, ability: 'charge', x: u.x, z: u.z });
    },
  },
  dash: { replace: true, disables: true, onTick: slide },
  slow: { stats: { slow: (b) => b.value } },
  haste: { stats: { haste: (b) => b.value } },
  quickdraw: { stats: { attackSpeed: (b) => b.value } },
  jotunsFrost: { stats: { damage: () => RULES.bossReward.damage, armor: () => RULES.bossReward.armor, regen: () => RULES.bossReward.regen } },
  bulwark: { stats: { armor: (b) => b.value } },
  /** A Bastion's mobs: a little armor, for life. */
  fortified: { stats: { armor: (b) => b.value } },
  /** Camp buffs (camps.ts; spec 11.3): one at a time, for a minute. */
  might: { stats: { damagePct: (b) => b.value } },
  fleet: { stats: { haste: (b) => b.value } },
  ironhide: { stats: { armor: (b) => b.value } },
  burn: {
    onTick(ctx, u, b, env) {
      env.dealDamage(ctx, { id: b.src, owner: b.owner }, u, b.value * ctx.dt, 'magic', true);
    },
  },
  rot: {
    onTick(ctx, u, b, env) {
      env.dealDamage(ctx, { id: b.src, owner: b.owner }, u, b.value * v(ABILITIES.graveRot, 'dps', b.level) * ctx.dt, 'magic', true);
    },
  },
  salve: {
    onTick(ctx, u, b, env) {
      u.hp = Math.min(env.maxHp(u), u.hp + b.value * ctx.dt);
    },
  },
  clarity: {
    onTick(ctx, u, b, env) {
      u.mana = Math.min(env.maxMana(u), u.mana + b.value * ctx.dt);
    },
  },
  shield: {
    replace: true,
    onDamage(ctx, dst, b, hit) {
      const absorbed = Math.min(b.value, hit.amount);
      b.value -= absorbed;
      hit.amount -= absorbed;
      hit.absorbed += absorbed;
      if (b.value <= 1e-9) removeBuff(ctx, dst, b.key);
    },
  },
  shroud: {
    onDamage(_ctx, dst, _b, hit) {
      if (dst.hp - hit.amount < 1) hit.amount = Math.max(0, dst.hp - 1);
    },
  },
  reaping: {},
  // -------------------------------------------------------------- S5 kits
  /** Shoulder Charge: dashing; the first enemy it meets takes the blow and is slowed, and the dash ends there. */
  shoulder: {
    replace: true,
    disables: true,
    onTick(ctx, u, b, env) {
      slide(ctx, u, b);
      const def = ABILITIES.shoulderCharge;
      for (const o of enemiesNear(ctx.index, u.team, u.x, u.z, (def.radius ?? 0.6) + unitDef(u.kind).radius)) {
        env.dealDamage(ctx, u, o, v(def, 'damage', b.level), 'magic');
        addBuff(ctx, o, { key: 'slow', src: u, duration: v(def, 'slowTime', b.level), value: v(def, 'slow', b.level) });
        ctx.events.push({ t: 'impact', src: u.id, ability: 'shoulderCharge', x: o.x, z: o.z, ids: [o.id] });
        b.hit.push(o.id);
        b.until = ctx.state.tick; // stopped by the blow
        break;
      }
    },
  },
  /** Bulwark Stance: rooted and braced (no moving, no attacking), taking `value` less damage. Any order ends it. */
  stance: {
    disables: true,
    onDamage(_ctx, _dst, b, hit) {
      hit.amount *= 1 - b.value;
    },
  },
  /** Thick Skin: `value` more maximum health (a fraction). */
  thickSkin: { stats: { hpPct: (b) => b.value } },
  /** Mending Rain: heals `value` a second. */
  mending: {
    onTick(ctx, u, b, env) {
      u.hp = Math.min(env.maxHp(u), u.hp + b.value * ctx.dt);
    },
  },
  /** Static Lash: attacks `value` slower. */
  lashed: { stats: { attackSpeed: (b) => -b.value } },
  /** Blighted Ground: `value` magic damage a second. */
  blight: {
    onTick(ctx, u, b, env) {
      env.dealDamage(ctx, { id: b.src, owner: b.owner }, u, b.value * ctx.dt, 'magic', true);
    },
  },
  /** Vault's empowered shot: the next attack deals `value` more (taken off as it goes: see runAttack). */
  focus: {},
  /** Light on Foot: a Skirmisher's light step. */
  lightfoot: { stats: { haste: (b) => b.value } },
  /** A core whose towers have fallen: `value` less armor (RULES.structures). */
  exposed: { replace: true, stats: { armor: (b) => -b.value } },
  /** A disconnected player's hero (RULES.session): it takes much less damage until its player is back. */
  idle: {
    onDamage(_ctx, _dst, _b, hit) {
      hit.amount *= 1 - RULES.session.idleReduction;
    },
  },
  // ------------------------------------------------------- Commander orders
  /** Overcharge (Bastion): a tower attacks faster and takes less damage. */
  overcharge: {
    stats: { attackSpeed: () => ORDERS.overcharge.values.attackSpeed },
    onDamage(_ctx, _dst, _b, hit) {
      hit.amount *= 1 - ORDERS.overcharge.values.reduction;
    },
  },
  /** Rallying Banner (Bastion): armor and health regeneration. */
  rallied: { stats: { armor: () => ORDERS.banner.values.armor, regen: () => ORDERS.banner.values.regen } },
  /** War Drums (Skirmisher): a lane's creeps move and attack faster. */
  drums: { stats: { haste: () => ORDERS.warDrums.values.haste, attackSpeed: () => ORDERS.warDrums.values.attackSpeed } },
  /** Dominate (Puppeteer): on the Puppeteer's side, hitting harder (Marionette); when it runs out, back to its own side (`value`). */
  dominated: {
    stats: { damagePct: () => atLevel(ABILITIES.marionette.values.damage, 1) },
    onExpire(ctx, u, b) {
      const team = b.value as UnitTeam;
      u.team = team;
      delete u.by;
      delete u.from;
      u.atkTarget = 0;
      // A jungle monster goes home; a creep rejoins its own side's push from where it stands.
      const camp = u.camp >= 0 ? ctx.state.map.camps?.[u.camp] : undefined;
      if (camp?.path) u.orders = [{ t: 'patrol', camp: u.camp, i: 0 }];
      else if (camp) u.orders = [{ t: 'camp', camp: u.camp, x: camp.x, z: camp.z }];
      else u.orders = team === 0 || team === 1 ? joinLane(ctx.state, team, u.x, u.z) : [];
      ctx.events.push({ t: 'impact', src: u.id, ability: 'dominate', x: u.x, z: u.z, ids: [u.id] });
    },
  },
} satisfies Record<string, BuffDef>;

/** The definition of a buff key, or undefined for a key nothing defines. */
export const buffDef = (key: string): BuffDef | undefined => (BUFFS as Record<string, BuffDef>)[key];

/** Buffs that change damage coming in, in BUFFS order: dealDamage runs them. */
export const DAMAGE_BUFFS = Object.entries(BUFFS as Record<string, BuffDef>).filter(([, d]) => d.onDamage);

/** For each stat, the buffs that change it, in BUFFS order: stats.ts adds them up. */
export const STAT_BUFFS: Record<BuffStat, [string, (b: Buff) => number][]> = { armor: [], damage: [], damagePct: [], hpPct: [], regen: [], attackSpeed: [], slow: [], haste: [] };
for (const [key, d] of Object.entries(BUFFS as Record<string, BuffDef>)) {
  for (const [stat, f] of Object.entries(d.stats ?? {})) STAT_BUFFS[stat as BuffStat].push([key, f]);
}

/**
 * Put a buff on `u`. A unit has at most one buff of each key: applying one it
 * already has extends it, and keeps the stronger value (unless the key replaces).
 */
export function addBuff(ctx: Ctx, u: Unit, s: BuffSpec): void {
  if (u.dead) return;
  const until = ctx.state.tick + Math.max(1, Math.round(s.duration * TICK_RATE));
  const old = u.buffs.find((b) => b.key === s.key);
  if (old) {
    const replace = !!buffDef(s.key)?.replace;
    old.until = replace ? until : Math.max(old.until, until);
    old.value = replace ? (s.value ?? 0) : Math.max(old.value, s.value ?? 0);
    old.src = s.src.id;
    old.owner = s.src.owner;
    if (replace) {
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

/** Throw `t` `dist` units along (dx, dz) over a short flight. */
export function knock(ctx: Ctx, src: Attacker, t: Unit, dx: number, dz: number, dist: number): void {
  const l = Math.hypot(dx, dz) || 1, T = 0.3;
  addBuff(ctx, t, { key: 'knock', src, duration: T, vx: (dx / l) * (dist / T), vz: (dz / l) * (dist / T) });
}

/** Charge, each tick: hit enemies the charger runs into, once each. */
function chargeHits(ctx: Ctx, u: Unit, b: Buff, env: BuffEnv): void {
  const def = ABILITIES.charge;
  for (const o of enemiesNear(ctx.index, u.team, u.x, u.z, def.radius)) {
    if (b.hit.includes(o.id)) continue;
    b.hit.push(o.id);
    env.dealDamage(ctx, u, o, v(def, 'damage', b.level), 'magic');
    // Throw them to whichever side of the charge they are on.
    const side = Math.sign(b.vx * (o.z - u.z) - b.vz * (o.x - u.x)) || 1;
    knock(ctx, u, o, -b.vz * side, b.vx * side, v(def, 'knock', b.level));
    addBuff(ctx, o, { key: 'stun', src: u, duration: v(def, 'stun', b.level) });
  }
}

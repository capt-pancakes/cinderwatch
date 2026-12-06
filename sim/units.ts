// Creating, finding, damaging and removing units.

import { BOSS, bossSlain } from './boss';
import { commanderOf, harvestCorpse, heroOf, killIncome } from './roles';
import { addXp } from './xp';
export { addXp } from './xp';
import { campCleared } from './camps';
import { addBuff, DAMAGE_BUFFS } from './buffs';
import { RULES } from '../shared/data/rules';
import { armorMultiplier, unitDef } from '../shared/data/units';
import type { DamageKind, EntityId, PlayerId, SimEvent, Team, UnitTeam } from '../shared/protocol';
import { NEUTRAL, TICK_RATE } from '../shared/protocol';
import { forNear } from './spatial';
import { ATK_NONE, findLive, findUnit, type Attacker, type Order, type State, type Unit } from './state';
import { armor, hpRegen, maxHp, maxMana, spellAmp } from './stats';
import { seen } from './vision';
import type { Ctx } from './world';

// Still exported from here for callers that look units up through this module.
export { findLive, findUnit } from './state';
export type { Attacker } from './state';

export interface UnitSpawn {
  kind: string;
  team: UnitTeam;
  x: number;
  z: number;
  owner?: PlayerId | null;
  facing?: number;
  tier?: number;
  lane?: number;
  camp?: number;
  orders?: Order[];
  /** Creeps: health and damage multiplier. Default 1. */
  power?: number;
  /** Creeps: extra health and damage multipliers (a Bastion's Reinforced Wave). */
  hpMul?: number;
  dmgMul?: number;
  /** Who called it (a Commander's beacon), for the cap on how many may live. */
  by?: PlayerId;
  /** The Commander order that spawned it. */
  from?: string;
}

export function spawnUnit(state: State, s: UnitSpawn, events: SimEvent[]): Unit {
  const def = unitDef(s.kind);
  const player = def.hero && s.owner != null ? state.players.find((pl) => pl.id === s.owner) : undefined;
  const u: Unit = {
    id: state.nextId++,
    kind: s.kind,
    team: s.team,
    owner: s.owner ?? null,
    tier: s.tier ?? 0,
    lane: s.lane ?? -1,
    camp: s.camp ?? -1,
    x: s.x,
    z: s.z,
    facing: s.facing ?? 0,
    hp: def.hp,
    level: def.hero ? (player?.level ?? 1) : 0,
    power: s.power ?? 1,
    ...(s.hpMul ? { hpMul: s.hpMul } : {}),
    ...(s.dmgMul ? { dmgMul: s.dmgMul } : {}),
    ...(s.by !== undefined ? { by: s.by } : {}),
    ...(s.from !== undefined ? { from: s.from } : {}),
    mana: 0,
    buffs: [],
    castT: 0,
    expiresAt: null,
    orders: s.orders ?? [],
    path: null,
    pathI: 0,
    pathGx: 0,
    pathGz: 0,
    stuckT: 0,
    atkPhase: ATK_NONE,
    atkT: 0,
    atkTarget: 0,
    cd: 0,
    anim: 'idle',
    animT: 0,
    dead: false,
  };
  u.hp = maxHp(u);
  u.mana = maxMana(u);
  // ids only grow, so pushing keeps the array in id order.
  state.units.push(u);
  if (def.category === 'hero' && u.owner !== null) {
    const p = state.players.find((pl) => pl.id === u.owner);
    if (p) p.hero = u.id;
  }
  events.push({ t: 'spawn', id: u.id });
  return u;
}

/** Distance between the edges of two units (negative if they overlap). */
export function edgeDist(a: Unit, b: Unit): number {
  return Math.hypot(a.x - b.x, a.z - b.z) - unitDef(a.kind).radius - unitDef(b.kind).radius;
}

/**
 * Structures that can't be harmed yet: a tower while its team's tower of the
 * tier below in its lane stands (they fall outer first); a core while every
 * lane still has one of its team's towers standing. (Towers without a lane go
 * by tier alone.)
 */
export function computeInvulnerable(state: State): Set<EntityId> {
  const standing = new Set<string>(), lanesWithTowers = new Set<string>();
  for (const u of state.units) {
    if (u.dead || u.tier <= 0) continue;
    standing.add(`${u.team}:${u.lane}:${u.tier}`);
    if (u.kind === 'tower') lanesWithTowers.add(`${u.team}:${u.lane}`);
  }
  const lanes = state.map.lanes.length;
  const out = new Set<EntityId>();
  for (const u of state.units) {
    if (u.dead || u.tier <= 1) continue;
    if (u.kind === 'core' && lanes > 1) {
      let open = false;
      for (let l = 0; l < lanes && !open; l++) open = !lanesWithTowers.has(`${u.team}:${l}`);
      if (!open) out.add(u.id);
    } else if (standing.has(`${u.team}:${u.lane}:${u.tier - 1}`)) {
      out.add(u.id);
    }
  }
  return out;
}

/**
 * Damage `dst`. Physical damage is reduced by armor; then its buffs have their
 * say, in BUFFS order (a shield soaks what it can, a shroud keeps it alive).
 * `over`: a tick of damage over time (reported as such, so the frontend
 * doesn't play a blow for it).
 */
export function dealDamage(ctx: Ctx, src: Attacker, dst: Unit, raw: number, kind: DamageKind, over = false): void {
  if (dst.dead || ctx.invulnerable.has(dst.id)) return;
  // Abilities deal magic damage: items with spell damage add to it.
  if (kind === 'magic') {
    const caster = findUnit(ctx.state, src.id);
    if (caster?.gear) raw *= spellAmp(caster);
  }
  const hit = { amount: kind === 'physical' ? raw * armorMultiplier(armor(dst)) : raw, absorbed: 0 };
  // Early on, towers and cores are fortified (RULES.structures).
  if (ctx.state.tick < RULES.structures.fortifiedUntil * 60 * TICK_RATE && unitDef(dst.kind).category === 'structure') hit.amount *= 1 - RULES.structures.fortified;
  for (const [key, def] of DAMAGE_BUFFS) {
    const b = dst.buffs.find((x) => x.key === key);
    if (b) def.onDamage!(ctx, dst, b, hit);
  }
  const { amount, absorbed } = hit;
  tally(ctx, src, dst, Math.min(amount, Math.max(0, dst.hp)));
  dst.hp -= amount;
  ctx.events.push({ t: 'hit', src: src.id, dst: dst.id, amount, kind, ...(over ? { over } : {}), ...(absorbed ? { absorbed } : {}) });
  if (dst.camp >= 0) provoke(ctx, dst.camp, src.id);
  if (dst.hp > 0) {
    retaliate(ctx, dst, src.id);
    return;
  }

  dst.hp = 0;
  dst.dead = true;
  dst.anim = 'dead';
  const def = unitDef(dst.kind);
  const bounty = def.category === 'hero' ? def.bounty + dst.level * 10 : def.bounty;
  ctx.events.push({ t: 'death', id: dst.id, killer: src.id, bounty });

  // Last hit: the killer's player gets the bounty (never for killing your own side).
  const p = src.owner === null ? undefined : ctx.state.players.find((pl) => pl.id === src.owner);
  if (p && p.team !== dst.team && bounty > 0) {
    p.gold += bounty;
    p.lastHits++;
    ctx.events.push({ t: 'gold', player: p.id, amount: bounty, x: dst.x, z: dst.z });
  }
  if (def.category === 'hero') {
    const victim = ctx.state.players.find((pl) => pl.hero === dst.id);
    if (victim) victim.deaths++;
    if (p && p.team !== dst.team) p.kills++;
  }
  const killer = findUnit(ctx.state, src.id);
  shareXp(ctx, dst, killer);
  commanderXp(ctx, killer, dst);
  // The killer's side's war chest takes its share: a mob, a Fighter, a Commander, a cleared camp.
  const killerTeam = findUnit(ctx.state, src.id)?.team ?? p?.team;
  if (killerTeam !== undefined) {
    killIncome(ctx.state, killerTeam, dst);
    harvestCorpse(ctx.state, killerTeam, dst);
  }
  // The last of a camp (or patrol): it starts its respawn clock, and pays and buffs its killer.
  if (dst.camp >= 0 && dst.kind !== BOSS && !ctx.state.units.some((o) => !o.dead && o.camp === dst.camp)) {
    campCleared(ctx, dst.camp, src.id, killerTeam === 0 || killerTeam === 1 ? killerTeam : undefined);
  }
  if (dst.kind === BOSS) bossSlain(ctx, dst, src.id);
  if (dst.kind === 'tower') exposeCore(ctx, dst.team);
  if (dst.kind === 'core' && ctx.state.winner === null) {
    const winner = (1 - dst.team) as Team;
    ctx.state.winner = winner;
    ctx.events.push({ t: 'victory', team: winner });
  }
}

/** Count damage to enemy heroes and structures toward the attacker's player. */
function tally(ctx: Ctx, src: Attacker, dst: Unit, amount: number): void {
  if (src.owner === null || amount <= 0) return;
  const p = ctx.state.players.find((pl) => pl.id === src.owner);
  if (!p || p.team === dst.team) return;
  const cat = unitDef(dst.kind).category;
  if (cat === 'hero') p.heroDamage += amount;
  else if (cat === 'structure') p.buildingDamage += amount;
}

/** Something hit a neutral: its whole camp turns on whoever did it (if they aren't fighting someone already). */
function provoke(ctx: Ctx, camp: number, attacker: EntityId): void {
  const a = findLive(ctx.state, attacker);
  if (!a || a.team === NEUTRAL) return;
  for (const u of ctx.state.units) {
    if (u.dead || u.camp !== camp) continue;
    if (u.orders[0]?.t === 'attack') continue;
    u.orders.unshift({ t: 'attack', target: a.id, auto: false });
  }
}

/** A side lost a tower: its core loses armor for every tower the side has lost (RULES.structures). */
function exposeCore(ctx: Ctx, team: number): void {
  const core = ctx.state.units.find((u) => !u.dead && u.kind === 'core' && u.team === team);
  if (!core) return;
  const had = ctx.state.map.structures.filter((st) => st.kind === 'tower' && st.team === team).length;
  const left = ctx.state.units.filter((u) => !u.dead && u.kind === 'tower' && u.team === team).length;
  addBuff(ctx, core, { key: 'exposed', src: core, duration: 1e6, value: (had - left) * RULES.structures.coreArmorPerTower });
}

/** Experience for a death, split between the enemy heroes close enough to see it. */
/**
 * Experience for a death (spec 11.6): a mob's goes to the hero that landed
 * the blow; an enemy hero's (or the boss's) is split between the killing
 * side's heroes nearby. Camps pay on being cleared (camps.ts); nothing else does.
 */
function shareXp(ctx: Ctx, dead: Unit, killer: Unit | undefined): void {
  const def = unitDef(dead.kind), X = RULES.xp;
  if (def.category === 'creep') {
    const h = heroOf(ctx.state, killer), p = h ? ctx.state.players.find((q) => q.hero === h.id) : undefined;
    if (p && p.team !== dead.team) addXp(ctx, p, X.mobLastHit);
    // Being in lane counts too: a share for every enemy hero close by (not for a ward).
    if (dead.kind !== 'hexWard') {
      const near = ctx.state.players.filter((q) => {
        if (q.team === dead.team || q.hero === null || (q.team !== 0 && q.team !== 1)) return false;
        const u = findLive(ctx.state, q.hero);
        return !!u && Math.hypot(u.x - dead.x, u.z - dead.z) <= RULES.xpRange;
      });
      for (const q of near) addXp(ctx, q, X.mobNearby / near.length);
    }
    return;
  }
  const amount = dead.kind === BOSS ? X.boss : def.category === 'hero' ? (def.hero?.role === 'commander' ? X.commanderKill : X.fighterKill) : 0;
  const side = killer?.team;
  if (amount <= 0 || side === undefined || side === dead.team) return;
  const near = ctx.state.players.filter((p) => {
    if (p.team !== side || p.hero === null) return false;
    const h = findLive(ctx.state, p.hero);
    return !!h && Math.hypot(h.x - dead.x, h.z - dead.z) <= RULES.xpRange;
  });
  for (const p of near) addXp(ctx, p, amount / near.length);
}

/**
 * A side's lane mob landed a kill on a mob: its Commander, who sent the wave
 * from the base, learns from it (a share of a last hit). Otherwise a
 * Commander holding its base would hardly level at all.
 */
function commanderXp(ctx: Ctx, killer: Unit | undefined, dead: Unit): void {
  if (!killer || killer.owner !== null || unitDef(killer.kind).category !== 'creep' || killer.team === dead.team) return;
  if (unitDef(dead.kind).category !== 'creep') return;
  const c = killer.team === 0 || killer.team === 1 ? commanderOf(ctx.state, killer.team) : undefined;
  if (c) addXp(ctx, c, RULES.xp.mobLastHit * RULES.commander.mobXpShare);
}


/**
 * The enemy a unit should go for within `range` (edge to edge), or undefined.
 * Ties go to the lower id; invulnerable structures are never chosen.
 * - Heroes and towers take the closest: a wave in front of a tower soaks its shots (spec M2).
 * - Lane mobs go for enemy mobs first, then heroes, then structures. (The
 *   spec has them ignore heroes until hit; playtesting wanted a lane you can't
 *   stand in for free.)
 * - Summons and neutrals take anything over a hero.
 */
export function acquireTarget(ctx: Ctx, u: Unit, range: number, neutrals: boolean): Unit | undefined {
  const cat = unitDef(u.kind).category, mob = cat === 'creep' && u.owner === null;
  const picky = cat === 'creep' || cat === 'neutral';
  const r = unitDef(u.kind).radius;
  let best: Unit | undefined, bestScore = Infinity;
  // The index is from the start of the tick; pad the search for units that have moved since.
  forNear(ctx.index, u.x, u.z, range + r + 3, (o) => {
    if (o.dead || o.team === u.team || ctx.invulnerable.has(o.id)) return;
    if (!neutrals && o.team === NEUTRAL) return;
    if (u.team !== NEUTRAL && !seen(ctx, u.team, o)) return;
    const d = edgeDist(u, o);
    if (d > range) return;
    const oc = unitDef(o.kind).category;
    const score = d + (mob ? (oc === 'structure' ? 1000 : oc === 'hero' ? 100 : 0) : picky && oc === 'hero' ? RULES.heroAvoidance : 0);
    if (score < bestScore || (score === bestScore && best !== undefined && o.id < best.id)) {
      bestScore = score;
      best = o;
    }
  });
  return best;
}

/**
 * An enemy hero just attacked one of `victim`'s side's heroes: nearby creeps
 * and towers on the victim's side turn on the attacker for a while.
 */
export function drawAggro(ctx: Ctx, attacker: Unit, victim: Unit): void {
  const until = ctx.state.tick + Math.round(RULES.aggroTime * TICK_RATE);
  forNear(ctx.index, victim.x, victim.z, RULES.aggroRadius + 10, (o) => {
    if (o.dead || o.team !== victim.team) return;
    const def = unitDef(o.kind);
    if (!def.attack || def.category === 'hero') return;
    const reach = def.category === 'structure' ? edgeDist(o, attacker) <= def.attack.range : Math.hypot(o.x - victim.x, o.z - victim.z) <= RULES.aggroRadius;
    if (!reach) return;
    const cur = o.orders[0];
    if (cur?.t === 'attack' && cur.target === attacker.id) {
      cur.until = Math.max(cur.until ?? 0, until);
      return;
    }
    o.orders.unshift({ t: 'attack', target: attacker.id, auto: true, until });
  });
}

/** A lane mob hit by an enemy hero turns on it for a while: mobs never start on heroes, but they answer. */
function retaliate(ctx: Ctx, mob: Unit, srcId: EntityId): void {
  if (mob.owner !== null || unitDef(mob.kind).category !== 'creep') return;
  const hero = findLive(ctx.state, srcId);
  if (!hero || hero.team === mob.team || unitDef(hero.kind).category !== 'hero') return;
  const until = ctx.state.tick + Math.round(RULES.aggroTime * TICK_RATE);
  const cur = mob.orders[0];
  if (cur?.t === 'attack' && cur.target === hero.id) {
    cur.until = Math.max(cur.until ?? 0, until);
    return;
  }
  mob.orders.unshift({ t: 'attack', target: hero.id, auto: true, until });
}

/** Health regeneration, and fast healing near your own core. */
export function regen(ctx: Ctx): void {
  // The healing pool is at each side's spawn (behind the core on the two-lane map), not the core
  // itself; only where there is a base (a core) at all.
  const homes = ctx.state.map.spawns.map((s, team) => (ctx.state.map.structures.some((c) => c.kind === 'core' && c.team === team) ? s : undefined));
  for (const u of ctx.state.units) {
    if (u.dead) continue;
    const def = unitDef(u.kind);
    if (def.category === 'structure') continue;
    const hpMax = maxHp(u);
    let heal = hpRegen(u);
    const home = u.team === 0 || u.team === 1 ? homes[u.team] : undefined;
    if (home && Math.hypot(u.x - home.x, u.z - home.z) <= RULES.fountainRadius) {
      heal += hpMax * RULES.fountainHeal;
      u.mana = Math.min(maxMana(u), u.mana + maxMana(u) * RULES.fountainHeal * ctx.dt);
    }
    u.hp = Math.min(hpMax, u.hp + heal * ctx.dt);
  }
}

/** Remove units that died this tick. A dead hero's player starts the respawn clock. */
export function removeDead(state: State): void {
  if (!state.units.some((u) => u.dead)) return;
  for (const p of state.players) {
    if (p.hero !== null && findUnit(state, p.hero)?.dead) {
      p.hero = null;
      p.respawnAt = state.tick + Math.round((RULES.respawn + RULES.respawnPerLevel * p.level) * TICK_RATE);
    }
  }
  state.units = state.units.filter((u) => !u.dead);
}

/** Summons whose time is up fall apart (no killer, no bounty). */
export function expireSummons(ctx: Ctx): void {
  for (const u of ctx.state.units) {
    if (u.dead || u.expiresAt === null || ctx.state.tick < u.expiresAt) continue;
    u.dead = true;
    u.hp = 0;
    u.anim = 'dead';
    ctx.events.push({ t: 'death', id: u.id });
  }
}

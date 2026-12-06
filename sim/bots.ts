// Bot players. Every few ticks each bot looks at the match and decides what
// its hero should do, as commands. Those commands go through applyCommand like
// anyone else's, so a bot can do nothing a person couldn't.
//
// The priorities, highest first:
//   1. go home to heal when low (and stay until healed)
//   2. fight an enemy hero when the fight looks winnable
//      (or help a teammate fighting the boss)
//   3. get out of an enemy tower's reach when nothing else is taking its shots
//      (or finish the tower, if it's nearly down and nothing can stop us)
//   4. step back from creeps that would wear it down
//   5. last-hit enemy creeps, or get into range of one about to die
//   6. hit an enemy tower that its creeps are tanking, or the core
//   7. clear a pack of creeps with a spell when mana allows
//   8. hit creeps attacking its tower, or any creeps when no enemy hero is near
//   9. trade a blow with the enemy hero when it's safe
//  10. otherwise stand behind its own creep wave (or by its own tower)
//
// Difficulty (shared/data/bots.ts) changes how often it decides, how well it
// times last hits, when it retreats, and how keen it is to fight and cast.

import { ABILITIES, abilityDef, atLevel, type AbilityDef } from '../shared/data/abilities';
import { BOT_LEVELS, type BotLevel, type BotTuning } from '../shared/data/bots';
import { itemDef, type ItemKey } from '../shared/data/items';
import { buybackCost, RULES } from '../shared/data/rules';
import { armorMultiplier, unitDef } from '../shared/data/units';
import type { Command, CommandEnvelope, PlayerId, PlayerState } from '../shared/protocol';
import { NEUTRAL, TICK_RATE } from '../shared/protocol';
import { rngChance, rngCreate, rngInt } from '../shared/rng';
import { canLevel } from './abilities';
import { BOSS } from './boss';
import { atShop } from './items';
import type { BotState, Unit } from './state';
import { armor, attackDamage, attackInterval, isDisabled, maxHp, maxMana, moveSpeed } from './stats';
import { edgeDist, findLive } from './units';
import { seen } from './vision';
import { buybackProblem } from './waves';
import type { Ctx } from './world';

/** How far a bot looks around itself for units. */
const SIGHT = 14;
/** Keep this much further than a tower's reach when backing off from it. */
const TOWER_PAD = 1.5;

/** A bot for `player`, playing `lane` (mid, by default: the middle lane of however many the map has). */
export function newBot(seed: number, player: PlayerId, level: BotLevel, lane: number): BotState {
  return { player, level, rng: rngCreate((seed * 31 + player * 7919 + 17) >>> 0), next: 1 + player, lane, retreating: false, built: 0 };
}

/** The commands every bot whose turn it is to think gives this tick. */
export function botCommands(ctx: Ctx): CommandEnvelope[] {
  const out: CommandEnvelope[] = [];
  for (const b of ctx.state.bots) {
    if (ctx.state.tick < b.next) continue;
    const t = BOT_LEVELS[b.level];
    b.next = ctx.state.tick + Math.max(1, Math.round(t.think * TICK_RATE)) + rngInt(b.rng, 0, 2);
    const p = ctx.state.players.find((pl) => pl.id === b.player);
    if (!p) continue;
    for (const cmd of decide(ctx, b, p, t)) out.push({ player: p.id, cmd });
  }
  return out;
}

// ------------------------------------------------------------------ the view

interface View {
  ctx: Ctx;
  b: BotState;
  t: BotTuning;
  p: PlayerState;
  me: Unit;
  /** Lane waypoints, and which way along them is toward the enemy. */
  lane: number[];
  dir: 1 | -1;
  foeHeroes: Unit[];
  /** Other heroes on our side, nearby. */
  allyHeroes: Unit[];
  foeCreeps: Unit[];
  allyCreeps: Unit[];
  /** Every enemy structure still standing, wherever it is. */
  foeStructures: Unit[];
  allyTowers: Unit[];
  /** Every enemy hero is dead: time to push. */
  open: boolean;
}

function look(ctx: Ctx, b: BotState, t: BotTuning, p: PlayerState, me: Unit): View {
  const v: View = {
    ctx, b, t, p, me,
    lane: ctx.state.map.lanes[b.lane]?.pts ?? [],
    dir: me.team === 0 ? 1 : -1,
    foeHeroes: [], allyHeroes: [], foeCreeps: [], allyCreeps: [], foeStructures: [], allyTowers: [],
    open: ctx.state.players.every((pl) => pl.team === me.team || !pl.heroKind || pl.hero === null),
  };
  for (const u of ctx.state.units) {
    if (u.dead || u === me) continue;
    const cat = unitDef(u.kind).category;
    if (cat === 'structure') {
      if (u.team !== me.team) v.foeStructures.push(u);
      // Our towers in our lane: where to fall back to.
      else if (u.kind === 'tower' && (u.lane === b.lane || u.lane < 0)) v.allyTowers.push(u);
      continue;
    }
    // Bots leave the jungle alone for now.
    if (cat === 'neutral') continue;
    // Only what its team can see.
    if (!seen(ctx, me.team, u)) continue;
    if (Math.hypot(u.x - me.x, u.z - me.z) > SIGHT) continue;
    if (cat === 'hero') {
      (u.team !== me.team ? v.foeHeroes : v.allyHeroes).push(u);
    } else (u.team === me.team ? v.allyCreeps : v.foeCreeps).push(u);
  }
  return v;
}

// ------------------------------------------------------------------ decisions

function decide(ctx: Ctx, b: BotState, p: PlayerState, t: BotTuning): Command[] {
  const out: Command[] = [...learn(p), ...shop(ctx, b, p), ...rebuy(ctx, p)];
  const me = p.hero === null ? undefined : findLive(ctx.state, p.hero);
  if (!me || isDisabled(me)) return out;
  out.push(...drink(p, me));
  // Don't interrupt a cast already under way.
  if (me.castT > 0 || me.orders[0]?.t === 'cast') return out;

  const v = look(ctx, b, t, p, me);
  const act = (cmd: Command | null): Command[] => {
    if (cmd && !redundant(me, cmd)) out.push(cmd);
    return out;
  };
  const hpf = me.hp / maxHp(me);

  // 1. Low on health: go home, and stay until healed.
  if (hpf < t.retreatHp) b.retreating = true;
  if (b.retreating && hpf >= t.returnHp) b.retreating = false;
  if (b.retreating) {
    const save = spell(v, 'escape');
    if (save) return act(save);
    const home = ctx.state.map.spawns[me.team]!;
    return act(Math.hypot(me.x - home.x, me.z - home.z) > 2 ? { t: 'move', unit: me.id, x: home.x, z: home.z } : null);
  }

  // 1b. A teammate (or itself) in trouble: heal or protect it.
  const aid = spell(v, 'support');
  if (aid) return act(aid);

  // 2. A fight worth taking.
  const foe = fightTarget(v);
  if (foe) return act(spell(v, 'fight', foe) ?? kite(v, foe) ?? { t: 'attack', unit: me.id, target: foe.id });

  // 2b. A teammate is fighting the boss: go and help.
  const boss = bossFight(v);
  if (boss) return act(spell(v, 'fight', boss) ?? { t: 'attack', unit: me.id, target: boss.id });

  // 3. Out of reach of a tower that would shoot us, unless we can bring it down first.
  const tower = threateningTower(v);
  if (tower) {
    if (canFinish(v, tower)) return act({ t: 'attack', unit: me.id, target: tower.id });
    return act(stepBack(v, tower));
  }

  // 4. Creeps beating on us that would wear us down: give a little ground.
  const hitters = v.foeCreeps.filter((c) => targetOf(c) === me.id);
  if (hitters.length) {
    let dps = 0;
    for (const c of hitters) dps += attackDps(c, me);
    if (me.hp / dps < 15) return act(laneMove(v, progress(v, me.x, me.z) - 1.5));
  }

  // 5. Last hits.
  const lh = lastHit(v);
  if (lh?.strike) return act({ t: 'attack', unit: me.id, target: lh.c.id });
  if (lh) return act(besides(v, lh.c));

  // 6. Structures our creeps are tanking.
  const s = pushTarget(v);
  if (s) return act(spell(v, 'push', s) ?? { t: 'attack', unit: me.id, target: s.id });

  // 7. A pack worth a spell.
  const farm = spell(v, 'farm');
  if (farm) return act(farm);

  // 8. Creeps at our tower, or a lane with no enemy hero to contest it: clear the wave.
  const c = clearTarget(v);
  if (c) return act({ t: 'attack', unit: me.id, target: c.id });

  // 9. A free hit on the enemy hero.
  const h = harassTarget(v);
  if (h) return act({ t: 'attack', unit: me.id, target: h.id });

  // 10. Hold a position behind our wave.
  return act(position(v));
}

/** What each hero buys, in order. Consumables come first; the rest stay. */
const BUILDS: Record<string, readonly ItemKey[]> = {
  warden: ['salve', 'swiftBoots', 'cuirass', 'rubyCharm', 'ironBlade', 'wardplate', 'emberBlade', 'bloodheart'],
  ranger: ['salve', 'swiftBoots', 'quickGloves', 'ironBlade', 'rubyCharm', 'emberBlade', 'windTreads', 'bloodheart'],
  gravecaller: ['salve', 'clarity', 'swiftBoots', 'quickGloves', 'rubyCharm', 'windTreads', 'stormcrown', 'bloodheart'],
  stormcaller: ['clarity', 'salve', 'swiftBoots', 'sapphire', 'rubyCharm', 'stormcrown', 'bloodheart', 'windTreads'],
};
const DEFAULT_BUILD: readonly ItemKey[] = ['salve', 'swiftBoots', 'rubyCharm', 'cuirass', 'ironBlade', 'wardplate', 'bloodheart', 'emberBlade'];

/**
 * At the shop with gold to spare: the next item of the build. A full
 * inventory makes room by selling the cheapest basic item (or a spent stack
 * of consumables) for an advanced one.
 */
function shop(ctx: Ctx, b: BotState, p: PlayerState): Command[] {
  const build = BUILDS[p.heroKind ?? ''] ?? DEFAULT_BUILD;
  if (p.hero === null || b.built >= build.length || !atShop(ctx, p)) return [];
  const key = build[b.built]!, def = itemDef(key);
  const out: Command[] = [];
  let gold = p.gold;
  if (!p.items.includes(null) && !(def.maxCharges && p.items.some((it) => it?.key === key && it.charges < def.maxCharges!))) {
    if (def.tier === 'consumable') {
      b.built++; // No room: skip it.
      return [];
    }
    let slot = -1, worth = Infinity;
    p.items.forEach((it, i) => {
      if (!it) return;
      const d = itemDef(it.key);
      const w = d.tier === 'advanced' ? Infinity : d.cost * Math.max(1, it.charges);
      if (w < worth) {
        slot = i;
        worth = w;
      }
    });
    if (slot < 0) return [];
    const sold = p.items[slot]!;
    gold += Math.floor(itemDef(sold.key).cost * Math.max(1, sold.charges) * RULES.sellBack);
    if (gold < def.cost) return [];
    out.push({ t: 'sell', slot });
  }
  if (gold < def.cost) return out;
  out.push({ t: 'buy', item: key });
  b.built++;
  return out;
}

/** How long a wait for respawn a bot won't sit through while its base is under attack. */
const BUYBACK_WAIT = 15;

/** Dead, with a long wait, while enemies are at our base: buy back, if there's gold to spare. */
function rebuy(ctx: Ctx, p: PlayerState): Command[] {
  const { state } = ctx;
  if (p.respawnAt === null || p.hero !== null || (p.respawnAt - state.tick) / TICK_RATE < BUYBACK_WAIT) return [];
  if (buybackProblem(ctx, p) || p.gold < buybackCost(p.level, state.tick) + 150) return [];
  const core = state.units.find((u) => u.kind === 'core' && u.team === p.team && !u.dead);
  if (!core) return [];
  let threat = 0;
  for (const u of state.units) {
    if (u.dead || u.team === p.team || u.team === NEUTRAL || !seen(ctx, p.team, u)) continue;
    if (Math.hypot(u.x - core.x, u.z - core.z) > 25) continue;
    threat += unitDef(u.kind).category === 'hero' ? 3 : 1;
  }
  return threat >= 4 ? [{ t: 'buyback' }] : [];
}

/** Drink a salve when hurt, a clarity when low on mana; one of each at a time. */
function drink(p: PlayerState, me: Unit): Command[] {
  const out: Command[] = [];
  const has = (k: string) => me.buffs.some((x) => x.key === k);
  const slot = (k: string) => p.items.findIndex((it) => it?.key === k);
  const s = slot('salve'), c = slot('clarity');
  if (s >= 0 && !has('salve') && me.hp / maxHp(me) < 0.55) out.push({ t: 'use', unit: me.id, slot: s });
  if (c >= 0 && !has('clarity') && maxMana(me) > 0 && me.mana / maxMana(me) < 0.4) out.push({ t: 'use', unit: me.id, slot: c });
  return out;
}

/** How far a bot will walk to help a teammate fight the boss. */
const BOSS_HELP = 30;

/** The boss, if a teammate is fighting it near enough to join, and we're fit to. */
function bossFight(v: View): Unit | undefined {
  const { ctx, me } = v;
  if (me.hp / maxHp(me) < v.t.retreatHp + 0.2) return undefined;
  for (const p of ctx.state.players) {
    if (p.team !== me.team || p.hero === null || p.hero === me.id) continue;
    const ally = findLive(ctx.state, p.hero), o = ally?.orders[0];
    if (!ally || o?.t !== 'attack' || Math.hypot(ally.x - me.x, ally.z - me.z) > BOSS_HELP) continue;
    const boss = findLive(ctx.state, o.target);
    if (boss?.kind === BOSS && seen(ctx, me.team, boss)) return boss;
  }
  return undefined;
}

/** Spend skill points: the ultimate whenever possible, otherwise the lowest-levelled basic ability. */
function learn(p: PlayerState): Command[] {
  if (p.hero === null || p.points <= 0) return [];
  const sim: PlayerState = { ...p, abilities: p.abilities.map((a) => ({ ...a })) };
  const out: Command[] = [];
  while (sim.points > 0) {
    const order = [3, 0, 1, 2].filter((i) => canLevel(sim, i) === null);
    if (!order.length) break;
    const ult = order.includes(3) ? 3 : undefined;
    const slot = ult ?? order.reduce((a, c) => (sim.abilities[c]!.level < sim.abilities[a]!.level ? c : a));
    sim.abilities[slot]!.level++;
    sim.points--;
    out.push({ t: 'levelUp', unit: p.hero, slot });
  }
  return out;
}

/** True when the hero is already doing exactly this. */
function redundant(me: Unit, cmd: Command): boolean {
  const o = me.orders[0];
  if (!o) return false;
  if (cmd.t === 'attack') return o.t === 'attack' && o.target === cmd.target;
  if (cmd.t === 'move') return o.t === 'move' && Math.hypot(o.x - cmd.x, o.z - cmd.z) < 1;
  return false;
}

const targetOf = (u: Unit): number => {
  const o = u.orders[0];
  return o?.t === 'attack' ? o.target : u.atkPhase !== 0 ? u.atkTarget : 0;
};

const hpFrac = (u: Unit): number => u.hp / maxHp(u);
const range = (u: Unit): number => unitDef(u.kind).attack?.range ?? 0;
const dist = (a: { x: number; z: number }, b: { x: number; z: number }): number => Math.hypot(a.x - b.x, a.z - b.z);

/** An enemy tower whose shots would reach `x, z` (with some margin). */
function towerCovering(v: View, x: number, z: number, pad = TOWER_PAD): Unit | undefined {
  return v.foeStructures.find((s) => s.kind === 'tower' && Math.hypot(s.x - x, s.z - z) - unitDef(s.kind).radius - unitDef(v.me.kind).radius <= range(s) + pad);
}

/** Allied creeps inside a tower's reach take its shots before a hero does. */
function tanked(v: View, tower: Unit): boolean {
  return v.allyCreeps.some((c) => edgeDist(c, tower) <= range(tower) - 0.3);
}

function threateningTower(v: View): Unit | undefined {
  const s = towerCovering(v, v.me.x, v.me.z);
  if (!s) return undefined;
  return targetOf(s) === v.me.id || !tanked(v, s) ? s : undefined;
}

// ------------------------------------------------------------------ fights

/** Burst we could deal right now: ready spells plus a few blows. */
function burst(v: View, target: Unit): number {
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
function attackDps(a: Unit, b: Unit): number {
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
function fightTarget(v: View): Unit | undefined {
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
function kite(v: View, foe: Unit): Command | null {
  const { me } = v;
  if (!v.t.harass || range(me) < 2 || range(foe) > 2 || me.atkPhase !== 0 || me.cd < 0.35) return null;
  const d = dist(foe, me);
  if (d > range(foe) + 2.5) return null;
  const k = 2.5 / (d || 1);
  const x = me.x + (me.x - foe.x) * k, z = me.z + (me.z - foe.z) * k;
  if (towerCovering(v, x, z, 0)) return null;
  return { t: 'move', unit: me.id, x, z };
}

function harassTarget(v: View): Unit | undefined {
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

// ------------------------------------------------------------------ spells

/** `support`: keep teammates (or itself) alive. */
type Why = 'fight' | 'farm' | 'push' | 'escape' | 'support';

/**
 * A cast that helps with `why`, or null. Each ability knows when it's worth it.
 * The first slot to say yes wins, ultimate first in a fight.
 */
function spell(v: View, why: Why, target?: Unit): Command | null {
  const slots = why === 'fight' ? [3, 0, 1, 2] : [0, 1, 2, 3];
  for (const i of slots) {
    const a = v.p.abilities[i];
    if (!a || a.level === 0 || a.cd > 0) continue;
    const def = abilityDef(a.key);
    if (def.targeting === 'passive' || v.me.mana < atLevel(def.mana, a.level)) continue;
    const use = USES[a.key];
    const cmd = use?.(v, why, def, a.level, i, target);
    if (cmd && rngChance(v.b.rng, v.t.abilityUse)) return cmd;
  }
  return null;
}

type Use = (v: View, why: Why, def: AbilityDef, lvl: number, slot: number, target: Unit | undefined) => Command | null;

/** Where a unit will be after `s` seconds, if the bot is good enough to lead it. */
function lead(v: View, u: Unit, s: number): { x: number; z: number } {
  if (!v.t.predict || u.anim !== 'move') return { x: u.x, z: u.z };
  const d = moveSpeed(u) * s * 0.7;
  return { x: u.x + Math.sin(u.facing) * d, z: u.z + Math.cos(u.facing) * d };
}

/** The biggest bunch of enemy creeps within `r` of one of them, near enough to reach. */
function pack(v: View, r: number, reach: number): { x: number; z: number; n: number; id: number } | null {
  let best: { x: number; z: number; n: number; id: number } | null = null;
  for (const c of v.foeCreeps) {
    if (dist(c, v.me) > reach || towerCovering(v, c.x, c.z, 0)) continue;
    const n = v.foeCreeps.filter((o) => dist(o, c) <= r).length;
    if (!best || n > best.n) best = { x: c.x, z: c.z, n, id: c.id };
  }
  return best;
}

/** Spend mana on creeps only with plenty left over, and never with an enemy hero around to punish it. */
const spareMana = (v: View): boolean => v.me.mana > maxMana(v.me) * 0.6 && !v.foeHeroes.some((h) => dist(h, v.me) < 9);

const USES: Record<string, Use> = {
  shieldBash(v, why, def, _l, slot, t) {
    if (why === 'fight' && t && edgeDist(v.me, t) <= def.range + 1.5) return { t: 'cast', unit: v.me.id, slot, target: t.id };
    if (why === 'escape') {
      const h = v.foeHeroes.find((e) => edgeDist(v.me, e) <= def.range);
      if (h) return { t: 'cast', unit: v.me.id, slot, target: h.id };
    }
    return null;
  },
  rally(v, why, _d, _l, slot, t) {
    const pressed = v.me.hp < maxHp(v.me) * 0.85;
    if (why === 'fight' && t && (pressed || dist(t, v.me) < 4)) return { t: 'cast', unit: v.me.id, slot };
    if (why === 'escape' && v.foeHeroes.some((h) => dist(h, v.me) < 6)) return { t: 'cast', unit: v.me.id, slot };
    // Shield the wave while it tanks a tower.
    if (why === 'push' && t && v.allyCreeps.filter((c) => dist(c, v.me) < 6).length >= 3) return { t: 'cast', unit: v.me.id, slot };
    return null;
  },
  charge(v, why, def, _l, slot, t) {
    if (why !== 'fight' || !t) return null;
    const d = dist(t, v.me);
    if (d < 2.5 || d > def.range) return null;
    // Aim a little past the target, to run through it.
    const k = Math.min(def.range, d + 1.5) / d;
    const x = v.me.x + (t.x - v.me.x) * k, z = v.me.z + (t.z - v.me.z) * k;
    if (towerCovering(v, x, z, 0) && burst(v, t) < t.hp) return null;
    return { t: 'cast', unit: v.me.id, slot, x, z };
  },
  chainLightning(v, why, def, _l, slot, t) {
    if (why === 'fight' && t && edgeDist(v.me, t) <= def.range + 1) return { t: 'cast', unit: v.me.id, slot, target: t.id };
    if (why === 'farm' && spareMana(v)) {
      const c = pack(v, def.radius ?? 4, def.range + 1);
      if (c && c.n >= 3) return { t: 'cast', unit: v.me.id, slot, target: c.id };
    }
    return null;
  },
  firebomb(v, why, def, lvl, slot, t) {
    if (why === 'fight' && t && dist(t, v.me) <= def.range + 1) {
      const at = lead(v, t, def.castPoint + atLevel(def.values['delay']!, lvl));
      return { t: 'cast', unit: v.me.id, slot, x: at.x, z: at.z };
    }
    if ((why === 'farm' && spareMana(v)) || why === 'push') {
      const c = pack(v, def.radius ?? 2, def.range + 1);
      if (c && c.n >= 3) return { t: 'cast', unit: v.me.id, slot, x: c.x, z: c.z };
    }
    return null;
  },
  callGuard(v, why, def, _l, slot, t) {
    if ((why === 'fight' || why === 'push') && t && dist(t, v.me) < 9) {
      // Drop them between us and the target, as far forward as the spell reaches.
      const d = dist(t, v.me) || 1, k = Math.min(def.range, d) / d;
      return { t: 'cast', unit: v.me.id, slot, x: v.me.x + (t.x - v.me.x) * k, z: v.me.z + (t.z - v.me.z) * k };
    }
    return null;
  },
  cinderfall(v, why, def, lvl, slot, t) {
    if (why !== 'fight' || !t || dist(t, v.me) > def.range + 1) return null;
    // Land it on someone who can't step out: stunned, slowed, or about to die anyway.
    const stuck = t.buffs.some((b) => b.key === 'stun' || b.key === 'slow');
    if (!stuck && hpFrac(t) > 0.5 && !v.t.predict) return null;
    const at = lead(v, t, def.castPoint + atLevel(def.values['delay']!, lvl));
    return { t: 'cast', unit: v.me.id, slot, x: at.x, z: at.z };
  },
  piercingShot(v, why, def, _l, slot, t) {
    if (why === 'fight' && t && dist(t, v.me) <= def.range) {
      const at = lead(v, t, def.castPoint + dist(t, v.me) / 30);
      return { t: 'cast', unit: v.me.id, slot, x: at.x, z: at.z };
    }
    if ((why === 'farm' && spareMana(v)) || why === 'push') {
      // Down the line of the most creeps.
      let best: Unit | undefined, n = 0;
      for (const c of v.foeCreeps) {
        if (dist(c, v.me) > def.range) continue;
        const l = dist(c, v.me) || 1, dx = (c.x - v.me.x) / l, dz = (c.z - v.me.z) / l;
        const k = v.foeCreeps.filter((o) => {
          const along = (o.x - v.me.x) * dx + (o.z - v.me.z) * dz;
          return along > 0 && along < def.range && Math.abs((o.x - v.me.x) * dz - (o.z - v.me.z) * dx) < (def.radius ?? 0.7) + 0.2;
        }).length;
        if (k > n) {
          n = k;
          best = c;
        }
      }
      if (best && n >= 3) return { t: 'cast', unit: v.me.id, slot, x: best.x, z: best.z };
    }
    return null;
  },
  vault(v, why, def, _l, slot) {
    if (why !== 'escape') return null;
    // Away from the nearest enemy hero, toward home.
    const foe = v.foeHeroes.reduce<Unit | undefined>((a, h) => (!a || dist(h, v.me) < dist(a, v.me) ? h : a), undefined);
    if (!foe || dist(foe, v.me) > 7) return null;
    const home = v.ctx.state.map.spawns[v.me.team]!;
    const hx = home.x - v.me.x, hz = home.z - v.me.z, hl = Math.hypot(hx, hz) || 1;
    const ax = v.me.x - foe.x, az = v.me.z - foe.z, al = Math.hypot(ax, az) || 1;
    const dx = hx / hl + ax / al, dz = hz / hl + az / al, l = Math.hypot(dx, dz) || 1;
    return { t: 'cast', unit: v.me.id, slot, x: v.me.x + (dx / l) * def.range, z: v.me.z + (dz / l) * def.range };
  },
  soulDrain(v, why, def, _l, slot, t) {
    if (why === 'fight' && t && edgeDist(v.me, t) <= def.range + 1) return { t: 'cast', unit: v.me.id, slot, target: t.id };
    // Hurt in lane: drink from a creep.
    if (why === 'farm' && hpFrac(v.me) < 0.7 && v.me.mana > maxMana(v.me) * 0.4) {
      const c = v.foeCreeps.find((o) => edgeDist(v.me, o) <= def.range && !towerCovering(v, o.x, o.z, 0));
      if (c) return { t: 'cast', unit: v.me.id, slot, target: c.id };
    }
    return null;
  },
  reap(v, why, def, lvl, slot, t) {
    if (why !== 'fight' || !t || edgeDist(v.me, t) > (unitDef(v.me.kind).attack?.range ?? 0) + 1) return null;
    // Once the rot is deep, or the burst would finish them.
    const rot = t.buffs.find((b) => b.key === 'rot' && b.src === v.me.id), stacks = rot?.value ?? 0;
    const full = atLevel(ABILITIES.graveRot.values.stacks, Math.max(1, rot?.level ?? 1));
    const burst = atLevel(def.values['base']!, lvl) + stacks * atLevel(def.values['perStack']!, lvl);
    return stacks >= full - 1 || burst >= t.hp ? { t: 'cast', unit: v.me.id, slot } : null;
  },
  deathlyShroud(v, why, def, _l, slot) {
    if (why !== 'support' && why !== 'escape') return null;
    // A hero of ours about to die, with an enemy hero on it.
    const r = def.radius ?? 7;
    const dying = [v.me, ...v.allyHeroes].some((h) => dist(h, v.me) <= r - 0.5 && hpFrac(h) < 0.25 && v.foeHeroes.some((f) => dist(f, h) < 7));
    return dying ? { t: 'cast', unit: v.me.id, slot } : null;
  },
  deadeye(v, why, def, lvl, slot, t) {
    if (why !== 'fight' || !t || edgeDist(v.me, t) > def.range) return null;
    // Save it for a finish, or for a target that can't walk off.
    const dmg = atLevel(def.values['damage']!, lvl);
    if (t.hp > dmg * 1.1 && hpFrac(t) > 0.45) return null;
    return { t: 'cast', unit: v.me.id, slot, target: t.id };
  },
};

// ------------------------------------------------------------------ farming and pushing

/** Integer hash: whether this bot fumbles the last hit on this creep is decided once, not re-rolled each think. */
function fumbles(v: View, creep: Unit): boolean {
  let h = (creep.id * 2654435761 + v.b.player * 40503 + 977) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
  h = (h ^ (h >>> 13)) >>> 0;
  return h / 4294967296 >= v.t.lastHit;
}

/**
 * A creep to last-hit: `strike` when a blow started now would land the
 * killing hit, otherwise one that soon will be, to get into range of.
 */
function lastHit(v: View): { c: Unit; strike: boolean } | undefined {
  const { me } = v, atk = unitDef(me.kind).attack!;
  const towers = v.ctx.state.units.filter((u) => u.kind === 'tower' && u.team === me.team && !u.dead);
  let strike: Unit | undefined, soon: Unit | undefined;
  for (const c of v.foeCreeps) {
    const gap = Math.max(0, edgeDist(me, c) - atk.range);
    if (gap > 5 || fumbles(v, c)) continue;
    const tw = towerCovering(v, c.x, c.z, 0);
    if (tw && !tanked(v, tw)) continue;
    // Damage the creep will take from our side before our blow lands.
    const travel = gap / moveSpeed(me) + atk.windup + (atk.projectileSpeed ? Math.max(0, edgeDist(me, c)) / atk.projectileSpeed : 0);
    let dps = 0;
    for (const a of [...v.allyCreeps, ...towers]) if (targetOf(a) === c.id) dps += attackDps(a, c);
    const hpAtHit = c.hp - dps * travel;
    const blow = attackDamage(me) * armorMultiplier(armor(c));
    if (hpAtHit <= blow && gap <= 2.5) {
      if (!strike || c.hp < strike.hp) strike = c;
    } else if (hpAtHit <= blow * 2.5 && gap > 0.2) {
      if (!soon || c.hp < soon.hp) soon = c;
    }
  }
  if (strike) return { c: strike, strike: true };
  return soon ? { c: soon, strike: false } : undefined;
}

/** A spot just within attack range of `c`, on our side of it. */
function besides(v: View, c: Unit): Command | null {
  const d = dist(c, v.me) || 1, keep = range(v.me) + unitDef(c.kind).radius + unitDef(v.me.kind).radius - 0.2;
  if (d <= keep) return null;
  const k = (d - keep) / d;
  return { t: 'move', unit: v.me.id, x: v.me.x + (c.x - v.me.x) * k, z: v.me.z + (c.z - v.me.z) * k };
}

/**
 * A tower close to falling that we can take down alone, comfortably before it
 * (and the creeps around) would take us down, with no enemy hero to interfere.
 */
function canFinish(v: View, tower: Unit): boolean {
  const { me } = v;
  if (v.ctx.invulnerable.has(tower.id) || v.foeHeroes.some((h) => dist(h, me) < 10)) return false;
  if (hpFrac(me) < 0.5) return false;
  const kill = (tower.hp + 1) / Math.max(1e-6, attackDps(me, tower)) + edgeDist(me, tower) / moveSpeed(me);
  let dps = attackDps(tower, me);
  for (const c of v.foeCreeps) if (dist(c, tower) < 8) dps += attackDps(c, me) * 0.5;
  // With every enemy hero dead there's no one to punish a dive: cut it closer.
  return kill < (me.hp / dps) * (v.open ? 0.85 : 0.5);
}

/**
 * An enemy creep to hit even though it isn't a last hit: one attacking our
 * tower, or any within reach when no enemy hero is around to punish us for
 * pushing. The weakest first, so they drop quickly.
 */
function clearTarget(v: View): Unit | undefined {
  const { me } = v;
  const towers = v.ctx.state.units.filter((u) => u.kind === 'tower' && u.team === me.team && !u.dead);
  const free = !v.foeHeroes.length;
  let best: Unit | undefined;
  for (const c of v.foeCreeps) {
    if (edgeDist(me, c) > range(me) + 3) continue;
    const tw = towerCovering(v, c.x, c.z, 0);
    if (tw && !tanked(v, tw)) continue;
    const sieging = towers.some((t) => targetOf(c) === t.id || edgeDist(c, t) <= range(t));
    if (!free && !sieging) continue;
    if (!best || c.hp < best.hp) best = c;
  }
  return best;
}

function pushTarget(v: View): Unit | undefined {
  const { me } = v;
  for (const s of v.foeStructures) {
    if (v.ctx.invulnerable.has(s.id) || dist(s, me) > (v.open ? SIGHT : 10)) continue;
    if (s.kind === 'tower' && !tanked(v, s)) continue;
    // A tower with its hero beside it is a fight; the core can't hit back, so only our health matters.
    const defended = v.foeHeroes.some((h) => dist(h, me) < 7 && hpFrac(h) > 0.3);
    if (defended && (s.kind === 'tower' || hpFrac(me) < 0.5)) continue;
    return s;
  }
  return undefined;
}

// ------------------------------------------------------------------ positioning

/** How far along the lane a point is, in waypoints, counted toward the enemy. */
function progress(v: View, x: number, z: number): number {
  const pts = v.lane, n = pts.length / 2;
  if (n < 2) return 0;
  let bi = 0, bd = Infinity;
  for (let i = 0; i < n; i++) {
    const d = (pts[2 * i]! - x) ** 2 + (pts[2 * i + 1]! - z) ** 2;
    if (d < bd) {
      bd = d;
      bi = i;
    }
  }
  // Refine onto the neighbouring segment it projects onto.
  let f = bi;
  for (const j of [bi - 1, bi]) {
    if (j < 0 || j + 1 >= n) continue;
    const ax = pts[2 * j]!, az = pts[2 * j + 1]!, dx = pts[2 * j + 2]! - ax, dz = pts[2 * j + 3]! - az;
    const s = ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz);
    if (s >= 0 && s <= 1) f = j + s;
  }
  return v.dir === 1 ? f : n - 1 - f;
}

/** The point on the lane at a progress value (counted toward the enemy). */
function laneAt(v: View, f: number): { x: number; z: number } {
  const pts = v.lane, n = pts.length / 2;
  if (n < 2) return { x: v.me.x, z: v.me.z };
  const g = Math.max(0, Math.min(n - 1, v.dir === 1 ? f : n - 1 - f));
  const i = Math.min(n - 2, Math.floor(g)), s = g - i;
  return { x: pts[2 * i]! + (pts[2 * i + 2]! - pts[2 * i]!) * s, z: pts[2 * i + 1]! + (pts[2 * i + 3]! - pts[2 * i + 1]!) * s };
}

function laneMove(v: View, f: number): Command | null {
  const p = laneAt(v, f);
  return dist(p, v.me) > 1 ? { t: 'move', unit: v.me.id, x: p.x, z: p.z } : null;
}

/** Back off along the lane until out of the tower's reach. */
function stepBack(v: View, tower: Unit): Command | null {
  let f = progress(v, v.me.x, v.me.z);
  for (let k = 0; k < 20; k++) {
    f -= 0.5;
    const p = laneAt(v, f);
    if (Math.hypot(p.x - tower.x, p.z - tower.z) - unitDef(tower.kind).radius > range(tower) + TOWER_PAD + 1) break;
  }
  return laneMove(v, f);
}

/**
 * Where to wait: a little behind our creeps' front line (further back for a
 * ranged hero), or by our outermost tower when there are none. Never inside an
 * enemy tower's reach that our creeps aren't tanking.
 */
function position(v: View): Command | null {
  const { me } = v;
  let front = -Infinity;
  for (const c of v.allyCreeps) front = Math.max(front, progress(v, c.x, c.z));
  const ranged = range(me) > 2;
  let f: number;
  // With the enemy hero dead, walk right up with the wave.
  if (front > -Infinity) f = front - (v.open ? 0.3 : ranged ? 1.6 : 0.6);
  else {
    // No wave: wait just behind our outermost standing tower, or at home.
    let tf = -Infinity;
    for (const s of v.allyTowers) tf = Math.max(tf, progress(v, s.x, s.z));
    const home = v.ctx.state.map.spawns[me.team]!;
    f = tf > -Infinity ? tf - 1 : progress(v, home.x, home.z);
  }
  for (let k = 0; k < 40; k++) {
    const p = laneAt(v, f), tw = towerCovering(v, p.x, p.z);
    if (!tw || tanked(v, tw)) break;
    f -= 0.5;
  }
  const p = laneAt(v, f);
  // Busy hitting something close to where we want to be: let it carry on.
  if (me.orders[0]?.t === 'attack' && dist(p, me) < 4) return null;
  return dist(p, me) > 1.5 ? { t: 'move', unit: me.id, x: p.x, z: p.z } : null;
}

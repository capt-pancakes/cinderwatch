// What a bot sees when it thinks, and the small helpers every part of the bot
// shares: distances, health fractions, attack reach, and which enemy towers
// would shoot where.

import type { BotTuning } from '../../shared/data/bots';
import { unitDef } from '../../shared/data/units';
import type { PlayerState } from '../../shared/protocol';
import type { BotState, Unit } from '../state';
import { maxHp } from '../stats';
import { edgeDist } from '../units';
import { seen } from '../vision';
import type { Ctx } from '../world';

/** How far a bot looks around itself for units. */
export const SIGHT = 14;
/** Keep this much further than a tower's reach when backing off from it. */
export const TOWER_PAD = 1.5;

export interface View {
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

export function look(ctx: Ctx, b: BotState, t: BotTuning, p: PlayerState, me: Unit): View {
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

/** The unit `u` is attacking, or about to hit, or 0. */
export const targetOf = (u: Unit): number => {
  const o = u.orders[0];
  return o?.t === 'attack' ? o.target : u.atkPhase !== 0 ? u.atkTarget : 0;
};

export const hpFrac = (u: Unit): number => u.hp / maxHp(u);
export const range = (u: Unit): number => unitDef(u.kind).attack?.range ?? 0;
export const dist = (a: { x: number; z: number }, b: { x: number; z: number }): number => Math.hypot(a.x - b.x, a.z - b.z);

/** An enemy tower whose shots would reach `x, z` (with some margin). */
export function towerCovering(v: View, x: number, z: number, pad = TOWER_PAD): Unit | undefined {
  return v.foeStructures.find((s) => s.kind === 'tower' && Math.hypot(s.x - x, s.z - z) - unitDef(s.kind).radius - unitDef(v.me.kind).radius <= range(s) + pad);
}

/** Allied creeps inside a tower's reach take its shots before a hero does. */
export function tanked(v: View, tower: Unit): boolean {
  return v.allyCreeps.some((c) => edgeDist(c, tower) <= range(tower) - 0.3);
}

/** An enemy tower that would shoot us where we stand: aimed at us, or with no creeps of ours to take its shots. */
export function threateningTower(v: View): Unit | undefined {
  const s = towerCovering(v, v.me.x, v.me.z);
  if (!s) return undefined;
  return targetOf(s) === v.me.id || !tanked(v, s) ? s : undefined;
}

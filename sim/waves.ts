// Creep waves, and heroes coming back from the dead.

import { buybackCost, RULES } from '../shared/data/rules';
import { unitDef } from '../shared/data/units';
import { NEUTRAL, TICK_RATE, type PlayerId, type PlayerState, type Team } from '../shared/protocol';
import { rngRange } from '../shared/rng';
import { refreshGear } from './items';
import { addBuff } from './buffs';
import { commanderOf } from './roles';
import type { Unit } from './state';
import { spawnUnit } from './units';
import type { Ctx } from './world';

const FIRST = Math.round(RULES.firstWave * TICK_RATE);
const EVERY = Math.round(RULES.waveInterval * TICK_RATE);

export const isWaveTick = (tick: number): boolean => tick >= FIRST && (tick - FIRST) % EVERY === 0;
/** The tick of the next wave at or after `tick`. */
export const nextWaveTick = (tick: number): number => (tick <= FIRST ? FIRST : FIRST + Math.ceil((tick - FIRST) / EVERY) * EVERY);

/**
 * Timed waves: every `waveInterval`, five mobs down every lane, for each side
 * that has no Commander (one-on-one and practice). A side with a Commander
 * gets the waves it buys (see commander.ts).
 */
export function spawnWaves(ctx: Ctx): void {
  const { state } = ctx;
  if (!isWaveTick(state.tick)) return;
  state.map.lanes.forEach((_, li) => {
    for (const team of [0, 1] as Team[]) {
      if (commanderOf(state, team)) continue;
      sendColumn(ctx, team, li, RULES.wave.length);
    }
  });
}

/** Extra for each mob of a column: Reinforced waves, Fortified armor, who called them. */
export interface ColumnExtra {
  hpMul?: number;
  dmgMul?: number;
  armor?: number;
  by?: PlayerId;
  /** Start here (a beacon), not at the base: join the lane at its nearest waypoint. */
  at?: { x: number; z: number };
}

/** Send `count` mobs down lane `li` for `team`, forming up in a column. */
export function sendColumn(ctx: Ctx, team: Team, li: number, count: number, extra: ColumnExtra = {}): Unit[] {
  const { state } = ctx;
  const lane = state.map.lanes[li];
  if (!lane) return [];
  const pts = lane.pts, n = pts.length / 2;
  // Team 0 walks the lane forward from its start, team 1 backward from its end.
  const dir = team === 0 ? 1 : -1;
  const s = extra.at ?? state.map.spawns[team]!;
  // The waypoint nearest the start, then the column forms up behind it.
  let i0 = 0, best = Infinity;
  for (let i = 0; i < n; i++) {
    const d = Math.hypot(pts[2 * i]! - s.x, pts[2 * i + 1]! - s.z);
    if (d < best) {
      best = d;
      i0 = i;
    }
  }
  const back = Math.max(0, Math.min(n - 1, i0 - dir));
  const bx = pts[2 * back]! - s.x, bz = pts[2 * back + 1]! - s.z, bl = Math.hypot(bx, bz) || 1;
  const out: Unit[] = [];
  for (let k = 0; k < count; k++) {
    const off = rngRange(state.rng, -0.9, 0.9);
    const u = spawnUnit(state, {
      kind: 'footman',
      team,
      x: s.x + (bx / bl) * k * 0.9,
      z: s.z + (bz / bl) * k * 0.9,
      facing: Math.atan2(-bx, -bz),
      orders: [{ t: 'lane', lane: li, dir, i: Math.max(0, Math.min(n - 1, i0 + dir)), off }],
      ...(extra.hpMul ? { hpMul: extra.hpMul } : {}),
      ...(extra.dmgMul ? { dmgMul: extra.dmgMul } : {}),
      ...(extra.by !== undefined ? { by: extra.by } : {}),
    }, ctx.events);
    if (extra.armor) addBuff(ctx, u, { key: 'fortified', src: { id: u.id, owner: null }, duration: 1e6, value: extra.armor });
    out.push(u);
  }
  return out;
}

const CAMPS_FIRST = Math.round(RULES.firstCamps * TICK_RATE);
const CAMPS_EVERY = Math.round(RULES.campRespawn * TICK_RATE);

/** Fill empty jungle camps, at the first-camps time and every respawn interval after. Not while someone stands in one. */
export function spawnCamps(ctx: Ctx): void {
  const { state } = ctx, camps = state.map.camps;
  if (!camps?.length || state.tick < CAMPS_FIRST || (state.tick - CAMPS_FIRST) % CAMPS_EVERY !== 0) return;
  camps.forEach((c, i) => {
    if (c.size === 'boss' || state.units.some((u) => !u.dead && u.camp === i)) return;
    if (state.units.some((u) => !u.dead && u.team !== NEUTRAL && unitDef(u.kind).category !== 'structure' && Math.hypot(u.x - c.x, u.z - c.z) < RULES.campBlock)) return;
    const kinds = RULES.camps[c.size];
    kinds.forEach((kind, k) => {
      // The first (the biggest, in a large camp) in the middle, the rest around it.
      const a = (k / Math.max(1, kinds.length - (k ? 1 : 0))) * Math.PI * 2 + i, r = k === 0 && kinds.length > 2 ? 0 : 1.1;
      const x = c.x + Math.sin(a) * r, z = c.z + Math.cos(a) * r;
      spawnUnit(state, { kind, team: NEUTRAL, x, z, camp: i, facing: rngRange(state.rng, -Math.PI, Math.PI), orders: [{ t: 'camp', camp: i, x, z }] }, ctx.events);
    });
  });
}

export function respawnHeroes(ctx: Ctx): void {
  const { state } = ctx;
  for (const p of state.players) {
    if (p.respawnAt === null || state.tick < p.respawnAt || !p.heroKind) continue;
    p.respawnAt = null;
    spawnHero(ctx, p.id);
  }
}

/** Why the player can't buy back now, or null. */
export function buybackProblem(ctx: Ctx, p: PlayerState): string | null {
  const { state } = ctx;
  if (!p.heroKind || p.respawnAt === null || p.hero !== null) return 'your hero is alive';
  if (state.tick < p.buybackAt) return `buyback is ready in ${Math.ceil((p.buybackAt - state.tick) / TICK_RATE)} s`;
  if (p.gold < buybackCost(p.level, state.tick)) return 'not enough gold';
  return null;
}

/** Pay to bring a dead hero back at once. */
export function buyback(ctx: Ctx, p: PlayerState): string | null {
  const why = buybackProblem(ctx, p);
  if (why) return why;
  const { state } = ctx, cost = buybackCost(p.level, state.tick);
  p.gold -= cost;
  p.respawnAt = null;
  p.buybackAt = state.tick + Math.round(RULES.buyback.cooldown * TICK_RATE);
  ctx.events.push({ t: 'buyback', player: p.id, cost });
  spawnHero(ctx, p.id);
  return null;
}

export function spawnHero(ctx: Ctx, playerId: number): void {
  const p = ctx.state.players.find((pl) => pl.id === playerId);
  if (!p?.heroKind) return;
  unitDef(p.heroKind); // fail early on an unknown hero
  const s = ctx.state.map.spawns[p.team]!;
  // Face the centre of the map, toward the enemy.
  const h = spawnUnit(ctx.state, { kind: p.heroKind, team: p.team, owner: p.id, x: s.x, z: s.z, facing: Math.atan2(-s.x, -s.z) }, ctx.events);
  // Items carry over from life to life (spawning set p.hero; health and mana stay full).
  if (p.hero === h.id) refreshGear(ctx, p);
}

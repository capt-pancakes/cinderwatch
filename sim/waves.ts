// Creep waves, and heroes coming back from the dead.

import { buybackCost, RULES } from '../shared/data/rules';
import { unitDef } from '../shared/data/units';
import { NEUTRAL, TICK_RATE, type PlayerId, type PlayerState, type Team } from '../shared/protocol';
import { rngRange } from '../shared/rng';
import { refreshGear } from './items';
import { addBuff } from './buffs';
import type { Unit } from './state';
import { dress } from './roles';
import { spawnUnit } from './units';
import type { Ctx } from './world';

const FIRST = Math.round(RULES.firstWave * TICK_RATE);
const EVERY = Math.round(RULES.waveInterval * TICK_RATE);

export const isWaveTick = (tick: number): boolean => tick >= FIRST && (tick - FIRST) % EVERY === 0;
/** The tick of the next wave at or after `tick`. */
export const nextWaveTick = (tick: number): number => (tick <= FIRST ? FIRST : FIRST + Math.ceil((tick - FIRST) / EVERY) * EVERY);

/** Whether the timed wave at `tick` is one that brings a cannon (every `cannonEvery`th, starting with the third). */
export const isCannonWave = (tick: number): boolean => (tick - FIRST) / EVERY % RULES.cannonEvery === RULES.cannonEvery - 1;

/**
 * Timed waves: every `waveInterval`, five mobs down every lane for both sides,
 * every third with a cannon at its tail; stronger late in the match, and
 * stronger still down a lane the side has cleared. They come whether or not a
 * side has a Commander; a Commander's own waves (commander.ts) come on top.
 */
export function spawnWaves(ctx: Ctx): void {
  const { state } = ctx;
  if (!isWaveTick(state.tick)) return;
  const cannon = isCannonWave(state.tick), grown = wavePower(state.tick);
  state.map.lanes.forEach((_, li) => {
    for (const team of [0, 1] as Team[]) {
      // Down a lane whose enemy towers are all gone, the waves are emboldened (RULES.clearedLane).
      const cleared = laneCleared(state, team, li);
      const power = grown + (cleared ? RULES.clearedLane.power : 0);
      sendColumn(ctx, team, li, cannon || cleared ? [...RULES.wave, 'cannon'] : RULES.wave, power > 1 ? { power } : {});
    }
  });
}

/** Whether `team` has destroyed every enemy tower in lane `li` (on a map whose lanes have towers). */
export function laneCleared(state: Ctx['state'], team: Team, li: number): boolean {
  const theirs = state.map.structures.some((st) => st.kind === 'tower' && st.team !== team && st.lane === li);
  return theirs && !state.units.some((u) => !u.dead && u.kind === 'tower' && u.team !== team && u.lane === li);
}

/** How much stronger the timed waves' creeps are at `tick` (RULES.waveGrowth): 1 until its minute, then up a little each minute. */
export function wavePower(tick: number): number {
  const g = RULES.waveGrowth, minutes = tick / TICK_RATE / 60;
  return 1 + Math.min(g.max, Math.max(0, minutes - g.from) * g.perMinute);
}

/** Extra for each creep of a column: Reinforced waves, Fortified armor, which Commander order called them. */
export interface ColumnExtra {
  hpMul?: number;
  dmgMul?: number;
  /** Health and damage, for the timed waves late in a match (wavePower). */
  power?: number;
  armor?: number;
  by?: PlayerId;
  from?: string;
  /** Start here (a beacon), not at the base: join the lane at its nearest waypoint. */
  at?: { x: number; z: number };
}

/** Send creeps of these kinds down lane `li` for `team`, forming up in a column in that order (the first in front). */
export function sendColumn(ctx: Ctx, team: Team, li: number, kinds: readonly string[], extra: ColumnExtra = {}): Unit[] {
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
  for (let k = 0; k < kinds.length; k++) {
    const off = rngRange(state.rng, -0.9, 0.9);
    const u = spawnUnit(state, {
      kind: kinds[k]!,
      team,
      x: s.x + (bx / bl) * k * 0.9,
      z: s.z + (bz / bl) * k * 0.9,
      facing: Math.atan2(-bx, -bz),
      orders: [{ t: 'lane', lane: li, dir, i: Math.max(0, Math.min(n - 1, i0 + dir)), off }],
      ...(extra.power ? { power: extra.power } : {}),
      ...(extra.hpMul ? { hpMul: extra.hpMul } : {}),
      ...(extra.dmgMul ? { dmgMul: extra.dmgMul } : {}),
      ...(extra.by !== undefined ? { by: extra.by } : {}),
      ...(extra.from !== undefined ? { from: extra.from } : {}),
    }, ctx.events);
    dress(state, u);
    if (extra.armor) addBuff(ctx, u, { key: 'fortified', src: { id: u.id, owner: null }, duration: 1e6, value: extra.armor });
    out.push(u);
  }
  return out;
}

/**
 * Fill each empty jungle camp when its time comes (the first-camps time, then
 * `campRespawn` after it was cleared: see camps.ts). Not while someone stands
 * in it. A patrol starts on its route, at its first waypoint.
 */
export function spawnCamps(ctx: Ctx): void {
  const { state } = ctx, camps = state.map.camps;
  if (!camps?.length) return;
  camps.forEach((c, i) => {
    if (c.size === 'boss') return;
    const empty = !state.units.some((u) => !u.dead && u.camp === i);
    // Emptied some other way than a kill (camps.ts starts the clock on a kill): start it now.
    if (empty && state.campAt[i] === Infinity) state.campAt[i] = state.tick + Math.round((c.path ? RULES.patrolRespawn : RULES.campRespawn) * TICK_RATE);
    if (!empty || state.tick < (state.campAt[i] ?? Infinity)) return;
    const home = c.path ? { x: c.path[0]!, z: c.path[1]! } : c;
    // A hero standing in the camp holds it off (no camping the spawn); passing creeps don't.
    if (state.units.some((u) => !u.dead && u.team !== NEUTRAL && unitDef(u.kind).category === 'hero' && Math.hypot(u.x - home.x, u.z - home.z) < RULES.campBlock)) return;
    state.campAt[i] = Infinity; // until it is cleared again
    const kinds = RULES.camps[c.size];
    kinds.forEach((kind, k) => {
      if (c.path) {
        // A patrol: in a little column at the start of its route, setting off for the next waypoint.
        const x = home.x + (k - (kinds.length - 1) / 2) * 1.3, z = home.z;
        spawnUnit(state, { kind, team: NEUTRAL, x, z, camp: i, orders: [{ t: 'patrol', camp: i, i: 1 }] }, ctx.events);
        return;
      }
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

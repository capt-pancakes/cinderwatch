// Creep waves, and heroes coming back from the dead.

import { RULES } from '../shared/data/rules';
import { unitDef } from '../shared/data/units';
import { TICK_RATE, type Team } from '../shared/protocol';
import { rngRange } from '../shared/rng';
import { spawnUnit } from './units';
import type { Ctx } from './world';

const FIRST = Math.round(RULES.firstWave * TICK_RATE);
const EVERY = Math.round(RULES.waveInterval * TICK_RATE);

export const isWaveTick = (tick: number): boolean => tick >= FIRST && (tick - FIRST) % EVERY === 0;
/** The tick of the next wave at or after `tick`. */
export const nextWaveTick = (tick: number): number => (tick <= FIRST ? FIRST : FIRST + Math.ceil((tick - FIRST) / EVERY) * EVERY);

export function spawnWaves(ctx: Ctx): void {
  const { state } = ctx;
  if (!isWaveTick(state.tick)) return;
  const grown = 1 + RULES.waveGrowth * Math.floor(state.tick / TICK_RATE / RULES.waveGrowthEvery);
  state.map.lanes.forEach((lane, li) => {
    for (const team of [0, 1] as Team[]) {
      const mega = !state.units.some((u) => !u.dead && u.kind === 'tower' && u.team !== team);
      const kinds: readonly string[] = mega ? ['footman', ...RULES.wave] : RULES.wave;
      const power = grown * (mega ? RULES.megaPower : 1);
      const pts = lane.pts, n = pts.length / 2;
      // Team 0 walks the lane forward from its start, team 1 backward from its end.
      const dir = team === 0 ? 1 : -1;
      const s = state.map.spawns[team]!;
      // The waypoint nearest the spawn, then the column forms up behind it.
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
      kinds.forEach((kind, k) => {
        const off = rngRange(state.rng, -0.9, 0.9);
        spawnUnit(state, {
          kind,
          team,
          x: s.x + (bx / bl) * k * 0.9,
          z: s.z + (bz / bl) * k * 0.9,
          facing: Math.atan2(-bx, -bz),
          orders: [{ t: 'lane', lane: li, dir, i: Math.max(0, Math.min(n - 1, i0 + dir)), off }],
          power,
        }, ctx.events);
      });
    }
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

export function spawnHero(ctx: Ctx, playerId: number): void {
  const p = ctx.state.players.find((pl) => pl.id === playerId);
  if (!p?.heroKind) return;
  unitDef(p.heroKind); // fail early on an unknown hero
  const s = ctx.state.map.spawns[p.team]!;
  // Face the centre of the map, toward the enemy.
  spawnUnit(ctx.state, { kind: p.heroKind, team: p.team, owner: p.id, x: s.x, z: s.z, facing: Math.atan2(-s.x, -s.z) }, ctx.events);
}

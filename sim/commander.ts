// The Commander (docs/spawn/ADAPTATION.md 4.1; spec Milestone 3). Each side
// may have one: a hero whose player's gold is the side's war chest. The chest
// fills on its own (income, more for every tower the side still has, a share
// of every kill the side makes), and buys the side's creep waves: auto waves
// the moment they are affordable, or bigger manual ones. Spawning works only
// in the base zone; the Skirmisher's beacon works anywhere.

import { RULES } from '../shared/data/rules';
import { unitDef } from '../shared/data/units';
import { TICK_RATE, type PlayerState } from '../shared/protocol';
import { commanderOf, isCommanderKind, killIncome, toChest } from './roles';
import type { State } from './state';
import { findLive } from './state';
import { sendColumn, type ColumnExtra } from './waves';
import type { Ctx } from './world';

const C = RULES.commander;

export { commanderOf, isCommanderKind, killIncome, toChest };

/** A Commander's starting state: its chest, and auto-spawn on, alternating lanes. */
export function startCommand(p: PlayerState): void {
  if (!isCommanderKind(p.heroKind)) return;
  p.gold = C.startGold;
  p.command = { auto: true, lane: -1, nextLane: 0, beaconAt: 0, laneAt: [] };
}

/** Whether the Commander stands in its side's base zone (and is alive). */
export function inBase(state: State, p: PlayerState): boolean {
  const h = p.hero === null ? undefined : findLive(state, p.hero);
  const home = state.map.spawns[p.team];
  return !!h && !!home && Math.hypot(h.x - home.x, h.z - home.z) <= C.baseRadius;
}

/** Income, once a second: the base rate, and more for each of the side's standing towers. */
export function commanderIncome(ctx: Ctx): void {
  const { state } = ctx;
  if (state.tick === 0 || state.tick % TICK_RATE !== 0) return;
  for (const p of state.players) {
    if (!p.command) continue;
    const towers = state.units.filter((u) => !u.dead && u.kind === 'tower' && u.team === p.team).length;
    p.gold += C.income + C.perTower * towers;
  }
}

/** Why a Commander can't spawn a wave now, or null. */
export function spawnProblem(state: State, p: PlayerState, cost: number): string | null {
  if (!p.command) return 'only Commanders send waves';
  if (!inBase(state, p)) return 'go back to your base to send waves';
  if (p.gold < cost) return 'not enough gold';
  return null;
}

/** Whether `lane` can take another of this Commander's waves yet (see RULES.commander.laneCooldown). */
export const laneReady = (state: State, p: PlayerState, lane: number): boolean => state.tick >= (p.command?.laneAt[lane] ?? 0);

/** Seconds until `lane` can take another of this Commander's waves (0: now). */
export const laneWait = (state: State, p: PlayerState, lane: number): number => Math.max(0, Math.ceil(((p.command?.laneAt[lane] ?? 0) - state.tick) / TICK_RATE));

/** The lane an auto wave goes down: the chosen one, or the next in turn that is ready; -1 if it must wait. */
function autoLane(state: State, p: PlayerState): number {
  const c = p.command!, lanes = Math.max(1, state.map.lanes.length);
  if (c.lane >= 0 && c.lane < state.map.lanes.length) return laneReady(state, p, c.lane) ? c.lane : -1;
  for (let k = 0; k < lanes; k++) {
    const l = (c.nextLane + k) % lanes;
    if (!laneReady(state, p, l)) continue;
    c.nextLane = (l + 1) % lanes;
    return l;
  }
  return -1;
}

/** What this Commander's waves are like: Bastion's mobs are Fortified. */
function waveExtra(p: PlayerState, manual: boolean): { count: number; extra: ColumnExtra } {
  const arch = unitDef(p.heroKind!).hero?.archetype;
  const armor = arch === 'bastion' ? { armor: C.fortifiedArmor } : {};
  if (!manual) return { count: C.waveSize, extra: armor };
  if (arch === 'bastion') return { count: C.waveSize, extra: { ...armor, hpMul: C.reinforced.hp, dmgMul: C.reinforced.damage } };
  return { count: C.skirmishWave, extra: {} };
}

function send(ctx: Ctx, p: PlayerState, lane: number, kind: 'auto' | 'manual', cost: number): void {
  p.gold -= cost;
  p.command!.laneAt[lane] = ctx.state.tick + Math.round(C.laneCooldown * TICK_RATE);
  const { count, extra } = waveExtra(p, kind === 'manual');
  sendColumn(ctx, p.team, lane, count, extra);
  const home = ctx.state.map.spawns[p.team]!;
  ctx.events.push({ t: 'wave', player: p.id, team: p.team, lane, kind, cost, x: home.x, z: home.z });
}

/** Every tick: Commanders on auto buy a wave the moment they can (in their base). */
export function autoSpawn(ctx: Ctx): void {
  for (const p of ctx.state.players) {
    if (!p.command?.auto) continue;
    if (spawnProblem(ctx.state, p, C.autoCost)) continue;
    const lane = autoLane(ctx.state, p);
    if (lane >= 0) send(ctx, p, lane, 'auto', C.autoCost);
  }
}

/** Commands: auto on/off and its lane, a manual wave, the beacon. Returns why not, or null. */
export function setAuto(state: State, p: PlayerState, on: boolean, lane: number): string | null {
  if (!p.command) return 'only Commanders send waves';
  if (lane !== -1 && (lane < 0 || lane >= state.map.lanes.length)) return 'no such lane';
  p.command.auto = on;
  p.command.lane = lane;
  return null;
}

export function manualWave(ctx: Ctx, p: PlayerState, lane: number): string | null {
  if (lane < 0 || lane >= ctx.state.map.lanes.length) return 'no such lane';
  const why = spawnProblem(ctx.state, p, C.manualCost);
  if (why) return why;
  if (!laneReady(ctx.state, p, lane)) return `that lane takes another wave in ${laneWait(ctx.state, p, lane)} s`;
  send(ctx, p, lane, 'manual', C.manualCost);
  return null;
}

/** The beacon's rank at this level (0: not yet), from RULES: ranks come at levels 3, 5 and 7. */
export const beaconRank = (level: number): number => C.beacon.rankLevels.filter((l) => level >= l).length;

/**
 * Vanguard Beacon (Skirmisher): mobs at the Commander, wherever it stands,
 * that join the nearest lane and push. Gated by level, cooldown, gold, and a
 * cap on how many of its mobs may live at once.
 */
export function beacon(ctx: Ctx, p: PlayerState): string | null {
  const { state } = ctx;
  if (!p.command || unitDef(p.heroKind!).hero?.archetype !== 'skirmisher') return 'only a Skirmisher has the beacon';
  const rank = beaconRank(p.level);
  if (rank === 0) return `the beacon comes at level ${C.beacon.level}`;
  if (state.tick < p.command.beaconAt) return `the beacon is ready in ${Math.ceil((p.command.beaconAt - state.tick) / TICK_RATE)} s`;
  const h = p.hero === null ? undefined : findLive(state, p.hero);
  if (!h) return 'your hero is dead';
  if (p.gold < C.beacon.cost) return 'not enough gold';
  const alive = state.units.filter((u) => !u.dead && u.by === p.id).length;
  if (alive + C.beacon.mobs > C.beacon.cap) return 'too many beacon mobs already';
  // The nearest lane.
  let lane = 0, best = Infinity;
  state.map.lanes.forEach((l, i) => {
    for (let k = 0; k < l.pts.length; k += 2) {
      const d = Math.hypot(l.pts[k]! - h.x, l.pts[k + 1]! - h.z);
      if (d < best) {
        best = d;
        lane = i;
      }
    }
  });
  p.gold -= C.beacon.cost;
  p.command.beaconAt = state.tick + Math.round(C.beacon.cooldown[rank - 1]! * TICK_RATE);
  sendColumn(ctx, p.team, lane, C.beacon.mobs, { by: p.id, at: { x: h.x, z: h.z } });
  ctx.events.push({ t: 'wave', player: p.id, team: p.team, lane, kind: 'beacon', cost: C.beacon.cost, x: h.x, z: h.z });
  return null;
}

// The Commander (docs/spawn/ADAPTATION.md 4.1; spec Milestone 3). Each side
// may have one: a hero whose player's gold is the side's war chest. The chest
// fills on its own (income, more for every tower the side still has, a share
// of every kill the side makes) and pays for the Commander's orders
// (orders.ts). Spawning units works only in the base zone, and each lane takes
// one of a Commander's spawns every `laneCooldown` seconds.

import { RULES } from '../shared/data/rules';
import { TICK_RATE, type PlayerState } from '../shared/protocol';
import { commanderOf, isCommanderKind, killIncome, toChest } from './roles';
import type { State } from './state';
import { findLive } from './state';
import type { Ctx } from './world';

const C = RULES.commander;

export { commanderOf, isCommanderKind, killIncome, toChest };

/** A Commander's starting state: its chest, every order ready, an empty graveyard. */
export function startCommand(p: PlayerState): void {
  if (!isCommanderKind(p.heroKind)) return;
  p.gold = C.startGold;
  p.command = { ready: {}, laneAt: [], corpses: 0 };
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

/** Whether `lane` can take another of this Commander's spawns yet (see RULES.commander.laneCooldown). */
export const laneReady = (state: State, p: PlayerState, lane: number): boolean => state.tick >= (p.command?.laneAt[lane] ?? 0);

/** Seconds until `lane` can take another of this Commander's spawns (0: now). */
export const laneWait = (state: State, p: PlayerState, lane: number): number => Math.max(0, Math.ceil(((p.command?.laneAt[lane] ?? 0) - state.tick) / TICK_RATE));

/** Seconds until an order is ready again (0: now). */
export const orderWait = (state: State, p: PlayerState, key: string): number => Math.max(0, Math.ceil(((p.command?.ready[key] ?? 0) - state.tick) / TICK_RATE));

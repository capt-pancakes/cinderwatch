// Run a simulation from a script of timed commands, headless. Used by tests,
// and later by golden replays and bot-vs-bot soak tests.

import type { Command, PlayerId, SimEvent } from '../shared/protocol';
import { createSim, type Sim, type SimConfig } from './index';

export interface ScriptedCommand {
  /** Applied at the start of this tick (0 = the first step). */
  tick: number;
  player?: PlayerId;
  cmd: Command;
}

export type LoggedEvent = SimEvent & { tick: number };

export interface RunResult {
  sim: Sim;
  events: LoggedEvent[];
  hash: string;
}

/** Step `sim` for `ticks` ticks, feeding it the script. `onTick` runs after each step. */
export function runScript(sim: Sim, script: readonly ScriptedCommand[], ticks: number, onTick?: (sim: Sim) => void): RunResult {
  const events: LoggedEvent[] = [];
  const byTick = new Map<number, ScriptedCommand[]>();
  for (const s of script) byTick.set(s.tick, [...(byTick.get(s.tick) ?? []), s]);
  for (let i = 0; i < ticks; i++) {
    const tick = sim.state.tick;
    const cmds = (byTick.get(tick) ?? []).map((s) => ({ player: s.player ?? 0, cmd: s.cmd }));
    for (const e of sim.step(cmds).events) events.push({ ...e, tick });
    onTick?.(sim);
  }
  return { sim, events, hash: sim.hash() };
}

export function runSim(config: SimConfig, script: readonly ScriptedCommand[], ticks: number, onTick?: (sim: Sim) => void): RunResult {
  return runScript(createSim(config), script, ticks, onTick);
}

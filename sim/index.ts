// The backend: a fixed-tick simulation. See docs/PLAN.md, section 2.
//
// M0 skeleton: the tick loop, command intake, serialization and hashing are
// real; the game systems (movement, combat, ...) arrive in M1.

import type { CommandEnvelope, SimEvent, Snapshot } from '../shared/protocol';
import { rngCreate } from '../shared/rng';
import { hashState } from './hash';
import { STATE_VERSION, type State } from './state';

export type { State } from './state';

export interface SimConfig {
  seed: number;
}

export interface StepResult {
  snap: Snapshot;
  events: SimEvent[];
}

export interface Sim {
  readonly state: Readonly<State>;
  /** Advance one tick, applying the commands received since the last tick. */
  step(commands?: readonly CommandEnvelope[]): StepResult;
  snapshot(): Snapshot;
  serialize(): string;
  hash(): string;
}

export function createSim(config: SimConfig): Sim {
  const state: State = {
    version: STATE_VERSION,
    seed: config.seed,
    tick: 0,
    rng: rngCreate(config.seed),
    nextId: 1,
    units: [],
    players: [{ id: 0, team: 0, hero: null, gold: 0 }],
  };
  return wrap(state);
}

export function restoreSim(json: string): Sim {
  const state = JSON.parse(json) as State;
  if (state.version !== STATE_VERSION) throw new Error(`Saved state is version ${state.version}, expected ${STATE_VERSION}`);
  return wrap(state);
}

function wrap(state: State): Sim {
  const snapshot = (): Snapshot => ({
    tick: state.tick,
    // Copies, so the frontend can never reach into backend state.
    units: state.units.map((u) => ({ ...u })),
    players: state.players.map((p) => ({ ...p })),
  });

  return {
    state,
    step(commands = []) {
      const events: SimEvent[] = [];
      for (const env of commands) applyCommand(state, env, events);
      state.tick++;
      return { snap: snapshot(), events };
    },
    snapshot,
    serialize: () => JSON.stringify(state),
    hash: () => hashState(state),
  };
}

function applyCommand(state: State, env: CommandEnvelope, events: SimEvent[]): void {
  const unit = state.units.find((u) => u.id === env.cmd.unit);
  if (!unit) {
    events.push({ t: 'rejected', player: env.player, reason: `no unit ${env.cmd.unit}` });
    return;
  }
  // Orders are implemented in M1.
}

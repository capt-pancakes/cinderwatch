// The backend: a fixed-tick simulation. See docs/PLAN.md, section 2.
//
// One tick: apply commands -> units act (orders, movement, attacks) ->
// projectiles fly -> units push apart -> the dead are removed.

import { unitDef } from '../shared/data/units';
import type { MapSpec } from '../shared/map/spec';
import type { CommandEnvelope, PlayerId, SimEvent, Snapshot, Team } from '../shared/protocol';
import { TICK } from '../shared/protocol';
import { rngCreate } from '../shared/rng';
import { hashState } from './hash';
import { STATE_VERSION, type State } from './state';
import { applyCommand } from './systems/commands';
import { separate, updateProjectiles } from './systems/physics';
import { updateUnits } from './systems/units';
import { removeDead, spawnUnit, type UnitSpawn } from './units';
import { buildWorld, type Ctx, type World } from './world';

export type { State } from './state';
export type { UnitSpawn } from './units';

export interface SimConfig {
  seed: number;
  map: MapSpec;
  players?: { id: PlayerId; team: Team }[];
  /** Units on the field at tick 0. A unit owned by a player whose kind is a hero becomes that player's hero. */
  units?: UnitSpawn[];
}

export interface StepResult {
  snap: Snapshot;
  events: SimEvent[];
}

export interface Sim {
  readonly state: Readonly<State>;
  readonly map: MapSpec;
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
    map: config.map,
    units: [],
    projectiles: [],
    players: (config.players ?? [{ id: 0, team: 0 }]).map((p) => ({ id: p.id, team: p.team, hero: null, gold: 0 })),
  };
  const sink: SimEvent[] = []; // spawn events before tick 1 aren't reported: the first snapshot shows the units
  for (const s of config.units ?? []) spawnUnit(state, s, sink);
  return wrap(state);
}

export function restoreSim(json: string): Sim {
  const state = JSON.parse(json) as State;
  if (state.version !== STATE_VERSION) throw new Error(`Saved state is version ${state.version}, expected ${STATE_VERSION}`);
  return wrap(state);
}

function wrap(state: State): Sim {
  const world: World = buildWorld(state.map);

  const snapshot = (): Snapshot => ({
    tick: state.tick,
    // Fresh objects, so the frontend can never reach into backend state.
    units: state.units.map((u) => ({
      id: u.id, kind: u.kind, team: u.team, owner: u.owner, x: u.x, z: u.z, facing: u.facing,
      hp: u.hp, hpMax: unitDef(u.kind).hp, anim: u.anim, animT: u.animT,
    })),
    projectiles: state.projectiles.map((p) => ({ id: p.id, src: p.src, target: p.target, x: p.x, z: p.z })),
    players: state.players.map((p) => ({ ...p })),
  });

  return {
    state,
    map: state.map,
    step(commands = []) {
      const ctx: Ctx = { state, world, events: [], dt: TICK, moved: new Set() };
      for (const env of commands) applyCommand(ctx, env);
      updateUnits(ctx);
      updateProjectiles(ctx);
      separate(ctx);
      removeDead(state);
      state.tick++;
      return { snap: snapshot(), events: ctx.events };
    },
    snapshot,
    serialize: () => JSON.stringify(state),
    hash: () => hashState(state),
  };
}

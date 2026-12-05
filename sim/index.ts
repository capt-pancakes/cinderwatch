// The backend: a fixed-tick simulation. See docs/PLAN.md, section 2.
//
// One tick: apply commands -> auras -> units act (orders, movement, attacks,
// casts) -> buffs (burns, throws, expiry) -> delayed spells land ->
// projectiles fly -> units push apart -> regeneration -> the dead are removed.

import type { MapSpec } from '../shared/map/spec';
import type { CommandEnvelope, PlayerId, SimEvent, Snapshot, Team } from '../shared/protocol';
import { TICK } from '../shared/protocol';
import { rngCreate } from '../shared/rng';
import type { BotLevel } from '../shared/data/bots';
import { MAX_LEVEL, RULES } from '../shared/data/rules';
import { hashState } from './hash';
import { STATE_VERSION, type State } from './state';
import { applyCommand } from './systems/commands';
import { separate, updateProjectiles } from './systems/physics';
import { updateUnits } from './systems/units';
import { buildIndex } from './spatial';
import { auras, freshAbilities, landEffects, tickHeroes } from './abilities';
import { botCommands, newBot } from './bots';
import { updateBuffs } from './buffs';
import { maxHp, maxMana } from './stats';
import { computeInvulnerable, expireSummons, regen, removeDead, spawnUnit, type UnitSpawn } from './units';
import { respawnHeroes, spawnCamps, spawnHero, spawnWaves } from './waves';
import { buildWorld, type Ctx, type World } from './world';

export type { State } from './state';
export type { UnitSpawn } from './units';

export interface SimConfig {
  seed: number;
  map: MapSpec;
  /** `hero`: the kind of hero the player plays. It appears at the team's spawn at tick 0. */
  /**
   * `level`: start the hero at this level, with its skill points unspent (for tests and practice).
   * `bot`: the backend plays this player, at this difficulty.
   */
  players?: { id: PlayerId; team: Team; hero?: string; level?: number; bot?: BotLevel }[];
  /**
   * Extra units on the field at tick 0, after the map's structures and the
   * players' heroes. A hero owned by a player becomes that player's hero.
   */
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
    players: (config.players ?? [{ id: 0, team: 0 }]).map((p) => ({
      id: p.id, team: p.team, heroKind: p.hero ?? null, hero: null, respawnAt: null, gold: 0, lastHits: 0, kills: 0, deaths: 0,
      ...startLevel(p.hero ? (p.level ?? 1) : 1, !!p.hero), abilities: p.hero ? freshAbilities(p.hero) : [],
      bot: p.bot ?? null,
    })),
    effects: [],
    bots: (config.players ?? []).filter((p) => p.bot).map((p) => newBot(config.seed, p.id, p.bot!, Math.floor(config.map.lanes.length / 2))),
    winner: null,
  };
  // Spawn events before tick 1 aren't reported: the first snapshot shows the units.
  const world = buildWorld(state.map);
  const ctx = makeCtx(state, world);
  for (const s of state.map.structures) spawnUnit(state, { kind: s.kind, team: s.team, x: s.x, z: s.z, tier: s.tier, lane: s.lane ?? -1 }, ctx.events);
  for (const p of state.players) spawnHero(ctx, p.id);
  for (const s of config.units ?? []) spawnUnit(state, s, ctx.events);
  return wrap(state, world);
}

function startLevel(want: number, hero: boolean): { xp: number; level: number; points: number } {
  const level = Math.max(1, Math.min(MAX_LEVEL, Math.floor(want)));
  return { xp: RULES.xpTable[level - 1] ?? 0, level, points: hero ? level : 0 };
}

function makeCtx(state: State, world: World): Ctx {
  return { state, world, events: [], dt: TICK, moved: new Set(), index: buildIndex(state.units), invulnerable: computeInvulnerable(state) };
}

export function restoreSim(json: string): Sim {
  const state = JSON.parse(json) as State;
  if (state.version !== STATE_VERSION) throw new Error(`Saved state is version ${state.version}, expected ${STATE_VERSION}`);
  return wrap(state, buildWorld(state.map));
}

function wrap(state: State, world: World): Sim {

  let invulnerable = computeInvulnerable(state);
  const castingKey = (u: State['units'][number]): string | null => {
    const o = u.orders[0];
    if (u.castT <= 0 || o?.t !== 'cast') return null;
    return state.players.find((p) => p.hero === u.id)?.abilities[o.slot]?.key ?? null;
  };
  const snapshot = (): Snapshot => ({
    tick: state.tick,
    winner: state.winner,
    // Fresh objects, so the frontend can never reach into backend state.
    units: state.units.map((u) => ({
      id: u.id, kind: u.kind, team: u.team, owner: u.owner, x: u.x, z: u.z, facing: u.facing,
      hp: u.hp, hpMax: maxHp(u), anim: u.anim, animT: u.animT, invulnerable: invulnerable.has(u.id),
      mana: u.mana, manaMax: maxMana(u), level: u.level, buffs: u.buffs.map((b) => b.key), casting: castingKey(u),
    })),
    projectiles: state.projectiles.map((p) => ({ id: p.id, src: p.src, target: p.target, x: p.x, z: p.z })),
    players: state.players.map((p) => ({ ...p, abilities: p.abilities.map((a) => ({ ...a })) })),
  });

  return {
    state,
    map: state.map,
    step(commands = []) {
      const ctx = makeCtx(state, world);
      // Once a core has fallen the match is over: time stops for everyone.
      if (state.winner === null) {
        // Bots decide from the state as it stands, and their commands go
        // through the same front door as everyone else's.
        for (const env of botCommands(ctx)) applyCommand(ctx, env);
        for (const env of commands) applyCommand(ctx, env);
        spawnWaves(ctx);
        spawnCamps(ctx);
        respawnHeroes(ctx);
        auras(ctx);
        updateUnits(ctx);
        updateBuffs(ctx);
        landEffects(ctx);
        updateProjectiles(ctx);
        separate(ctx);
        regen(ctx);
        tickHeroes(ctx);
        expireSummons(ctx);
        removeDead(state);
        invulnerable = computeInvulnerable(state);
        state.tick++;
      }
      return { snap: snapshot(), events: ctx.events };
    },
    snapshot,
    serialize: () => JSON.stringify(state),
    hash: () => hashState(state),
  };
}

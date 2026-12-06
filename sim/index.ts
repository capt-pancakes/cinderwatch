// The backend: a fixed-tick simulation. See docs/PLAN.md, section 2.
//
// One tick: apply commands -> auras -> units act (orders, movement, attacks,
// casts) -> buffs (burns, throws, expiry) -> delayed spells land ->
// projectiles fly -> units push apart -> regeneration -> the dead are removed.

import { firstBossTick } from './boss';
import { bossStomps, spawnBoss } from './systems/boss';
import type { MapSpec } from '../shared/map/spec';
import type { CommandEnvelope, EntityId, PlayerId, SimEvent, Snapshot, Team, UnitState } from '../shared/protocol';
import { TICK, TICK_RATE } from '../shared/protocol';
import { rngCreate } from '../shared/rng';
import type { BotLevel } from '../shared/data/bots';
import { MAX_LEVEL, RULES } from '../shared/data/rules';
import { hashState } from './hash';
import { computeVision, isSeen } from './vision';
import { emptyInventory, passiveGold } from './items';
import { canSee } from '../shared/vision';
import { STATE_VERSION, type State, type Unit } from './state';
import { applyCommand } from './systems/commands';
import { separate, updateProjectiles } from './systems/physics';
import { updateUnits } from './systems/units';
import { buildIndex } from './spatial';
import { freshAbilities, landEffects, tickHeroes } from './abilities';
import { auras } from './passives';
import { botCommands, newBot } from './bots/index';
import { updateBuffs } from './systems/buffs';
import { maxHp, maxMana, moveSpeed } from './stats';
import { computeInvulnerable, expireSummons, regen, removeDead, spawnUnit, type UnitSpawn } from './units';
import { respawnHeroes, spawnCamps, spawnHero, spawnWaves } from './waves';
import { buildWorld, type Ctx, type World } from './world';
import { commanderIncome, startCommand } from './commander';
import { tickOrders } from './orders';
import { awayHeroes, setAway, setBot } from './systems/session';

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
  /**
   * Whose eyes the snapshots and events are for: units this team can't see
   * are left out, and the snapshot carries its fog. Absent: everything.
   */
  viewer?: Team;
}

export interface StepResult {
  snap: Snapshot;
  events: SimEvent[];
}

/**
 * One side's eyes on the match: its snapshots, and the events it should hear
 * of. A view remembers what it showed last, so a server keeps one per team.
 */
export interface SimView {
  /** The snapshot for this tick, and which of the tick's events this side hears of. */
  frame(events: readonly SimEvent[]): StepResult;
  snapshot(): Snapshot;
}

export interface Sim {
  readonly state: Readonly<State>;
  readonly map: MapSpec;
  /** Advance one tick, applying the commands received since the last tick: as `config.viewer` sees it. */
  step(commands?: readonly CommandEnvelope[]): StepResult;
  /** Advance one tick, returning every event; pair with `view()` to serve several sides. */
  advance(commands?: readonly CommandEnvelope[]): SimEvent[];
  /** A new view for a side (undefined: sees everything). */
  view(viewer: Team | undefined): SimView;
  snapshot(): Snapshot;
  /** Sessions (between ticks, from the server): a player's connection dropped or came back; a bot takes a player over or hands it back. */
  setAway(player: PlayerId, away: boolean): void;
  setBot(player: PlayerId, level: BotLevel | null): void;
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
      id: p.id, team: p.team, heroKind: p.hero ?? null, hero: null, respawnAt: null, gold: p.hero ? RULES.startGold : 0, lastHits: 0, kills: 0, deaths: 0, heroDamage: 0, buildingDamage: 0, buybackAt: 0, items: emptyInventory(),
      ...startLevel(p.hero ? (p.level ?? 1) : 1, !!p.hero), abilities: p.hero ? freshAbilities(p.hero) : [],
      bot: p.bot ?? null,
    })),
    effects: [],
    bots: botLanes(config).map(([p, lane]) => newBot(config.seed, p.id, p.bot!, lane)),
    winner: null,
    bossAt: null,
    campAt: (config.map.camps ?? []).map(() => Math.round(RULES.firstCamps * TICK_RATE)),
    ...(config.viewer === undefined ? {} : { viewer: config.viewer }),
  };
  state.bossAt = firstBossTick(state);
  // Spawn events before tick 1 aren't reported: the first snapshot shows the units.
  const world = buildWorld(state.map);
  const ctx = makeCtx(state, world);
  for (const s of state.map.structures) spawnUnit(state, { kind: s.kind, team: s.team, x: s.x, z: s.z, tier: s.tier, lane: s.lane ?? -1 }, ctx.events);
  for (const p of state.players) startCommand(p);
  for (const p of state.players) spawnHero(ctx, p.id);
  for (const s of config.units ?? []) spawnUnit(state, s, ctx.events);
  return wrap(state, world);
}

/**
 * Which lane each bot plays: people are assumed to go mid; each team's bots
 * fill mid, top, then bottom, in player order, doubling up once all are taken.
 */
function botLanes(config: SimConfig): [NonNullable<SimConfig['players']>[number], number][] {
  const lanes = config.map.lanes.length, mid = Math.floor(lanes / 2);
  const order = [mid, ...Array.from({ length: lanes }, (_, i) => i).filter((i) => i !== mid)];
  const out: [NonNullable<SimConfig['players']>[number], number][] = [];
  for (const team of [0, 1]) {
    const mine = (config.players ?? []).filter((p) => p.team === team);
    const taken = mine.filter((p) => !p.bot && p.hero).map(() => mid);
    for (const p of mine) {
      if (!p.bot) continue;
      const lane = order.find((l) => !taken.includes(l)) ?? order[taken.length % order.length] ?? 0;
      taken.push(lane);
      out.push([p, lane]);
    }
  }
  return out.sort((a, b) => a[0].id - b[0].id);
}

function startLevel(want: number, hero: boolean): { xp: number; level: number; points: number } {
  const level = Math.max(1, Math.min(MAX_LEVEL, Math.floor(want)));
  return { xp: RULES.xpTable[level - 1] ?? 0, level, points: hero ? level : 0 };
}

function makeCtx(state: State, world: World): Ctx {
  return { state, world, events: [], dt: TICK, moved: new Set(), index: buildIndex(state.units), invulnerable: computeInvulnerable(state), vision: computeVision(state) };
}

export function restoreSim(json: string): Sim {
  const state = JSON.parse(json) as State;
  if (state.version !== STATE_VERSION) throw new Error(`Saved state is version ${state.version}, expected ${STATE_VERSION}`);
  return wrap(state, buildWorld(state.map));
}

function wrap(state: State, world: World): Sim {

  let invulnerable = computeInvulnerable(state);
  let vision = computeVision(state);
  const castingKey = (u: State['units'][number]): string | null => {
    const o = u.orders[0];
    if (u.castT <= 0 || o?.t !== 'cast') return null;
    return state.players.find((p) => p.hero === u.id)?.abilities[o.slot]?.key ?? null;
  };
  const intent = (u: State['units'][number]): Pick<UnitState, 'target' | 'goal' | 'speed'> => {
    const first = u.orders[0], goal = u.orders.find((o) => o.t === 'move' || o.t === 'attackMove');
    return {
      speed: Math.round(moveSpeed(u) * 1000) / 1000,
      ...(first?.t === 'attack' ? { target: first.target } : {}),
      ...(goal && (goal.t === 'move' || goal.t === 'attackMove') ? { goal: { t: goal.t, x: goal.x, z: goal.z } } : {}),
    };
  };
  const makeView = (viewer: Team | undefined): SimView => {
    /** Units in the latest snapshot: events about them still reach the viewer, even the one that kills them. */
    let shown = new Set<EntityId>();
    const visible = (u: State['units'][number]): boolean => viewer === undefined || isSeen(vision, viewer, u);
    const snapshot = (): Snapshot => ({
      tick: state.tick,
      winner: state.winner,
      // Fresh objects, so the frontend can never reach into backend state.
      units: state.units.filter(visible).map((u) => ({
        id: u.id, kind: u.kind, team: u.team, owner: u.owner, x: u.x, z: u.z, facing: u.facing,
        hp: u.hp, hpMax: maxHp(u), anim: u.anim, animT: u.animT, invulnerable: invulnerable.has(u.id),
        mana: u.mana, manaMax: maxMana(u), level: u.level, buffs: u.buffs.map((b) => b.key), casting: castingKey(u),
        ...rotStacks(u),
        ...(u.skin ? { skin: u.skin } : {}),
        ...(u.flair ? { flair: u.flair } : {}),
        ...(u.owner === null ? {} : intent(u)),
      })),
      projectiles: state.projectiles
        .filter((p) => viewer === undefined || p.team === viewer || canSee(vision[viewer]!, p.x, p.z))
        .map((p) => ({ id: p.id, src: p.src, target: p.target, x: p.x, z: p.z, ...(p.reap ? { reap: true as const } : {}) })),
      players: state.players.map((p) => ({ ...p, abilities: p.abilities.map((a) => ({ ...a })), items: p.items.map((it) => (it ? { ...it } : null)) })),
      ...(viewer === undefined ? {} : { fog: { ...vision[viewer]!, data: vision[viewer]!.data.slice() } }),
    });
    /** Whether the viewer should hear of an event: it involves something it can see (or saw last tick). */
    const relevant = (e: SimEvent, now: Set<EntityId>): boolean => {
      if (viewer === undefined) return true;
      const known = (id: EntityId | undefined) => id !== undefined && (now.has(id) || shown.has(id));
      const at = (x: number, z: number) => canSee(vision[viewer]!, x, z);
      switch (e.t) {
        case 'spawn': case 'level': return known(e.id);
        case 'death': return known(e.id);
        case 'attack': case 'hit': return known(e.src) || known(e.dst);
        case 'launch': return known(e.src);
        case 'buff': return known(e.dst);
        case 'cast': return known(e.src) || at(e.x, e.z);
        case 'impact': return known(e.src) || at(e.x, e.z) || !!e.ids?.some(known);
        case 'gold': return state.players.find((p) => p.id === e.player)?.team === viewer;
        case 'item': return state.players.find((p) => p.id === e.player)?.team === viewer;
        case 'rejected': case 'victory': case 'boss': case 'buyback': return true;
      case 'camp': return e.team === viewer;
        case 'order': return e.team === viewer || (e.target !== undefined && known(e.target));
      }
    };
    return {
      snapshot,
      frame(all) {
        const snap = snapshot();
        if (viewer === undefined) return { snap, events: [...all] };
        const now = new Set(snap.units.map((u) => u.id));
        const events = all.filter((e) => relevant(e, now));
        shown = now;
        return { snap, events };
      },
    };
  };
  const main = makeView(state.viewer);

  const advance = (commands: readonly CommandEnvelope[] = []): SimEvent[] => {
    const ctx = makeCtx(state, world);
    // Once a core has fallen the match is over: time stops for everyone.
    if (state.winner === null) {
      // Bots decide from the state as it stands, and their commands go
      // through the same front door as everyone else's.
      for (const env of botCommands(ctx)) applyCommand(ctx, env);
      for (const env of commands) applyCommand(ctx, env);
      spawnWaves(ctx);
      tickOrders(ctx);
      spawnCamps(ctx);
      spawnBoss(ctx);
      respawnHeroes(ctx);
      auras(ctx);
      awayHeroes(ctx);
      updateUnits(ctx);
      bossStomps(ctx);
      updateBuffs(ctx);
      landEffects(ctx);
      updateProjectiles(ctx);
      separate(ctx);
      regen(ctx);
      passiveGold(ctx);
      commanderIncome(ctx);
      tickHeroes(ctx);
      expireSummons(ctx);
      removeDead(state);
      invulnerable = computeInvulnerable(state);
      vision = computeVision(state);
      state.tick++;
    }
    return ctx.events;
  };

  return {
    state,
    map: state.map,
    step: (commands = []) => main.frame(advance(commands)),
    advance,
    view: makeView,
    snapshot: main.snapshot,
    setAway: (player, away) => setAway(state, player, away),
    setBot: (player, level) => setBot(state, player, level),
    serialize: () => JSON.stringify(state),
    hash: () => hashState(state),
  };
}

function rotStacks(u: Unit): { rot?: number } {
  const b = u.buffs.find((x) => x.key === 'rot');
  return b ? { rot: b.value } : {};
}

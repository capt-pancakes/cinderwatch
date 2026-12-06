// Client-side prediction for your own hero when the backend is far away (a
// server). A click should move the hero now, not one round trip later.
//
// How: keep a "ghost" copy of the hero and walk it with the backend's own
// movement code (same paths, same turning, same speed). On every snapshot,
// restart the ghost from where the server says the hero is, and run it forward
// one round trip's worth of ticks with your latest order: that is where the
// server will have it by the time anything you do now reaches it. Whatever
// that changes on screen (a correction) is blended out over a few frames.
// Only plain walking is predicted; for anything else (attacking, casting,
// stunned, slowed) the hero is drawn where the server last put it.

import { gearOf } from '../shared/data/items';
import { buildNavGrid, type NavGrid } from '../shared/map/grid';
import type { MapSpec } from '../shared/map/spec';
import { TICK, type Command, type EntityId, type Snapshot, type UnitState } from '../shared/protocol';
import type { Unit } from '../sim/state';
import { moveSpeed } from '../sim/stats';
import { moveToward } from '../sim/systems/movement';
import type { Ctx } from '../sim/world';

/** Same as the backend's plain move order. */
const MOVE = { arrive: 0.05, repath: 0.5 };
/** Buffs that move the hero (or stop it) in ways plain walking can't follow. Slows and hastes are fine: the snapshot carries the hero's speed. */
const UNPREDICTABLE = new Set(['stun', 'knock', 'charge', 'dash', 'shoulder', 'stance']);
/** How fast a correction is blended out (per second). */
const BLEND = 12;
/** Corrections bigger than this are not blended: the hero was really somewhere else (a respawn, a leap). */
const SNAP = 3;

type Ghost = Pick<Unit, 'id' | 'kind' | 'x' | 'z' | 'facing' | 'path' | 'pathI' | 'pathGx' | 'pathGz' | 'stuckT' | 'buffs' | 'gear'>;

export class Predictor {
  private readonly grid: NavGrid;
  private ghost: Ghost | null = null;
  private goal: { x: number; z: number } | null = null;
  /** Our latest order for the hero, and its seq: until the server acks it, the server doesn't know it yet. */
  private local: { seq: number; goal: { x: number; z: number } | null } | null = null;
  private predicting = false;
  private acc = 0;
  private prev = { x: 0, z: 0 };
  private offset = { x: 0, z: 0 };
  private shown: { x: number; z: number } | null = null;
  /** Every correction at a snapshot, in units (for tests and the debug overlay). */
  readonly corrections: number[] = [];

  constructor(map: MapSpec, private readonly player: number) {
    this.grid = buildNavGrid(map);
  }

  /** A command was just sent with this seq. Orders for the hero take effect on screen at once. */
  command(cmd: Command, seq: number, hero: EntityId | null): void {
    if (!('unit' in cmd) || cmd.unit !== hero) return;
    if (cmd.t === 'move' || cmd.t === 'attackMove') {
      if (cmd.queue) return;
      this.local = { seq, goal: { x: cmd.x, z: cmd.z } };
    } else if (cmd.t === 'stop' || cmd.t === 'hold') {
      this.local = { seq, goal: null };
    } else if (cmd.t === 'attack' || cmd.t === 'cast') {
      // Not predicted: wait for the server to say what the hero does.
      this.local = { seq, goal: null };
      this.predicting = false;
      return;
    } else {
      return;
    }
    if (this.ghost) {
      this.goal = this.local.goal;
      this.predicting = true;
      this.ghost.path = null;
    }
  }

  /**
   * A snapshot arrived. `ack`: the last command seq the server applied.
   * `lead`: how far ahead of the snapshot to put the hero, in seconds: the
   * round trip (so that what we send now meets the hero where the server will
   * have it), plus however long the snapshot has waited since it arrived.
   */
  snapshot(snap: Pick<Snapshot, 'players' | 'units'>, ack: number, lead: number): void {
    const p = snap.players.find((q) => q.id === this.player);
    const hero = p?.hero == null ? undefined : snap.units.find((u) => u.id === p.hero);
    if (!hero || !p) {
      this.ghost = null;
      this.shown = null;
      return;
    }
    if (this.local && ack >= this.local.seq) this.local = null;
    // Where we were drawing it, and where our prediction had it (without the correction still being blended out).
    const before = this.shown, predicted = this.predicting && this.ghost ? this.at() : null;

    const ghost: Ghost = {
      id: hero.id, kind: hero.kind, x: hero.x, z: hero.z, facing: hero.facing,
      path: null, pathI: 0, pathGx: 0, pathGz: 0, stuckT: 0, buffs: [],
      gear: gearOf(p.items),
    };
    // Walk at the speed the server says it has (buffs and items included): as a haste or slow on the ghost.
    if (hero.speed !== undefined) {
      const base = moveSpeed(ghost as Unit), r = base > 0 ? hero.speed / base : 1;
      if (r > 1.0005) ghost.buffs = [{ key: 'haste', src: 0, owner: null, until: Infinity, value: r - 1, vx: 0, vz: 0, hit: [], level: 0 }];
      else if (r < 0.9995) ghost.buffs = [{ key: 'slow', src: 0, owner: null, until: Infinity, value: 1 - r, vx: 0, vz: 0, hit: [], level: 0 }];
    }
    this.ghost = ghost;
    this.goal = this.local ? this.local.goal : (hero.goal ?? null);
    this.predicting = this.predictable(hero) && (this.local !== null || hero.target === undefined);
    if (!this.predicting) {
      // Drawn from snapshots like everything else, until there is walking to predict again.
      this.prev = { x: ghost.x, z: ghost.z };
      this.acc = 0;
      this.shown = null;
      this.offset = { x: 0, z: 0 };
      return;
    }
    // Run it forward whole ticks, and keep the part of a tick left over: drawn between the last two.
    const ahead = Math.max(0, lead) / TICK, n = Math.floor(ahead);
    this.prev = { x: ghost.x, z: ghost.z };
    for (let i = 0; i < n; i++) {
      this.prev = { x: ghost.x, z: ghost.z };
      this.step();
    }
    this.acc = (ahead - n) * TICK;
    const now = this.at();
    if (predicted) this.corrections.push(Math.hypot(predicted.x - now.x, predicted.z - now.z));
    // Whatever moves on screen is blended out; a big jump (a respawn, a leap) is not.
    const dx = before ? before.x - now.x : 0, dz = before ? before.z - now.z : 0;
    this.offset = before && Math.hypot(dx, dz) <= SNAP ? { x: dx, z: dz } : { x: 0, z: 0 };
    this.shown = { x: now.x + this.offset.x, z: now.z + this.offset.z };
  }

  /** Where the prediction has the hero this instant: between its last two ticks. */
  private at(): { x: number; z: number } {
    const g = this.ghost!, k = Math.min(1, this.acc / TICK);
    return { x: this.prev.x + (g.x - this.prev.x) * k, z: this.prev.z + (g.z - this.prev.z) * k };
  }

  /** Let real time pass; returns where to draw the hero (or null: draw it as the snapshot has it). */
  advance(dt: number): { x: number; z: number; facing: number } | null {
    const g = this.ghost;
    if (!g || !this.predicting) return null;
    this.acc += dt;
    while (this.acc >= TICK) {
      this.prev = { x: g.x, z: g.z };
      this.step();
      this.acc -= TICK;
    }
    const decay = Math.exp(-BLEND * dt);
    this.offset = { x: this.offset.x * decay, z: this.offset.z * decay };
    const now = this.at();
    this.shown = { x: now.x + this.offset.x, z: now.z + this.offset.z };
    return { ...this.shown, facing: g.facing };
  }

  private predictable(u: UnitState): boolean {
    return !u.casting && !u.buffs.some((b) => UNPREDICTABLE.has(b));
  }

  /** One tick of the backend's own walking code. */
  private step(): void {
    const g = this.ghost, goal = this.goal;
    if (!g || !goal) return;
    const ctx = { world: { grid: this.grid }, dt: TICK, moved: new Set<EntityId>() } as unknown as Ctx;
    if (moveToward(ctx, g as Unit, goal.x, goal.z, MOVE) === 'arrived') this.goal = null;
  }
}

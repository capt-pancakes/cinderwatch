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

import { itemDef } from '../shared/data/items';
import { buildNavGrid, type NavGrid } from '../shared/map/grid';
import type { MapSpec } from '../shared/map/spec';
import { TICK, type Command, type EntityId, type Snapshot, type UnitState } from '../shared/protocol';
import type { Unit } from '../sim/state';
import { moveToward } from '../sim/systems/movement';
import type { Ctx } from '../sim/world';

/** Same as the backend's plain move order. */
const MOVE = { arrive: 0.05, repath: 0.5 };
/** Buffs whose effect on movement a snapshot doesn't carry the numbers for. */
const UNPREDICTABLE = new Set(['stun', 'slow', 'haste', 'knock', 'charge', 'dash']);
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
   * `rtt`: the round trip, in seconds.
   */
  snapshot(snap: Snapshot, ack: number, rtt: number): void {
    const p = snap.players.find((q) => q.id === this.player);
    const hero = p?.hero == null ? undefined : snap.units.find((u) => u.id === p.hero);
    if (!hero || !p) {
      this.ghost = null;
      this.shown = null;
      return;
    }
    if (this.local && ack >= this.local.seq) this.local = null;
    const before = this.shown;

    const ghost: Ghost = {
      id: hero.id, kind: hero.kind, x: hero.x, z: hero.z, facing: hero.facing,
      path: null, pathI: 0, pathGx: 0, pathGz: 0, stuckT: 0, buffs: [],
      gear: { speed: p.items.reduce((s, it) => s + (it ? (itemDef(it.key).gear?.speed ?? 0) : 0), 0) },
    };
    this.ghost = ghost;
    this.goal = this.local ? this.local.goal : (hero.goal ?? null);
    this.predicting = this.predictable(hero) && (this.local !== null || hero.target === undefined);
    // Run it forward to where the server will have it when what we send now arrives.
    const n = this.predicting ? Math.round(rtt / TICK) : 0;
    for (let i = 0; i < n; i++) this.step();
    this.prev = { x: ghost.x, z: ghost.z };
    this.acc = 0;
    if (!this.predicting) {
      // Drawn from snapshots like everything else, until there is walking to predict again.
      this.shown = null;
      this.offset = { x: 0, z: 0 };
      return;
    }

    if (before) {
      const dx = before.x - ghost.x, dz = before.z - ghost.z, d = Math.hypot(dx, dz);
      this.corrections.push(d);
      this.offset = d > SNAP ? { x: 0, z: 0 } : { x: dx, z: dz };
    }
    this.shown = { x: ghost.x + this.offset.x, z: ghost.z + this.offset.z };
  }

  /** Let real time pass; returns where to draw the hero (or null: draw it as the snapshot has it). */
  advance(dt: number): { x: number; z: number; facing: number } | null {
    const g = this.ghost;
    if (!g || !this.predicting) return null;
    {
      this.acc += dt;
      while (this.acc >= TICK) {
        this.prev = { x: g.x, z: g.z };
        this.step();
        this.acc -= TICK;
      }
    }
    const k = this.acc / TICK;
    const decay = Math.exp(-BLEND * dt);
    this.offset = { x: this.offset.x * decay, z: this.offset.z * decay };
    this.shown = { x: this.prev.x + (g.x - this.prev.x) * k + this.offset.x, z: this.prev.z + (g.z - this.prev.z) * k + this.offset.z };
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

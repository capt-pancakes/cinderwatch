// How the frontend talks to the backend. Today the backend runs in this page
// (LocalBridge); later a WorkerBridge and a network bridge implement the same
// interface, and nothing else in the frontend changes.

import type { Command, PlayerId, SimEvent, Snapshot } from '../shared/protocol';
import { TICK } from '../shared/protocol';
import type { MapSpec } from '../shared/map/spec';
import { createSim, type Sim, type SimConfig } from '../sim';

export type TickListener = (snap: Snapshot, events: SimEvent[]) => void;

export interface Bridge {
  /** The match's map. Static for the whole match (a server sends it once on join). */
  readonly map: MapSpec;
  /** The latest snapshot, available from the start. */
  readonly snapshot: Snapshot;
  /** Queue a command; it is applied on the next backend tick. */
  send(cmd: Command): void;
  /** Subscribe to every backend tick. Returns an unsubscribe function. */
  onTick(fn: TickListener): () => void;
  /**
   * Let real time pass. Returns how far we are between the last tick and the
   * next one (0..1), for smoothing between snapshots when drawing.
   */
  advance(realDt: number): number;
}

/** Never run more than this many ticks in one frame, so a long stall can't freeze the page. */
const MAX_TICKS_PER_FRAME = 8;

export class LocalBridge implements Bridge {
  private readonly sim: Sim;
  private readonly listeners = new Set<TickListener>();
  private pending: Command[] = [];
  private acc = 0;
  readonly map: MapSpec;
  snapshot: Snapshot;

  constructor(config: SimConfig, private readonly player: PlayerId = 0) {
    this.sim = createSim(config);
    this.map = this.sim.map;
    this.snapshot = this.sim.snapshot();
  }

  send(cmd: Command): void {
    this.pending.push(cmd);
  }

  onTick(fn: TickListener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  advance(realDt: number): number {
    this.acc += Math.max(0, realDt);
    let n = 0;
    while (this.acc >= TICK && n < MAX_TICKS_PER_FRAME) {
      const cmds = this.pending.map((cmd) => ({ player: this.player, cmd }));
      this.pending = [];
      const { snap, events } = this.sim.step(cmds);
      this.snapshot = snap;
      for (const fn of this.listeners) fn(snap, events);
      this.acc -= TICK;
      n++;
    }
    if (n === MAX_TICKS_PER_FRAME) this.acc = Math.min(this.acc, TICK);
    return this.acc / TICK;
  }
}

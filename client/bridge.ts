// How the frontend talks to the backend. Today the backend runs in this page
// (LocalBridge); later a WorkerBridge and a network bridge implement the same
// interface, and nothing else in the frontend changes.

import type { Command, PlayerId, SimEvent, Snapshot } from '../shared/protocol';
import { TICK } from '../shared/protocol';
import { createSim, type Sim } from '../sim';

export type TickListener = (snap: Snapshot, events: SimEvent[]) => void;

export interface Bridge {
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

  constructor(seed: number, private readonly player: PlayerId = 0) {
    this.sim = createSim({ seed });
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
      for (const fn of this.listeners) fn(snap, events);
      this.acc -= TICK;
      n++;
    }
    if (n === MAX_TICKS_PER_FRAME) this.acc = Math.min(this.acc, TICK);
    return this.acc / TICK;
  }
}

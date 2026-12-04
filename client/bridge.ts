// How the frontend talks to the backend. LocalBridge runs it in this page;
// WorkerBridge runs it in its own thread and talks only by message, as a
// network bridge will. The rest of the frontend can't tell them apart.

import type { Command, PlayerId, SimEvent, Snapshot } from '../shared/protocol';
import { TICK } from '../shared/protocol';
import type { MapSpec } from '../shared/map/spec';
import { createSim, type Sim, type SimConfig } from '../sim';
import type { FromWorker, ToWorker } from './sim.worker';
import SimWorker from './sim.worker?worker&inline';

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

/**
 * The backend in a Web Worker, on its own clock. Snapshots arrive by message;
 * they are handed to listeners during advance(), so all frontend code still
 * runs inside the frame loop.
 */
export class WorkerBridge implements Bridge {
  private readonly listeners = new Set<TickListener>();
  private inbox: { snap: Snapshot; events: SimEvent[] }[] = [];
  private lastArrival = 0;

  private constructor(
    private readonly worker: Worker,
    readonly map: MapSpec,
    public snapshot: Snapshot,
  ) {
    worker.onmessage = (ev: MessageEvent<FromWorker>) => {
      if (ev.data.t === 'tick') this.inbox.push(ev.data);
    };
  }

  static create(config: SimConfig, player: PlayerId = 0): Promise<WorkerBridge> {
    const worker = new SimWorker();
    return new Promise((resolve, reject) => {
      worker.onerror = (e) => reject(new Error(`backend worker failed: ${e.message}`));
      worker.onmessage = (ev: MessageEvent<FromWorker>) => {
        if (ev.data.t === 'ready') resolve(new WorkerBridge(worker, config.map, ev.data.snap));
      };
      worker.postMessage({ t: 'init', config, player } satisfies ToWorker);
    });
  }

  send(cmd: Command): void {
    this.worker.postMessage({ t: 'cmd', cmd } satisfies ToWorker);
  }

  onTick(fn: TickListener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  advance(): number {
    const now = performance.now();
    if (this.inbox.length) {
      for (const { snap, events } of this.inbox) {
        this.snapshot = snap;
        for (const fn of this.listeners) fn(snap, events);
      }
      this.inbox = [];
      this.lastArrival = now;
    }
    // How far we are toward the next snapshot, judged by when the last one arrived.
    return Math.min(1, (now - this.lastArrival) / 1000 / TICK);
  }
}

/** The bridge for this page: `#worker=1` puts the backend in its own thread. */
export async function createBridge(config: SimConfig, useWorker: boolean): Promise<Bridge> {
  return useWorker ? WorkerBridge.create(config) : new LocalBridge(config);
}

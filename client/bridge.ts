// How the frontend talks to the backend. LocalBridge runs it in this page;
// WorkerBridge runs it in its own thread and talks only by message; NetBridge
// talks to a game server. The rest of the frontend can't tell them apart.

import { fromWire, type ClientMsg, type InputSource, type ServerMsg } from '../shared/net';
import type { Command, PlayerId, SimEvent, Snapshot, Team } from '../shared/protocol';
import { TICK } from '../shared/protocol';
import type { MapSpec } from '../shared/map/spec';
import { createSim, type Sim, type SimConfig } from '../sim';
import type { FromWorker, ToWorker } from './sim.worker';
import SimWorker from './sim.worker?worker&inline';
import { Predictor } from './predict';

export type TickListener = (snap: Snapshot, events: SimEvent[]) => void;

export interface Bridge {
  /** The match's map. Static for the whole match (a server sends it once on join). */
  readonly map: MapSpec;
  /** Who we are in this match, and our side. */
  readonly player: PlayerId;
  readonly team: Team;
  /** The latest snapshot, available from the start. */
  readonly snapshot: Snapshot;
  /** Queue a command; it is applied on the next backend tick. */
  send(cmd: Command, src?: InputSource): void;
  /**
   * Where to draw our own hero this frame, if not where the snapshots put it
   * (prediction, when the backend is a round trip away).
   */
  predicted?(): { x: number; z: number; facing: number } | null;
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
  readonly team: Team;
  snapshot: Snapshot;

  constructor(config: SimConfig, readonly player: PlayerId = 0) {
    this.team = config.players?.find((p) => p.id === player)?.team ?? 0;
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

  readonly player: PlayerId = 0;
  readonly team: Team;

  private constructor(
    private readonly worker: Worker,
    readonly map: MapSpec,
    public snapshot: Snapshot,
    config: SimConfig,
  ) {
    this.team = config.players?.find((p) => p.id === 0)?.team ?? 0;
    worker.onmessage = (ev: MessageEvent<FromWorker>) => {
      if (ev.data.t === 'tick') this.inbox.push(ev.data);
    };
  }

  static create(config: SimConfig, player: PlayerId = 0): Promise<WorkerBridge> {
    const worker = new SimWorker();
    return new Promise((resolve, reject) => {
      worker.onerror = (e) => reject(new Error(`backend worker failed: ${e.message}`));
      worker.onmessage = (ev: MessageEvent<FromWorker>) => {
        if (ev.data.t === 'ready') resolve(new WorkerBridge(worker, config.map, ev.data.snap, config));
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

/**
 * A game server, over a WebSocket. Snapshots arrive on the server's clock and
 * are handed to listeners during advance(). Our own hero is predicted (see
 * predict.ts), so it answers clicks at once; everything else is shown as the
 * server last had it, smoothed between snapshots.
 */
export class NetBridge implements Bridge {
  private readonly listeners = new Set<TickListener>();
  /** Ticks off the wire, waiting for the next frame; `at`: when each arrived (ms). */
  private inbox: { snap: Snapshot; events: SimEvent[]; ack: number; at: number }[] = [];
  private lastArrival = 0;
  private seq = 0;
  private readonly rtts: number[] = [];
  private readonly predictor: Predictor;
  private pinger: ReturnType<typeof setInterval> | null = null;
  private shown: { x: number; z: number; facing: number } | null = null;
  private lastFrame = performance.now();
  /** Set when the server refuses us or the connection drops. */
  closed: string | null = null;
  /** The newest snapshot off the wire, before the next frame hands it on (for the debug hook and tests). */
  received: Snapshot;
  /** Ticks that arrived out of sequence (a skipped or repeated tick). Should stay 0. */
  gaps = 0;

  /** While reconnecting: why the connection dropped (shown on screen), else null. */
  reconnecting: string | null = null;
  /** Server notices (who came and went) since the frontend last took them. */
  notices: string[] = [];

  private constructor(
    private ws: WebSocket,
    readonly map: MapSpec,
    readonly player: PlayerId,
    readonly team: Team,
    public snapshot: Snapshot,
    /** Hand this back on reconnect to take the same seat. */
    readonly token: string,
    /** Where to reconnect, and how to ask for the seat back. */
    private readonly url: string,
    private readonly rejoin: ClientMsg,
  ) {
    this.predictor = new Predictor(map, player);
    this.received = snapshot;
    this.attach(ws);
    const ping = () => this.post({ t: 'ping', at: performance.now() });
    ping();
    this.pinger = setInterval(ping, 1000);
  }

  private attach(ws: WebSocket): void {
    this.ws = ws;
    ws.onmessage = (ev: MessageEvent<string>) => {
      const m = JSON.parse(ev.data) as ServerMsg;
      if (m.t === 'tick') {
        const snap = fromWire(m.snap);
        if (snap.tick !== this.received.tick + 1) this.gaps++;
        this.inbox.push({ snap, events: m.events, ack: m.ack, at: performance.now() });
        this.received = snap;
      }
      else if (m.t === 'pong') this.rtts.splice(0, this.rtts.length >= 7 ? 1 : 0, (performance.now() - m.at) / 1000);
      else if (m.t === 'notice') this.notices.push(m.text);
      else if (m.t === 'refused') this.closed = m.reason;
    };
    ws.onclose = () => {
      // Refused (full, signed in elsewhere): stay closed. Dropped: keep trying to get the seat back.
      if (this.closed) {
        if (this.pinger) clearInterval(this.pinger);
        return;
      }
      this.reconnecting ??= 'Connection lost';
      setTimeout(() => this.retry(), 1500);
    };
  }

  /** Try to take the seat back on a new socket; on failure, try again shortly (until the server refuses). */
  private retry(): void {
    const ws = new WebSocket(this.url);
    ws.onopen = () => ws.send(JSON.stringify(this.rejoin));
    ws.onerror = () => undefined;
    ws.onclose = () => {
      if (!this.closed && this.ws !== ws) setTimeout(() => this.retry(), 2000);
    };
    ws.onmessage = (ev: MessageEvent<string>) => {
      const m = JSON.parse(ev.data) as ServerMsg;
      if (m.t === 'welcome' && m.player === this.player) {
        this.reconnecting = null;
        this.received = fromWire(m.snap);
        this.inbox.push({ snap: this.received, events: [], ack: this.seq, at: performance.now() });
        this.attach(ws);
      } else if (m.t === 'welcome' || m.t === 'refused') {
        // The seat is gone (given to a bot past the reconnect window, or the room closed).
        this.closed = m.t === 'refused' ? m.reason : 'your seat was given to a bot';
        this.reconnecting = null;
        ws.close();
      }
    };
  }

  /** Connect to a one-match server and take a seat (the same one again, given its token). */
  static connect(url: string, token?: string): Promise<NetBridge> {
    const ws = new WebSocket(url);
    return new Promise((resolve, reject) => {
      ws.onerror = () => reject(new Error(`could not reach the server at ${url}`));
      ws.onopen = () => ws.send(JSON.stringify({ t: 'join', ...(token ? { token } : {}) } satisfies ClientMsg));
      ws.onmessage = (ev: MessageEvent<string>) => {
        const m = JSON.parse(ev.data) as ServerMsg;
        if (m.t === 'refused') reject(new Error(`the server refused us: ${m.reason}`));
        if (m.t === 'welcome') resolve(new NetBridge(ws, m.map, m.player, m.team, fromWire(m.snap), m.token, url, { t: 'join', token: m.token }));
      };
    });
  }

  /** The match a lobby sent us into (client/lobby.ts), on the lobby's socket. */
  static fromLobby(url: string, ws: WebSocket, m: Extract<ServerMsg, { t: 'welcome' }>): NetBridge {
    return new NetBridge(ws, m.map, m.player, m.team, fromWire(m.snap), m.token, url, { t: 'enter', code: m.code ?? '', token: m.token });
  }

  /** The round trip, in seconds: the median of recent pings. */
  get rtt(): number {
    if (!this.rtts.length) return 0.1;
    const sorted = [...this.rtts].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)]!;
  }

  send(cmd: Command, src: InputSource = 'mouse'): void {
    const seq = ++this.seq;
    this.post({ t: 'cmd', seq, cmd, src });
    const me = this.snapshot.players.find((p) => p.id === this.player);
    this.predictor.command(cmd, seq, me?.hero ?? null);
  }

  onTick(fn: TickListener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  advance(): number {
    const now = performance.now(), dt = Math.min(0.1, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    if (this.inbox.length) {
      for (const m of this.inbox) {
        this.snapshot = m.snap;
        // Ahead of the snapshot by a round trip, plus however long it has waited for this frame.
        this.predictor.snapshot(m.snap, m.ack, this.rtt + (now - m.at) / 1000);
        for (const fn of this.listeners) fn(m.snap, m.events);
      }
      this.inbox = [];
      this.lastArrival = now;
    }
    this.shown = this.predictor.advance(dt);
    return Math.min(1, (now - this.lastArrival) / 1000 / TICK);
  }

  predicted(): { x: number; z: number; facing: number } | null {
    return this.shown;
  }

  /** Corrections made to our hero so far, in units (for the debug hook and tests). */
  get corrections(): readonly number[] {
    return this.predictor.corrections;
  }

  private post(m: ClientMsg): void {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }
}

/** The bridge for this page: `#worker=1` puts the backend in its own thread. */
export async function createBridge(config: SimConfig, useWorker: boolean): Promise<Bridge> {
  return useWorker ? WorkerBridge.create(config) : new LocalBridge(config);
}

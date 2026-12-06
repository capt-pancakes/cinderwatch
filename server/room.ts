// One match on the server: the authoritative sim, the seats people can take,
// and the connections in them. It has no clock and no sockets of its own:
// `tick()` is called by the server's loop (or a test), and connections are
// anything with a send(). That keeps it testable without a network.
//
// Sessions (docs/spawn/ADAPTATION.md 4.5): when a connection drops, its
// player's hero goes home and holds, hard to kill, and the seat stays theirs
// for RULES.session.reconnectWindow seconds: the seat's token takes it back.
// After that a bot plays it, and the seat is open to anyone who joins.

import { randomUUID } from 'node:crypto';
import type { BotLevel } from '../shared/data/bots';
import { RULES } from '../shared/data/rules';
import { cleanName, toWire, type ClientMsg, type ServerMsg } from '../shared/net';
import type { CommandEnvelope, PlayerId, SimEvent, Team } from '../shared/protocol';
import { TICK_RATE } from '../shared/protocol';
import { createSim, type Sim, type SimConfig, type SimView } from '../sim';

export interface Conn {
  send(msg: ServerMsg): void;
}

/** A player slot people can sit in. */
export interface Seat {
  readonly player: PlayerId;
  readonly team: Team;
  /** Given to whoever takes the seat; it takes the seat back after a dropped connection. Null: open to anyone. */
  token: string | null;
  conn: Conn | null;
  /** Who sits in it, for notices. */
  name: string;
  /** The tick its connection dropped, while the seat is held for its player; null otherwise. */
  leftAt: number | null;
  /** The last command seq applied for this seat. */
  ack: number;
}

export interface RoomOptions {
  /** How bots play the seats they take over (and, with `dropIn`, the empty ones from the start). */
  bot?: BotLevel;
  /** Bot players' slots are seats too: a joiner takes one over from its bot. */
  dropIn?: boolean;
  /** The room's code, for the welcome (lobby servers). */
  code?: string;
}

export class Room {
  readonly sim: Sim;
  readonly seats: Seat[];
  private readonly views = new Map<Team, SimView>();
  private pending: { seat: Seat; seq: number; env: CommandEnvelope }[] = [];
  private readonly bot: BotLevel;

  constructor(config: SimConfig, private readonly o: RoomOptions = {}) {
    // The server sees everything; each side gets its own view.
    const { viewer: _viewer, ...rest } = config;
    this.sim = createSim(rest);
    this.bot = o.bot ?? (config.players ?? []).find((p) => p.bot)?.bot ?? 'normal';
    this.seats = (config.players ?? []).filter((p) => o.dropIn || !p.bot).map((p) => ({ player: p.id, team: p.team, token: null, conn: null, name: `Player ${p.id + 1}`, leftAt: null, ack: 0 }));
    for (const team of [0, 1] as Team[]) this.views.set(team, this.sim.view(team));
  }

  /** Hold a seat for someone who will join with this token (a lobby starting its match). */
  reserve(player: PlayerId, token: string, name: string): void {
    const seat = this.seats.find((s) => s.player === player);
    if (!seat) return;
    seat.token = token;
    seat.name = name;
  }

  /** A connection asks for a seat: its own (by token), or else the first open one. */
  join(conn: Conn, token?: string, name?: string): Seat | null {
    let seat = token ? this.seats.find((s) => s.token === token) : undefined;
    if (token && !seat) {
      conn.send({ t: 'refused', reason: 'unknown token' });
      return null;
    }
    const back = !!seat;
    seat ??= this.seats.find((s) => s.conn === null && s.token === null);
    if (!seat) {
      conn.send({ t: 'refused', reason: 'the match is full' });
      return null;
    }
    seat.conn?.send({ t: 'refused', reason: 'signed in elsewhere' });
    seat.conn = conn;
    const p = this.sim.state.players.find((q) => q.id === seat.player);
    if (!back) {
      seat.token = randomUUID();
      seat.name = cleanName(name, `Player ${seat.player + 1}`);
      // Taking a seat from its bot.
      if (p?.bot) this.sim.setBot(seat.player, null);
      if (this.sim.state.tick > 0) this.notice(`${seat.name} joined`, conn);
    } else if (seat.leftAt !== null) {
      seat.leftAt = null;
      this.sim.setAway(seat.player, false);
      this.notice(`${seat.name} is back`, conn);
    }
    conn.send({ t: 'welcome', player: seat.player, team: seat.team, token: seat.token!, map: this.sim.map, snap: toWire(this.views.get(seat.team)!.snapshot()), tickRate: TICK_RATE, ...(this.o.code ? { code: this.o.code } : {}) });
    return seat;
  }

  /** The connection is gone. Its hero goes home, and the seat stays its player's (by token) for the reconnect window. */
  leave(conn: Conn): void {
    for (const s of this.seats) {
      if (s.conn !== conn) continue;
      s.conn = null;
      if (s.token && this.sim.state.winner === null) {
        s.leftAt = this.sim.state.tick;
        this.sim.setAway(s.player, true);
        this.notice(`${s.name} lost connection`);
      }
    }
  }

  /** Nobody is connected. */
  get empty(): boolean {
    return this.seats.every((s) => s.conn === null);
  }

  receive(conn: Conn, msg: ClientMsg): void {
    const seat = this.seats.find((s) => s.conn === conn);
    if (msg.t === 'ping') {
      conn.send({ t: 'pong', at: msg.at, tick: this.sim.state.tick });
      return;
    }
    if (!seat || msg.t !== 'cmd') return;
    // The seat decides who is speaking: a client can only command as its own player.
    this.pending.push({ seat, seq: msg.seq, env: { player: seat.player, cmd: msg.cmd } });
  }

  /** Tell everyone connected (but `except`). */
  private notice(text: string, except?: Conn): void {
    for (const s of this.seats) if (s.conn && s.conn !== except) s.conn.send({ t: 'notice', text });
  }

  /** Seats whose player has been gone longer than the window: a bot plays them, and anyone may take them. */
  private expire(): void {
    const window = Math.round(RULES.session.reconnectWindow * TICK_RATE);
    for (const s of this.seats) {
      if (s.leftAt === null || this.sim.state.tick - s.leftAt < window) continue;
      s.leftAt = null;
      s.token = null;
      this.sim.setAway(s.player, false);
      this.sim.setBot(s.player, this.bot);
      this.notice(`A bot takes over ${s.name}'s seat`);
      s.name = `Player ${s.player + 1}`;
    }
  }

  /** One server tick: apply what arrived, step the sim, and send each seat its side's view. */
  tick(): SimEvent[] {
    this.expire();
    const batch = this.pending;
    this.pending = [];
    const events = this.sim.advance(batch.map((p) => p.env));
    for (const p of batch) p.seat.ack = Math.max(p.seat.ack, p.seq);
    for (const [team, view] of this.views) {
      const seated = this.seats.filter((s) => s.team === team && s.conn);
      if (!seated.length) {
        // Keep the view's memory of what it showed current, so a joiner's first events make sense.
        view.frame(events);
        continue;
      }
      const { snap: full, events: seen } = view.frame(events);
      const snap = toWire(full);
      for (const s of seated) {
        // Rejections are private to the player whose command it was.
        const mine = seen.filter((e) => e.t !== 'rejected' || e.player === s.player);
        s.conn!.send({ t: 'tick', snap, events: mine, ack: s.ack });
      }
    }
    return events;
  }
}

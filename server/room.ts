// One match on the server: the authoritative sim, the seats people can take,
// and the connections in them. It has no clock and no sockets of its own:
// `tick()` is called by the server's loop (or a test), and connections are
// anything with a send(). That keeps it testable without a network.

import { randomUUID } from 'node:crypto';
import { toWire, type ClientMsg, type ServerMsg } from '../shared/net';
import type { CommandEnvelope, PlayerId, SimEvent, Team } from '../shared/protocol';
import { TICK_RATE } from '../shared/protocol';
import { createSim, type Sim, type SimConfig, type SimView } from '../sim';

export interface Conn {
  send(msg: ServerMsg): void;
}

/** A player slot people can sit in. Bot players are not seats. */
export interface Seat {
  readonly player: PlayerId;
  readonly team: Team;
  /** Given to whoever takes the seat; it takes the seat back after a dropped connection. */
  token: string | null;
  conn: Conn | null;
  /** The last command seq applied for this seat. */
  ack: number;
}

export class Room {
  readonly sim: Sim;
  readonly seats: Seat[];
  private readonly views = new Map<Team, SimView>();
  private pending: { seat: Seat; seq: number; env: CommandEnvelope }[] = [];

  constructor(config: SimConfig) {
    // The server sees everything; each side gets its own view.
    const { viewer: _viewer, ...rest } = config;
    this.sim = createSim(rest);
    this.seats = (config.players ?? []).filter((p) => !p.bot).map((p) => ({ player: p.id, team: p.team, token: null, conn: null, ack: 0 }));
    for (const team of [0, 1] as Team[]) this.views.set(team, this.sim.view(team));
  }

  /** A connection asks for a seat: its old one (by token), or the first free one. */
  join(conn: Conn, token?: string): Seat | null {
    let seat = token ? this.seats.find((s) => s.token === token) : undefined;
    if (token && !seat) {
      conn.send({ t: 'refused', reason: 'unknown token' });
      return null;
    }
    seat ??= this.seats.find((s) => s.conn === null && s.token === null);
    if (!seat) {
      conn.send({ t: 'refused', reason: 'the match is full' });
      return null;
    }
    seat.conn?.send({ t: 'refused', reason: 'signed in elsewhere' });
    seat.conn = conn;
    seat.token ??= randomUUID();
    conn.send({ t: 'welcome', player: seat.player, team: seat.team, token: seat.token, map: this.sim.map, snap: toWire(this.views.get(seat.team)!.snapshot()), tickRate: TICK_RATE });
    return seat;
  }

  /** The connection is gone. The seat stays the player's (by token) until it is given up. */
  leave(conn: Conn): void {
    for (const s of this.seats) if (s.conn === conn) s.conn = null;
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

  /** One server tick: apply what arrived, step the sim, and send each seat its side's view. */
  tick(): SimEvent[] {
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

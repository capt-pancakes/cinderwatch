// Rooms with codes, and their lobbies (docs/spawn/ADAPTATION.md 4.5, spec
// Milestone 6). Someone creates a room and gets its code; others enter it by
// the code. Before the match each person sits in one of six slots (a
// Commander and two Fighters a side) and picks a hero for it; the host sets
// the bots' difficulty and starts the match, and bots fill the empty slots.
// After that the room is a Room (room.ts): seats held through dropped
// connections, bots taking over seats left too long, and joiners taking a
// bot's seat.
//
// Like Room, it has no sockets and no clock: the server hands it messages and
// calls tick().

import { randomInt, randomUUID } from 'node:crypto';
import type { BotLevel } from '../shared/data/bots';
import { COMMANDERS, FIGHTERS } from '../shared/data/roster';
import { twoLaneMap } from '../shared/map/twolane';
import { cleanName, type ClientMsg, type Role, type SlotInfo } from '../shared/net';
import type { PlayerId, Team } from '../shared/protocol';
import type { SimConfig } from '../sim';
import { Room, type Conn } from './room';

/** Room codes: four letters, none that are easy to mix up. */
const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const CODE_LENGTH = 4;

/** The six slots, in player-id order: team 0's Commander and two Fighters, then team 1's. */
const SLOTS: readonly { team: Team; role: Role }[] = ([0, 1] as Team[]).flatMap((team) => (['commander', 'fighter', 'fighter'] as Role[]).map((role) => ({ team, role })));

interface Slot {
  readonly team: Team;
  readonly role: Role;
  hero: string | null;
  conn: Conn | null;
  name: string | null;
  /** Takes the slot back after a reload, and becomes the match seat's token. */
  token: string | null;
  /** When its connection dropped (ms), while it is held for a reload; null otherwise. */
  leftAt: number | null;
}

/** Before the match, a dropped connection's slot is held this long (ms) for it to come back (a reload). */
export const LOBBY_HOLD_MS = 30_000;

/** A room before its match starts, then the match itself. */
export class LobbyRoom {
  readonly slots: Slot[] = SLOTS.map((s) => ({ ...s, hero: null, conn: null, name: null, token: null, leftAt: null }));
  host: Conn | null = null;
  bot: BotLevel = 'normal';
  /** Once started: the match. */
  room: Room | null = null;
  /** When the room last had anyone in it (ms), for clearing out abandoned rooms. */
  lastSeen = Date.now();

  constructor(readonly code: string, readonly seed: number) {}

  get started(): boolean {
    return this.room !== null;
  }
  get empty(): boolean {
    return this.room ? this.room.empty : this.slots.every((s) => s.conn === null);
  }

  /** Sit a connection in the room: its own slot back (by token), or the first free one, Fighters first. */
  enter(conn: Conn, token?: string, name?: string): boolean {
    this.lastSeen = Date.now();
    if (this.room) {
      // A match under way: its own seat back, or a seat a bot is playing. A token from before that is no good any more: join as anyone.
      const known = token && this.room.seats.some((s) => s.token === token);
      return !!this.room.join(conn, known ? token : undefined, name);
    }
    let slot = token ? this.slots.find((s) => s.token === token) : undefined;
    if (slot) slot.conn?.send({ t: 'refused', reason: 'signed in elsewhere' });
    slot ??= [1, 2, 4, 5, 0, 3].map((i) => this.slots[i]!).find((s) => s.conn === null && s.token === null);
    if (!slot) {
      conn.send({ t: 'refused', reason: 'the room is full' });
      return false;
    }
    slot.conn = conn;
    slot.leftAt = null;
    slot.token ??= randomUUID();
    slot.name = cleanName(name ?? slot.name ?? undefined, `Player ${this.slots.indexOf(slot) + 1}`);
    this.host ??= conn;
    this.broadcast();
    return true;
  }

  /** A connection dropped. Before the match its slot is freed; during it, its seat is held (room.ts). */
  leave(conn: Conn): void {
    if (this.room) {
      this.room.leave(conn);
      return;
    }
    const slot = this.slots.find((s) => s.conn === conn);
    if (!slot) return;
    // Held for a while for a reload; freed by tick() after that.
    slot.conn = null;
    slot.leftAt = Date.now();
    if (this.host === conn) this.host = this.slots.find((s) => s.conn)?.conn ?? null;
    this.broadcast();
  }

  /** Free the slots whose people have been gone too long (before the match). */
  release(now = Date.now()): void {
    if (this.room) return;
    let changed = false;
    for (const s of this.slots) {
      if (s.leftAt === null || now - s.leftAt < LOBBY_HOLD_MS) continue;
      Object.assign(s, { conn: null, name: null, token: null, hero: null, leftAt: null });
      changed = true;
    }
    if (changed) this.broadcast();
  }

  /** A message from someone in the room. Returns why it was refused, or null. */
  receive(conn: Conn, msg: ClientMsg): string | null {
    if (this.room) {
      this.room.receive(conn, msg);
      return null;
    }
    const mine = this.slots.find((s) => s.conn === conn);
    if (!mine) return 'not in this room';
    const why = this.lobbyMsg(conn, mine, msg);
    if (why === null) this.broadcast();
    return why;
  }

  private lobbyMsg(conn: Conn, mine: Slot, msg: ClientMsg): string | null {
    switch (msg.t) {
      case 'claim': {
        const to = this.slots[msg.slot];
        if (!to) return 'no such slot';
        if (to === mine) return null;
        if (to.conn || to.token) return 'that slot is taken';
        Object.assign(to, { conn, name: mine.name, token: mine.token, hero: null, leftAt: null });
        Object.assign(mine, { conn: null, name: null, token: null, hero: null, leftAt: null });
        return null;
      }
      case 'pick': {
        if (!(mine.role === 'commander' ? COMMANDERS : FIGHTERS).includes(msg.hero)) return mine.role === 'commander' ? 'pick a Commander for this slot' : 'pick a Fighter for this slot';
        if (this.slots.some((s) => s !== mine && s.team === mine.team && s.hero === msg.hero)) return 'your side already has that hero';
        mine.hero = msg.hero;
        return null;
      }
      case 'settings':
        if (conn !== this.host) return 'only the host can change that';
        this.bot = msg.bot;
        return null;
      case 'start':
        if (conn !== this.host) return 'only the host can start';
        this.start();
        return null;
      default:
        return null;
    }
  }

  /** What each person in the lobby is told. */
  private broadcast(): void {
    const slots: SlotInfo[] = this.slots.map((s) => ({ team: s.team, role: s.role, hero: s.hero, name: s.token ? s.name : null }));
    this.slots.forEach((s, i) => s.conn?.send({ t: 'lobby', code: this.code, you: i, token: s.token!, host: s.conn === this.host, bot: this.bot, slots }));
  }

  /** The match's line-up: each slot's hero (picked, or the first free one of its role on its side) and whether a bot plays it. */
  lineup(): NonNullable<SimConfig['players']> {
    const chosen = this.slots.map((s) => s.hero);
    return this.slots.map((s, i) => {
      if (!chosen[i]) {
        const pool = s.role === 'commander' ? COMMANDERS : FIGHTERS;
        // Vary the bots' heroes with the room, and never repeat one on a side.
        const free = pool.filter((h) => !this.slots.some((o, j) => o.team === s.team && chosen[j] === h));
        chosen[i] = free[(this.seed + i) % free.length] ?? pool[0]!;
      }
      return { id: i as PlayerId, team: s.team, hero: chosen[i]!, ...(s.conn ? {} : { bot: this.bot }) };
    });
  }

  /** Start the match: bots in the empty slots, and everyone in the room sent into it. */
  start(): void {
    const players = this.lineup();
    this.room = new Room({ seed: this.seed, map: twoLaneMap(this.seed), players }, { bot: this.bot, dropIn: true, code: this.code });
    this.slots.forEach((s, i) => {
      if (s.conn && s.token) this.room!.reserve(i, s.token, s.name ?? `Player ${i + 1}`);
    });
    // (Slots held for someone mid-reload became bots: they join the match as anyone, taking a bot's seat.)
    for (const s of this.slots) if (s.conn) this.room.join(s.conn, s.token ?? undefined);
  }
}

/** Every room on a server, by code. */
export class Lobby {
  readonly rooms = new Map<string, LobbyRoom>();
  /** Which room each connection is in. */
  private readonly where = new Map<Conn, LobbyRoom>();

  /** A message from a connection. */
  receive(conn: Conn, msg: ClientMsg): void {
    if (msg.t === 'ping') {
      conn.send({ t: 'pong', at: msg.at, tick: this.where.get(conn)?.room?.sim.state.tick ?? 0 });
      return;
    }
    if (msg.t === 'create' || msg.t === 'enter') {
      if (this.where.has(conn)) return; // one room per connection
      const room = msg.t === 'create' ? this.create() : this.rooms.get(msg.code.toUpperCase());
      if (!room) {
        conn.send({ t: 'refused', reason: 'no room with that code' });
        return;
      }
      if (room.enter(conn, msg.t === 'enter' ? msg.token : undefined, msg.name)) this.where.set(conn, room);
      return;
    }
    const room = this.where.get(conn);
    if (!room) return;
    const why = room.receive(conn, msg);
    if (why) conn.send({ t: 'notice', text: why });
  }

  leave(conn: Conn): void {
    const room = this.where.get(conn);
    this.where.delete(conn);
    room?.leave(conn);
  }

  /** A new room with a fresh code. */
  create(): LobbyRoom {
    const fresh = () => Array.from({ length: CODE_LENGTH }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('');
    let code = fresh();
    while (this.rooms.has(code)) code = fresh();
    const room = new LobbyRoom(code, 1 + randomInt(9000));
    this.rooms.set(code, room);
    return room;
  }

  /** One server tick: every match moves on; rooms nobody has been in for `idleMs` (or finished and empty) close. */
  tick(idleMs = 10 * 60_000): void {
    const now = Date.now();
    for (const [code, r] of this.rooms) {
      r.release(now);
      if (!r.empty) r.lastSeen = now;
      if (r.room && r.room.sim.state.winner === null) r.room.tick();
      const over = r.room?.sim.state.winner != null;
      // Empty: closed once the match is over, or once nobody has been in it for a while.
      if (r.empty && (now - r.lastSeen > idleMs || over)) this.rooms.delete(code);
    }
  }
}


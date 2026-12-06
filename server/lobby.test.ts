// Milestone S6 (spec Milestone 6): rooms with codes, lobbies and slots, bots
// filling empty slots, a dropped player's hero held safe for the reconnect
// window, reconnecting by token, and joiners taking a bot's seat.

import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { COMMANDERS, FIGHTERS } from '../shared/data/roster';
import { RULES } from '../shared/data/rules';
import { cleanName, parseClientMsg, type ClientMsg, type ServerMsg } from '../shared/net';
import { TICK_RATE, type SimEvent } from '../shared/protocol';
import type { State } from '../sim/state';
import { buildIndex } from '../sim/spatial';
import { computeInvulnerable, dealDamage } from '../sim/units';
import { computeVision } from '../sim/vision';
import { buildWorld, type Ctx } from '../sim/world';
import { Lobby, LOBBY_HOLD_MS, type LobbyRoom } from './lobby';
import { serveLobby, type LobbyServer } from './server';

/** A connection that keeps everything it is sent. */
class Fake {
  readonly msgs: ServerMsg[] = [];
  send(m: ServerMsg): void {
    this.msgs.push(m);
  }
  last<T extends ServerMsg['t']>(t: T): Extract<ServerMsg, { t: T }> | undefined {
    for (let i = this.msgs.length - 1; i >= 0; i--) if (this.msgs[i]!.t === t) return this.msgs[i] as Extract<ServerMsg, { t: T }>;
    return undefined;
  }
  all<T extends ServerMsg['t']>(t: T): Extract<ServerMsg, { t: T }>[] {
    return this.msgs.filter((m): m is Extract<ServerMsg, { t: T }> => m.t === t);
  }
}

/** A lobby, a room in it, and `n` people in the room (the first the host). */
function roomWith(n: number): { lobby: Lobby; room: LobbyRoom; people: Fake[] } {
  const lobby = new Lobby(), people: Fake[] = [];
  const host = new Fake();
  lobby.receive(host, { t: 'create', name: 'Host' });
  people.push(host);
  const code = host.last('lobby')!.code;
  for (let i = 1; i < n; i++) {
    const f = new Fake();
    lobby.receive(f, { t: 'enter', code, name: `P${i}` });
    people.push(f);
  }
  return { lobby, room: lobby.rooms.get(code)!, people };
}
const S = (r: LobbyRoom) => r.room!.sim.state as State;
const ticks = (lobby: Lobby, seconds: number) => {
  for (let i = 0; i < Math.round(seconds * TICK_RATE); i++) lobby.tick();
};

describe('S6 unit: rooms and slots', () => {
  it('codes are four unambiguous letters, and unknown codes are refused', () => {
    const lobby = new Lobby(), codes = new Set<string>();
    for (let i = 0; i < 200; i++) codes.add(lobby.create().code);
    expect(codes.size).toBe(200);
    for (const c of codes) expect(c).toMatch(/^[A-HJ-NP-Z]{4}$/);
    const f = new Fake();
    lobby.receive(f, { t: 'enter', code: 'QQQQ' });
    expect(f.last('refused')?.reason).toBe('no room with that code');
  });

  it('people fill the Fighter slots first, then the Commanders; a seventh is turned away', () => {
    const { room, people } = roomWith(6);
    expect(people.map((p) => p.last('lobby')!.you)).toEqual([1, 2, 4, 5, 0, 3]);
    expect(room.slots.map((s) => s.role)).toEqual(['commander', 'fighter', 'fighter', 'commander', 'fighter', 'fighter']);
    expect(people[0]!.last('lobby')!.host).toBe(true);
    expect(people[1]!.last('lobby')!.host).toBe(false);
    const seventh = new Fake();
    expect(room.enter(seventh)).toBe(false);
    expect(seventh.last('refused')?.reason).toBe('the room is full');
    // Everyone sees everyone's names.
    expect(people[3]!.last('lobby')!.slots.map((s) => s.name)).toEqual(['P4', 'Host', 'P1', 'P5', 'P2', 'P3']);
  });

  it('claim moves you to a free slot; a taken one is refused', () => {
    const { lobby, people } = roomWith(2);
    lobby.receive(people[0]!, { t: 'claim', slot: 0 });
    expect(people[0]!.last('lobby')!.you).toBe(0);
    expect(people[1]!.last('lobby')!.slots[1]!.name).toBeNull(); // the slot it left is free
    lobby.receive(people[1]!, { t: 'claim', slot: 0 });
    expect(people[1]!.last('notice')?.text).toBe('that slot is taken');
    lobby.receive(people[1]!, { t: 'claim', slot: 9 });
    expect(people[1]!.last('notice')?.text).toBe('no such slot');
  });

  it("pick: a hero of the slot's role, never one its side already has", () => {
    const { lobby, people } = roomWith(2); // slots 1 and 2: both team 0 Fighters
    lobby.receive(people[0]!, { t: 'pick', hero: COMMANDERS[0]! });
    expect(people[0]!.last('notice')?.text).toBe('pick a Fighter for this slot');
    lobby.receive(people[0]!, { t: 'pick', hero: 'ranger' });
    lobby.receive(people[1]!, { t: 'pick', hero: 'ranger' });
    expect(people[1]!.last('notice')?.text).toBe('your side already has that hero');
    expect(people[1]!.last('lobby')!.slots[1]!.hero).toBe('ranger');
  });

  it('only the host changes the bots and starts; the host passes on if it leaves', () => {
    const { lobby, room, people } = roomWith(2);
    lobby.receive(people[1]!, { t: 'settings', bot: 'hard' });
    expect(people[1]!.last('notice')?.text).toBe('only the host can change that');
    lobby.receive(people[1]!, { t: 'start' });
    expect(people[1]!.last('notice')?.text).toBe('only the host can start');
    expect(room.started).toBe(false);
    lobby.receive(people[0]!, { t: 'settings', bot: 'hard' });
    expect(people[1]!.last('lobby')!.bot).toBe('hard');
    lobby.leave(people[0]!);
    expect(people[1]!.last('lobby')!.host).toBe(true);
  });

  it('a reload in the lobby takes the same slot back by token; gone too long, the slot is freed', () => {
    const { lobby, room, people } = roomWith(2);
    lobby.receive(people[1]!, { t: 'pick', hero: 'vanguard' });
    const { token, code, you } = people[1]!.last('lobby')!;
    lobby.leave(people[1]!);
    expect(people[0]!.last('lobby')!.slots[you]!.name).toBe('P1'); // held
    const back = new Fake();
    lobby.receive(back, { t: 'enter', code, token });
    expect(back.last('lobby')!.you).toBe(you);
    expect(back.last('lobby')!.slots[you]!.hero).toBe('vanguard');
    lobby.leave(back);
    room.release(Date.now() + LOBBY_HOLD_MS + 1);
    expect(people[0]!.last('lobby')!.slots[you]!.name).toBeNull();
  });

  it('names are cleaned: printable, at most 16, a default if empty', () => {
    expect(cleanName('  Ada <script>  ', 'x')).toBe('Ada script');
    expect(cleanName('a'.repeat(40), 'x')).toHaveLength(16);
    expect(cleanName('\u0000\u0007', 'Player 3')).toBe('Player 3');
    expect(parseClientMsg(JSON.stringify({ t: 'claim', slot: 'two' }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'settings', bot: 'impossible' }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'enter', code: 'ABCD', token: 7 }))).toBeNull();
  });
});

describe('S6 unit: starting', () => {
  it('bots fill the empty slots with heroes of the right role, never repeating one on a side; picks are kept', () => {
    const { lobby, room, people } = roomWith(2);
    lobby.receive(people[0]!, { t: 'pick', hero: 'stormcaller' });
    lobby.receive(people[0]!, { t: 'settings', bot: 'easy' });
    lobby.receive(people[0]!, { t: 'start' });
    expect(room.started).toBe(true);
    const ps = S(room).players;
    expect(ps).toHaveLength(6);
    expect(ps.map((p) => p.bot)).toEqual(['easy', null, null, 'easy', 'easy', 'easy']);
    expect(ps[1]!.heroKind).toBe('stormcaller');
    for (const i of [0, 3]) expect(COMMANDERS).toContain(ps[i]!.heroKind);
    for (const i of [1, 2, 4, 5]) expect(FIGHTERS).toContain(ps[i]!.heroKind);
    for (const team of [0, 1]) {
      const heroes = ps.filter((p) => p.team === team).map((p) => p.heroKind);
      expect(new Set(heroes).size).toBe(3);
    }
    // The people are sent into the match, each as its own slot's player.
    expect(people.map((p) => p.last('welcome')?.player)).toEqual([1, 2]);
    expect(people[0]!.last('welcome')?.code).toBe(room.code);
  });

  it('the match runs on the lobby tick, and sends each person its side\'s ticks', () => {
    const { lobby, room, people } = roomWith(2);
    lobby.receive(people[0]!, { t: 'start' });
    ticks(lobby, 1);
    expect(S(room).tick).toBe(TICK_RATE);
    expect(people[1]!.last('tick')?.snap.tick).toBe(TICK_RATE);
    // Commands go to the match now.
    const hero = S(room).players[1]!.hero!;
    lobby.receive(people[0]!, { t: 'cmd', seq: 1, cmd: { t: 'move', unit: hero, x: 0, z: 0 } });
    lobby.tick();
    expect(S(room).units.find((u) => u.id === hero)!.orders[0]).toMatchObject({ t: 'move' });
  });
});

describe('S6 unit: disconnects', () => {
  const ctxOf = (r: LobbyRoom): Ctx => ({ state: S(r), world: buildWorld(S(r).map), events: [], dt: 1 / TICK_RATE, moved: new Set(), index: buildIndex(S(r).units), invulnerable: computeInvulnerable(S(r)), vision: computeVision(S(r)) });

  it("a dropped player's hero walks home and holds, taking 75% less damage; its state is kept; the others hear of it", () => {
    const { lobby, room, people } = roomWith(2);
    lobby.receive(people[0]!, { t: 'start' });
    ticks(lobby, 2);
    const p = S(room).players[2]!, h = S(room).units.find((u) => u.id === p.hero)!, home = S(room).map.spawns[0]!;
    h.x = home.x + 14;
    h.z = home.z;
    p.gold = 777;
    p.level = 4;
    lobby.leave(people[1]!);
    expect(people[0]!.last('notice')?.text).toBe('P1 lost connection');
    lobby.tick();
    expect(p.away).toBe(true);
    expect(h.buffs.some((b) => b.key === 'idle')).toBe(true);
    // 75% less damage.
    const hp = h.hp;
    dealDamage(ctxOf(room), { id: 0, owner: null }, h, 100, 'pure');
    expect(hp - h.hp).toBeCloseTo(25);
    ticks(lobby, 10);
    expect(Math.hypot(h.x - home.x, h.z - home.z)).toBeLessThan(2);
    expect(h.orders[0]?.t).toBe('hold');
    expect(p.level).toBe(4);
    expect(p.gold).toBeGreaterThanOrEqual(777);
    expect(p.bot).toBeNull();
  });

  it('back within the window by token: the same player, in control again, unprotected', () => {
    const { lobby, room, people } = roomWith(2);
    lobby.receive(people[0]!, { t: 'start' });
    const token = people[1]!.last('welcome')!.token;
    lobby.leave(people[1]!);
    ticks(lobby, RULES.session.reconnectWindow - 1);
    const back = new Fake();
    lobby.receive(back, { t: 'enter', code: room.code, token });
    expect(back.last('welcome')?.player).toBe(2);
    expect(people[0]!.last('notice')?.text).toBe('P1 is back');
    const p = S(room).players[2]!, h = S(room).units.find((u) => u.id === p.hero)!;
    expect(p.away).toBeUndefined();
    expect(h.buffs.some((b) => b.key === 'idle')).toBe(false);
    lobby.tick();
    expect(back.last('tick')).toBeDefined();
  });

  it('gone past the window: a bot plays the seat, and the old token no longer takes it back', () => {
    const { lobby, room, people } = roomWith(2);
    lobby.receive(people[0]!, { t: 'settings', bot: 'hard' });
    lobby.receive(people[0]!, { t: 'start' });
    const token = people[1]!.last('welcome')!.token;
    lobby.leave(people[1]!);
    ticks(lobby, RULES.session.reconnectWindow + 0.1);
    const p = S(room).players[2]!;
    expect(p.bot).toBe('hard');
    expect(p.away).toBeUndefined();
    expect(S(room).bots.some((b) => b.player === 2)).toBe(true);
    expect(people[0]!.last('notice')?.text).toBe("A bot takes over P1's seat");
    expect(room.room!.seats.find((s) => s.player === 2)!.token).toBeNull();
    // The bot really plays it.
    const h = S(room).units.find((u) => u.id === p.hero)!, x = h.x;
    ticks(lobby, 5);
    expect(h.x).not.toBe(x);
    // Coming back with the old token: let in as anyone, into a seat a bot plays.
    const back = new Fake();
    lobby.receive(back, { t: 'enter', code: room.code, token, name: 'P1' });
    expect(back.last('welcome')).toBeDefined();
    const seat = back.last('welcome')!.player;
    expect(S(room).players[seat]!.bot).toBeNull();
    expect(S(room).bots.some((b) => b.player === seat)).toBe(false);
  });
});

describe('S6 integration: six people, one drops, a seventh joins, the match finishes', () => {
  it('runs start to finish with every client served throughout', () => {
    const { lobby, room, people } = roomWith(6);
    lobby.receive(people[0]!, { t: 'start' });
    expect(S(room).players.every((p) => p.bot === null)).toBe(true);
    ticks(lobby, 20);
    // One drops; the others keep playing; past the window a bot takes the seat.
    const dropped = people[3]!, seat = dropped.last('welcome')!.player;
    lobby.leave(dropped);
    ticks(lobby, RULES.session.reconnectWindow + 1);
    expect(S(room).players[seat]!.bot).toBe('normal');
    // A seventh person enters by the code and takes that seat from the bot.
    const seventh = new Fake();
    lobby.receive(seventh, { t: 'enter', code: room.code, name: 'Late' });
    expect(seventh.last('welcome')?.player).toBe(seat);
    expect(S(room).players[seat]!.bot).toBeNull();
    for (const p of people) if (p !== dropped) expect(p.last('notice')?.text).toBe('Late joined');
    ticks(lobby, 2);
    // Finish it: team 1's core falls (its towers first, as the rules want).
    const ctx: Ctx = { state: S(room), world: buildWorld(S(room).map), events: [], dt: 1 / TICK_RATE, moved: new Set(), index: buildIndex(S(room).units), invulnerable: new Set(), vision: computeVision(S(room)) };
    for (const u of S(room).units.filter((x) => x.team === 1 && x.kind === 'tower')) dealDamage(ctx, { id: 0, owner: null }, u, 1e6, 'pure');
    lobby.tick();
    const core = S(room).units.find((u) => u.team === 1 && u.kind === 'core')!;
    core.hp = 1;
    // Team 0's first person's hero, beside it, is told to hit it: over the same path as any command.
    const shooter = people[0]!, me = S(room).players[shooter.last('welcome')!.player]!, h = S(room).units.find((u) => u.id === me.hero)!;
    h.x = core.x - 3;
    h.z = core.z;
    lobby.receive(shooter, { t: 'cmd', seq: 1, cmd: { t: 'attack', unit: h.id, target: core.id } });
    let t = 0;
    while (S(room).winner === null && t++ < 10 * TICK_RATE) lobby.tick();
    expect(S(room).winner).toBe(0);
    const connected = [...people.filter((p) => p !== dropped), seventh];
    for (const c of connected) expect(c.all('tick').some((m) => m.events.some((e: SimEvent) => e.t === 'victory'))).toBe(true);
    // A finished room with nobody left closes.
    for (const c of connected) lobby.leave(c);
    lobby.tick();
    expect(lobby.rooms.has(room.code)).toBe(false);
  }, 60_000);
});

// ------------------------------------------------------------ over the wire

/** A headless client on a real socket. */
class Client {
  readonly msgs: ServerMsg[] = [];
  private constructor(readonly ws: WebSocket) {
    ws.on('message', (raw) => this.msgs.push(JSON.parse(String(raw)) as ServerMsg));
  }
  static async open(port: number): Promise<Client> {
    const ws = new WebSocket(`ws://localhost:${port}`);
    await new Promise((r, j) => {
      ws.once('open', r);
      ws.once('error', j);
    });
    return new Client(ws);
  }
  send(m: ClientMsg): void {
    this.ws.send(JSON.stringify(m));
  }
  async until<T extends ServerMsg['t']>(t: T, ms = 3000): Promise<Extract<ServerMsg, { t: T }>> {
    const end = Date.now() + ms;
    for (;;) {
      for (let i = this.msgs.length - 1; i >= 0; i--) if (this.msgs[i]!.t === t) return this.msgs[i] as Extract<ServerMsg, { t: T }>;
      if (Date.now() > end) throw new Error(`timed out waiting for ${t}`);
      await new Promise((r) => setTimeout(r, 5));
    }
  }
}

describe('S6 over a real WebSocket', () => {
  let server: LobbyServer | null = null;
  const clients: Client[] = [];
  afterEach(async () => {
    for (const c of clients) c.ws.close();
    clients.length = 0;
    await server?.close();
    server = null;
  });

  it('create, enter by code, start; one reloads mid-match and gets its seat back by token', async () => {
    server = await serveLobby({ port: 0, clock: false });
    const a = await Client.open(server.port), b = await Client.open(server.port);
    clients.push(a, b);
    a.send({ t: 'create', name: 'Ann' });
    const { code } = await a.until('lobby');
    b.send({ t: 'enter', code: code.toLowerCase(), name: 'Bo' });
    expect((await b.until('lobby')).slots.map((s) => s.name)).toEqual([null, 'Ann', 'Bo', null, null, null]);
    a.send({ t: 'start' });
    const wb = await b.until('welcome');
    await a.until('welcome');
    for (let i = 0; i < 10; i++) server.lobby.tick();
    await b.until('tick');
    // Bo's page reloads: a new socket, the same token.
    b.ws.close();
    await new Promise((r) => setTimeout(r, 50));
    const room = server.lobby.rooms.get(code)!;
    expect(room.room!.sim.state.players[wb.player]!.away).toBe(true);
    const b2 = await Client.open(server.port);
    clients.push(b2);
    b2.send({ t: 'enter', code, token: wb.token });
    expect((await b2.until('welcome')).player).toBe(wb.player);
    expect(room.room!.sim.state.players[wb.player]!.away).toBeUndefined();
    expect((await a.until('notice')).text).toBe('Bo is back');
  });
});

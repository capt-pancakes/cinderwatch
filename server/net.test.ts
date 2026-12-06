// Milestone S1 (spec Milestone 1): server authority over a real WebSocket.
// The server's clock is driven by hand here, so each test knows exactly which
// ticks have run.

import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { MapSpec } from '../shared/map/spec';
import { isCommand, packFog, parseClientMsg, unpackFog, type ClientMsg, type ServerMsg } from '../shared/net';
import { TICK_RATE, type Command, type Snapshot } from '../shared/protocol';
import { RULES } from '../shared/data/rules';
import { unitDef } from '../shared/data/units';
import type { SimConfig } from '../sim';
import { serve, type GameServer } from './server';

const field: MapSpec = { name: 'field', seed: 0, w: 80, h: 80, cell: 0.5, obstacles: [], blockers: [], lanes: [], structures: [], spawns: [{ x: -3, z: 0 }, { x: 3, z: 0 }] };
const duel: SimConfig = { seed: 1, map: field, players: [{ id: 0, team: 0, hero: 'warden' }, { id: 1, team: 1, hero: 'ranger' }] };

/** A headless client: a socket and everything it has been sent. */
class Client {
  readonly msgs: ServerMsg[] = [];
  private seq = 0;
  private constructor(readonly ws: WebSocket) {
    ws.on('message', (raw) => this.msgs.push(JSON.parse(String(raw)) as ServerMsg));
  }
  static async open(port: number, token?: string): Promise<Client> {
    const ws = new WebSocket(`ws://localhost:${port}`);
    await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
    const c = new Client(ws);
    c.raw({ t: 'join', ...(token ? { token } : {}) });
    await c.until((m) => m.t === 'welcome' || m.t === 'refused');
    return c;
  }
  raw(m: ClientMsg | Record<string, unknown>): void {
    this.ws.send(JSON.stringify(m));
  }
  cmd(cmd: Command): number {
    this.raw({ t: 'cmd', seq: ++this.seq, cmd, src: 'script' });
    return this.seq;
  }
  get welcome() {
    return this.msgs.find((m): m is Extract<ServerMsg, { t: 'welcome' }> => m.t === 'welcome')!;
  }
  get last(): Extract<ServerMsg, { t: 'tick' }> | undefined {
    for (let i = this.msgs.length - 1; i >= 0; i--) if (this.msgs[i]!.t === 'tick') return this.msgs[i] as Extract<ServerMsg, { t: 'tick' }>;
    return undefined;
  }
  async until(pred: (m: ServerMsg) => boolean, ms = 2000): Promise<ServerMsg> {
    const end = Date.now() + ms;
    for (;;) {
      const m = this.msgs.find(pred);
      if (m) return m;
      if (Date.now() > end) throw new Error('timed out waiting for a message');
      await new Promise((r) => setTimeout(r, 2));
    }
  }
}

let server: GameServer | null = null;
const clients: Client[] = [];
afterEach(async () => {
  for (const c of clients.splice(0)) c.ws.close();
  await server?.close();
  server = null;
});

async function start(config: SimConfig = duel, lag = 0) {
  server = await serve(config, { port: 0, clock: false, lag });
  const a = await Client.open(server.port), b = await Client.open(server.port);
  clients.push(a, b);
  return { s: server, a, b };
}
/** Let messages in flight land (commands reach the server before the next tick). */
const settle = (ms = 15) => new Promise((r) => setTimeout(r, ms));
/** Run n server ticks, waiting for each client to have received the last one. */
async function ticks(n: number, ...cs: Client[]) {
  for (let i = 0; i < n; i++) server!.room.tick();
  const want = server!.room.sim.state.tick;
  for (const c of cs) await c.until((m) => m.t === 'tick' && m.snap.tick === want);
}
const heroOf = (snap: Pick<Snapshot, 'units' | 'players'>, player: number) => snap.units.find((u) => u.id === snap.players[player]!.hero);

describe('the wire protocol', () => {
  it('accepts only well-formed commands', () => {
    expect(isCommand({ t: 'move', unit: 3, x: 1, z: 2 })).toBe(true);
    expect(isCommand({ t: 'move', unit: 3, x: 'far', z: 2 })).toBe(false);
    expect(isCommand({ t: 'move', unit: 3, x: Infinity, z: 2 })).toBe(false);
    expect(isCommand({ t: 'attack', unit: 1.5, target: 2 })).toBe(false);
    expect(isCommand({ t: 'teleport', unit: 1, x: 0, z: 0 })).toBe(false);
    expect(parseClientMsg('{not json')).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'cmd', seq: 1, cmd: { t: 'stop', unit: 1 }, src: 'gamepad' }))).toBeNull();
  });

  it('packs fog into run lengths and back, exactly', () => {
    const data = new Uint8Array(96 * 96);
    for (let i = 0; i < data.length; i++) data[i] = (Math.sin(i * 0.013) + Math.sin(i * 0.0007)) > 0.6 ? 1 : 0;
    data[0] = 1;
    data[data.length - 1] = 1;
    const fog = { w: 96, h: 96, x0: -48, z0: -48, cell: 1, data };
    const packed = packFog(fog);
    expect(unpackFog(packed)).toEqual(fog);
    expect(JSON.stringify(packed).length).toBeLessThan(JSON.stringify(Array.from(data)).length / 4);
    const empty = { ...fog, data: new Uint8Array(96 * 96) };
    expect(unpackFog(packFog(empty))).toEqual(empty);
  });

  it('treats an intent the same whatever device it came from', () => {
    const move = { t: 'move', unit: 1, x: 4, z: 5 } as const;
    const touch = parseClientMsg(JSON.stringify({ t: 'cmd', seq: 1, cmd: move, src: 'touch' }));
    const mouse = parseClientMsg(JSON.stringify({ t: 'cmd', seq: 1, cmd: move, src: 'mouse' }));
    expect(touch && touch.t === 'cmd' && touch.cmd).toEqual(mouse && mouse.t === 'cmd' && mouse.cmd);
  });
});

describe('seats', () => {
  it('seats each connection as its own player, refuses a full match, and gives a seat back by token', async () => {
    const { s, a, b } = await start();
    expect([a.welcome.player, b.welcome.player]).toEqual([0, 1]);
    const c = await Client.open(s.port);
    clients.push(c);
    expect(c.msgs.some((m) => m.t === 'refused')).toBe(true);
    // A drops; it comes back with its token to the same seat.
    a.ws.close();
    await settle();
    const back = await Client.open(s.port, a.welcome.token);
    clients.push(back);
    expect(back.welcome.player).toBe(0);
    const stranger = await Client.open(s.port, 'not-a-token');
    clients.push(stranger);
    expect(stranger.msgs.some((m) => m.t === 'refused')).toBe(true);
  });

  it('a client cannot command units that are not its own', async () => {
    const { a, b } = await start();
    await ticks(1, a, b);
    const enemy = heroOf(b.last!.snap, 1)!;
    a.cmd({ t: 'move', unit: enemy.id, x: 0, z: 0 });
    await settle();
    await ticks(1, a, b);
    expect(a.last!.events).toContainEqual({ t: 'rejected', player: 0, reason: `unit ${enemy.id} is not yours` });
    // The rejection is private to the player who sent it.
    expect(b.last!.events.some((e) => e.t === 'rejected')).toBe(false);
  });
});

describe('server authority', () => {
  it('broadcasts the same state to both clients for the same tick', async () => {
    const { a, b } = await start();
    await ticks(1, a, b);
    const me = heroOf(a.last!.snap, 0)!;
    a.cmd({ t: 'move', unit: me.id, x: -3, z: 4 });
    await settle();
    for (let i = 0; i < 20; i++) {
      await ticks(1, a, b);
      const [sa, sb] = [a.last!.snap, b.last!.snap];
      expect(sa.tick).toBe(sb.tick);
      expect(heroOf(sb, 0)).toEqual(heroOf(sa, 0));
    }
    expect(heroOf(a.last!.snap, 0)!.z).toBeGreaterThan(me.z + 1);
  });

  it('acknowledges commands, so a client knows what the server has applied', async () => {
    const { a, b } = await start();
    await ticks(1, a, b);
    const me = heroOf(a.last!.snap, 0)!;
    a.cmd({ t: 'hold', unit: me.id });
    const seq = a.cmd({ t: 'stop', unit: me.id });
    await settle();
    await ticks(1, a, b);
    expect(a.last!.ack).toBe(seq);
  });

  it('never moves a unit faster than its speed, whatever it is told', async () => {
    const { a, b } = await start();
    await ticks(1, a, b);
    const me = heroOf(a.last!.snap, 0)!;
    a.cmd({ t: 'move', unit: me.id, x: 1e9, z: -1e9 });
    await settle();
    const speed = unitDef('warden').speed;
    let prev = me;
    for (let i = 0; i < 30; i++) {
      await ticks(1, a, b);
      const now = heroOf(a.last!.snap, 0)!;
      expect(Math.hypot(now.x - prev.x, now.z - prev.z)).toBeLessThanOrEqual((speed * 1.1) / TICK_RATE);
      prev = now;
    }
  });

  it('spamming attack faster than the attack speed lands no extra hits', async () => {
    const { a, b } = await start();
    await ticks(1, a, b);
    const me = heroOf(a.last!.snap, 0)!, foe = heroOf(a.last!.snap, 1)!;
    // Stand them next to each other on the server, then spam.
    const st = server!.room.sim.state;
    const u = st.units.find((x) => x.id === me.id)!;
    u.x = foe.x - 0.9;
    u.z = foe.z;
    let hits = 0;
    const seconds = 4;
    for (let i = 0; i < seconds * TICK_RATE; i++) {
      a.cmd({ t: 'attack', unit: me.id, target: foe.id });
      await settle(1);
      await ticks(1, a, b);
      hits += a.last!.events.filter((e) => e.t === 'hit' && e.src === me.id).length;
    }
    const interval = unitDef('warden').attack!.interval;
    expect(hits).toBeGreaterThan(0);
    expect(hits).toBeLessThanOrEqual(Math.ceil(seconds / interval));
  });

  it('melee and ranged trade blows; health changes on the server, and both clients agree', async () => {
    const { a, b } = await start();
    await ticks(1, a, b);
    const w = heroOf(a.last!.snap, 0)!, r = heroOf(a.last!.snap, 1)!;
    a.cmd({ t: 'attack', unit: w.id, target: r.id });
    b.cmd({ t: 'attack', unit: r.id, target: w.id });
    await settle();
    await ticks(TICK_RATE * 8, a, b);
    const [sa, sb] = [a.last!.snap, b.last!.snap];
    expect(heroOf(sa, 1)!.hp).toBeLessThan(r.hpMax);
    expect(heroOf(sa, 0)!.hp).toBeLessThan(w.hpMax);
    expect(heroOf(sa, 0)!.hp).toBe(heroOf(sb, 0)!.hp);
    expect(heroOf(sa, 1)!.hp).toBe(heroOf(sb, 1)!.hp);
  });

  it('a hero that dies is announced to both, stops taking orders, and respawns on time', async () => {
    const { a, b } = await start();
    await ticks(1, a, b);
    const r = heroOf(b.last!.snap, 1)!;
    server!.room.sim.state.units.find((u) => u.id === r.id)!.hp = 0.5;
    server!.room.sim.state.units.find((u) => u.id === r.id)!.dead = true;
    await ticks(1, a, b);
    const diedAt = server!.room.sim.state.tick;
    expect(b.last!.snap.players[1]!.hero).toBeNull();
    b.cmd({ t: 'move', unit: r.id, x: 0, z: 0 });
    await settle();
    await ticks(1, a, b);
    expect(b.last!.events.some((e) => e.t === 'rejected' && e.reason === `no unit ${r.id}`)).toBe(true);
    // Our respawn rule (the spec's flat 10 s was only for its test rig): base + per level.
    const wait = Math.round((RULES.respawn + RULES.respawnPerLevel * 1) * TICK_RATE);
    let back = -1;
    for (let i = 0; i < wait + 5 && back < 0; i++) {
      await ticks(1, a, b);
      if (b.last!.snap.players[1]!.hero !== null) back = server!.room.sim.state.tick;
    }
    expect(Math.abs(back - diedAt - wait)).toBeLessThanOrEqual(1);
    expect(heroOf(a.last!.snap, 1)).toBeDefined();
  });
});

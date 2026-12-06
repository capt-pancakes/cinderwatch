// Prediction on the Commander map with real-world timing: frames of uneven
// length, ticks arriving a little late and unevenly, and every hero kind's
// own speed (the Skirmisher's light step included). Corrections must be
// rare and small: a steady error here is what players feel as rubber banding.

import { expect, it } from 'vitest';
import type { ServerMsg } from '../shared/net';
import { twoLaneMap } from '../shared/map/twolane';
import { TICK, type Command } from '../shared/protocol';
import { Room } from '../server/room';
import { Predictor } from './predict';

const LAG = 0.01;
let r = 7;
const rnd = () => ((r = (r * 1103515245 + 12345) % 2147483648) / 2147483648);
it('walks out of base, down a lane through the creeps and back, with tiny corrections, for every kind of hero', () => {
  for (const hero of ['warden', 'skirmisher', 'ranger', 'bastion']) {
    const seed = 3, map = twoLaneMap(seed);
    const players = [{ id: 0, team: 0 as const, hero }, { id: 1, team: 0 as const, hero: hero === 'warden' ? 'vanguard' : 'warden', bot: 'normal' as const }, { id: 2, team: 1 as const, hero: 'stormcaller', bot: 'normal' as const }, { id: 3, team: 1 as const, hero: 'puppeteer', bot: 'normal' as const }];
    const room = new Room({ seed, map, players });
    let now = 0, seq = 0, serverTime = 0, hero0: number | null = null;
    const toClient: { at: number; msg: ServerMsg }[] = [], toServer: { at: number; cmd: Command; seq: number }[] = [];
    const conn = { send: (msg: ServerMsg) => { const at = Math.max(toClient.at(-1)?.at ?? 0, serverTime + LAG + rnd() * 0.008); toClient.push({ at, msg }); } };
    room.join(conn);
    const pred = new Predictor(map, 0);
    const big: string[] = [];
    let n = 0, sum = 0, over = 0;
    const run = (s: number) => {
      const end = now + s;
      while (now < end) {
        const FRAME = 0.011 + rnd() * 0.012;
        now += FRAME;
        while (serverTime + TICK <= now) {
          serverTime += TICK;
          for (const m of toServer.filter((x) => x.at <= serverTime)) room.receive(conn, { t: 'cmd', seq: m.seq, cmd: m.cmd });
          toServer.splice(0, toServer.filter((x) => x.at <= serverTime).length);
          room.tick();
        }
        while (toClient.length && toClient[0]!.at <= now) {
          const { msg, at: toClientAt } = toClient.shift()!;
          if (msg.t === 'tick') {
            hero0 = msg.snap.players[0]!.hero;
            const k = pred.corrections.length;
            pred.snapshot(msg.snap, msg.ack, 2 * LAG + 0.004 + (now - toClientAt));
            if (pred.corrections.length > k) {
              const c = pred.corrections[k]!;
              n++; sum += c; if (c > 0.15) { over++; if (big.length < 6) { const u = msg.snap.units.find((x) => x.id === hero0)!; big.push(`${c.toFixed(2)} t${msg.snap.tick} buffs=${u.buffs} near=${msg.snap.units.filter((o) => o.id !== u.id && Math.hypot(o.x - u.x, o.z - u.z) < 1.2).map((o) => o.kind)}`); } }
            }
          }
        }
        pred.advance(FRAME);
      }
    };
    const send = (cmd: Command) => { seq++; toServer.push({ at: now + LAG, cmd, seq }); pred.command(cmd, seq, hero0); };
    run(1);
    // Walk out of base and along lane 0, then back, through the creeps.
    const lane = map.lanes[0]!.pts;
    for (let k = 4; k < lane.length / 2 - 4; k += 6) { send({ t: 'move', unit: hero0!, x: lane[2 * k]!, z: lane[2 * k + 1]! }); run(1.5); }
    for (let k = 0; k < 20; k++) { send({ t: 'move', unit: hero0!, x: map.spawns[0]!.x + (k % 3) * 2, z: map.spawns[0]!.z + ((k * 7) % 5) - 2 }); run(0.8); }
    expect(n).toBeGreaterThan(500);
    expect(sum / n, `${hero}: mean correction`).toBeLessThan(0.05);
    expect(over, `${hero}: corrections over 0.15 units: ${big.join('; ')}`).toBeLessThan(n * 0.01);
  }
}, 120000);

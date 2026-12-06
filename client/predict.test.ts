// Spec Milestone 1: with 50 ms of latency each way, your own hero moves the
// moment you click, and corrections from the server stay small (≤ 0.5 units)
// in normal play. Runs a real server Room in virtual time.

import { describe, expect, it } from 'vitest';
import type { ServerMsg } from '../shared/net';
import { mobaMap } from '../shared/map/moba';
import { TICK, type Command } from '../shared/protocol';
import { Room } from '../server/room';
import { Predictor } from './predict';

const LAG = 0.05, FRAME = 1 / 60;

function harness(seed: number) {
  const map = mobaMap(seed);
  const room = new Room({ seed, map, players: [{ id: 0, team: 0, hero: 'ranger' }, { id: 1, team: 1, hero: 'warden', bot: 'normal' }] });
  let now = 0, seq = 0;
  const toClient: { at: number; msg: ServerMsg }[] = [], toServer: { at: number; cmd: Command; seq: number }[] = [];
  const conn = { send: (msg: ServerMsg) => toClient.push({ at: now + LAG, msg }) };
  room.join(conn);
  const pred = new Predictor(map, 0);
  let hero: number | null = null, serverTime = 0;
  const run = (seconds: number, onFrame?: () => void) => {
    const end = now + seconds;
    while (now < end) {
      now += FRAME;
      while (serverTime + TICK <= now) {
        serverTime += TICK;
        for (const m of toServer.filter((x) => x.at <= serverTime)) room.receive(conn, { t: 'cmd', seq: m.seq, cmd: m.cmd });
        toServer.splice(0, toServer.filter((x) => x.at <= serverTime).length);
        room.tick();
      }
      while (toClient.length && toClient[0]!.at <= now) {
        const { msg } = toClient.shift()!;
        if (msg.t === 'tick') {
          const p = msg.snap.players[0]!;
          hero = p.hero;
          pred.snapshot(msg.snap, msg.ack, 2 * LAG);
        }
      }
      pred.advance(FRAME);
      onFrame?.();
    }
  };
  const send = (cmd: Command) => {
    seq++;
    toServer.push({ at: now + LAG, cmd, seq });
    pred.command(cmd, seq, hero);
  };
  return { room, pred, run, send, hero: () => hero };
}

describe('client prediction', () => {
  it('moves your hero the moment you click, before the server has heard', () => {
    const h = harness(4);
    h.run(1);
    const start = h.pred.advance(0) ?? (() => {
      const u = h.room.sim.state.units.find((x) => x.id === h.hero())!;
      return { x: u.x, z: u.z };
    })();
    h.send({ t: 'move', unit: h.hero()!, x: start.x + 6, z: start.z - 6 });
    // One frame later the server can't have the order yet, but the hero is on its way.
    h.run(FRAME * 6);
    const shown = h.pred.advance(0)!;
    expect(shown).not.toBeNull();
    expect(Math.hypot(shown.x - start.x, shown.z - start.z)).toBeGreaterThan(0.05);
  });

  it('keeps corrections within half a unit under 50 ms of latency in normal play', () => {
    for (const seed of [4, 7, 11]) {
      const h = harness(seed);
      h.run(1);
      // A minute of ordinary clicking around near the base: a new destination every 1.2 s.
      let i = 0;
      for (let k = 0; k < 50; k++) {
        const u = h.room.sim.state.units.find((x) => x.id === h.hero());
        if (!u) break;
        const a = (i++ * 2.39996) % (Math.PI * 2);
        h.send({ t: 'move', unit: u.id, x: u.x + Math.cos(a) * 4, z: u.z + Math.sin(a) * 4 });
        h.run(1.2);
      }
      const worst = Math.max(...h.pred.corrections);
      expect(h.pred.corrections.length).toBeGreaterThan(500);
      expect(worst).toBeLessThanOrEqual(0.5);
    }
  });
});

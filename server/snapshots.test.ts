// Milestone S7 (spec Milestone 7): what clients are sent is what the server
// has. A 3v3 on the Commander map runs with a client on each side, every
// message going through JSON and the wire format (fog packing included); at
// sampled ticks each client's decoded snapshot must equal a fresh snapshot of
// that side's view, taken from the server's own state at the same tick.

import { describe, expect, it } from 'vitest';
import { fromWire, type ServerMsg } from '../shared/net';
import { twoLaneMap } from '../shared/map/twolane';
import { TICK_RATE, type Snapshot, type Team } from '../shared/protocol';
import { Room } from './room';

/** Plain data, as JSON has it: fog cells as an array, -0 as 0. */
const norm = (x: unknown): unknown => JSON.parse(JSON.stringify(x, (_k, v: unknown) => (v instanceof Uint8Array ? Array.from(v) : v)));

describe('S7: sampled snapshots match the server', () => {
  it('for three minutes of a 3v3, every tick reaches each side in order, and samples are identical to the server', () => {
    const seed = 21, map = twoLaneMap(seed);
    const lineup: [string, string, string][] = [['boneherd', 'vanguard', 'ranger'], ['puppeteer', 'warden', 'stormcaller']];
    const room = new Room({ seed, map, players: lineup.flatMap((l, team) => l.map((hero, k) => ({ id: team * 3 + k, team: team as Team, hero, bot: 'normal' as const }))) }, { dropIn: true });
    // Clients take the first four seats (team 0's three, then team 1's Commander), and hand them back to bots, so the match plays itself while they watch.
    const got: Snapshot[][] = [[], []];
    for (let k = 0; k < 4; k++) {
      const team: Team = k < 3 ? 0 : 1, watch = k === 0 || k === 3;
      const conn = { send: (m: ServerMsg) => {
        if (!watch) return;
        const wire = JSON.parse(JSON.stringify(m)) as ServerMsg; // as it would cross the network
        if (wire.t === 'tick') got[team]!.push(fromWire(wire.snap));
      } };
      const seat = room.join(conn)!;
      expect(seat.team).toBe(team);
      room.sim.setBot(seat.player, 'normal');
    }
    const views = [room.sim.view(0), room.sim.view(1)];
    let samples = 0;
    for (let i = 0; i < 3 * 60 * TICK_RATE; i++) {
      room.tick();
      if (i % (10 * TICK_RATE) !== 0) continue;
      for (const team of [0, 1]) {
        const sent = got[team]!.at(-1)!, truth = views[team]!.snapshot();
        expect(sent.tick).toBe(room.sim.state.tick);
        // Units, players, projectiles and the fog (unpacked again), down to the last bit of every number (JSON can't tell -0 from 0).
        expect(norm(sent)).toEqual(norm(truth));
        samples++;
      }
    }
    expect(samples).toBe(2 * 18);
    // Every tick, in order, for both.
    for (const team of [0, 1]) got[team]!.forEach((s, k) => k && expect(s.tick).toBe(got[team]![k - 1]!.tick + 1));
  }, 120_000);
});

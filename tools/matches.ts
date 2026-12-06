// Run whole bot matches on the Commander map and report how they went: who
// won, how long it took, levels over time, towers left, and any error. For
// tuning (docs/spawn/ADAPTATION.md, S7). Each line of output is one match, as
// JSON. Lineups are "commander,fighter,fighter" per side.
//
//   npx tsx tools/matches.ts --seeds 1-6 --a bastion,warden,ranger --b skirmisher,vanguard,stormcaller [--bot normal] [--max 30]

import { parseArgs } from 'node:util';
import { isBotLevel } from '../shared/data/bots';
import { COMMANDERS, FIGHTERS } from '../shared/data/roster';
import { twoLaneMap } from '../shared/map/twolane';
import { rngCreate, rngInt } from '../shared/rng';
import { TICK_RATE, type Team } from '../shared/protocol';
import { createSim } from '../sim';

const { values } = parseArgs({
  options: {
    seeds: { type: 'string', default: '1-6' },
    a: { type: 'string' },
    b: { type: 'string' },
    bot: { type: 'string', default: 'normal' },
    max: { type: 'string', default: '30' },
  },
});

const [lo, hi = lo] = values.seeds.split('-').map(Number) as [number, number?];
const bot = isBotLevel(values.bot) ? values.bot : 'normal';
/** A side's three: given, or a random Commander and two different Fighters, from the seed. */
function side(arg: string | undefined, seed: number, team: Team): string[] {
  if (arg) return arg.split(',');
  const rng = rngCreate(seed * 977 + team * 131 + 5);
  const c = COMMANDERS[rngInt(rng, 0, COMMANDERS.length - 1)]!;
  const pool = [...FIGHTERS], f1 = pool.splice(rngInt(rng, 0, pool.length - 1), 1)[0]!;
  return [c, f1, pool[rngInt(rng, 0, pool.length - 1)]!];
}

for (let seed = lo!; seed <= hi!; seed++) {
  const lineup = [side(values.a, seed, 0), side(values.b, seed, 1)];
  const out: Record<string, unknown> = { seed, a: lineup[0], b: lineup[1] };
  const t0 = performance.now();
  try {
    const sim = createSim({ seed, map: twoLaneMap(seed), players: lineup.flatMap((l, team) => l.map((hero, k) => ({ id: team * 3 + k, team: team as Team, hero, bot }))) });
    const levelsAt: Record<string, number[]> = {};
    const end = Number(values.max) * 60 * TICK_RATE;
    while (sim.state.winner === null && sim.state.tick < end) {
      sim.advance();
      const t = sim.state.tick;
      if (t % (5 * 60 * TICK_RATE) === 0) levelsAt[`${t / 60 / TICK_RATE}m`] = sim.state.players.map((p) => p.level);
    }
    const s = sim.state;
    Object.assign(out, {
      winner: s.winner,
      minutes: Math.round((s.tick / TICK_RATE / 60) * 10) / 10,
      towers: [0, 1].map((tm) => s.units.filter((u) => !u.dead && u.kind === 'tower' && u.team === tm).length),
      levels: s.players.map((p) => p.level),
      levelsAt,
      kills: s.players.map((p) => p.kills),
      deaths: s.players.map((p) => p.deaths),
    });
  } catch (e) {
    out['error'] = String((e as Error).stack ?? e);
  }
  out['seconds'] = Math.round((performance.now() - t0) / 100) / 10;
  console.log(JSON.stringify(out));
}

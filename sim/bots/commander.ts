// A bot Commander. It keeps to its base (spawning only works there), fights
// whatever comes into reach, and spends the war chest on waves for the lane
// that needs them most: where the enemy has the most mobs and it has the
// fewest. Easy bots leave auto-spawn alternating, normal bots steer it, hard
// bots bank for manual waves. A Skirmisher calls its beacon whenever it can.

import { RULES } from '../../shared/data/rules';
import type { Command, PlayerState } from '../../shared/protocol';
import { beaconRank, laneReady } from '../commander';
import type { BotState } from '../state';
import { spell } from './spells';
import { dist, type View } from './view';
import { findLive } from '../units';
import type { Ctx } from '../world';

const C = RULES.commander;

/** The lane its side needs waves in most: enemy mobs there, minus its own. */
function neediestLane(ctx: Ctx, p: PlayerState): number {
  const lanes = ctx.state.map.lanes.length, need = new Array<number>(lanes).fill(0);
  for (const u of ctx.state.units) {
    if (u.dead || u.owner !== null || (u.kind !== 'footman' && u.kind !== 'cannon')) continue;
    const o = u.orders.find((x) => x.t === 'lane');
    if (o?.t !== 'lane') continue;
    need[o.lane] = (need[o.lane] ?? 0) + (u.team === p.team ? -1 : 1);
  }
  let best = 0;
  for (let l = 1; l < lanes; l++) if (need[l]! > need[best]!) best = l;
  return best;
}

export function decideCommander(ctx: Ctx, b: BotState, p: PlayerState, v: View | null): Command[] {
  const out: Command[] = [];
  // Spells from the base: heal its own, then hit any enemy hero in reach, then a pack of mobs.
  if (v) {
    const foe = v.foeHeroes.find((f) => dist(f, v.me) <= 8.5);
    const cast = spell(v, 'support') ?? (foe ? spell(v, 'fight', foe) : null) ?? spell(v, 'push');
    if (cast) return [cast];
  }
  const c = p.command!;
  const me = p.hero === null ? undefined : findLive(ctx.state, p.hero);
  // Its body: home, and holding there (which still hits anything in reach).
  if (me) {
    const home = ctx.state.map.spawns[p.team]!, d = Math.hypot(me.x - home.x, me.z - home.z);
    if (d > C.baseRadius * 0.5) {
      if (me.orders[0]?.t !== 'move') out.push({ t: 'move', unit: me.id, x: home.x, z: home.z });
    } else if (me.orders[0]?.t !== 'hold' && me.orders[0]?.t !== 'attack') {
      out.push({ t: 'hold', unit: me.id });
    }
  }
  // Waves.
  const lane = neediestLane(ctx, p);
  if (b.level === 'easy') {
    if (!c.auto || c.lane !== -1) out.push({ t: 'autoSpawn', on: true, lane: -1 });
  } else if (b.level === 'normal') {
    if (!c.auto || c.lane !== lane) out.push({ t: 'autoSpawn', on: true, lane });
  } else {
    if (c.auto) out.push({ t: 'autoSpawn', on: false, lane: -1 });
    if (p.gold >= C.manualCost && laneReady(ctx.state, p, lane)) out.push({ t: 'wave', lane });
  }
  // The beacon, whenever it is ready (and leaves the chest enough for the next wave on normal).
  if (beaconRank(p.level) > 0 && ctx.state.tick >= c.beaconAt && p.gold >= C.beacon.cost) out.push({ t: 'beacon' });
  return out;
}

// People coming and going mid-match (docs/spawn/ADAPTATION.md 4.5). The server
// marks a player away when its connection drops, and can hand a seat to a bot
// and back. These change the match only between ticks, from outside it.

import type { BotLevel } from '../../shared/data/bots';
import type { PlayerId } from '../../shared/protocol';
import { addBuff } from '../buffs';
import { newBot } from '../bots/index';
import { findLive, type State } from '../state';
import type { Ctx } from '../world';

/** Mark a player away (its connection dropped) or back. */
export function setAway(state: State, player: PlayerId, away: boolean): void {
  const p = state.players.find((q) => q.id === player);
  if (!p) return;
  if (away) p.away = true;
  else {
    delete p.away;
    const h = p.hero === null ? undefined : findLive(state, p.hero);
    // Back in control: the hero stops where it is, and is no longer protected.
    if (h) {
      const i = h.buffs.findIndex((b) => b.key === 'idle');
      if (i >= 0) h.buffs.splice(i, 1);
      h.orders = [];
    }
  }
}

/** Let a bot play a player (at `level`), or take the bot off (null). */
export function setBot(state: State, player: PlayerId, level: BotLevel | null): void {
  const p = state.players.find((q) => q.id === player);
  if (!p) return;
  state.bots = state.bots.filter((b) => b.player !== player);
  p.bot = level;
  if (level) {
    // Its lane: the one its team's other bots play least.
    const lanes = Math.max(1, state.map.lanes.length), count = new Array<number>(lanes).fill(0);
    for (const b of state.bots) if (state.players.find((q) => q.id === b.player)?.team === p.team) count[b.lane % lanes]!++;
    const lane = count.indexOf(Math.min(...count));
    const b = newBot(state.seed + state.tick, player, level, lane);
    b.next = state.tick + 1;
    state.bots.push(b);
    state.bots.sort((a, c) => a.player - c.player);
  }
}

/** Every tick: away players' heroes walk home and hold there, protected (the `idle` buff). */
export function awayHeroes(ctx: Ctx): void {
  const { state } = ctx;
  for (const p of state.players) {
    if (!p.away || p.hero === null) continue;
    const h = findLive(state, p.hero), home = state.map.spawns[p.team];
    if (!h || !home) continue;
    addBuff(ctx, h, { key: 'idle', src: h, duration: 1 });
    const far = Math.hypot(h.x - home.x, h.z - home.z) > 1.5;
    const o = h.orders[0];
    if (far && (o?.t !== 'move' || o.x !== home.x || o.z !== home.z)) h.orders = [{ t: 'move', x: home.x, z: home.z }];
    else if (!far && o?.t !== 'hold') h.orders = [{ t: 'hold' }];
  }
}

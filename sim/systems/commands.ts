// Turning player commands into unit orders. This is the backend's front door:
// once multiplayer arrives, everything here is untrusted input.

import { clamp } from '../../shared/math';
import type { CommandEnvelope } from '../../shared/protocol';
import { ATK_NONE, type Order } from '../state';
import { abilityDef, targetsUnit } from '../../shared/data/abilities';
import { canLevel, castProblem, heroPlayer } from '../abilities';
import { findLive } from '../units';
import { buy, sell, useItem } from '../items';
import { buyback } from '../waves';
import { removeBuff } from '../buffs';
import { beacon, manualWave, setAuto } from '../commander';
import { seen } from '../vision';
import type { Ctx } from '../world';
import { clearPath } from './movement';

export function applyCommand(ctx: Ctx, env: CommandEnvelope): void {
  const { state, events } = ctx;
  const { cmd, player } = env;
  const reject = (reason: string): void => {
    events.push({ t: 'rejected', player, reason });
  };

  // The shop deals with players, not units: a dead hero's player can shop too.
  if (cmd.t === 'buy' || cmd.t === 'sell') {
    const p = state.players.find((q) => q.id === player);
    if (!p) return reject(`no player ${player}`);
    const why = cmd.t === 'buy' ? buy(ctx, p, cmd.item) : sell(ctx, p, cmd.slot);
    if (why) reject(why);
    return;
  }

  if (cmd.t === 'buyback') {
    const p = state.players.find((q) => q.id === player);
    if (!p) return reject(`no player ${player}`);
    const why = buyback(ctx, p);
    if (why) reject(why);
    return;
  }

  // The Commander's orders are the player's too: its waves come from the war chest.
  if (cmd.t === 'autoSpawn' || cmd.t === 'wave' || cmd.t === 'beacon') {
    const p = state.players.find((q) => q.id === player);
    if (!p) return reject(`no player ${player}`);
    const why = cmd.t === 'autoSpawn' ? setAuto(state, p, cmd.on, cmd.lane) : cmd.t === 'wave' ? manualWave(ctx, p, cmd.lane) : beacon(ctx, p);
    if (why) reject(why);
    return;
  }

  const u = findLive(state, cmd.unit);
  if (!u) return reject(`no unit ${cmd.unit}`);
  if (u.owner !== player) return reject(`unit ${u.id} is not yours`);
  // Bulwark Stance holds only until the next order (using an item or learning doesn't count).
  if (cmd.t !== 'use' && cmd.t !== 'levelUp' && u.buffs.some((b) => b.key === 'stance')) removeBuff(ctx, u, 'stance');

  const hw = state.map.w / 2, hh = state.map.h / 2;
  const point = (x: number, z: number): { x: number; z: number } | null =>
    Number.isFinite(x) && Number.isFinite(z) ? { x: clamp(x, -hw, hw), z: clamp(z, -hh, hh) } : null;

  let order: Order | null = null;
  let queue = false;
  switch (cmd.t) {
    case 'move':
    case 'attackMove': {
      const p = point(cmd.x, cmd.z);
      if (!p) return reject('bad position');
      order = { t: cmd.t, x: p.x, z: p.z };
      queue = !!cmd.queue;
      break;
    }
    case 'attack': {
      const t = findLive(state, cmd.target);
      if (!t) return reject(`no target ${cmd.target}`);
      if (t.team === u.team) return reject('cannot attack an ally');
      if (ctx.invulnerable.has(t.id)) return reject('target is invulnerable');
      if (!seen(ctx, u.team, t)) return reject('target is not visible');
      order = { t: 'attack', target: t.id, auto: false };
      queue = !!cmd.queue;
      break;
    }
    case 'hold':
      order = { t: 'hold' };
      break;
    case 'stop':
      break;
    case 'use': {
      const p = heroPlayer(ctx, u);
      if (!p) return reject('only heroes carry items');
      const why = useItem(ctx, p, u, cmd.slot);
      if (why) reject(why);
      return;
    }
    case 'levelUp': {
      const p = heroPlayer(ctx, u);
      if (!p) return reject('only heroes have abilities');
      const why = canLevel(p, cmd.slot);
      if (why) return reject(why);
      p.abilities[cmd.slot]!.level++;
      p.points--;
      return;
    }
    case 'cast': {
      const why = castProblem(ctx, u, cmd.slot, cmd.target ?? 0);
      if (why) return reject(why);
      const def = abilityDef(heroPlayer(ctx, u)!.abilities[cmd.slot]!.key);
      let x = u.x, z = u.z;
      if (def.targeting === 'point') {
        const p = point(cmd.x ?? NaN, cmd.z ?? NaN);
        if (!p) return reject('bad position');
        x = p.x;
        z = p.z;
      }
      order = { t: 'cast', slot: cmd.slot, target: targetsUnit(def) ? cmd.target! : 0, x, z };
      queue = !!cmd.queue;
      break;
    }
  }

  if (queue && u.orders.length > 0) {
    if (order) u.orders.push(order);
    return;
  }
  // A spell cast mid-fight doesn't end the fight: afterwards the unit goes
  // back to the attack, attack-move or hold it was carrying out.
  const resume = order?.t === 'cast' ? u.orders.filter((o) => o.t === 'attack' || o.t === 'attackMove' || o.t === 'hold') : [];
  u.orders = order ? [order, ...resume] : [];
  clearPath(u);
  // A fresh order for the same target keeps the swing going; anything else is
  // handled by the unit update, which cancels a swing it is not continuing.
  if (!order && u.atkPhase !== ATK_NONE) u.atkPhase = ATK_NONE;
}

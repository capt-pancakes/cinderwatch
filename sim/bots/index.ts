// Bot players. Every few ticks each bot looks at the match and decides what
// its hero should do, as commands. Those commands go through applyCommand like
// anyone else's, so a bot can do nothing a person couldn't.
//
// The priorities, highest first:
//   1. go home to heal when low (and stay until healed)
//   2. fight an enemy hero when the fight looks winnable
//      (or help a teammate fighting the boss)
//   3. get out of an enemy tower's reach when nothing else is taking its shots
//      (or finish the tower, if it's nearly down and nothing can stop us)
//   4. step back from creeps that would wear it down
//   5. last-hit enemy creeps, or get into range of one about to die
//   6. hit an enemy tower that its creeps are tanking, or the core
//   7. clear a pack of creeps with a spell when mana allows
//   8. hit creeps attacking its tower, or any creeps when no enemy hero is near
//   9. trade a blow with the enemy hero when it's safe
//  10. otherwise stand behind its own creep wave (or by its own tower)
//
// Difficulty (shared/data/bots.ts) changes how often it decides, how well it
// times last hits, when it retreats, and how keen it is to fight and cast.
//
// The pieces: view.ts (what a bot sees), shop.ts (items, buyback, potions),
// fight.ts (sizing up fights), spells.ts (when to cast each ability, by hero),
// lane.ts (farming, pushing, positioning), boss.ts (helping with the boss),
// commander.ts (a Commander's own game: base, waves, beacon).

import { BOT_LEVELS, type BotLevel, type BotTuning } from '../../shared/data/bots';
import type { Command, CommandEnvelope, PlayerId, PlayerState } from '../../shared/protocol';
import { TICK_RATE } from '../../shared/protocol';
import { rngCreate, rngInt } from '../../shared/rng';
import { canLevel } from '../abilities';
import type { BotState, Unit } from '../state';
import { isDisabled, maxHp } from '../stats';
import { findLive } from '../units';
import type { Ctx } from '../world';
import { bossFight } from './boss';
import { decideCommander } from './commander';
import { attackDps, fightTarget, harassTarget, kite } from './fight';
import { besides, canFinish, clearTarget, lastHit, laneMove, position, progress, pushTarget, stepBack } from './lane';
import { drink, rebuy, shop } from './shop';
import { spell } from './spells';
import { look, targetOf, threateningTower } from './view';

/** A bot for `player`, playing `lane` (mid, by default: the middle lane of however many the map has). */
export function newBot(seed: number, player: PlayerId, level: BotLevel, lane: number): BotState {
  return { player, level, rng: rngCreate((seed * 31 + player * 7919 + 17) >>> 0), next: 1 + player, lane, retreating: false, built: 0 };
}

/** The commands every bot whose turn it is to think gives this tick. */
export function botCommands(ctx: Ctx): CommandEnvelope[] {
  const out: CommandEnvelope[] = [];
  for (const b of ctx.state.bots) {
    if (ctx.state.tick < b.next) continue;
    const t = BOT_LEVELS[b.level];
    b.next = ctx.state.tick + Math.max(1, Math.round(t.think * TICK_RATE)) + rngInt(b.rng, 0, 2);
    const p = ctx.state.players.find((pl) => pl.id === b.player);
    if (!p) continue;
    for (const cmd of decide(ctx, b, p, t)) out.push({ player: p.id, cmd });
  }
  return out;
}

// ------------------------------------------------------------------ decisions

function decide(ctx: Ctx, b: BotState, p: PlayerState, t: BotTuning): Command[] {
  // A Commander plays its own game: base, waves, beacon (commander.ts). Its gold is the war
  // chest, so a bot one doesn't shop: every coin goes to waves.
  if (p.command) {
    const me = p.hero === null ? undefined : findLive(ctx.state, p.hero);
    const v = me && !isDisabled(me) && me.castT <= 0 && me.orders[0]?.t !== 'cast' ? look(ctx, b, t, p, me) : null;
    return [...learn(p), ...rebuy(ctx, p), ...decideCommander(ctx, b, p, v)];
  }
  const out: Command[] = [...learn(p), ...shop(ctx, b, p), ...rebuy(ctx, p)];
  const me = p.hero === null ? undefined : findLive(ctx.state, p.hero);
  if (!me || isDisabled(me)) return out;
  out.push(...drink(p, me));
  // Don't interrupt a cast already under way.
  if (me.castT > 0 || me.orders[0]?.t === 'cast') return out;

  const v = look(ctx, b, t, p, me);
  const act = (cmd: Command | null): Command[] => {
    if (cmd && !redundant(me, cmd)) out.push(cmd);
    return out;
  };
  const hpf = me.hp / maxHp(me);

  // 1. Low on health: go home, and stay until healed.
  if (hpf < t.retreatHp) b.retreating = true;
  if (b.retreating && hpf >= t.returnHp) b.retreating = false;
  if (b.retreating) {
    const save = spell(v, 'escape');
    if (save) return act(save);
    const home = ctx.state.map.spawns[me.team]!;
    return act(Math.hypot(me.x - home.x, me.z - home.z) > 2 ? { t: 'move', unit: me.id, x: home.x, z: home.z } : null);
  }

  // 1b. A teammate (or itself) in trouble: heal or protect it.
  const aid = spell(v, 'support');
  if (aid) return act(aid);

  // 2. A fight worth taking.
  const foe = fightTarget(v);
  if (foe) return act(spell(v, 'fight', foe) ?? kite(v, foe) ?? { t: 'attack', unit: me.id, target: foe.id });

  // 2b. A teammate is fighting the boss: go and help.
  const boss = bossFight(v);
  if (boss) return act(spell(v, 'fight', boss) ?? { t: 'attack', unit: me.id, target: boss.id });

  // 3. Out of reach of a tower that would shoot us, unless we can bring it down first.
  const tower = threateningTower(v);
  if (tower) {
    if (canFinish(v, tower)) return act({ t: 'attack', unit: me.id, target: tower.id });
    return act(stepBack(v, tower));
  }

  // 4. Creeps beating on us that would wear us down: give a little ground.
  const hitters = v.foeCreeps.filter((c) => targetOf(c) === me.id);
  if (hitters.length) {
    let dps = 0;
    for (const c of hitters) dps += attackDps(c, me);
    if (me.hp / dps < 15) return act(laneMove(v, progress(v, me.x, me.z) - 1.5));
  }

  // 5. Last hits.
  const lh = lastHit(v);
  if (lh?.strike) return act({ t: 'attack', unit: me.id, target: lh.c.id });
  if (lh) return act(besides(v, lh.c));

  // 6. Structures our creeps are tanking.
  const s = pushTarget(v);
  if (s) return act(spell(v, 'push', s) ?? { t: 'attack', unit: me.id, target: s.id });

  // 7. A pack worth a spell.
  const farm = spell(v, 'farm');
  if (farm) return act(farm);

  // 8. Creeps at our tower, or a lane with no enemy hero to contest it: clear the wave.
  const c = clearTarget(v);
  if (c) return act({ t: 'attack', unit: me.id, target: c.id });

  // 9. A free hit on the enemy hero.
  const h = harassTarget(v);
  if (h) return act({ t: 'attack', unit: me.id, target: h.id });

  // 10. Hold a position behind our wave.
  return act(position(v));
}

/** Spend skill points: the ultimate whenever possible, otherwise the lowest-levelled basic ability. */
function learn(p: PlayerState): Command[] {
  if (p.hero === null || p.points <= 0) return [];
  const sim: PlayerState = { ...p, abilities: p.abilities.map((a) => ({ ...a })) };
  const out: Command[] = [];
  while (sim.points > 0) {
    const order = [3, 0, 1, 2].filter((i) => canLevel(sim, i) === null);
    if (!order.length) break;
    const ult = order.includes(3) ? 3 : undefined;
    const slot = ult ?? order.reduce((a, c) => (sim.abilities[c]!.level < sim.abilities[a]!.level ? c : a));
    sim.abilities[slot]!.level++;
    sim.points--;
    out.push({ t: 'levelUp', unit: p.hero, slot });
  }
  return out;
}

/** True when the hero is already doing exactly this. */
function redundant(me: Unit, cmd: Command): boolean {
  const o = me.orders[0];
  if (!o) return false;
  if (cmd.t === 'attack') return o.t === 'attack' && o.target === cmd.target;
  if (cmd.t === 'move') return o.t === 'move' && Math.hypot(o.x - cmd.x, o.z - cmd.z) < 1;
  return false;
}

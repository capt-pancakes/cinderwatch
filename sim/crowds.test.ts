// Crowds: units getting where they mean to go when others are in the way.
// A hero walks through its own creeps (they don't push each other), and melee
// attackers spread round a target instead of queueing behind each other.
// Measured against how it was before (the numbers in the comments).

import { expect, it } from 'vitest';
import type { MapSpec } from '../shared/map/spec';
import { TICK_RATE } from '../shared/protocol';
import { createSim, type Sim } from './index';
import type { State, Unit } from './state';
import { edgeDist } from './units';
import { unitDef } from '../shared/data/units';

const field: MapSpec = { name: 'field', seed: 0, w: 80, h: 80, cell: 0.5, obstacles: [], blockers: [], lanes: [], structures: [], spawns: [{ x: -35, z: 0 }, { x: 35, z: 0 }] };
// A corridor 3 wide (blockers either side), like a lane through the forest.
const corridor: MapSpec = { ...field, blockers: Array.from({ length: 40 }, (_, i) => [{ x: -20 + i, z: 2.2, r: 0.7 }, { x: -20 + i, z: -2.2, r: 0.7 }]).flat() };
const S = (s: Sim) => s.state as State;
const secondsUntil = (sim: Sim, cond: () => boolean, max = 20) => { for (let i = 0; i < max * TICK_RATE; i++) { if (cond()) return i / TICK_RATE; sim.step(); } return Infinity; };

function report(): Record<string, number> {
  const out: Record<string, number> = {};
  // 1. A hero walks straight through its own wave coming the other way, in a corridor.
  {
    const units = [{ kind: 'warden', team: 0 as const, x: -12, z: 0, owner: 0 }, ...Array.from({ length: 8 }, (_, k) => ({ kind: 'footman', team: 0 as const, x: -4 + (k % 4) * 0.7, z: (k < 4 ? -0.5 : 0.5), orders: [{ t: 'move' as const, x: -18, z: 0 }] }))];
    const sim = createSim({ seed: 1, map: corridor, players: [{ id: 0, team: 0 }], units });
    const h = S(sim).units.find((u) => u.kind === 'warden')!;
    sim.step([{ player: 0, cmd: { t: 'move', unit: h.id, x: 8, z: 0 } }]);
    out['ownWave'] = secondsUntil(sim, () => h.x > 7.5);
  }
  // 2. Eight melee footmen attack a holding enemy hero: how long until all are swinging (in range)?
  {
    const units = [{ kind: 'warden', team: 1 as const, x: 0, z: 0, owner: 0, orders: [{ t: 'hold' as const }] }, ...Array.from({ length: 8 }, (_, k) => ({ kind: 'footman', team: 0 as const, x: -6 - (k % 2) * 0.7, z: (k - 3.5) * 0.4, orders: [{ t: 'attack' as const, target: 1, auto: false }] }))];
    const sim = createSim({ seed: 1, map: field, players: [{ id: 0, team: 1 }], units });
    const t = S(sim).units[0]!, fm = S(sim).units.filter((u) => u.kind === 'footman');
    t.hp = 1e6;
    const inRange = () => fm.filter((u) => edgeDist(u, t) <= unitDef('footman').attack!.range).length;
    const time = secondsUntil(sim, () => inRange() === fm.length, 15);
    out['surround'] = time;
  }
  // 3. A hero walks through a fight: two waves brawling in the corridor, hero must cross.
  {
    const units = [{ kind: 'warden', team: 0 as const, x: -12, z: 0, owner: 0 },
      ...Array.from({ length: 6 }, (_, k) => ({ kind: 'footman', team: 0 as const, x: -3 - (k % 3) * 0.7, z: (k < 3 ? -0.6 : 0.6), orders: [{ t: 'attackMove' as const, x: 10, z: 0 }] })),
      ...Array.from({ length: 6 }, (_, k) => ({ kind: 'footman', team: 1 as const, x: 3 + (k % 3) * 0.7, z: (k < 3 ? -0.6 : 0.6), orders: [{ t: 'attackMove' as const, x: -10, z: 0 }] }))];
    const sim = createSim({ seed: 1, map: corridor, players: [{ id: 0, team: 0 }], units });
    for (const u of S(sim).units) if (u.kind === 'footman') u.hp = 1e5;
    for (let i = 0; i < 2 * TICK_RATE; i++) sim.step();
    const h = S(sim).units.find((u) => u.kind === 'warden')!;
    sim.step([{ player: 0, cmd: { t: 'move', unit: h.id, x: -12, z: 1 } }]);
    sim.step([{ player: 0, cmd: { t: 'move', unit: h.id, x: 12, z: 0 } }]);
    out['brawl'] = secondsUntil(sim, () => h.x > 11.5, 30);
  }
  // 4. Two waves of 5 meet in the open: after 4 s, how many creeps are swinging vs walking?
  {
    const units = [
      ...Array.from({ length: 5 }, (_, k) => ({ kind: 'footman', team: 0 as const, x: -6 - k * 0.9, z: 0, orders: [{ t: 'attackMove' as const, x: 20, z: 0 }] })),
      ...Array.from({ length: 5 }, (_, k) => ({ kind: 'footman', team: 1 as const, x: 6 + k * 0.9, z: 0, orders: [{ t: 'attackMove' as const, x: -20, z: 0 }] }))];
    const sim = createSim({ seed: 1, map: field, players: [], units });
    for (const u of S(sim).units) u.hp = 1e5;
    const fighting: number[] = [];
    for (let i = 0; i < 6 * TICK_RATE; i++) { sim.step(); if (i % 30 === 29) fighting.push(S(sim).units.filter((u: Unit) => u.atkPhase !== 0 || u.cd > 0).length); }
    out['fighting'] = Math.max(...fighting);
  }
  return out;
}
it('heroes walk through their own creeps, melee crowds surround their target, waves engage', () => {
  const r = report();
  expect(r['ownWave']).toBeLessThan(20 / unitDef('warden').speed + 0.2); // as fast as an empty corridor
  expect(r['surround']).toBeLessThan(5); // (before: 6.2 s for all eight to be in reach)
  expect(r['brawl']).toBeLessThan(8.5); // (before: 8.9 s)
  expect(r['fighting']).toBeGreaterThanOrEqual(8); // of 10 (before: 6)
}, 120000);

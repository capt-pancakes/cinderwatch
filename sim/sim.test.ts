import { describe, expect, it } from 'vitest';
import { unitDef } from '../shared/data/units';
import { arenaMap } from '../shared/map/spec';
import { createSim, restoreSim, type SimConfig } from './index';
import { runScript, runSim, type ScriptedCommand } from './harness';

const map = arenaMap();

/** A busy little battle: two mixed squads, a hero, and orders flying. */
const battle: SimConfig = {
  seed: 11,
  map,
  units: [
    { kind: 'warden', team: 0, x: -14, z: 0, owner: 0 },
    // Two squads in the open ground south of the wall, close enough to pick a fight.
    ...[0, 1, 2, 3].map((i) => ({ kind: 'footman', team: 0 as const, x: -2, z: 14 + i * 1.2 })),
    ...[0, 1].map((i) => ({ kind: 'archer', team: 0 as const, x: -4, z: 15 + i * 1.5 })),
    ...[0, 1, 2, 3].map((i) => ({ kind: 'footman', team: 1 as const, x: 2, z: 14 + i * 1.2 })),
    ...[0, 1, 2].map((i) => ({ kind: 'archer', team: 1 as const, x: 4, z: 14.5 + i * 1.5 })),
  ],
};
const battleScript: ScriptedCommand[] = [
  { tick: 0, cmd: { t: 'attackMove', unit: 1, x: 10, z: 16 } },
  { tick: 90, cmd: { t: 'move', unit: 1, x: 0, z: -16 } },
  { tick: 150, cmd: { t: 'attackMove', unit: 1, x: 3, z: 16 } }, // ...then joins the fight
];

describe('sim basics', () => {
  it('advances one tick per step', () => {
    const sim = createSim({ seed: 1, map });
    for (let i = 0; i < 30; i++) sim.step();
    expect(sim.state.tick).toBe(30);
  });

  it('snapshots are copies, so the frontend cannot change backend state', () => {
    const sim = createSim({ seed: 1, map, units: [{ kind: 'footman', team: 0, x: 0, z: -15 }] });
    const snap = sim.step().snap;
    snap.units[0]!.hp = 1;
    snap.players[0]!.gold = 9999;
    expect(sim.state.units[0]!.hp).toBe(unitDef('footman').hp);
    expect(sim.state.players[0]!.gold).toBe(0);
  });

  it('makes an owned hero the player’s hero', () => {
    const sim = createSim(battle);
    expect(sim.state.players[0]!.hero).toBe(1);
  });
});

describe('determinism', () => {
  it('gives the same hash and events for the same seed and commands', () => {
    const a = runSim(battle, battleScript, 600);
    const b = runSim(battle, battleScript, 600);
    expect(a.hash).toBe(b.hash);
    expect(a.events).toEqual(b.events);
    expect(a.events.filter((e) => e.t === 'death').length).toBeGreaterThan(3); // the battle really happened
  });

  it('continues identically after a JSON round trip mid-battle', () => {
    const straight = runSim(battle, battleScript, 600);
    const half = runSim(battle, battleScript, 200);
    const resumed = runScript(restoreSim(half.sim.serialize()), battleScript, 400);
    expect(resumed.hash).toBe(straight.hash);
    expect([...half.events, ...resumed.events]).toEqual(straight.events);
  });
});

describe('golden replay', () => {
  // Pins the exact outcome of the battle. If a change alters gameplay on
  // purpose (balance, movement, combat rules), this fails: check the new
  // behaviour is what you meant, then update the hash with the value printed.
  // If you didn't mean to change gameplay, something has gone wrong.
  it('the battle plays out exactly as recorded', () => {
    const r = runSim(battle, battleScript, 900);
    expect(r.events.some((e) => e.t === 'hit' && e.src === 1)).toBe(true); // the hero really fights
    expect(r.hash).toBe('f1a5fbf4');
  });
});

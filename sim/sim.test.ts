import { describe, expect, it } from 'vitest';
import { createSim, restoreSim } from './index';

describe('sim skeleton', () => {
  it('advances one tick per step', () => {
    const sim = createSim({ seed: 1 });
    for (let i = 0; i < 30; i++) sim.step();
    expect(sim.state.tick).toBe(30);
  });

  it('gives the same hash for the same seed and commands', () => {
    const run = () => {
      const sim = createSim({ seed: 9 });
      for (let i = 0; i < 100; i++) sim.step();
      return sim.hash();
    };
    expect(run()).toBe(run());
  });

  it('continues identically after serialize and restore', () => {
    const a = createSim({ seed: 5 });
    for (let i = 0; i < 50; i++) a.step();
    const b = restoreSim(a.serialize());
    for (let i = 0; i < 50; i++) {
      a.step();
      b.step();
    }
    expect(b.hash()).toBe(a.hash());
  });

  it('rejects commands for units that do not exist', () => {
    const sim = createSim({ seed: 1 });
    const { events } = sim.step([{ player: 0, cmd: { t: 'stop', unit: 99 } }]);
    expect(events).toEqual([{ t: 'rejected', player: 0, reason: 'no unit 99' }]);
  });

  it('snapshots are copies, so the frontend cannot change backend state', () => {
    const sim = createSim({ seed: 1 });
    const snap = sim.step().snap;
    snap.players[0]!.gold = 9999;
    expect(sim.state.players[0]!.gold).toBe(0);
  });
});

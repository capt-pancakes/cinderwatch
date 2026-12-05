import { describe, expect, it } from 'vitest';
import type { MapSpec } from '../shared/map/spec';
import { TICK_RATE } from '../shared/protocol';
import { canSee, newVision, reveal, sightOf } from '../shared/vision';
import { createSim, type SimConfig } from './index';
import type { State } from './state';

/** A bare field with a tower for each side at the far ends. */
const field: MapSpec = {
  name: 'field', seed: 0, w: 80, h: 80, cell: 0.5, obstacles: [], blockers: [], lanes: [],
  structures: [{ kind: 'tower', team: 1, x: 35, z: 35, tier: 1 }],
  spawns: [{ x: -30, z: 0 }, { x: 30, z: 0 }],
};
const scene = (foeX: number, viewer: 0 | null = 0): SimConfig => ({
  seed: 1, map: field, ...(viewer === null ? {} : { viewer }),
  players: [{ id: 0, team: 0, hero: 'warden' }],
  units: [{ kind: 'footman', team: 1, x: foeX, z: 0 }],
});
const footman = (sim: ReturnType<typeof createSim>) => sim.state.units.find((u) => u.kind === 'footman')!;

describe('vision', () => {
  it('reveals a disc of the unit\'s sight', () => {
    const g = newVision({ w: 40, h: 40 });
    reveal(g, 0, 0, 5);
    expect(canSee(g, 0, 0)).toBe(true);
    expect(canSee(g, 4.5, 0)).toBe(true);
    expect(canSee(g, 0, -4.5)).toBe(true);
    expect(canSee(g, 4, 4)).toBe(false);
    expect(canSee(g, 7, 0)).toBe(false);
    expect(sightOf('warden')).toBeGreaterThan(sightOf('footman'));
  });

  it('keeps enemies out of the viewer\'s snapshot until it can see them; structures are always known', () => {
    const far = createSim(scene(0));
    let snap = far.step().snap;
    expect(snap.fog).toBeDefined();
    expect(snap.units.some((u) => u.kind === 'footman')).toBe(false);
    expect(snap.units.some((u) => u.kind === 'tower')).toBe(true);
    // Without a viewer, everything.
    expect(createSim(scene(0, null)).step().snap.units.some((u) => u.kind === 'footman')).toBe(true);

    const near = createSim(scene(-30 + sightOf('warden') - 2));
    snap = near.step().snap;
    expect(snap.units.some((u) => u.kind === 'footman')).toBe(true);
  });

  it('refuses orders against what the player cannot see', () => {
    const sim = createSim(scene(0));
    const hero = sim.state.players[0]!.hero!;
    const { events } = sim.step([{ player: 0, cmd: { t: 'attack', unit: hero, target: footman(sim).id } }]);
    expect(events).toContainEqual({ t: 'rejected', player: 0, reason: 'target is not visible' });
  });

  it('a chased target that slips into the fog is followed to where it was last seen', () => {
    const sim = createSim(scene(-30 + 9));
    const st = sim.state as State;
    const hero = st.units.find((u) => u.id === sim.state.players[0]!.hero)!;
    const f = st.units.find((u) => u.kind === 'footman')!;
    sim.step([{ player: 0, cmd: { t: 'attack', unit: hero.id, target: f.id } }]);
    // Hold the hero still while the footman walks off into the dark.
    hero.buffs.push({ key: 'stun', src: f.id, owner: null, until: st.tick + 10 * TICK_RATE, value: 0, vx: 0, vz: 0, hit: [], level: 1 });
    f.orders = [{ t: 'move', x: 30, z: 0 }];
    let lastSeen = { x: f.x, z: f.z };
    for (let i = 0; i < 6 * TICK_RATE; i++) {
      const snap = sim.step().snap;
      const seenF = snap.units.find((u) => u.id === f.id);
      if (seenF) lastSeen = { x: seenF.x, z: seenF.z };
    }
    hero.buffs.length = 0;
    sim.step();
    expect(hero.orders[0]?.t).toBe('move');
    const o = hero.orders[0] as { x: number; z: number };
    expect(Math.hypot(o.x - lastSeen.x, o.z - lastSeen.z)).toBeLessThan(0.5);
  });

  it('tells the viewer nothing of fights it cannot see', () => {
    const sim = createSim({ ...scene(0), units: [{ kind: 'footman', team: 1, x: 10, z: 20 }, { kind: 'footman', team: 0, x: 11, z: 20 }] });
    const events = Array.from({ length: 3 * TICK_RATE }, () => sim.step().events).flat();
    // Our own footman is there, so we see the fight.
    expect(events.some((e) => e.t === 'hit')).toBe(true);

    // An enemy archer shooting a wolf far from anything of ours: not a word of it.
    const blind = createSim({ ...scene(0), units: [{ kind: 'wolf', team: 2, x: 10, z: 20 }, { kind: 'archer', team: 1, x: 14, z: 20 }] });
    const st = blind.state as State, wolf = st.units.find((u) => u.kind === 'wolf')!;
    st.units.find((u) => u.kind === 'archer')!.orders = [{ t: 'attack', target: wolf.id, auto: false }];
    const hidden = Array.from({ length: 3 * TICK_RATE }, () => blind.step().events).flat();
    expect(st.units.find((u) => u.kind === 'wolf')?.hp ?? 0).toBeLessThan(320);
    expect(hidden.some((e) => e.t === 'hit' || e.t === 'attack' || e.t === 'launch')).toBe(false);
  });
});

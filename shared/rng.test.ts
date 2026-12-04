import { describe, expect, it } from 'vitest';
import { makeRng, rngCreate, rngFloat, rngInt } from './rng';

describe('rng', () => {
  it('is deterministic for a seed', () => {
    const a = rngCreate(42), b = rngCreate(42);
    for (let i = 0; i < 100; i++) expect(rngFloat(a)).toBe(rngFloat(b));
  });

  it('matches the legacy generator', () => {
    // First values of legacy makeRng(1), so ported code keeps its behaviour.
    const r = makeRng(1);
    expect([r(), r(), r()].map((x) => x.toFixed(10))).toEqual(['0.6270739406', '0.0027357212', '0.5274470400']);
  });

  it('continues identically after a JSON round trip', () => {
    const a = rngCreate(7);
    for (let i = 0; i < 10; i++) rngFloat(a);
    const b = JSON.parse(JSON.stringify(a));
    for (let i = 0; i < 10; i++) expect(rngFloat(b)).toBe(rngFloat(a));
  });

  it('keeps floats in [0, 1) and ints in range', () => {
    const r = rngCreate(3);
    for (let i = 0; i < 10000; i++) {
      const f = rngFloat(r);
      expect(f >= 0 && f < 1).toBe(true);
      const n = rngInt(r, 2, 5);
      expect(n >= 2 && n <= 5 && Number.isInteger(n)).toBe(true);
    }
  });
});

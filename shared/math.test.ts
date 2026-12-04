import { describe, expect, it } from 'vitest';
import { angDiff, clamp, PI, swapRemove } from './math';

describe('math', () => {
  it('angDiff takes the short way round', () => {
    expect(angDiff(0, PI / 2)).toBeCloseTo(PI / 2);
    expect(angDiff(0.1, -0.1)).toBeCloseTo(-0.2);
    expect(angDiff(PI - 0.1, -PI + 0.1)).toBeCloseTo(0.2);
  });

  it('clamp', () => {
    expect(clamp(5, 0, 1)).toBe(1);
    expect(clamp(-5, 0, 1)).toBe(0);
    expect(clamp(0.5, 0, 1)).toBe(0.5);
  });

  it('swapRemove', () => {
    const a = [1, 2, 3, 4];
    swapRemove(a, 1);
    expect(a).toEqual([1, 4, 3]);
    swapRemove(a, 2);
    expect(a).toEqual([1, 4]);
  });
});

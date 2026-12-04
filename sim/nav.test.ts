import { describe, expect, it } from 'vitest';
import { buildNavGrid, isBlocked, lineOfSight } from '../shared/map/grid';
import { arenaMap } from '../shared/map/spec';
import { findPath } from './nav';

const g = buildNavGrid(arenaMap());

/** Every leg of the path, from the start, must be walkable in a straight line. */
function walkable(sx: number, sz: number, path: number[]): boolean {
  let x = sx, z = sz;
  for (let i = 0; i < path.length; i += 2) {
    if (!lineOfSight(g, x, z, path[i]!, path[i + 1]!)) return false;
    x = path[i]!;
    z = path[i + 1]!;
  }
  return true;
}

describe('nav', () => {
  it('goes straight when nothing is in the way', () => {
    expect(findPath(g, -10, -15, 10, -15)).toEqual([10, -15]);
  });

  it('routes around the central wall', () => {
    const p = findPath(g, -5, 0, 5, 0);
    expect(p.length).toBeGreaterThan(2);
    expect(walkable(-5, 0, p)).toBe(true);
    expect(p.slice(-2)).toEqual([5, 0]);
    // It must leave the wall's span (|z| <= 12) to get round it.
    expect(p.some((v, i) => i % 2 === 1 && Math.abs(v) > 12)).toBe(true);
  });

  it('stops at the nearest open point when the goal is inside a wall', () => {
    const p = findPath(g, -5, 0, 0, 0);
    const [x, z] = p.slice(-2) as [number, number];
    expect(isBlocked(g, x, z)).toBe(false);
    expect(Math.hypot(x, z)).toBeLessThan(2);
    expect(walkable(-5, 0, p)).toBe(true);
  });

  it('is deterministic', () => {
    expect(findPath(g, -15, 14, 15, -14)).toEqual(findPath(g, -15, 14, 15, -14));
  });
});

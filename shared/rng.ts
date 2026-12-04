// Seeded random numbers (mulberry32).
//
// The generator's whole state is one integer in a plain object, so the backend
// can keep it inside its state, serialize it and restore it mid-match. The
// backend must only ever use these functions, never Math.random.

export interface RngState {
  s: number;
}

export function rngCreate(seed: number): RngState {
  return { s: seed >>> 0 || 1 };
}

/** Uniform float in [0, 1). */
export function rngFloat(r: RngState): number {
  r.s = (r.s + 0x6d2b79f5) | 0;
  let t = Math.imul(r.s ^ (r.s >>> 15), 1 | r.s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Uniform float in [a, b). */
export const rngRange = (r: RngState, a: number, b: number): number => a + (b - a) * rngFloat(r);
/** Uniform integer in [a, b], both ends included. */
export const rngInt = (r: RngState, a: number, b: number): number => Math.floor(a + (b - a + 1) * rngFloat(r));
export const rngChance = (r: RngState, p: number): boolean => rngFloat(r) < p;
export function rngPick<T>(r: RngState, arr: readonly T[]): T {
  if (arr.length === 0) throw new Error('rngPick: empty array');
  return arr[Math.floor(rngFloat(r) * arr.length)] as T;
}

/**
 * Convenience closure for code that never needs to save its random state:
 * the frontend's cosmetic randomness (particle jitter, idle animation phase).
 */
export function makeRng(seed: number): () => number {
  const st = rngCreate(seed);
  return () => rngFloat(st);
}

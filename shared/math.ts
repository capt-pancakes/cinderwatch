// Small math helpers shared by the backend and the frontend. Ported from the original renderer's utilities (see THIRD_PARTY_NOTICES.md).

export const PI = Math.PI;
export const TAU = Math.PI * 2;
export const HPI = Math.PI / 2;

export const clamp = (x: number, a: number, b: number): number => (x < a ? a : x > b ? b : x);
export const sat = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smooth = (a: number, b: number, x: number): number => {
  const t = sat((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** Frame-rate independent exponential approach of `a` toward `b` at rate `l`. */
export const damp = (a: number, b: number, l: number, dt: number): number => b + (a - b) * Math.exp(-l * dt);

export const easeOut = (t: number): number => 1 - Math.pow(1 - sat(t), 3);
export const easeIn = (t: number): number => {
  t = sat(t);
  return t * t * t;
};
export const easeInOut = (t: number): number => {
  t = sat(t);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
};
export const easeOutBack = (t: number): number => {
  t = sat(t);
  const c1 = 1.70158, c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

/** Signed shortest angle from `a` to `b`, in (-PI, PI]. */
export function angDiff(a: number, b: number): number {
  let d = (b - a) % TAU;
  if (d > PI) d -= TAU;
  if (d < -PI) d += TAU;
  return d;
}
export function angDamp(a: number, b: number, l: number, dt: number): number {
  return a + angDiff(a, b) * (1 - Math.exp(-l * dt));
}

export function dist2(ax: number, az: number, bx: number, bz: number): number {
  const dx = ax - bx, dz = az - bz;
  return dx * dx + dz * dz;
}

/** Remove arr[i] in O(1) by moving the last element into its place. Order is not kept. */
export function swapRemove<T>(arr: T[], i: number): void {
  const last = arr.pop() as T;
  if (i < arr.length) arr[i] = last;
}

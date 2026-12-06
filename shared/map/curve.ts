// Polyline helpers, ported from the original renderer's layout code (see THIRD_PARTY_NOTICES.md). Points are [x, z] pairs.

import { sat } from '../math';

export type P2 = [number, number];

/** Distance from point p to segment a-b. */
export function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
  const t = l2 > 0 ? sat(((px - ax) * dx + (pz - az) * dz) / l2) : 0;
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

/** Closest distance from a point to a polyline, and the index of the nearest segment. */
export function polyNearest(poly: readonly P2[], x: number, z: number): { d: number; i: number } {
  let d = Infinity, i = 0;
  for (let k = 0; k < poly.length - 1; k++) {
    const a = poly[k]!, b = poly[k + 1]!, e = segDist(x, z, a[0], a[1], b[0], b[1]);
    if (e < d) {
      d = e;
      i = k;
    }
  }
  return { d, i };
}

/** Points spaced `step` apart along a polyline. */
export function resample(raw: readonly P2[], step: number): P2[] {
  const first = raw[0]!, out: P2[] = [[first[0], first[1]]];
  let acc = 0;
  for (let i = 1; i < raw.length; i++) {
    let [ax, az] = raw[i - 1]!;
    const [bx, bz] = raw[i]!;
    let seg = Math.hypot(bx - ax, bz - az);
    while (acc + seg >= step) {
      const t = (step - acc) / seg;
      ax += (bx - ax) * t;
      az += (bz - az) * t;
      out.push([ax, az]);
      seg = Math.hypot(bx - ax, bz - az);
      acc = 0;
    }
    acc += seg;
  }
  const l = raw[raw.length - 1]!, o = out[out.length - 1]!;
  if (Math.hypot(l[0] - o[0], l[1] - o[1]) > step * 0.4) out.push([l[0], l[1]]);
  return out;
}

/** A Catmull-Rom spline through the control points, resampled every `step`. */
export function catmull(pts: readonly P2[], step: number): P2[] {
  const raw: P2[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)]!, p1 = pts[i]!, p2 = pts[i + 1]!, p3 = pts[Math.min(pts.length - 1, i + 2)]!;
    for (let k = 0; k < 24; k++) {
      const t = k / 24, t2 = t * t, t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      raw.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  const last = pts[pts.length - 1]!;
  raw.push([last[0], last[1]]);
  return resample(raw, step);
}

/** Smooth a polyline in place, keeping its ends. */
export function relax(poly: P2[], iters: number): P2[] {
  for (let k = 0; k < iters; k++) {
    for (let i = 1; i < poly.length - 1; i++) {
      const p = poly[i]!, a = poly[i - 1]!, b = poly[i + 1]!;
      p[0] = p[0] * 0.5 + (a[0] + b[0]) * 0.25;
      p[1] = p[1] * 0.5 + (a[1] + b[1]) * 0.25;
    }
  }
  return poly;
}

/** Total length of a polyline. */
export function polyLength(poly: readonly P2[]): number {
  let L = 0;
  for (let i = 1; i < poly.length; i++) L += Math.hypot(poly[i]![0] - poly[i - 1]![0], poly[i]![1] - poly[i - 1]![1]);
  return L;
}

/** The point at fraction `f` (0..1) of the way along a polyline, and the unit direction there. */
export function polyAt(poly: readonly P2[], f: number): { x: number; z: number; dx: number; dz: number } {
  let left = polyLength(poly) * sat(f);
  for (let i = 1; i < poly.length; i++) {
    const a = poly[i - 1]!, b = poly[i]!, seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (left <= seg || i === poly.length - 1) {
      const t = seg > 0 ? Math.min(1, left / seg) : 0;
      return { x: a[0] + (b[0] - a[0]) * t, z: a[1] + (b[1] - a[1]) * t, dx: (b[0] - a[0]) / (seg || 1), dz: (b[1] - a[1]) / (seg || 1) };
    }
    left -= seg;
  }
  const p = poly[0]!;
  return { x: p[0], z: p[1], dx: 1, dz: 0 };
}

// A map's static description. Both sides build from it: the backend derives
// its navigation grid, the frontend its terrain. It never changes during a match.
//
// World coordinates: x to the right, z toward the viewer, y up. The map is
// centred on the origin and spans [-w/2, w/2] x [-h/2, h/2].

export interface Rect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

export interface MapSpec {
  name: string;
  w: number;
  h: number;
  /** Navigation grid cell size, in world units. */
  cell: number;
  /** Solid areas units cannot enter (walls, cliffs, rocks). */
  obstacles: Rect[];
}

/** A small arena with a wall down the middle, for tests and the M1 demo. */
export function arenaMap(): MapSpec {
  return {
    name: 'arena',
    w: 40,
    h: 40,
    cell: 0.5,
    obstacles: [
      { x0: -0.75, z0: -12, x1: 0.75, z1: 12 }, // central wall, open at both ends
      { x0: -12, z0: 6, x1: -6, z1: 8 },
      { x0: 6, z0: -8, x1: 12, z1: -6 },
    ],
  };
}

export function pointInRect(r: Rect, x: number, z: number, pad = 0): boolean {
  return x >= r.x0 - pad && x <= r.x1 + pad && z >= r.z0 - pad && z <= r.z1 + pad;
}

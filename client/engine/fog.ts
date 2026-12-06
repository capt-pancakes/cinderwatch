// Fog of war: the backend's grid of what the viewer can see, eased into a
// texture the terrain shader darkens by.

import * as THREE from 'three';
import type { LegacyEngine } from 'virtual:legacy-engine';
import type { FogState } from '../../shared/protocol';

export class Fog {
  /** The latest from the backend, and what is drawn, easing toward it. */
  private f: { want: Uint8Array; shown: Float32Array; tex: THREE.DataTexture; grid: FogState } | null = null;

  constructor(private readonly E: LegacyEngine) {}

  set(f: FogState | undefined): void {
    if (!f) return;
    if (!this.f || this.f.want.length !== f.data.length) {
      const data = new Uint8Array(f.w * f.h);
      const tex = new THREE.DataTexture(data, f.w, f.h, THREE.RedFormat, THREE.UnsignedByteType);
      tex.magFilter = tex.minFilter = THREE.LinearFilter;
      tex.needsUpdate = true;
      this.f = { want: f.data, shown: Float32Array.from(f.data), tex, grid: f };
      this.E.SH.uFog.value = tex;
      this.E.SH.uFogP.value.set(f.x0, f.z0, 1 / (f.w * f.cell), 0.42);
    }
    this.f.want = f.data;
  }

  /** How clear the fog is at a point (0 fogged, 1 in sight), as drawn. */
  clearAt(x: number, z: number): number {
    const f = this.f;
    if (!f) return 1;
    const g = f.grid, ix = Math.floor((x - g.x0) / g.cell), iz = Math.floor((z - g.z0) / g.cell);
    return ix < 0 || iz < 0 || ix >= g.w || iz >= g.h ? 0 : f.shown[iz * g.w + ix]!;
  }

  /** The fog as drawn, for the minimap. */
  get shown(): { grid: FogState; shown: Float32Array } | null {
    return this.f;
  }

  draw(dt: number): void {
    const f = this.f;
    if (!f) return;
    // Clears quickly as you walk in, settles slowly behind you.
    const up = 1 - Math.exp(-dt * 10), down = 1 - Math.exp(-dt * 3);
    const out = f.tex.image.data as Uint8Array;
    for (let i = 0; i < f.shown.length; i++) {
      const want = f.want[i]!, cur = f.shown[i]!;
      const v = cur + (want - cur) * (want > cur ? up : down);
      f.shown[i] = v;
      out[i] = v * 255;
    }
    f.tex.needsUpdate = true;
  }
}

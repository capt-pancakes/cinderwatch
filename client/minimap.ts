// The minimap, bottom left: the whole map at a glance, with the fog of war,
// every unit the player can see, and the camera's view. Left-click or drag
// moves the camera; right-click sends the hero there.

import { unitDef } from '../shared/data/units';
import type { MapSpec } from '../shared/map/spec';
import { NEUTRAL, type FogState, type Team, type UnitState } from '../shared/protocol';

export interface MinimapActions {
  look(x: number, z: number): void;
  go(x: number, z: number): void;
}

/** CSS pixels. */
const SIZE = 196;
/** Colours that don't change with the map's look. */
const COL = { camp: '#b49a6a', ally: '#7fb6ea', me: '#9be07a', foe: '#e0603a', neutral: '#c9b98a', view: 'rgba(240,232,210,0.85)' };

/** The map's own colours, which follow its biome. */
export interface MinimapPalette {
  ground: string;
  tree: string;
  road: string;
  river: string;
}

export class Minimap {
  private readonly el: HTMLCanvasElement;
  private readonly g: CanvasRenderingContext2D;
  private readonly bg: HTMLCanvasElement;
  private fogCanvas: HTMLCanvasElement | null = null;
  private fogImage: ImageData | null = null;
  private readonly scale: number;
  /** Rings that grow and fade where something happened: [x, z, seconds left]. */
  private pings: [number, number, number][] = [];
  private last = performance.now();
  private readonly half: number;

  constructor(private readonly map: MapSpec, private readonly pal: MinimapPalette, actions: MinimapActions) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.el = document.createElement('canvas');
    this.el.id = 'minimap';
    this.el.width = this.el.height = Math.round(SIZE * dpr);
    this.el.style.width = this.el.style.height = `${SIZE}px`;
    document.body.appendChild(this.el);
    this.g = this.el.getContext('2d')!;
    this.half = map.w / 2;
    this.scale = this.el.width / map.w;
    this.bg = this.drawBackground();

    // Clicks: left looks (and drags), right sends the hero.
    let dragging = false;
    const at = (ev: PointerEvent) => {
      const r = this.el.getBoundingClientRect();
      return { x: ((ev.clientX - r.left) / r.width) * map.w - this.half, z: ((ev.clientY - r.top) / r.height) * map.h - map.h / 2 };
    };
    this.el.addEventListener('contextmenu', (ev) => ev.preventDefault());
    this.el.addEventListener('pointerdown', (ev) => {
      ev.stopPropagation();
      const p = at(ev);
      if (ev.button === 0) {
        dragging = true;
        this.el.setPointerCapture(ev.pointerId);
        actions.look(p.x, p.z);
      } else if (ev.button === 2) actions.go(p.x, p.z);
    });
    this.el.addEventListener('pointermove', (ev) => {
      if (dragging) {
        const p = at(ev);
        actions.look(p.x, p.z);
      }
    });
    this.el.addEventListener('pointerup', () => {
      dragging = false;
    });
  }

  /** Draw the eye to a spot for a few seconds. */
  ping(x: number, z: number): void {
    this.pings.push([x, z, 3]);
  }

  private px(x: number): number {
    return (x + this.half) * this.scale;
  }

  private pz(z: number): number {
    return (z + this.map.h / 2) * this.scale;
  }

  /** The map itself, drawn once: ground, forest, river, roads, camps. */
  private drawBackground(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = c.height = this.el.width;
    const g = c.getContext('2d')!, s = this.scale, m = this.map;
    g.fillStyle = this.pal.ground;
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = this.pal.tree;
    for (const t of m.blockers) {
      g.beginPath();
      g.arc(this.px(t.x), this.pz(t.z), (t.r + 0.5) * s, 0, Math.PI * 2);
      g.fill();
    }
    const line = (pts: readonly number[], width: number, color: string) => {
      g.strokeStyle = color;
      g.lineWidth = width;
      g.lineCap = g.lineJoin = 'round';
      g.beginPath();
      for (let i = 0; i < pts.length; i += 2) (i ? g.lineTo : g.moveTo).call(g, this.px(pts[i]!), this.pz(pts[i + 1]!));
      g.stroke();
    };
    if (m.river) line(m.river.pts, m.river.half * 2 * s, this.pal.river);
    for (const l of m.lanes) line(l.pts, 3 * s, this.pal.road);
    g.strokeStyle = COL.camp;
    g.lineWidth = Math.max(1, s * 0.6);
    for (const c2 of m.camps ?? []) {
      if (c2.size === 'boss') {
        // The boss pit: an icy diamond.
        const x = this.px(c2.x), z = this.pz(c2.z), r = 3.4 * s;
        g.fillStyle = 'rgba(120,170,255,0.35)';
        g.strokeStyle = '#9ec4ff';
        g.beginPath();
        g.moveTo(x, z - r);
        g.lineTo(x + r, z);
        g.lineTo(x, z + r);
        g.lineTo(x - r, z);
        g.closePath();
        g.fill();
        g.stroke();
        g.strokeStyle = COL.camp;
        continue;
      }
      if (c2.path) {
        // A patrol: its route, dashed.
        g.setLineDash([3 * s, 3 * s]);
        g.beginPath();
        for (let k = 0; k < c2.path.length; k += 2) (k ? g.lineTo : g.moveTo).call(g, this.px(c2.path[k]!), this.pz(c2.path[k + 1]!));
        g.closePath();
        g.stroke();
        g.setLineDash([]);
        continue;
      }
      g.beginPath();
      g.arc(this.px(c2.x), this.pz(c2.z), 2.2 * s, 0, Math.PI * 2);
      g.stroke();
    }
    // A dark frame.
    g.strokeStyle = 'rgba(0,0,0,0.6)';
    g.lineWidth = 2;
    g.strokeRect(1, 1, c.width - 2, c.height - 2);
    return c;
  }

  private drawFog(fog: { grid: FogState; shown: Float32Array }): void {
    const { grid, shown } = fog;
    if (!this.fogCanvas || this.fogCanvas.width !== grid.w || this.fogCanvas.height !== grid.h) {
      this.fogCanvas = document.createElement('canvas');
      this.fogCanvas.width = grid.w;
      this.fogCanvas.height = grid.h;
      this.fogImage = this.fogCanvas.getContext('2d')!.createImageData(grid.w, grid.h);
    }
    const d = this.fogImage!.data;
    for (let i = 0; i < shown.length; i++) {
      d[i * 4] = 6;
      d[i * 4 + 1] = 9;
      d[i * 4 + 2] = 16;
      d[i * 4 + 3] = (1 - shown[i]!) * 175;
    }
    this.fogCanvas.getContext('2d')!.putImageData(this.fogImage!, 0, 0);
    this.g.imageSmoothingEnabled = true;
    this.g.drawImage(this.fogCanvas, this.px(grid.x0), this.pz(grid.z0), grid.w * grid.cell * this.scale, grid.h * grid.cell * this.scale);
  }

  /**
   * Draw a frame: `view` is the camera's footprint on the ground (four corners,
   * in order), `me` the player's hero id.
   */
  draw(units: readonly UnitState[], team: Team, me: number | null, fog: { grid: FogState; shown: Float32Array } | null, view: readonly ({ x: number; z: number } | null)[]): void {
    const g = this.g, s = this.scale;
    g.drawImage(this.bg, 0, 0);
    if (fog) this.drawFog(fog);

    const color = (u: UnitState) => (u.id === me ? COL.me : u.team === NEUTRAL ? COL.neutral : u.team === team ? COL.ally : COL.foe);
    // Structures, then creeps and neutrals, then heroes on top.
    for (const u of units) {
      const cat = unitDef(u.kind).category;
      if (cat !== 'structure') continue;
      const r = (u.kind === 'core' ? 2.6 : 1.6) * s;
      g.fillStyle = color(u);
      g.strokeStyle = 'rgba(0,0,0,0.8)';
      g.lineWidth = 1;
      g.fillRect(this.px(u.x) - r, this.pz(u.z) - r, r * 2, r * 2);
      g.strokeRect(this.px(u.x) - r, this.pz(u.z) - r, r * 2, r * 2);
    }
    for (const u of units) {
      const cat = unitDef(u.kind).category;
      if (cat === 'structure' || cat === 'hero') continue;
      const r = Math.max(1.2, 0.75 * s);
      g.fillStyle = color(u);
      g.fillRect(this.px(u.x) - r, this.pz(u.z) - r, r * 2, r * 2);
    }
    for (const u of units) {
      if (unitDef(u.kind).category !== 'hero') continue;
      g.beginPath();
      g.arc(this.px(u.x), this.pz(u.z), Math.max(3, 1.8 * s), 0, Math.PI * 2);
      g.fillStyle = color(u);
      g.fill();
      g.lineWidth = Math.max(1, s * 0.5);
      g.strokeStyle = u.id === me ? '#ffffff' : 'rgba(0,0,0,0.85)';
      g.stroke();
    }

    const now = performance.now(), dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    for (const p of this.pings) {
      p[2] -= dt;
      const k = 1 - (p[2] % 1);
      g.strokeStyle = `rgba(158,196,255,${(1 - k) * Math.min(1, p[2])})`;
      g.lineWidth = Math.max(1.5, s * 0.5);
      g.beginPath();
      g.arc(this.px(p[0]), this.pz(p[1]), (2 + k * 8) * s, 0, Math.PI * 2);
      g.stroke();
    }
    this.pings = this.pings.filter((p) => p[2] > 0);

    if (view.every((p) => p)) {
      g.strokeStyle = COL.view;
      g.lineWidth = Math.max(1, s * 0.4);
      g.beginPath();
      view.forEach((p, i) => (i ? g.lineTo : g.moveTo).call(g, this.px(p!.x), this.pz(p!.z)));
      g.closePath();
      g.stroke();
    }
  }
}

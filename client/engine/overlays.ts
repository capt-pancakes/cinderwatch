// Things drawn over the world for the player rather than in it: aiming rings,
// order markers, the target ring, health bars and floating text.

import { unitDef } from '../../shared/data/units';
import { NEUTRAL, type EntityId, type UnitTeam } from '../../shared/protocol';
import type { Rgb } from './fx';
import type { Stage } from './stage';

export interface HealthBar {
  x: number; y: number; z: number;
  frac: number;
  team: UnitTeam;
  hero: boolean;
  structure: boolean;
  invulnerable: boolean;
  full: boolean;
}

/** What the HUD is aiming, for range rings. */
export interface Aim {
  /** The caster. */
  x: number; z: number;
  range: number;
  /** The area under the cursor, if the ability has one. */
  radius?: number;
  /** A line ability: drawn from the caster toward `at`, `range` long and `radius` wide. */
  line?: boolean;
  at?: { x: number; z: number };
  /** Whether a click here would be accepted. */
  ok: boolean;
}

/** A Commander's base zone, where it can spawn waves: green while it stands inside, amber when it has left. */
export interface Zone {
  x: number;
  z: number;
  r: number;
  inside: boolean;
}

/** What the player's hero is up to, for the target ring and the attack-move flag. */
export interface Intent {
  target?: EntityId;
  goal?: { t: 'move' | 'attackMove'; x: number; z: number };
}

type MarkerKind = 'move' | 'attack' | 'attackMove';
const MARKER_COLORS: Record<MarkerKind, Rgb> = { move: [0.5, 1.8, 0.6], attack: [2.4, 0.45, 0.3], attackMove: [2.4, 1.3, 0.3] };

/** A dotted ring on the ground, following the terrain and turning slowly. */
export function dottedRing(s: Stage, x: number, z: number, r: number, color: Rgb, alpha: number, n = Math.max(24, Math.round(r * 9)), dot = 0.14): void {
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2 + s.t * 0.4, px = x + Math.cos(t) * r, pz = z + Math.sin(t) * r;
    s.fx.glow(px, s.heightAt(px, pz) + 0.1, pz, { size: dot, color, alpha });
  }
}

export class Overlays {
  /** Our side: its health bars are drawn green and blue, the other side's amber to red. */
  constructor(private readonly ally: number) {}
  /** Health bars of everything drawn this frame. */
  readonly bars: HealthBar[] = [];
  /** Order markers: a ring that snaps shut where you clicked. */
  private readonly markers: { x: number; z: number; kind: MarkerKind; t: number; id?: EntityId }[] = [];
  /** Floating text: gold, experience. World position, rising as it fades. */
  private readonly floats: { x: number; y: number; z: number; text: string; color: string; t: number; big: boolean }[] = [];

  marker(x: number, z: number, kind: MarkerKind, id?: EntityId): void {
    this.markers.push({ x, z, kind, t: 0, ...(id === undefined ? {} : { id }) });
    if (this.markers.length > 6) this.markers.shift();
  }

  float(x: number, y: number, z: number, text: string, color: string, big: boolean): void {
    this.floats.push({ x, y, z, text, color, t: 0, big });
  }

  /** The in-world part: the base zone, markers, the target ring and the aim. */
  draw(s: Stage, dt: number, intent: Intent | null, aim: Aim | null, zone: Zone | null = null): void {
    if (zone) dottedRing(s, zone.x, zone.z, zone.r, zone.inside ? [0.5, 1.7, 0.7] : [2.2, 1.2, 0.3], zone.inside ? 0.45 : 0.85);
    this.drawMarkers(s, dt, intent);
    if (aim) this.drawAim(s, aim);
  }

  private drawMarkers(s: Stage, dt: number, it: Intent | null): void {
    for (let i = this.markers.length - 1; i >= 0; i--) {
      const m = this.markers[i]!;
      m.t += dt;
      const T = 0.55, k = Math.min(1, m.t / T);
      if (k >= 1) { this.markers.splice(i, 1); continue; }
      const at = m.id !== undefined ? s.seen.get(m.id) : undefined;
      const x = at?.x ?? m.x, z = at?.z ?? m.z;
      const ease = 1 - (1 - k) * (1 - k), r = (at ? 1.6 : 1.3) - ease * (at ? 0.9 : 0.95), color = MARKER_COLORS[m.kind];
      dottedRing(s, x, z, r, color, 1 - k * 0.6, 32, 0.24);
      if (!at) s.fx.glow(x, s.heightAt(x, z) + 0.08, z, { size: 0.35, color, alpha: 1 - k });
    }
    // The hero's current target: a slowly turning red ring under it, for as long as it lasts.
    const tgt = it?.target !== undefined ? s.seen.get(it.target) : undefined;
    if (tgt) {
      const r = unitDef(tgt.kind).radius + 0.45, pulse = 0.65 + 0.25 * Math.sin(s.t * 6);
      dottedRing(s, tgt.x, tgt.z, r, [2.6, 0.4, 0.25], pulse, Math.max(22, Math.round(r * 26)), 0.2);
    }
    // Attack-moving: a small amber flag ring at the destination.
    if (it?.goal?.t === 'attackMove') dottedRing(s, it.goal.x, it.goal.z, 0.55, [2.4, 1.3, 0.3], 0.8, 16, 0.2);
  }

  private drawAim(s: Stage, a: Aim): void {
    const ok: Rgb = a.ok ? [1.6, 1.4, 0.6] : [2.2, 0.5, 0.35];
    if (a.line && a.at) {
      // A strip of glowing dots from the caster out to the arrow's reach.
      const dx = a.at.x - a.x, dz = a.at.z - a.z, l = Math.hypot(dx, dz) || 1, ux = dx / l, uz = dz / l, w = a.radius ?? 0.6;
      for (let d = 0.8; d <= a.range; d += 0.45) {
        for (const side of [-w, w]) {
          const x = a.x + ux * d - uz * side, z = a.z + uz * d + ux * side;
          s.fx.glow(x, s.heightAt(x, z) + 0.1, z, { size: 0.16, color: ok, alpha: 0.9 });
        }
      }
      return;
    }
    if (a.range > 0) dottedRing(s, a.x, a.z, a.range, [1.2, 1.1, 0.7], 0.55);
    if (a.at && a.radius) {
      dottedRing(s, a.at.x, a.at.z, a.radius, ok, 0.9);
      s.fx.groundRing(a.at.x, s.heightAt(a.at.x, a.at.z) + 0.06, a.at.z, { size: a.radius * 2, color: [ok[0] * 0.5, ok[1] * 0.5, ok[2] * 0.5], alpha: 0.25 });
    } else if (a.at) dottedRing(s, a.at.x, a.at.z, 0.45, ok, 0.9, 14);
    else if (a.radius) dottedRing(s, a.x, a.z, a.radius, ok, 0.8);
  }

  /** The 2D part, on the HUD canvas: health bars and floating text. */
  drawHud(c: CanvasRenderingContext2D, R: { dw: number; dh: number; ih: number; dpr: number }, project: (x: number, y: number, z: number) => { x: number; y: number }, dt: number): void {
    const W = R.dw, H = R.dh, pix = Math.max(1, Math.round(R.dh / R.ih)), k = R.dpr || 1;
    c.clearRect(0, 0, W, H);
    for (const b of this.bars) {
      if (b.full && !b.hero && !b.structure) continue;
      const p = project(b.x, b.y, b.z);
      const w = (b.hero ? 16 : b.structure ? 22 : 9) * pix, h = (b.hero || b.structure ? 2 : 1) * pix;
      const x = Math.round(p.x * k - w / 2), y = Math.round(p.y * k);
      if (x < -w || x > W || y < 0 || y > H) continue;
      c.globalAlpha = b.full ? 0.55 : 0.95;
      c.fillStyle = '#08090c';
      c.fillRect(x - pix, y - pix, w + 2 * pix, h + 2 * pix);
      c.fillStyle = b.invulnerable ? '#8a93a2' : b.team === this.ally ? (b.hero ? '#9be07a' : '#7fb6ea') : b.team === NEUTRAL ? '#c9b98a' : b.frac > 0.5 ? '#d9a13c' : b.frac > 0.25 ? '#e0762c' : '#e04a32';
      c.fillRect(x, y, Math.max(pix, Math.round(w * b.frac)), h);
    }
    c.globalAlpha = 1;
    this.drawFloats(c, project, dt, k);
  }

  private drawFloats(c: CanvasRenderingContext2D, project: (x: number, y: number, z: number) => { x: number; y: number }, dt: number, k: number): void {
    const T = 1.3;
    for (let i = this.floats.length - 1; i >= 0; i--) {
      const f = this.floats[i]!;
      f.t += dt;
      if (f.t >= T) { this.floats.splice(i, 1); continue; }
      const p = project(f.x, f.y + f.t * 1.1, f.z), a = f.t < 0.15 ? f.t / 0.15 : 1 - Math.max(0, (f.t - 0.6) / (T - 0.6));
      const size = Math.round((f.big ? 17 : 12) * k * (f.t < 0.15 ? 1 + (0.15 - f.t) * 2 : 1));
      c.globalAlpha = a;
      c.font = `700 ${size}px ui-monospace, Menlo, Consolas, monospace`;
      c.textAlign = 'center';
      c.lineWidth = 3 * k;
      c.strokeStyle = '#08090c';
      c.strokeText(f.text, p.x * k, p.y * k);
      c.fillStyle = f.color;
      c.fillText(f.text, p.x * k, p.y * k);
    }
    c.globalAlpha = 1;
  }
}

// Spell effects with a flight of their own, launched by a cast or an impact
// and drawn every frame until they land: Firebomb's shell, Cinderfall's fire
// from the sky, Soul Drain's skull. The backend only says when they go off;
// the flight in between is the renderer's.

import { dottedRing } from './overlays';
import type { Stage } from './stage';

interface Lob { x0: number; y0: number; z0: number; x: number; z: number; t: number; T: number; sm: number }
/** Soul Drain's skull, leaping along its chain: `pts` from the caster's hand to each victim in turn. */
interface Skull { pts: number[][]; src: number; leg: number; t: number; sm: number }
interface Fall { x: number; z: number; r: number; t: number; T: number }
/** An effect left on the ground for a while (frost, rain, poison): drawn each frame with `k` going 0 to 1 over its life. */
interface Linger { t: number; T: number; draw: (s: Stage, k: number, dt: number) => void }

export class InFlight {
  private readonly lobs: Lob[] = [];
  private readonly skulls: Skull[] = [];
  private readonly falls: Fall[] = [];
  private readonly lingers: Linger[] = [];

  /** A shell lobbed from (x0, y0, z0), landing at (x, z) after `T` seconds. */
  lob(x0: number, y0: number, z0: number, x: number, z: number, T: number): void {
    this.lobs.push({ x0, y0, z0, x, z, t: 0, T, sm: 0 });
  }

  /** A skull that leaps from the first point to each of the others, from the caster `src`. */
  skull(pts: number[][], src: number): void {
    this.skulls.push({ pts, src, leg: 0, t: 0, sm: 0 });
  }

  /** Fire falling on a circle, landing after `T` seconds. */
  fall(x: number, z: number, r: number, T: number): void {
    this.falls.push({ x, z, r, t: 0, T });
  }

  /** Draw something every frame for `T` seconds; `k` goes from 0 to 1 over that time. */
  linger(T: number, draw: Linger['draw']): void {
    this.lingers.push({ t: 0, T, draw });
  }

  draw(s: Stage, dt: number): void {
    for (let i = this.lingers.length - 1; i >= 0; i--) {
      const l = this.lingers[i]!;
      l.t += dt;
      l.draw(s, Math.min(1, l.t / l.T), dt);
      if (l.t >= l.T) this.lingers.splice(i, 1);
    }
    this.drawLobs(s, dt);
    this.drawSkulls(s, dt);
    this.drawFalls(s, dt);
  }

  /** Firebomb shells in flight. */
  private drawLobs(s: Stage, dt: number): void {
    const E = s.E, fx = s.fx;
    for (let i = this.lobs.length - 1; i >= 0; i--) {
      const l = this.lobs[i]!;
      l.t += dt;
      const u = Math.min(1, l.t / l.T), ty = s.heightAt(l.x, l.z) + 0.1, dist = Math.hypot(l.x - l.x0, l.z - l.z0);
      const x = l.x0 + (l.x - l.x0) * u, z = l.z0 + (l.z - l.z0) * u, y = l.y0 + (ty - l.y0) * u + (1.2 + dist * 0.25) * 4 * u * (1 - u);
      const m = E._tm.compose(E._tv.set(x, y, z), E._tq.setFromAxisAngle(E._tz, l.t * 9), E._ts.set(1, 1, 1));
      E.KIT.shell.put(m, 0, null);
      fx.glow(x, y + 0.1, z, { size: 0.35, color: [3.2, 1.5, 0.3], alpha: 1 });
      l.sm += dt * 30;
      while (l.sm > 1) {
        l.sm -= 1;
        fx.smoke(x, y, z, { vel: [fx.rr(-0.1, 0.1), fx.rr(0, 0.2), fx.rr(-0.1, 0.1)], life: fx.rr(0.5, 0.9), size: 0.16, grow: 0.3, color: [0.26, 0.25, 0.25], alpha: 0.32, drag: 1 });
      }
      if (u >= 1) this.lobs.splice(i, 1);
    }
  }

  /** Soul Drain skulls in flight: each leg at a fixed speed, a green trail behind, and the stolen life streaming back at every bite. */
  private drawSkulls(s: Stage, dt: number): void {
    const E = s.E, fx = s.fx, SPEED = 15;
    for (let i = this.skulls.length - 1; i >= 0; i--) {
      const sk = this.skulls[i]!, a = sk.pts[sk.leg]!, b = sk.pts[sk.leg + 1]!;
      const dx = b[0]! - a[0]!, dy = b[1]! - a[1]!, dz = b[2]! - a[2]!, len = Math.max(0.3, Math.hypot(dx, dz));
      sk.t += dt;
      const k = Math.min(1, (sk.t * SPEED) / len);
      const x = a[0]! + dx * k, z = a[2]! + dz * k, y = a[1]! + dy * k + Math.sin(k * Math.PI) * Math.min(1, len * 0.12) + Math.sin(s.t * 20) * 0.04;
      E.KIT.gskull.put(E.arrowMatrix(x, y, z, dx, len * 0.9, dz).scale(E._tv.set(1.7, 1.7, 1.7)), 0, null);
      fx.glow(x, y, z, { size: 1.3, color: [0.12, 0.8, 0.3], alpha: 0.45 });
      sk.sm += dt * 70;
      while (sk.sm > 1) {
        sk.sm -= 1;
        fx.mote(x + fx.rr(-0.1, 0.1), y + fx.rr(-0.1, 0.1), z + fx.rr(-0.1, 0.1), { vel: [fx.rr(-0.3, 0.3), fx.rr(0.2, 0.7), fx.rr(-0.3, 0.3)], life: fx.rr(0.3, 0.6), size: 0.07, color: [0.5, 2.2, 0.8], drag: 2 });
      }
      if (k < 1) continue;
      // A bite: a green burst, and the stolen life streams back to the caster.
      const bx = b[0]!, by = b[1]!, bz = b[2]!;
      fx.sparks(bx, by, bz, { n: 12, speed: 3, color: [0.5, 2.2, 0.8], size: 0.06 });
      fx.light(bx, by + 0.4, bz, { color: 0x80ffa0, intensity: 90, dur: 0.2, range: 7 });
      const c = s.seen.get(sk.src);
      if (c) {
        const cy = s.heightAt(c.x, c.z) + 1.4;
        fx.bolt([bx, by, bz], [c.x, cy, c.z], { life: 0.25, color: [0.5, 1.8, 0.8], width: 0.06 });
        for (let j = 0; j < 6; j++) {
          fx.mote(c.x + fx.rr(-0.3, 0.3), cy + fx.rr(-0.6, 0.3), c.z + fx.rr(-0.3, 0.3), { vel: [0, fx.rr(0.6, 1.4), 0], life: fx.rr(0.5, 0.9), size: 0.06, color: [0.6, 2.2, 0.9], drag: 1 });
        }
      }
      fx.sound('zap', bx, bz, 0.35, 0.6);
      sk.leg++;
      sk.t = 0;
      if (sk.leg >= sk.pts.length - 1) this.skulls.splice(i, 1);
    }
  }

  /** Cinderfall: a warning on the ground and fire coming down from the sky. */
  private drawFalls(s: Stage, dt: number): void {
    const fx = s.fx;
    for (let i = this.falls.length - 1; i >= 0; i--) {
      const f = this.falls[i]!;
      f.t += dt;
      const u = Math.min(1, f.t / f.T), y = s.heightAt(f.x, f.z);
      dottedRing(s, f.x, f.z, f.r, [2.6, 0.9, 0.25], 0.5 + 0.5 * u, 40);
      fx.groundRing(f.x, y + 0.06, f.z, { size: f.r * 2 * u, color: [2.2, 0.7, 0.2], alpha: 0.35 });
      // The fireball comes down at a slant, its tail pointing back up the way it came.
      const h = 22 * (1 - u * u), fx0 = f.x - 4 * (1 - u), fz0 = f.z + 3 * (1 - u);
      fx.glow(fx0, y + h, fz0, { size: 0.9, color: [4, 2, 0.6], alpha: 1 });
      fx.haze(fx0, y + h, fz0, { size: 3, color: [1.4, 0.6, 0.15], alpha: 0.4 });
      fx.streak([fx0, y + h, fz0], [fx0 - 1.6, y + h + 7, fz0 + 1.2], { width: 0.35, color: [2.6, 1.1, 0.3], alpha: 0.7 });
      if (fx.rnd() < dt * 40) fx.mote(fx0, y + h, fz0, { vel: [fx.rr(-0.5, 0.5), fx.rr(0, 1), fx.rr(-0.5, 0.5)], life: 0.5, size: 0.08, color: [2.8, 1.2, 0.3], drag: 1 });
      if (u >= 1) this.falls.splice(i, 1);
    }
  }
}

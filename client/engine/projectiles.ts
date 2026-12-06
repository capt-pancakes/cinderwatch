// Attack projectiles from the snapshot, arcing from the shooter to the
// target. How a shot looks depends on who fired it: flaming arrows from
// archers and the Ranger, bigger ones from towers, soul-fire from the
// Gravecaller, shells from cannons, spell-bolts from the Commanders. A new ranged hero with its own shot is a new entry in SHOTS.

import type { EntityId } from '../../shared/protocol';
import type { DrawProjectile, Stage, TorchLight } from './stage';

/** A shot in flight, carrying a light of its own. */
interface Shot extends TorchLight {
  look: ShotLook;
  x0: number; y0: number; z0: number;
  dist0: number;
  /** A reaping shot (Reap). */
  reap: boolean;
  /** Trail particles owed, carried between frames. */
  ember: number;
  x: number; y: number; z: number;
  /** Direction of flight. */
  dx: number; dy: number; dz: number;
}

interface ShotLook {
  /** Height over the ground where it leaves the shooter. */
  height: number;
  /** Brightness and colour of the light it carries; a reaping shot's is brighter. */
  light: number;
  reapLight?: number;
  color: number;
  launch(s: Stage, p: DrawProjectile): void;
  draw(s: Stage, a: Shot, dt: number): void;
}

/** A flaming arrow, `k` times the size of an archer's. */
function flamingArrow(k: number): ShotLook['draw'] {
  return (s, a, dt) => {
    const E = s.E, fx = s.fx;
    E.KIT.arrow.put(E.arrowMatrix(a.x, a.y, a.z, a.dx, a.dy, a.dz), 0, null);
    const hx = a.x + a.dx * 0.25, hy = a.y + a.dy * 0.25, hz = a.z + a.dz * 0.25;
    fx.streak([hx, hy, hz], [hx - a.dx * 0.95 * k, hy - a.dy * 0.95 * k, hz - a.dz * 0.95 * k], { width: 0.055 * k, color: [2.6, 1.05, 0.25], alpha: 0.85 });
    fx.glow(hx, hy, hz, { size: 0.3 * k, color: [3.6, 1.9, 0.5], alpha: 1 });
    fx.haze(hx, hy, hz, { size: 1.0 * k, color: [1, 0.45, 0.12], alpha: 0.22 });
    a.ember += dt * 26;
    while (a.ember > 1) {
      a.ember -= 1;
      fx.mote(hx, hy, hz, { vel: [fx.rr(-0.4, 0.4), fx.rr(-0.1, 0.6), fx.rr(-0.4, 0.4)], life: fx.rr(0.25, 0.6), size: 0.05, color: [2.6, 1.1, 0.2], drag: 1.5, rise: 0.6 });
    }
  };
}

/** A Gravecaller's attack: a mote of green soul-fire with a wispy tail, or for a reaping shot, a skull. */
function soulBolt(s: Stage, a: Shot, dt: number): void {
  const E = s.E, fx = s.fx, k = a.reap ? 1.8 : 1;
  if (a.reap) E.KIT.gskull.put(E.arrowMatrix(a.x, a.y, a.z, a.dx, 0.8, a.dz).scale(E._tv.set(1.4, 1.4, 1.4)), 0, null);
  else fx.glow(a.x, a.y, a.z, { size: 0.28, color: [1.4, 3.2, 1.6], alpha: 1 });
  fx.haze(a.x, a.y, a.z, { size: 0.9 * k, color: [0.2, 0.9, 0.35], alpha: 0.4 });
  fx.streak([a.x, a.y, a.z], [a.x - a.dx * 0.7 * k, a.y - a.dy * 0.7 * k, a.z - a.dz * 0.7 * k], { width: 0.05 * k, color: [0.5, 2.2, 0.9], alpha: 0.7 });
  a.ember += dt * (a.reap ? 60 : 24);
  while (a.ember > 1) {
    a.ember -= 1;
    fx.mote(a.x + fx.rr(-0.08, 0.08), a.y + fx.rr(-0.08, 0.08), a.z + fx.rr(-0.08, 0.08), { vel: [fx.rr(-0.3, 0.3), fx.rr(0, 0.5), fx.rr(-0.3, 0.3)], life: fx.rr(0.25, 0.5), size: 0.05, color: [0.5, 2.2, 0.8], drag: 1.5 });
  }
}

/** A cannon's shell: a dark iron ball, glowing at its fuse, trailing smoke. */
function shell(s: Stage, a: Shot, dt: number): void {
  const fx = s.fx;
  fx.glow(a.x, a.y, a.z, { size: 0.26, color: [0.25, 0.22, 0.2], alpha: 1 });
  fx.glow(a.x, a.y + 0.08, a.z, { size: 0.12, color: [3.6, 1.6, 0.4], alpha: 0.9 });
  a.ember += dt * 30;
  while (a.ember > 1) {
    a.ember -= 1;
    fx.mote(a.x, a.y, a.z, { vel: [fx.rr(-0.2, 0.2), fx.rr(0.1, 0.5), fx.rr(-0.2, 0.2)], life: fx.rr(0.4, 0.8), size: 0.12, color: [0.35, 0.33, 0.32], drag: 2, rise: 0.3 });
  }
}

/** A Commander's spell-bolt: a bright core in a coloured haze, a short tail, motes shed behind. */
function spellBolt(core: [number, number, number], haze: [number, number, number], tail: [number, number, number]) {
  return (s: Stage, a: Shot, dt: number): void => {
    const fx = s.fx;
    fx.glow(a.x, a.y, a.z, { size: 0.24, color: core, alpha: 1 });
    fx.haze(a.x, a.y, a.z, { size: 0.8, color: haze, alpha: 0.4 });
    fx.streak([a.x, a.y, a.z], [a.x - a.dx * 0.6, a.y - a.dy * 0.6, a.z - a.dz * 0.6], { width: 0.045, color: tail, alpha: 0.7 });
    a.ember += dt * 20;
    while (a.ember > 1) {
      a.ember -= 1;
      fx.mote(a.x, a.y, a.z, { vel: [fx.rr(-0.3, 0.3), fx.rr(0, 0.4), fx.rr(-0.3, 0.3)], life: fx.rr(0.2, 0.4), size: 0.045, color: tail, drag: 1.5 });
    }
  };
}

const ARROW: ShotLook = {
  height: 1.1, light: 16, color: 0xff9040,
  launch: (s, p) => s.fx.sound('bow', p.x, p.z, 0.5, s.fx.rnd()),
  draw: flamingArrow(1),
};

/** By the kind of unit that fired; anything else shoots arrows. */
const SHOTS: Record<string, ShotLook> = {
  tower: { ...ARROW, height: 4.2, light: 28, draw: flamingArrow(1.6) },
  boneherd: {
    height: 1.9, light: 14, color: 0xc8ffb0,
    launch: (s, p) => s.fx.sound('zap', p.x, p.z, 0.22, s.fx.rnd()),
    draw: spellBolt([2.6, 3.0, 2.2], [0.5, 0.9, 0.4], [1.6, 2.6, 1.2]),
  },
  puppeteer: {
    height: 1.9, light: 14, color: 0xff70f0,
    launch: (s, p) => s.fx.sound('zap', p.x, p.z, 0.22, s.fx.rnd()),
    draw: spellBolt([3.0, 1.6, 3.2], [0.9, 0.3, 0.9], [2.4, 0.8, 2.6]),
  },
  cannon: {
    height: 1.2, light: 10, color: 0xff8030,
    launch: (s, p) => s.fx.sound('cannon', p.x, p.z, 0.35, s.fx.rnd()),
    draw: shell,
  },
  gravecaller: {
    height: 1.9, light: 16, reapLight: 30, color: 0x70ff90,
    launch: (s, p) => s.fx.sound('zap', p.x, p.z, p.reap ? 0.6 : 0.25, s.fx.rnd()),
    draw: soulBolt,
  },
};

export class Projectiles {
  private readonly shots = new Map<EntityId, Shot>();

  /** Draw this frame's projectiles, adding the lights they carry to `torches`. */
  draw(s: Stage, projectiles: readonly DrawProjectile[], dt: number, torches: object[]): void {
    const live = new Set<EntityId>();
    for (const p of projectiles) {
      live.add(p.id);
      const tgt = s.seen.get(p.target);
      const ty = tgt ? s.heightAt(tgt.x, tgt.z) + (tgt.kind === 'tower' || tgt.kind === 'core' ? 2 : 0.8) : s.heightAt(p.x, p.z) + 0.8;
      const tx = tgt?.x ?? p.x, tz = tgt?.z ?? p.z;
      let a = this.shots.get(p.id);
      if (!a) {
        const src = s.seen.get(p.src), look = (src && SHOTS[src.kind]) || ARROW, reap = !!p.reap;
        const y0 = s.heightAt(p.x, p.z) + look.height;
        a = {
          look, x0: p.x, y0, z0: p.z, dist0: Math.max(0.5, Math.hypot(tx - p.x, tz - p.z)), reap, ember: 0, x: p.x, y: y0, z: p.z, dx: 0, dy: 0, dz: 1,
          lI: reap ? (look.reapLight ?? look.light) : look.light, lx: p.x, ly: y0, lz: p.z, alive: true, lseed: s.fx.rnd() * 9, lCol: look.color,
        };
        this.shots.set(p.id, a);
        look.launch(s, p);
      }
      // Along the ground at the backend's pace; a shallow arc over it, higher for a longer shot.
      const u = Math.min(1, Math.max(0, 1 - Math.hypot(tx - p.x, tz - p.z) / a.dist0));
      const px = a.x, py = a.y, pz = a.z;
      a.x = p.x; a.z = p.z;
      a.y = a.y0 + (ty - a.y0) * u + (0.25 + a.dist0 * 0.06) * 4 * u * (1 - u);
      const dx = a.x - px, dy = a.y - py, dz = a.z - pz, l = Math.hypot(dx, dy, dz);
      if (l > 1e-4) { a.dx = dx / l; a.dy = dy / l; a.dz = dz / l; }
      a.lx = a.x; a.ly = a.y; a.lz = a.z;
      a.look.draw(s, a, dt);
      torches.push(a);
    }
    for (const [id, a] of this.shots) if (!live.has(id)) { a.alive = false; this.shots.delete(id); }
  }
}

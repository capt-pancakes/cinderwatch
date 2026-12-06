// What each buff looks like on the unit carrying it, keyed by buff. Drawn
// every frame the buff lasts. A new buff's look is a new entry here.

import type { Rig, DrawUnit, Stage, UnitView } from './stage';
import { baseTint, type Tint } from './rigs';

/** A buffed unit, and where on it things go. */
export interface Buffed {
  s: Stage;
  u: DrawUnit;
  v: UnitView;
  dt: number;
  /** The ground under it. */
  y: number;
  /** Its rig's scale. */
  sc: number;
  /** Just over its head. */
  top: number;
}

export interface BuffLook {
  draw?(b: Buffed): void;
  /** A colour wash over the rig. Where buffs disagree, the one later in the table wins. */
  tint?: Tint | ((u: DrawUnit) => Tint);
  /** Moved by force: dust kicks up from its feet. */
  dust?: true;
  /** Takes over the rig's pose (forced movement). */
  pose?(e: Rig, dt: number): void;
}

/** In drawing order. */
export const BUFFS: Record<string, BuffLook> = {
  // A ring of sparks circling the head.
  stun: {
    draw({ s, u, top }) {
      for (let i = 0; i < 4; i++) {
        const a = s.t * 5 + (i * Math.PI) / 2;
        s.fx.glow(u.x + Math.cos(a) * 0.32, top + 0.12 + Math.sin(a * 2) * 0.04, u.z + Math.sin(a) * 0.32, { size: 0.13, color: [3, 2.6, 1.2], alpha: 1 });
      }
    },
  },
  // Chilled: blue, with frost falling off.
  slow: {
    tint: [0.6, 0.8, 1.3],
    draw({ s: { fx }, u, y, dt }) {
      if (fx.rnd() < dt * 8) fx.mote(u.x + fx.rr(-0.3, 0.3), y + fx.rr(0.2, 1.3), u.z + fx.rr(-0.3, 0.3), { vel: [0, fx.rr(-0.4, 0.2), 0], life: 0.6, size: 0.04, color: [0.8, 1.2, 2.4], drag: 1 });
    },
  },
  // On fire: embers and an orange glow.
  burn: {
    tint: [1.4, 0.8, 0.6],
    draw({ s: { fx }, u, y, dt }) {
      if (fx.rnd() < dt * 26) fx.mote(u.x + fx.rr(-0.25, 0.25), y + fx.rr(0.2, 1.3), u.z + fx.rr(-0.25, 0.25), { vel: [fx.rr(-0.2, 0.2), fx.rr(0.6, 1.6), fx.rr(-0.2, 0.2)], life: fx.rr(0.3, 0.6), size: 0.07, color: [3, 1.3, 0.3], drag: 0.8, rise: 0.8 });
      fx.haze(u.x, y + 0.8, u.z, { size: [1.4, 1.6], color: [1, 0.4, 0.1], alpha: 0.25 });
    },
  },
  // Rally's shield: a golden shimmer and a ring at the feet.
  shield: {
    draw({ s, u, y, sc }) {
      const k = 0.75 + 0.25 * Math.sin(s.t * 5 + u.id);
      s.fx.haze(u.x, y + 0.85 * sc, u.z, { size: [1.9 * sc, 2.1 * sc], color: [0.9 * k, 0.8 * k, 0.4 * k], alpha: 0.32 });
      s.fx.groundRing(u.x, y + 0.06, u.z, { size: 1.4, color: [1.6, 1.3, 0.5], alpha: 0.35 });
    },
  },
  // Camp buffs (one at a time). Might: an ember-red glow and sparks at the hands.
  might: {
    draw({ s, u, y, sc, dt }) {
      const fx = s.fx;
      fx.groundRing(u.x, y + 0.05, u.z, { size: 1.2, color: [2.2, 0.6, 0.25], alpha: 0.28 });
      if (fx.rnd() < dt * 6) fx.mote(u.x + fx.rr(-0.3, 0.3), y + fx.rr(0.6, 1.1) * sc, u.z + fx.rr(-0.3, 0.3), { vel: [0, fx.rr(0.3, 0.8), 0], life: fx.rr(0.3, 0.6), size: 0.04, color: [2.8, 0.9, 0.3], drag: 1 });
    },
  },
  // Fleet: a green trail at the feet.
  fleet: {
    draw({ s, u, y, dt }) {
      const fx = s.fx;
      if (fx.rnd() < dt * 14) fx.mote(u.x + fx.rr(-0.25, 0.25), y + fx.rr(0.05, 0.3), u.z + fx.rr(-0.25, 0.25), { vel: [0, fx.rr(0.1, 0.4), 0], life: fx.rr(0.35, 0.6), size: 0.05, color: [0.6, 2.2, 0.9], drag: 2 });
    },
  },
  // Ironhide: a faint steel shimmer round the body.
  ironhide: {
    draw({ s, u, y, sc }) {
      const k = 0.7 + 0.3 * Math.sin(s.t * 4 + u.id);
      s.fx.haze(u.x, y + 0.85 * sc, u.z, { size: [1.7 * sc, 2 * sc], color: [0.6 * k, 0.75 * k, 1 * k], alpha: 0.22 });
    },
  },
  // The boss's reward: an icy glow at the feet, and frost drifting up.
  jotunsFrost: {
    draw({ s, u, y, dt }) {
      const fx = s.fx, k = 0.8 + 0.2 * Math.sin(s.t * 3 + u.id);
      fx.groundRing(u.x, y + 0.05, u.z, { size: 1.5 * k, color: [0.5, 1.1, 2.2], alpha: 0.3 });
      if (fx.rnd() < dt * 10) fx.mote(u.x + fx.rr(-0.35, 0.35), y + fx.rr(0.1, 0.6), u.z + fx.rr(-0.35, 0.35), { vel: [0, fx.rr(0.5, 1.4), 0], life: fx.rr(0.5, 1), size: 0.04, color: [0.9, 1.6, 2.6], drag: 1 });
    },
  },
  // Grave Rot: green drips and a sickly haze, thicker with every stack.
  rot: {
    tint: (u) => [0.85 - (u.rot ?? 1) * 0.03, 1.15, 0.8 - (u.rot ?? 1) * 0.03],
    draw({ s, u, y, sc, top, dt }) {
      const fx = s.fx, n = u.rot ?? 1;
      if (fx.rnd() < dt * 5 * n) fx.mote(u.x + fx.rr(-0.3, 0.3), y + fx.rr(0.5, 1.4) * sc, u.z + fx.rr(-0.3, 0.3), { vel: [0, fx.rr(-0.8, -0.2), 0], life: fx.rr(0.4, 0.8), size: 0.05, color: [0.5, 1.6, 0.4], drag: 0.5 });
      fx.groundRing(u.x, y + 0.05, u.z, { size: 0.6 + n * 0.18, color: [0.25, 0.8, 0.2], alpha: 0.25 });
      // One green pip per stack, in a row over the head, so you can count them.
      for (let i = 0; i < n; i++) {
        const px = (i - (n - 1) / 2) * 0.2, k = 0.85 + 0.15 * Math.sin(s.t * 6 + i);
        fx.glow(u.x + px, top + 0.3, u.z, { size: 0.14, color: [0.5 * k, 2.6 * k, 0.9 * k], alpha: 1 });
      }
    },
  },
  // Reap waiting: green fire round the staff's head.
  reaping: {
    draw({ s: { fx }, u, y, sc, dt }) {
      const hy = y + 2.0 * sc;
      fx.glow(u.x, hy, u.z, { size: 0.7, color: [0.6, 2.4, 1.0], alpha: 0.7 });
      if (fx.rnd() < dt * 30) fx.mote(u.x + fx.rr(-0.15, 0.15), hy, u.z + fx.rr(-0.15, 0.15), { vel: [0, fx.rr(0.5, 1.2), 0], life: fx.rr(0.3, 0.5), size: 0.05, color: [0.5, 2.4, 0.9], drag: 1 });
    },
  },
  // Grave-cloth: a pale violet haze, and the unit greys out like a ghost.
  shroud: {
    tint: [1.1, 1.0, 1.5],
    draw({ s, u, y, sc, dt }) {
      const fx = s.fx, k = 0.7 + 0.3 * Math.sin(s.t * 4 + u.id);
      fx.haze(u.x, y + 0.9 * sc, u.z, { size: [1.8 * sc, 2.2 * sc], color: [0.9 * k, 0.6 * k, 1.5 * k], alpha: 0.3 });
      if (fx.rnd() < dt * 12) fx.mote(u.x + fx.rr(-0.35, 0.35), y + fx.rr(0.2, 1.4), u.z + fx.rr(-0.35, 0.35), { vel: [0, fx.rr(0.3, 0.9), 0], life: fx.rr(0.5, 0.9), size: 0.05, color: [1.3, 0.8, 2.1], drag: 1 });
    },
  },
  // Under the Warden's aura: a faint ring at the feet.
  bulwark: {
    draw({ s, u, y }) {
      s.fx.groundRing(u.x, y + 0.05, u.z, { size: 1.1, color: [1.2, 0.9, 0.35], alpha: 0.18 });
    },
  },
  // Quick on its feet: green motes at the heels.
  haste: {
    draw({ s: { fx }, u, y, dt }) {
      if (fx.rnd() < dt * 14) fx.mote(u.x + fx.rr(-0.2, 0.2), y + fx.rr(0.1, 0.4), u.z + fx.rr(-0.2, 0.2), { vel: [0, fx.rr(0.2, 0.6), 0], life: 0.4, size: 0.04, color: [1.2, 2, 0.9], drag: 2 });
    },
  },
  knock: { dust: true },
  // Vault: a quick bound.
  dash: {
    dust: true,
    pose(e, dt) {
      e.mv = 1;
      e.ph += dt * 16;
    },
  },
  // Charging, shield first and leaning into it, in a golden glow.
  charge: {
    dust: true,
    pose(e, dt) {
      e.mv = 1;
      e.ph += dt * 14;
      e.atk = 0.47;
    },
    draw({ s, u, y }) {
      s.fx.haze(u.x, y + 0.9, u.z, { size: 1.8, color: [1.6, 1.2, 0.5], alpha: 0.3 });
    },
  },
};

/** Draw a unit's buffs, and colour its rig for them. */
export function drawBuffs(s: Stage, u: DrawUnit, v: UnitView, dt: number): void {
  const e = v.e;
  let tint: readonly number[] | null = baseTint(s, v), dust = false;
  if (u.buffs.length) {
    const b: Buffed = { s, u, v, dt, y: e.y, sc: e.scale, top: e.y + 1.55 * e.scale };
    for (const [key, look] of Object.entries(BUFFS)) {
      if (!u.buffs.includes(key)) continue;
      look.draw?.(b);
      if (look.tint) tint = typeof look.tint === 'function' ? look.tint(u) : look.tint;
      if (look.dust) dust = true;
    }
    if (dust && s.fx.rnd() < dt * 30) s.fx.dust(u.x, e.y + 0.1, u.z, { n: 1, size: 0.5, alpha: 0.4 });
  }
  e.tint = tint;
}

/** A buff that takes over the pose (forced movement), if the unit has one. */
export function buffPose(u: DrawUnit): BuffLook['pose'] {
  for (const k of u.buffs) {
    const p = BUFFS[k]?.pose;
    if (p) return p;
  }
  return undefined;
}

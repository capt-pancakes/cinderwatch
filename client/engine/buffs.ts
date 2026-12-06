// What each buff looks like on the unit carrying it, keyed by buff. Drawn
// every frame the buff lasts. A new buff's look is a new entry here.

import type { Rig, DrawUnit, Stage, UnitView } from './stage';
import { baseTint, lookOf, type Tint } from './rigs';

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

/**
 * Its hands, right then left: where the rig just drawn put them (rigHuman
 * leaves them in RIGOUT), or about there for a bestiary body.
 */
type P3 = [number, number, number];
function hands({ s, u, v, y, sc }: Buffed): [P3, P3] {
  if (!lookOf(u.kind).body) {
    const o = s.E.RIGOUT;
    return [[o.handR.x, o.handR.y, o.handR.z], [o.handL.x, o.handL.y, o.handL.z]];
  }
  const fx = Math.sin(v.e.yaw), fz = Math.cos(v.e.yaw), h = y + 0.6 * sc;
  return [[u.x + fx * 0.4 * sc - fz * 0.2, h, u.z + fz * 0.4 * sc + fx * 0.2], [u.x + fx * 0.4 * sc + fz * 0.2, h, u.z + fz * 0.4 * sc - fx * 0.2]];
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
  // Shoulder Charge: head down behind the shield, dust streaming off the heels.
  shoulder: {
    dust: true,
    pose(e, dt) {
      e.mv = 1;
      e.ph += dt * 18;
      e.atk = 0.47;
    },
    draw({ s, u, y, sc, dt }) {
      const fx = s.fx;
      fx.haze(u.x, y + 0.8 * sc, u.z, { size: 1.6 * sc, color: [0.8, 0.75, 0.65], alpha: 0.3 });
      if (fx.rnd() < dt * 40) fx.dust(u.x, y + 0.1, u.z, { n: 1, size: 0.8, speed: 0.6, alpha: 0.5 });
    },
  },
  // Bulwark Stance: braced under a steady golden dome, a bright ring at its feet.
  stance: {
    draw({ s, u, y, sc, dt }) {
      const fx = s.fx, R = 1.0 * sc, k = 0.85 + 0.15 * Math.sin(s.t * 6 + u.id);
      fx.groundRing(u.x, y + 0.06, u.z, { size: R * 2.5, color: [3 * k, 2.3 * k, 0.7 * k], alpha: 0.9 });
      fx.haze(u.x, y + 0.7 * sc, u.z, { size: [2.6 * sc, 2.3 * sc], color: [1.1 * k, 0.85 * k, 0.3 * k], alpha: 0.45 });
      // The dome: points of light on rings of latitude, turning slowly, brighter at the rim.
      for (const [lat, n, sz] of [[0.12, 18, 0.2], [0.55, 15, 0.17], [0.95, 11, 0.15], [1.3, 5, 0.14]] as const) {
        const rr = R * Math.cos(lat), hy = y + 0.05 + R * 1.2 * Math.sin(lat), spin = s.t * 0.7 * (n % 2 ? -1 : 1);
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2 + spin;
          fx.glow(u.x + Math.cos(a) * rr, hy, u.z + Math.sin(a) * rr, { size: sz, color: [3 * k, 2.3 * k, 0.8 * k], alpha: 1 });
        }
      }
      fx.glow(u.x, y + 0.05 + R * 1.2, u.z, { size: 0.24, color: [3, 2.4, 0.9], alpha: k });
      if (fx.rnd() < dt * 14) {
        const a = fx.rr(0, Math.PI * 2);
        fx.mote(u.x + Math.cos(a) * R, y + 0.1, u.z + Math.sin(a) * R, { vel: [0, fx.rr(0.6, 1.2), 0], life: 0.5, size: 0.06, color: [2.8, 2.1, 0.7], drag: 1 });
      }
    },
  },
  // Mending Rain's heal: soft green motes rising, a faint ring at the feet.
  mending: {
    draw({ s, u, y, sc, dt }) {
      const fx = s.fx;
      fx.groundRing(u.x, y + 0.05, u.z, { size: 1.3, color: [0.8, 2, 0.6], alpha: 0.3 });
      if (fx.rnd() < dt * 14) {
        const gold = fx.rnd() < 0.25;
        fx.mote(u.x + fx.rr(-0.35, 0.35), y + fx.rr(0.1, 0.9) * sc, u.z + fx.rr(-0.35, 0.35), { vel: [0, fx.rr(0.5, 1.1), 0], life: fx.rr(0.6, 1), size: 0.06, color: gold ? [2.4, 2, 0.8] : [0.8, 2.3, 0.8], drag: 1 });
      }
    },
  },
  // Static Lash: green-white crackles jumping at the hands.
  lashed: {
    draw(b) {
      const fx = b.s.fx;
      for (const h of hands(b)) {
        fx.glow(h[0], h[1], h[2], { size: 0.16, color: [1.2, 2.6, 1], alpha: 0.5 + 0.5 * fx.rnd() });
        if (fx.rnd() < b.dt * 7) {
          const to: P3 = [h[0] + fx.rr(-0.25, 0.25), h[1] + fx.rr(-0.25, 0.2), h[2] + fx.rr(-0.25, 0.25)];
          fx.bolt(h, to, { life: 0.1, color: [1.1, 2.6, 1.0], width: 0.03 });
        }
      }
    },
  },
  // Blighted Ground's poison: a sickly green-violet cast, bubbles rising off it and drips.
  blight: {
    tint: [0.85, 1.12, 0.72],
    draw({ s, u, y, sc, dt }) {
      const fx = s.fx;
      fx.groundRing(u.x, y + 0.05, u.z, { size: 1.0, color: [0.6, 1.6, 0.3], alpha: 0.3 });
      fx.haze(u.x, y + 0.7 * sc, u.z, { size: [1.4 * sc, 1.7 * sc], color: [0.25, 0.5, 0.1], alpha: 0.25 });
      if (fx.rnd() < dt * 12) {
        const violet = fx.rnd() < 0.3;
        fx.mote(u.x + fx.rr(-0.3, 0.3), y + fx.rr(0.3, 1.2) * sc, u.z + fx.rr(-0.3, 0.3), { vel: [0, fx.rr(0.3, 0.8), 0], life: fx.rr(0.4, 0.8), size: fx.rr(0.05, 0.08), color: violet ? [1.4, 0.6, 1.9] : [0.7, 2.2, 0.4], drag: 1, wob: 1 });
      }
      if (fx.rnd() < dt * 5) fx.mote(u.x + fx.rr(-0.25, 0.25), y + fx.rr(0.6, 1.2) * sc, u.z + fx.rr(-0.25, 0.25), { vel: [0, -0.3, 0], life: 0.6, size: 0.045, color: [0.5, 1.6, 0.3], grav: 4 });
    },
  },
  // Vault's empowered shot: a bright glint where the bow is held, pulsing.
  focus: {
    draw(b) {
      const fx = b.s.fx, k = 0.75 + 0.25 * Math.sin(b.s.t * 14), h = hands(b)[1];
      fx.glow(h[0], h[1], h[2], { size: 0.32 * k, color: [3, 2.6, 1.4], alpha: 1 });
      fx.haze(h[0], h[1], h[2], { size: 0.9 * k, color: [1.4, 1.1, 0.5], alpha: 0.5 });
      if (fx.rnd() < b.dt * 12) fx.mote(h[0], h[1], h[2], { vel: [fx.rr(-0.3, 0.3), fx.rr(0.2, 0.7), fx.rr(-0.3, 0.3)], life: 0.35, size: 0.04, color: [3, 2.4, 1.2], drag: 2 });
    },
  },
  // Light on Foot: barely there, a green fleck now and then from the heels as it runs.
  lightfoot: {
    draw({ s: { fx }, u, y, dt }) {
      if (u.speed > 0.5 && fx.rnd() < dt * 4) fx.mote(u.x + fx.rr(-0.15, 0.15), y + 0.08, u.z + fx.rr(-0.15, 0.15), { vel: [0, fx.rr(0.1, 0.3), 0], life: 0.35, size: 0.035, color: [0.8, 1.8, 0.6], drag: 2 });
    },
  },
  // Thick Skin is passive and always on once towers fall: nothing to draw.
  // ---- Commander orders
  // Overcharge (a tower): crackling blue-white arcs about its top, a steady glow.
  overcharge: {
    draw({ s, u, y, dt }) {
      const fx = s.fx, top = y + 4.2, k = 0.8 + 0.2 * Math.sin(s.t * 9 + u.id);
      fx.glow(u.x, top, u.z, { size: 0.9 * k, color: [1.6, 2.2, 3.2], alpha: 0.9 });
      fx.haze(u.x, top, u.z, { size: 3.2, color: [0.4, 0.6, 1.1], alpha: 0.35 * k });
      fx.groundRing(u.x, y + 0.06, u.z, { size: 3.2, color: [0.8, 1.4, 2.6], alpha: 0.3 * k });
      if (fx.rnd() < dt * 9) {
        const a = fx.rr(0, Math.PI * 2), r = fx.rr(0.6, 1.2);
        fx.bolt([u.x, top, u.z], [u.x + Math.cos(a) * r, top + fx.rr(-0.9, 0.4), u.z + Math.sin(a) * r], { life: 0.12, color: [1.6, 2.2, 3.2], width: 0.04 });
      }
    },
  },
  // Rallying Banner: a banner-gold aura, a bright ring at the feet, gold motes rising.
  rallied: {
    draw({ s, u, y, sc, dt }) {
      const fx = s.fx, k = 0.8 + 0.2 * Math.sin(s.t * 5 + u.id);
      fx.groundRing(u.x, y + 0.06, u.z, { size: 1.8 * k, color: [2.8, 2.0, 0.6], alpha: 0.5 });
      fx.haze(u.x, y + 0.9 * sc, u.z, { size: [1.8 * sc, 2.2 * sc], color: [1.1 * k, 0.8 * k, 0.25 * k], alpha: 0.3 });
      if (fx.rnd() < dt * 12) fx.mote(u.x + fx.rr(-0.4, 0.4), y + fx.rr(0.1, 0.5), u.z + fx.rr(-0.4, 0.4), { vel: [0, fx.rr(0.8, 1.6), 0], life: fx.rr(0.5, 0.9), size: 0.06, color: [3, 2.2, 0.7], drag: 1 });
    },
  },
  // War Drums: a faint red-orange pulse at the feet, on the beat.
  drums: {
    draw({ s, u, y }) {
      const beat = Math.max(0, Math.sin(s.t * 9));
      s.fx.groundRing(u.x, y + 0.05, u.z, { size: 0.8 + beat * 0.4, color: [2.6, 0.9, 0.3], alpha: 0.2 + beat * 0.25 });
    },
  },
  // Dominated: a magenta cast, and violet strings rising from its head and shoulders.
  dominated: {
    tint: [1.25, 0.75, 1.3],
    draw({ s, u, y, top, sc }) {
      const fx = s.fx, k = 0.75 + 0.25 * Math.sin(s.t * 4 + u.id), hi = top + 1.2;
      for (const [ox, oz] of [[0, 0], [0.22 * sc, 0], [-0.22 * sc, 0]] as const) {
        const from: P3 = [u.x + ox, y + (ox ? 1.2 : 1.5) * sc, u.z + oz];
        fx.streak(from, [u.x + ox * 0.5, hi, u.z], { width: 0.02, color: [2.2 * k, 0.7 * k, 2.4 * k], alpha: 0.6 });
      }
      fx.glow(u.x, hi, u.z, { size: 0.2, color: [2.6, 0.9, 2.8], alpha: k });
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

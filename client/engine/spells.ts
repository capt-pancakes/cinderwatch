// What each ability looks like, keyed by ability. The backend says when a
// cast goes off (`cast`) and when its effect lands somewhere (`impact`: a
// delayed blast, a chain of jumps, a dash's end); this table turns those into
// effects and sounds. A new hero's abilities are new entries here.

import { ABILITIES } from '../../shared/data/abilities';
import { RULES } from '../../shared/data/rules';
import type { SimEvent } from '../../shared/protocol';
import type { Rgb } from './fx';
import { dottedRing } from './overlays';
import type { DrawUnit, Stage, UnitView } from './stage';

export type CastEvent = Extract<SimEvent, { t: 'cast' }>;
export type ImpactEvent = Extract<SimEvent, { t: 'impact' }>;

export interface SpellLook {
  /** The cast went off. `src` is the caster as last drawn, if it is in sight. */
  cast?(s: Stage, e: CastEvent, src: DrawUnit | undefined): void;
  /** Its effect landed. */
  impact?(s: Stage, e: ImpactEvent): void;
  /** Drawn on the caster every frame of the cast point, while it winds up. */
  windup?(s: Stage, u: DrawUnit, v: UnitView): void;
  /** Cast with a weapon swing: raised over the cast point, landing as it goes off, then followed through. */
  swing?: true;
  /** Bow casters: how high to aim while drawing (default 0.1). */
  aimPitch?: number;
}

/** A unit's chest, where hits and sparks land. */
function chest(s: Stage, u: { x: number; z: number }, up = 0.9): [number, number, number] {
  return [u.x, s.heightAt(u.x, u.z) + up, u.z];
}

/** Each unit `ids` names that is in sight. */
function* victims(s: Stage, ids: readonly number[] | undefined): Generator<DrawUnit> {
  for (const id of ids ?? []) {
    const t = s.seen.get(id);
    if (t) yield t;
  }
}

/** A spell left lying on the ground: what it looks like, and anything more it does each frame. */
interface PatchLook {
  /** The dotted edge, the width of the spell. */
  edge: Rgb;
  /** Specks scattered over the inside, twinkling. */
  speck: Rgb;
  /** Seconds it lies there. */
  life: number;
  /** More each frame; `fade` goes from 1 to 0 at the end. */
  extra?(s: Stage, fade: number, dt: number): void;
}

/**
 * Frost, rain or poison lying on a circle of radius `r` a while: a dotted edge
 * the width of the spell, a soft ring, and twinkling specks evenly over the
 * inside (a sunflower spiral), so the whole area reads, not just its middle.
 */
function groundPatch(s: Stage, x: number, z: number, r: number, o: PatchLook): void {
  const n = Math.round(r * r * 7), specks: number[][] = [];
  for (let i = 0; i < n; i++) {
    const d = r * Math.sqrt((i + 0.5) / n), a = i * 2.39996, px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d;
    specks.push([px, s.heightAt(px, pz) + 0.07, pz, s.fx.rr(0, 6)]);
  }
  const y = s.heightAt(x, z);
  s.flights.linger(o.life, (s, k, dt) => {
    const fx = s.fx, fade = Math.min(1, k * 8, (1 - k) / 0.25), c = o.speck;
    dottedRing(s, x, z, r, o.edge, 0.9 * fade);
    fx.groundRing(x, y + 0.06, z, { size: r * 2.5, color: o.edge, alpha: 0.45 * fade });
    for (const [px, py, pz, ph] of specks) {
      const tw = 0.55 + 0.45 * Math.sin(s.t * 3 + ph!);
      fx.glow(px!, py!, pz!, { size: 0.2, color: [c[0] * tw, c[1] * tw, c[2] * tw], alpha: fade });
    }
    o.extra?.(s, fade, dt);
  });
}

export const SPELLS: Record<string, SpellLook> = {
  // ---- Warden
  shieldBash: {
    swing: true,
    cast(s, e) {
      const fx = s.fx, y = s.heightAt(e.x, e.z);
      fx.sparks(e.x, y + 0.9, e.z, { n: 16, speed: 4.5, color: [3, 2.2, 1.2], size: 0.07, grav: 6 });
      fx.flare(e.x, y + 0.9, e.z, { size: 1.8, color: [3, 2.4, 1.4], alpha: 1, life: 0.12 });
      fx.light(e.x, y + 1.2, e.z, { color: 0xffe0a0, intensity: 160, dur: 0.18, range: 8 });
      fx.shake(0.12, 1);
      fx.sound('clash', e.x, e.z, 1, 0.2);
    },
  },
  rally: {
    cast(s, e) {
      const fx = s.fx, y = s.heightAt(e.x, e.z), r = ABILITIES.rally.radius;
      fx.shockwave(e.x, y + 0.07, e.z, { size: r * 2, color: [1.8, 1.5, 0.6], alpha: 0.6, life: 0.6, grow: 0.3 });
      fx.shockwave(e.x, y + 0.07, e.z, { size: 2.4, color: [2.6, 2.2, 1.0], alpha: 1, life: 0.5 });
      fx.sound('horn', e.x, e.z, 0.8, 0.4);
    },
  },
  charge: {
    cast(s, e, src) {
      if (src) s.fx.dust(src.x, s.heightAt(src.x, src.z) + 0.1, src.z, { n: 6, size: 0.9, speed: 2 });
      s.fx.sound('roar', e.x, e.z, 0.6, 0.6);
    },
    // Where the charge ends.
    impact(s, e) {
      const y = s.heightAt(e.x, e.z);
      s.fx.dust(e.x, y + 0.1, e.z, { n: 8, size: 1.2, speed: 2.6 });
      s.fx.shake(0.2, 1);
      s.fx.sound('bossStep', e.x, e.z, 0.7, 0.5);
    },
  },

  // ---- Stormcaller
  chainLightning: {
    cast(s, e) {
      s.fx.sound('zap', e.x, e.z, 1, 0.5);
    },
    impact(s, e) {
      if (!e.ids) return;
      // From the caster's raised hand, then target to target.
      const fx = s.fx, src = s.seen.get(e.src);
      let from = src ? chest(s, src, 2.1) : null;
      for (const t of victims(s, e.ids)) {
        const to = chest(s, t);
        if (from) {
          fx.bolt(from, to, { life: 0.3, color: [0.55, 0.8, 1.6], width: 0.1 });
          fx.bolt(from, to, { life: 0.22, color: [0.9, 1.1, 1.8], width: 0.05 });
        }
        fx.sparks(to[0], to[1], to[2], { n: 6, speed: 3, color: [0.8, 1.2, 2.4], size: 0.05 });
        fx.light(to[0], to[1] + 0.5, to[2], { color: 0x9ac8ff, intensity: 90, dur: 0.2, range: 8 });
        from = to;
      }
    },
  },
  firebomb: {
    cast(s, e, src) {
      if (src) {
        // The shell is drawn in flight; the impact is the blast.
        const sy = s.heightAt(src.x, src.z) + 1.9;
        s.flights.lob(src.x, sy, src.z, e.x, e.z, ABILITIES.firebomb.values.delay[0]!);
        s.fx.flare(src.x, sy, src.z, { size: 1.2, color: [3, 1.6, 0.6], alpha: 1, life: 0.1 });
      }
      s.fx.sound('cannon', e.x, e.z, 0.5, 0.7);
    },
    impact(s, e) {
      const fx = s.fx, y = s.heightAt(e.x, e.z);
      fx.explosion(e.x, y, e.z, 0.95);
      fx.shockwave(e.x, y + 0.08, e.z, { size: ABILITIES.firebomb.radius * 2.2, color: [2.4, 1.0, 0.3], alpha: 0.7, life: 1.2 });
      fx.sound('explode', e.x, e.z, 0.8, 0.4);
    },
  },
  callGuard: {
    cast(s, e) {
      const fx = s.fx, y = s.heightAt(e.x, e.z);
      fx.shockwave(e.x, y + 0.07, e.z, { size: 3, color: [2.4, 1.8, 0.7], alpha: 1, life: 0.6 });
      fx.dust(e.x, y + 0.1, e.z, { n: 10, size: 1.1, speed: 2.2 });
      fx.sound('horn', e.x, e.z, 0.9, 0.1);
    },
  },
  cinderfall: {
    cast(s, e) {
      s.flights.fall(e.x, e.z, ABILITIES.cinderfall.radius, ABILITIES.cinderfall.values.delay[0]!);
      s.fx.sound('charge', e.x, e.z, 1, 0.2);
    },
    impact(s, e) {
      const fx = s.fx, y = s.heightAt(e.x, e.z);
      fx.explosion(e.x, y, e.z, 1.9);
      fx.shockwave(e.x, y + 0.08, e.z, { size: ABILITIES.cinderfall.radius * 2.6, color: [2.8, 1.2, 0.3], alpha: 0.9, life: 2 });
      for (let i = 0; i < 18; i++) fx.embers(e.x + fx.rr(-1.5, 1.5), y + 0.3, e.z + fx.rr(-1.5, 1.5), 2, 0.4);
      fx.shake(0.5, 1.4);
      fx.sound('explode', e.x, e.z, 1.2, 0);
    },
  },

  // ---- Ranger
  piercingShot: {
    cast(s, e) {
      s.fx.sound('bow', e.x, e.z, 1, 0.3);
    },
    impact(s, e) {
      // A streak of light down the arrow's path, and sparks on everything it passed through.
      const fx = s.fx, src = s.seen.get(e.src);
      if (src) {
        const sy = s.heightAt(src.x, src.z) + 1.1, n = 26;
        for (let i = 0; i <= n; i++) {
          const k = i / n, x = src.x + (e.x - src.x) * k, z = src.z + (e.z - src.z) * k;
          fx.mote(x, sy + (s.heightAt(x, z) + 1.1 - sy) * k, z, { vel: [0, fx.rr(0, 0.4), 0], life: 0.25 + k * 0.2, size: 0.06, color: [2.6, 2.2, 1.1], drag: 3 });
        }
        fx.bolt([src.x, sy, src.z], chest(s, e, 1.1), { life: 0.12, color: [2.2, 1.9, 1.0], width: 0.05 });
      }
      for (const t of victims(s, e.ids)) fx.sparks(t.x, s.heightAt(t.x, t.z) + 0.9, t.z, { n: 8, speed: 3, color: [2.4, 2, 1], size: 0.05 });
      if (e.ids?.length) fx.sound('arrowHit', e.x, e.z, 0.8, 0.2);
    },
  },
  vault: {
    cast(s, e, src) {
      if (src) s.fx.dust(src.x, s.heightAt(src.x, src.z) + 0.1, src.z, { n: 5, size: 0.7, speed: 2 });
      s.fx.sound('slash', e.x, e.z, 0.5, 0.9);
    },
  },
  deadeye: {
    aimPitch: 0.2,
    // The aim: a red glint that brightens as the shot nears.
    windup(s, u, v) {
      const k = Math.min(1, u.animT / ABILITIES.deadeye.castPoint), size = 0.5 + k * 0.6;
      s.fx.haze(u.x, v.e.y + 1.35 * v.e.scale, u.z, { size, color: [3, 0.6, 0.3], alpha: 0.4 + k * 0.6 });
    },
    impact(s, e) {
      const fx = s.fx, src = s.seen.get(e.src), t = e.ids?.[0] !== undefined ? s.seen.get(e.ids[0]) : undefined;
      const to: [number, number, number] = [t?.x ?? e.x, s.heightAt(e.x, e.z) + 1.0, t?.z ?? e.z];
      if (src) {
        const from = chest(s, src, 1.2);
        fx.bolt(from, to, { life: 0.35, color: [3, 1.1, 0.5], width: 0.09 });
        fx.bolt(from, to, { life: 0.25, color: [3, 2.6, 1.6], width: 0.035 });
      }
      fx.sparks(to[0], to[1], to[2], { n: 22, speed: 5, color: [3, 1.4, 0.6], size: 0.07, grav: 5 });
      fx.light(to[0], to[1] + 0.4, to[2], { color: 0xffb070, intensity: 150, dur: 0.25, range: 9 });
      fx.shake(0.25, 1);
      fx.sound('cannon', e.x, e.z, 0.9, 0.9);
    },
  },

  // ---- Gravecaller
  soulDrain: {
    cast(s, e) {
      s.fx.sound('zap', e.x, e.z, 0.5, 0.1);
    },
    // A ghastly skull flies from the caster's raised hand and leaps victim to victim.
    impact(s, e) {
      const src = s.seen.get(e.src);
      if (src) {
        const pts: number[][] = [chest(s, src, 2.0)];
        for (const t of victims(s, e.ids)) pts.push(chest(s, t, 1.0));
        if (pts.length > 1) s.flights.skull(pts, e.src);
      }
      s.fx.sound('zap', e.x, e.z, 0.6, 0);
    },
  },
  reap: {
    cast(s, e) {
      s.fx.sound('charge', e.x, e.z, 0.5, 0.6);
    },
    // The rot torn out at once: a burst of green fire and bone-white sparks, and a flash.
    impact(s, e) {
      const fx = s.fx, t = e.ids?.[0] !== undefined ? s.seen.get(e.ids[0]) : undefined;
      const x = t?.x ?? e.x, z = t?.z ?? e.z, ty = s.heightAt(x, z) + 0.9;
      fx.shockwave(x, s.heightAt(x, z) + 0.07, z, { size: 3.6, color: [0.5, 2.2, 0.9], alpha: 1, life: 0.6, grow: 0.5 });
      for (let i = 0; i < 44; i++) {
        const a = (i / 44) * Math.PI * 2, sp = fx.rr(2, 4.5);
        fx.mote(x, ty, z, { vel: [Math.cos(a) * sp, fx.rr(0.5, 3), Math.sin(a) * sp], life: fx.rr(0.5, 0.9), size: 0.1, color: [0.6, 2.4, 0.9], drag: 2.5 });
      }
      // The rot torn out rises off them as a column of green fire.
      for (let i = 0; i < 18; i++) {
        fx.mote(x + fx.rr(-0.2, 0.2), ty + fx.rr(-0.3, 0.6), z + fx.rr(-0.2, 0.2), { vel: [0, fx.rr(2, 4.5), 0], life: fx.rr(0.4, 0.8), size: 0.09, color: [0.5, 2.2, 0.8], drag: 1.2 });
      }
      fx.sparks(x, ty, z, { n: 14, speed: 4, color: [2.2, 2.2, 1.8], size: 0.06 });
      fx.light(x, ty + 0.5, z, { color: 0x80ffa0, intensity: 160, dur: 0.3, range: 9 });
      fx.shake(0.15, 1);
      fx.sound('explode', x, z, 0.6, 0.8);
    },
  },
  deathlyShroud: {
    cast(s, e) {
      s.fx.sound('charge', e.x, e.z, 0.8, 0.1);
    },
    // A violet ring the width of the spell, and a wisp on every ally it took.
    impact(s, e) {
      const fx = s.fx, y = s.heightAt(e.x, e.z), r = ABILITIES.deathlyShroud.radius * 2.2;
      fx.shockwave(e.x, y + 0.08, e.z, { size: r, color: [1.6, 0.7, 2.4], alpha: 0.9, life: 1.2 });
      for (const t of victims(s, e.ids)) {
        const ty = s.heightAt(t.x, t.z);
        for (let i = 0; i < 8; i++) {
          fx.mote(t.x + fx.rr(-0.3, 0.3), ty + fx.rr(0.2, 1.2), t.z + fx.rr(-0.3, 0.3), { vel: [0, fx.rr(0.5, 1.2), 0], life: fx.rr(0.6, 1), size: 0.07, color: [1.4, 0.8, 2.2], drag: 1 });
        }
      }
      fx.light(e.x, y + 1.5, e.z, { color: 0xb080ff, intensity: 140, dur: 0.35, range: 10 });
    },
  },

  // ---- Vanguard
  shoulderCharge: {
    cast(s, e, src) {
      if (src) s.fx.dust(src.x, s.heightAt(src.x, src.z) + 0.1, src.z, { n: 7, size: 1, speed: 2.2 });
      s.fx.sound('roar', e.x, e.z, 0.5, 0.3);
    },
    // The slam, at the unit it hit: a burst of dust, sparks off the shield, a thud you feel.
    impact(s, e) {
      const fx = s.fx, y = s.heightAt(e.x, e.z);
      fx.dust(e.x, y + 0.1, e.z, { n: 7, size: 0.9, speed: 2.8, alpha: 0.4 });
      fx.sparks(e.x, y + 0.9, e.z, { n: 14, speed: 4, color: [2.6, 2.2, 1.6], size: 0.06, grav: 7 });
      fx.flare(e.x, y + 0.9, e.z, { size: 1.1, color: [2, 1.8, 1.4], alpha: 0.9, life: 0.1 });
      fx.shockwave(e.x, y + 0.07, e.z, { size: 2.6, color: [1.4, 1.2, 0.9], alpha: 0.7, life: 0.45 });
      fx.light(e.x, y + 1.2, e.z, { color: 0xffe8c0, intensity: 70, dur: 0.15, range: 6 });
      fx.shake(0.3, 1);
      fx.sound('bossStep', e.x, e.z, 0.9, 0.3);
      fx.sound('clash', e.x, e.z, 0.7, 0.8);
    },
  },
  // Planting its feet: a golden ring slams down and sparks fly off the shield (the dome is the stance buff's).
  bulwarkStance: {
    impact(s, e) {
      const fx = s.fx, y = s.heightAt(e.x, e.z);
      fx.shockwave(e.x, y + 0.07, e.z, { size: 3.4, color: [2.6, 2.0, 0.7], alpha: 1, life: 0.5 });
      fx.flare(e.x, y + 1.1, e.z, { size: 2.2, color: [2.6, 2.1, 0.9], alpha: 0.9, life: 0.18 });
      fx.dust(e.x, y + 0.1, e.z, { n: 6, size: 0.9, speed: 2 });
      for (let i = 0; i < 20; i++) {
        const a = (i / 20) * Math.PI * 2;
        fx.mote(e.x + Math.cos(a) * 0.9, y + 0.2, e.z + Math.sin(a) * 0.9, { vel: [0, fx.rr(1.5, 3), 0], life: fx.rr(0.35, 0.6), size: 0.06, color: [2.8, 2.2, 0.8], drag: 2 });
      }
      fx.light(e.x, y + 1.4, e.z, { color: 0xffd070, intensity: 120, dur: 0.3, range: 8 });
      fx.shake(0.12, 1);
      fx.sound('hammer', e.x, e.z, 0.9, 0.2);
    },
  },

  // ---- Bastion
  // Frost spreads over the ground: a pale ring the width of the spell, rime glittering inside it a while.
  chillingGround: {
    cast(s, e) {
      s.fx.sound('zap', e.x, e.z, 0.4, 0.95);
    },
    impact(s, e) {
      const fx = s.fx, y = s.heightAt(e.x, e.z), r = ABILITIES.chillingGround.radius;
      fx.shockwave(e.x, y + 0.08, e.z, { size: r * 2.3, color: [0.8, 1.6, 3], alpha: 0.9, life: 0.7, grow: 0.15 });
      fx.flare(e.x, y + 0.5, e.z, { size: 3, color: [1.2, 2, 3], alpha: 0.7, life: 0.2 });
      for (let i = 0; i < 36; i++) {
        const a = fx.rr(0, Math.PI * 2), d = Math.sqrt(fx.rnd()) * r;
        fx.mote(e.x + Math.cos(a) * d, y + fx.rr(0.1, 0.5), e.z + Math.sin(a) * d, { vel: [Math.cos(a) * 0.8, fx.rr(0.8, 2.2), Math.sin(a) * 0.8], life: fx.rr(0.5, 1), size: 0.06, color: [1.2, 1.9, 3], drag: 2 });
      }
      fx.light(e.x, y + 1.2, e.z, { color: 0x90d0ff, intensity: 130, dur: 0.35, range: 10 });
      groundPatch(s, e.x, e.z, r, {
        edge: [0.8, 1.6, 3], speck: [1.2, 1.9, 3.2], life: ABILITIES.chillingGround.values.duration[0]!,
        // Rime glittering up off the frozen ground.
        extra(s, fade, dt) {
          const f = s.fx;
          if (f.rnd() < dt * 40 * fade) {
            const a = f.rr(0, Math.PI * 2), d = Math.sqrt(f.rnd()) * r, px = e.x + Math.cos(a) * d, pz = e.z + Math.sin(a) * d;
            f.mote(px, s.heightAt(px, pz) + f.rr(0.05, 0.3), pz, { vel: [0, f.rr(0.2, 0.7), 0], life: f.rr(0.5, 0.9), size: 0.06, color: [1.4, 2.0, 3], drag: 1 });
          }
        },
      });
      fx.sound('charge', e.x, e.z, 0.6, 0.9);
    },
  },
  // Mending Rain: green-gold drops falling over the circle, a soft ring under them.
  mendingRain: {
    cast(s, e) {
      s.fx.sound('horn', e.x, e.z, 0.35, 0.9);
    },
    impact(s, e) {
      const fx = s.fx, y = s.heightAt(e.x, e.z), r = ABILITIES.mendingRain.radius;
      fx.shockwave(e.x, y + 0.08, e.z, { size: r * 2.2, color: [1.2, 2.4, 0.8], alpha: 0.7, life: 0.8 });
      fx.light(e.x, y + 2, e.z, { color: 0xc0ff90, intensity: 110, dur: 0.5, range: 10 });
      groundPatch(s, e.x, e.z, r, {
        edge: [1.0, 2.2, 0.7], speck: [0.8, 2.2, 0.8], life: 2.4,
        extra(s, fade, dt) {
          const f = s.fx;
          f.haze(e.x, y + 2.7, e.z, { size: [r * 2.4, r * 0.7], color: [0.35, 0.6, 0.3], alpha: 0.35 * fade });
          // The drops: quick falling streaks of green and gold from a low cloud.
          for (let n = dt * 140 * fade; n > 0; n--) {
            if (n < 1 && f.rnd() > n) break;
            const a = f.rr(0, Math.PI * 2), d = Math.sqrt(f.rnd()) * r, px = e.x + Math.cos(a) * d, pz = e.z + Math.sin(a) * d;
            const gold = f.rnd() < 0.3, top = y + f.rr(2.2, 2.9);
            f.mote(px, top, pz, { vel: [0, -6, 0], life: 0.38, size: 0.09, color: gold ? [3, 2.4, 0.9] : [1, 2.9, 1] });
            f.streak([px, top - 0.6, pz], [px, top + 0.4, pz], { width: 0.07, color: gold ? [2.4, 2, 0.7] : [0.8, 2.4, 0.8], alpha: 0.8 });
          }
        },
      });
    },
  },

  // ---- Skirmisher
  // A crackling green-white lash from the caster's hand to the target.
  staticLash: {
    cast(s, e) {
      s.fx.sound('zap', e.x, e.z, 0.8, 0.8);
    },
    impact(s, e) {
      const fx = s.fx, src = s.seen.get(e.src), t = e.ids?.[0] !== undefined ? s.seen.get(e.ids[0]) : undefined;
      const to = chest(s, t ?? e, 1.0);
      if (src) {
        const from = chest(s, src, 1.3);
        fx.bolt(from, to, { life: 0.3, color: [0.9, 2.4, 0.6], width: 0.09 });
        fx.bolt(from, to, { life: 0.22, color: [1.8, 2.6, 1.6], width: 0.04 });
        fx.bolt(from, to, { life: 0.16, color: [0.7, 2.0, 1.4], width: 0.05 });
        fx.sparks(from[0], from[1], from[2], { n: 5, speed: 2, color: [1.2, 2.6, 0.9], size: 0.04 });
      }
      fx.sparks(to[0], to[1], to[2], { n: 16, speed: 3.6, color: [1.2, 2.6, 0.9], size: 0.05 });
      fx.flare(to[0], to[1], to[2], { size: 1.4, color: [1.4, 2.6, 1], alpha: 1, life: 0.12 });
      fx.light(to[0], to[1] + 0.4, to[2], { color: 0xb0ff80, intensity: 110, dur: 0.22, range: 7 });
      fx.sound('zap', e.x, e.z, 0.7, 0.3);
    },
  },
  // Blighted Ground: a sickly green-violet ring, poison bubbling up inside it a while.
  blightedGround: {
    cast(s, e) {
      s.fx.sound('squelch', e.x, e.z, 0.5, 0.2);
    },
    impact(s, e) {
      const fx = s.fx, y = s.heightAt(e.x, e.z), r = ABILITIES.blightedGround.radius;
      fx.shockwave(e.x, y + 0.08, e.z, { size: r * 2.3, color: [0.8, 2.2, 0.4], alpha: 0.9, life: 0.7 });
      fx.shockwave(e.x, y + 0.09, e.z, { size: r * 1.4, color: [1.4, 0.5, 1.8], alpha: 0.7, life: 0.6 });
      for (let i = 0; i < 26; i++) {
        const a = fx.rr(0, Math.PI * 2), d = Math.sqrt(fx.rnd()) * r;
        fx.smoke(e.x + Math.cos(a) * d, y + 0.2, e.z + Math.sin(a) * d, { vel: [0, fx.rr(0.3, 0.8), 0], life: fx.rr(0.8, 1.4), size: 0.4, grow: 0.8, color: [0.25, 0.4, 0.15], alpha: 0.35, drag: 1 });
      }
      fx.light(e.x, y + 1, e.z, { color: 0x90ff60, intensity: 100, dur: 0.4, range: 9 });
      groundPatch(s, e.x, e.z, r, {
        edge: [0.7, 2.0, 0.3], speck: [1.3, 0.5, 1.8], life: ABILITIES.blightedGround.values.duration[0]!,
        // Bubbles welling up out of the poisoned ground.
        extra(s, fade, dt) {
          const f = s.fx;
          if (f.rnd() < dt * 36 * fade) {
            const a = f.rr(0, Math.PI * 2), d = Math.sqrt(f.rnd()) * r, px = e.x + Math.cos(a) * d, pz = e.z + Math.sin(a) * d;
            const violet = f.rnd() < 0.3;
            f.mote(px, s.heightAt(px, pz) + 0.05, pz, { vel: [0, f.rr(0.4, 1.1), 0], life: f.rr(0.5, 0.9), size: f.rr(0.07, 0.12), color: violet ? [1.5, 0.6, 2] : [0.7, 2.2, 0.4], drag: 1.5, wob: 1 });
          }
        },
      });
      fx.sound('squelch', e.x, e.z, 0.8, 0.7);
    },
  },

  // ---- Boneherd
  // Bone Spear: a pale shard streaking from the hand, splintering on the target.
  boneSpear: {
    cast(s, e) {
      s.fx.sound('boneRattle', e.x, e.z, 0.6, 0.4);
    },
    impact(s, e) {
      const fx = s.fx, src = s.seen.get(e.src), t = e.ids?.[0] !== undefined ? s.seen.get(e.ids[0]) : undefined;
      const to = chest(s, t ?? e, 1.0);
      if (src) {
        const from = chest(s, src, 1.4);
        fx.streak(from, to, { width: 0.12, color: [2.6, 2.7, 2.2], alpha: 0.9 });
        fx.streak(from, to, { width: 0.05, color: [1.4, 2.8, 1.2], alpha: 0.8 });
      }
      for (let i = 0; i < 12; i++) fx.mote(to[0], to[1], to[2], { vel: [fx.rr(-2, 2), fx.rr(0.5, 2.5), fx.rr(-2, 2)], life: fx.rr(0.3, 0.6), size: 0.06, color: [2.4, 2.5, 2.0], grav: 6 });
      fx.flare(to[0], to[1], to[2], { size: 1.2, color: [1.6, 2.6, 1.4], alpha: 0.9, life: 0.12 });
      fx.light(to[0], to[1] + 0.3, to[2], { color: 0xc8ffb0, intensity: 80, dur: 0.2, range: 6 });
      fx.sound('crumble', e.x, e.z, 0.5, 0.6);
    },
  },
  // Harvest: the creep's life drawn out in a green wisp to the Boneherd as it drops.
  harvest: {
    impact(s, e) {
      const fx = s.fx, src = s.seen.get(e.src), t = e.ids?.[0] !== undefined ? s.seen.get(e.ids[0]) : undefined;
      const at = chest(s, t ?? e, 0.8);
      fx.flare(at[0], at[1], at[2], { size: 1.4, color: [0.8, 2.6, 0.9], alpha: 0.8, life: 0.2 });
      for (let i = 0; i < 14; i++) fx.mote(at[0] + fx.rr(-0.2, 0.2), at[1], at[2] + fx.rr(-0.2, 0.2), { vel: [0, fx.rr(0.8, 2), 0], life: fx.rr(0.4, 0.8), size: 0.06, color: [0.6, 2.4, 0.8], drag: 1 });
      if (src) fx.bolt(at, chest(s, src, 1.3), { life: 0.3, color: [0.6, 2.2, 0.8], width: 0.05 });
      fx.sound('squelch', e.x, e.z, 0.6, 0.4);
    },
  },

  // ---- Puppeteer
  // Puppet Strings: violet threads snap from the Puppeteer to its victim, which is yanked in.
  puppetStrings: {
    cast(s, e) {
      s.fx.sound('zap', e.x, e.z, 0.5, 0.15);
    },
    impact(s, e) {
      const fx = s.fx, src = s.seen.get(e.src), t = e.ids?.[0] !== undefined ? s.seen.get(e.ids[0]) : undefined;
      const to = chest(s, t ?? e, 1.0);
      if (src) {
        const from = chest(s, src, 1.6);
        for (const off of [-0.12, 0, 0.12]) fx.bolt([from[0] + off, from[1], from[2]], to, { life: 0.45, color: [2.2, 0.8, 2.6], width: 0.025 });
      }
      fx.flare(to[0], to[1], to[2], { size: 1.3, color: [2.4, 0.9, 2.6], alpha: 0.9, life: 0.15 });
      fx.sparks(to[0], to[1], to[2], { n: 10, speed: 2.5, color: [2.4, 0.9, 2.6], size: 0.04 });
      fx.light(to[0], to[1] + 0.3, to[2], { color: 0xff70f0, intensity: 90, dur: 0.25, range: 6 });
      fx.sound('charge', e.x, e.z, 0.5, 0.5);
    },
  },
  // Hex Ward: a violet flash where it lands, and its ring of reach a moment.
  hexWard: {
    cast(s, e) {
      s.fx.sound('rise', e.x, e.z, 0.4, 0.5);
    },
    impact(s, e) {
      const fx = s.fx, y = s.heightAt(e.x, e.z), r = ABILITIES.hexWard.radius;
      fx.shockwave(e.x, y + 0.08, e.z, { size: r * 2.2, color: [2.0, 0.6, 2.4], alpha: 0.8, life: 0.7 });
      fx.flare(e.x, y + 1.1, e.z, { size: 1.6, color: [2.6, 1.0, 2.8], alpha: 0.9, life: 0.2 });
      fx.dust(e.x, y + 0.1, e.z, { n: 4, size: 0.6, speed: 1.4 });
      fx.light(e.x, y + 1.2, e.z, { color: 0xff70f0, intensity: 100, dur: 0.35, range: 8 });
    },
  },
  // Dominate wearing off (or taken): the unit shakes off a burst of violet threads.
  dominate: {
    impact(s, e) {
      const fx = s.fx, t = e.ids?.[0] !== undefined ? s.seen.get(e.ids[0]) : undefined, at = chest(s, t ?? e, 1.0);
      fx.flare(at[0], at[1], at[2], { size: 1.6, color: [2.4, 0.8, 2.6], alpha: 0.9, life: 0.2 });
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        fx.mote(at[0], at[1], at[2], { vel: [Math.cos(a) * 2, fx.rr(0.5, 1.5), Math.sin(a) * 2], life: fx.rr(0.3, 0.6), size: 0.05, color: [2.4, 0.9, 2.6], drag: 2 });
      }
      fx.sound('zap', e.x, e.z, 0.5, 0.6);
    },
  },

  // ---- The Frost Jotun
  // Its stomp: a ring of frost the width of its reach, and the ground shakes.
  stomp: {
    impact(s, e) {
      const fx = s.fx, y = s.heightAt(e.x, e.z), r = RULES.stomp.radius * 2.2;
      fx.shockwave(e.x, y + 0.08, e.z, { size: r, color: [0.7, 1.5, 3], alpha: 0.9, life: 1.0 });
      fx.dust(e.x, y + 0.1, e.z, { n: 14, size: 1.8, speed: 3.4 });
      for (let i = 0; i < 28; i++) {
        const a = (i / 28) * Math.PI * 2;
        fx.mote(e.x + Math.cos(a) * 1.2, y + 0.2, e.z + Math.sin(a) * 1.2, { vel: [Math.cos(a) * 4, fx.rr(0.5, 1.6), Math.sin(a) * 4], life: fx.rr(0.4, 0.8), size: 0.06, color: [1, 1.7, 2.8], drag: 2.5 });
      }
      fx.shake(0.7, 1.4);
      fx.sound('bossStep', e.x, e.z, 1.2, 1);
    },
  },
};

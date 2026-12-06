// Named effects over the legacy particle and sprite code (client/engine/legacy/40-fx.js).
//
// The legacy calls are long runs of positional numbers (a sprite is fifteen of
// them). These helpers give the common ones names and option objects, and pass
// the very same numbers through, so the picture is unchanged. Colours are HDR
// RGB: above 1 blooms.

import type { LegacyEngine } from 'virtual:legacy-engine';

export type Rgb = readonly [number, number, number];
export type Vec3 = readonly [number, number, number];

/** Sprite looks drawn by the additive sprite shader (SPR_FRAG_ADD's `type`). */
const SPRITE = { glow: 0, haze: 2, ring: 4, flare: 5 } as const;

/** A sprite drawn this frame only. `size` is its width and height, or [width, height]. */
export interface SpriteOpts {
  size: number | readonly [number, number];
  color: Rgb;
  alpha: number;
}

/** A sprite that plays out on its own over `life` seconds. `grow`: how much wider it ends up. */
export interface TimedOpts extends SpriteOpts {
  life: number;
  grow?: number;
}

/** One particle: a glowing mote that fades out as it goes. */
export interface MoteOpts {
  vel: Vec3;
  life: number;
  size: number;
  color: Rgb;
  /** Air drag, per second. */
  drag?: number;
  /** Upward pull (buoyant fire). */
  rise?: number;
  /** Gravity. */
  grav?: number;
  /** Drift sideways on noise, and flicker. */
  wob?: number;
}

export interface SparkOpts {
  n: number;
  speed: number;
  color: Rgb;
  /** Default 0.07. */
  size?: number;
  /** Default 9. */
  grav?: number;
}

export interface BoltOpts {
  life: number;
  color: Rgb;
  width: number;
}

export interface LightOpts {
  /** 0xRRGGBB. */
  color: number;
  intensity: number;
  /** Seconds to fade out. */
  dur: number;
  range: number;
}

export interface DustOpts {
  n: number;
  size: number;
  /** Outward speed (default 1.3). */
  speed?: number;
  /** Opacity (default 0.5). */
  alpha?: number;
}

export interface SmokeOpts {
  vel: Vec3;
  life: number;
  size: number;
  /** How much bigger a puff gets as it ages. */
  grow: number;
  color: Rgb;
  alpha: number;
  drag?: number;
}

function wh(size: SpriteOpts['size']): readonly [number, number] {
  return typeof size === 'number' ? [size, size] : size;
}

export class Fx {
  constructor(private readonly E: LegacyEngine) {}

  /** A uniform random number in [a, b), from the renderer's own generator. */
  rr(a: number, b: number): number {
    return this.E.rr(a, b);
  }

  /** A uniform random number in [0, 1). */
  rnd(): number {
    return this.E.rnd();
  }

  // ---------------------------------------------- sprites, for this frame only

  private sprite(type: number, x: number, y: number, z: number, o: SpriteOpts, age = 0, ground = 0): void {
    const [w, h] = wh(o.size), c = o.color;
    this.E.FX.add.push(x, y, z, w, h, 0, 0, c[0], c[1], c[2], o.alpha, type, 0, age, ground);
  }

  /** A point of light with a hot centre: eyes, sparks, arrowheads. */
  glow(x: number, y: number, z: number, o: SpriteOpts): void {
    this.sprite(SPRITE.glow, x, y, z, o);
  }

  /** A wide, soft glow: the light thrown around something bright, or an aura. */
  haze(x: number, y: number, z: number, o: SpriteOpts): void {
    this.sprite(SPRITE.haze, x, y, z, o);
  }

  /** A thin ring lying flat on the ground. */
  groundRing(x: number, y: number, z: number, o: SpriteOpts): void {
    // The ring sprite expands with age; frozen at this age it is a steady ring at about 0.8 of its size.
    this.sprite(SPRITE.ring, x, y, z, o, 0.52, 1);
  }

  /** A glowing streak from `a`, `width` wide there, tapering to nothing at `b`. */
  streak(a: Vec3, b: Vec3, o: { width: number; color: Rgb; alpha: number }): void {
    const c = o.color;
    this.E.FX.segs.push(a[0], a[1], a[2], o.width, b[0], b[1], b[2], 0, c[0], c[1], c[2], o.alpha);
  }

  // ---------------------------------------------- effects that play out

  private timed(type: number, x: number, y: number, z: number, o: TimedOpts, ground: boolean): void {
    const [w, h] = wh(o.size), c = o.color;
    this.E.fxTimed(type, x, y, z, w, h, c[0], c[1], c[2], o.alpha, o.life, { ground, grow: o.grow });
  }

  /** A soft glow that fades out. */
  glint(x: number, y: number, z: number, o: TimedOpts): void {
    this.timed(SPRITE.haze, x, y, z, o, false);
  }

  /** A star-shaped flash that fades out. */
  flare(x: number, y: number, z: number, o: TimedOpts): void {
    this.timed(SPRITE.flare, x, y, z, o, false);
  }

  /** A ring on the ground that spreads out from the middle and fades. */
  shockwave(x: number, y: number, z: number, o: TimedOpts): void {
    this.timed(SPRITE.ring, x, y, z, o, true);
  }

  mote(x: number, y: number, z: number, o: MoteOpts): void {
    const v = o.vel, c = o.color;
    this.E.fxPart(x, y, z, v[0], v[1], v[2], o.life, o.size, c[0], c[1], c[2], o);
  }

  /** `n` sparks thrown out in all directions, streaking and bouncing. */
  sparks(x: number, y: number, z: number, o: SparkOpts): void {
    const c = o.color;
    this.E.fxSparks(x, y, z, o.n, o.speed, c[0], c[1], c[2], { size: o.size, grav: o.grav });
  }

  /** Embers rising from a box `spread` wide. */
  embers(x: number, y: number, z: number, n: number, spread: number): void {
    this.E.fxEmbers(x, y, z, n, spread);
  }

  /** Puffs of dust kicked out sideways. */
  dust(x: number, y: number, z: number, o: DustOpts): void {
    this.E.fxDust(x, y, z, o.n, o.size, { speed: o.speed, a: o.alpha });
  }

  smoke(x: number, y: number, z: number, o: SmokeOpts): void {
    const v = o.vel, c = o.color;
    this.E.fxSmoke(x, y, z, v[0], v[1], v[2], o.life, o.size, o.grow, c[0], c[1], c[2], o.alpha, { drag: o.drag });
  }

  /** Fireball, flash, sparks, smoke and a shake; `scale` 1 is a cannon shell. */
  explosion(x: number, y: number, z: number, scale: number): void {
    this.E.fxExplosion(x, y, z, scale);
  }

  /** A jagged electric arc from `a` to `b`, re-jagged every few frames. */
  bolt(a: Vec3, b: Vec3, o: BoltOpts): void {
    this.E.fxBolt(a, b, o.life, o.color, o.width);
  }

  /** A real light that flares up and dies away. */
  light(x: number, y: number, z: number, o: LightOpts): void {
    this.E.lightFlash(x, y, z, o.color, o.intensity, o.dur, o.range);
  }

  /** Shake the camera, by `amount` on top of any shake already going, up to `max`. */
  shake(amount: number, max: number): void {
    this.E.FX.shake = Math.min(max, this.E.FX.shake + amount);
  }

  /** A sound from a place in the world. `vary` picks the take or pitch, 0 to 1. */
  sound(name: string, x: number, z: number, gain: number, vary?: number): void {
    this.E.sfx(name, x, z, gain, vary);
  }
}

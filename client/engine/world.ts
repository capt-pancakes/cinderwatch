// The renderer, driven by backend snapshots.
//
// The legacy engine (client/engine/legacy, loaded through the
// `virtual:legacy-engine` plugin) owns the scene: terrain, lighting, post
// effects, particles and the instanced character rigs. Only client/engine/
// talks to it. It knows nothing about game rules: it is handed units already
// smoothed between ticks, plus the events of each tick, and turns them into
// poses, effects and a camera.
//
// World is the conductor. What things look like lives in tables beside it:
// rigs.ts (each kind of unit), spells.ts (each ability), buffs.ts (each buff),
// projectiles.ts (each kind of shot), with fx.ts naming the effects they use.

import * as THREE from 'three';
import { createLegacyEngine, type LegacyEngine } from 'virtual:legacy-engine';
import { unitDef } from '../../shared/data/units';
import type { MapSpec } from '../../shared/map/spec';
import { NEUTRAL, type EntityId, type FogState, type SimEvent, type UnitState } from '../../shared/protocol';
import { drawBuffs } from './buffs';
import { Fog } from './fog';
import type { Rgb } from './fx';
import { Overlays, type Aim, type HealthBar, type Intent, type Zone } from './overlays';
import { pose } from './pose';
import { Projectiles } from './projectiles';
import { barTop, deathFx, drawRig, makeView } from './rigs';
import { SPELLS, type CastEvent } from './spells';
import { Stage, type DrawProjectile, type DrawUnit, type TorchLight } from './stage';
import { Structures } from './structures';

export type { Aim, DrawProjectile, DrawUnit, HealthBar };

/** The zoom a match starts at: close enough to see your hero and the towers near it (the wheel goes 0.6 to 2.8). */
export const DEFAULT_ZOOM = 1.5;

export class World {
  readonly E: LegacyEngine;
  readonly map: MapSpec;
  /** Board terrain height, for picking and overlays. */
  readonly heightAt: (x: number, z: number) => number;
  readonly bars: HealthBar[];
  /** Set by the frontend while an ability is being aimed. */
  aim: Aim | null = null;
  /** What the player's hero is up to, for the target ring and the attack-move flag. */
  intent: Intent | null = null;
  /** A Commander's base zone, ringed on the ground (set by main.ts). */
  zone: Zone | null = null;
  private readonly B: LegacyEngine;
  private readonly s: Stage;
  private readonly structures: Structures;
  private readonly projectiles = new Projectiles();
  private readonly overlays: Overlays;
  private readonly fog: Fog;
  private readonly moonPos: number[];
  private lastHorn = -99;
  private readonly hud: HTMLCanvasElement;
  /** A pale light over each jungle camp while something lives in it, so camps can be found at night. */
  private readonly campLights: TorchLight[];
  /** Braziers on the home plateaus (the board's fires): a flame drawn live, and a warm light. */
  private readonly braziers: { x: number; y: number; z: number; size: number; light: TorchLight }[];
  /** Zoom eases toward this. */
  private zoomTo = DEFAULT_ZOOM;

  /** `team`: whose side we are on (for friend and foe colours). */
  constructor(map: MapSpec, biome = 0, team = 0) {
    this.overlays = new Overlays(team);
    const E = (this.E = createLegacyEngine({ UI: {} }));
    this.map = map;
    E.initRenderer();
    E.initMaterials();
    E.resizeRenderer();
    E.initLights();
    E.initFX();
    E.initWeather();
    E.initKits();
    const B = (this.B = E.buildMobaBoard(map, biome));
    E.G.B = B;
    E.R.scene.add(B.group);
    E.setBiomeLook(B, true);
    this.moonPos = [...E.LT.moon.position.toArray()];
    E.FX.groundAt = B.heightAt;
    E.LT.beaconBase = 520; // the old board's beacon lit the whole slab; here it marks your base
    this.heightAt = B.heightAt;
    this.s = new Stage(E, B.heightAt, biome);
    this.structures = new Structures(map, B);
    this.fog = new Fog(E);
    this.bars = this.overlays.bars;
    E.CAM.yaw = 0; // your base bottom left, theirs top right
    E.CAM.elev = (44 * Math.PI) / 180;
    E.CAM.zoom = DEFAULT_ZOOM;
    this.campLights = (map.camps ?? []).map((c, i) => ({ lI: 14, lx: c.x, ly: B.heightAt(c.x, c.z) + 2.6, lz: c.z, alive: true, lseed: i * 1.7, lCol: 0x9ec4ff }));
    this.braziers = (B.fires as { x: number; y: number; z: number; size: number }[]).map((f, i) => ({ ...f, light: { lI: 16, lx: f.x, ly: f.y + 0.6, lz: f.z, alive: true, lseed: 3 + i * 2.3, lCol: 0xff9a48 } }));
    this.hud = document.getElementById('hud') as HTMLCanvasElement;
    window.addEventListener('resize', () => E.resizeRenderer());
    // Browsers only allow sound after the player does something.
    const unlock = (): void => { E.AU.unlock(); };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
  }

  get camera(): THREE.OrthographicCamera {
    return this.E.R.cam;
  }

  // ------------------------------------------------------------ events

  /** Effects for one tick's events. Call before draw() for that tick. */
  event(e: SimEvent): void {
    const s = this.s, fx = s.fx, CAM = this.E.CAM;
    if (e.t === 'hit') {
      if (e.over) return; // a burn ticking: drawn from the buff
      this.onHit(e);
    } else if (e.t === 'attack') {
      this.structures.attack(e.src, e.dst);
    } else if (e.t === 'death') {
      this.kill(e.id);
    } else if (e.t === 'spawn') {
      // A wave is several spawns in one tick: one horn for all of them.
      if (s.t - this.lastHorn > 5) { this.lastHorn = s.t; fx.sound('horn', CAM.x, CAM.z, 0.6); }
    } else if (e.t === 'cast') {
      this.onCast(e);
    } else if (e.t === 'impact') {
      SPELLS[e.ability]?.impact?.(s, e);
    } else if (e.t === 'level') {
      const u = s.seen.get(e.id);
      if (u) {
        // A golden ring spreading out, and motes rising.
        const y = this.heightAt(u.x, u.z);
        fx.shockwave(u.x, y + 0.06, u.z, { size: 3.2, color: [2.6, 1.9, 0.6], alpha: 1, life: 0.8 });
        for (let i = 0; i < 24; i++) fx.mote(u.x + fx.rr(-0.4, 0.4), y + fx.rr(0.1, 1.8), u.z + fx.rr(-0.4, 0.4), { vel: [0, fx.rr(1, 3), 0], life: fx.rr(0.5, 1), size: 0.06, color: [2.6, 2.0, 0.7], drag: 1 });
        fx.sound('buildDone', u.x, u.z, 0.8);
      }
    } else if (e.t === 'gold') {
      fx.sound('coin', e.x, e.z, 0.7, fx.rnd());
    } else if (e.t === 'boss') {
      fx.sound(e.action === 'spawn' ? 'roar' : 'bossDie', CAM.x, CAM.z, 1, e.action === 'spawn' ? 0.2 : 1);
    } else if (e.t === 'order') {
      // A Commander's order: a flash on its target (a tower, a hero, a creep) or where it was given; lane spawns are heard by their horn.
      const t = e.target === undefined ? undefined : s.seen.get(e.target);
      if (!t && e.lane >= 0) return;
      const x = t?.x ?? e.x, z = t?.z ?? e.z, y = this.heightAt(x, z), up = t?.kind === 'tower' ? 4.2 : 1.2;
      const col: [number, number, number] = e.key === 'dominate' ? [2.4, 0.8, 2.6] : e.key === 'overcharge' ? [1.6, 2.2, 3.2] : [2.8, 2.1, 0.7];
      fx.shockwave(x, y + 0.07, z, { size: 2.6, color: col, alpha: 0.8, life: 0.6 });
      fx.flare(x, y + up, z, { size: 2, color: col, alpha: 0.9, life: 0.2 });
      fx.sound(e.key === 'dominate' ? 'zap' : 'horn', x, z, 0.5, 0.5);
    } else if (e.t === 'victory') {
      fx.sound(e.team === 0 ? 'hornBoss' : 'beaconOut', CAM.x, CAM.z, 1);
    }
  }

  private onHit(e: Extract<SimEvent, { t: 'hit' }>): void {
    const s = this.s, fx = s.fx, dst = s.seen.get(e.dst), v = s.views.get(e.dst);
    if (v) { v.e.flash = 1; v.e.flinch = 1; }
    if (!dst) return;
    if (e.absorbed && !e.amount) {
      // All soaked by a shield: a glint, no blood.
      fx.glint(dst.x, this.heightAt(dst.x, dst.z) + 0.9, dst.z, { size: 1.4, color: [1.2, 1.4, 2.4], alpha: 0.8, life: 0.15 });
      return;
    }
    const y = this.heightAt(dst.x, dst.z) + (unitDef(dst.kind).category === 'structure' ? 2 : 0.8);
    const src = s.seen.get(e.src);
    const ranged = !!src && !!unitDef(src.kind).attack?.projectileSpeed;
    fx.sparks(dst.x, y, dst.z, { n: ranged ? 5 : 7, speed: 3, color: [3, 1.5, 0.4], size: 0.055, grav: 6 });
    if (ranged) fx.glint(dst.x, y, dst.z, { size: 0.9, color: [1.6, 0.8, 0.25], alpha: 0.8, life: 0.12 });
    if (ranged) fx.sound('arrowHit', dst.x, dst.z, 0.5, fx.rnd());
    else fx.sound(dst.team === 1 ? 'clash' : 'slash', dst.x, dst.z, 0.45, fx.rnd());
  }

  private onCast(e: CastEvent): void {
    const s = this.s, v = s.views.get(e.src), spell = SPELLS[e.ability];
    if (v) {
      v.castHold = 0.35;
      if (spell?.swing) v.strike = { key: e.ability, t: 0 };
    }
    spell?.cast?.(s, e, s.seen.get(e.src));
  }

  /** The player's own shop and bag: a sound, and a glow on the hero for a used item. */
  itemFx(action: 'buy' | 'sell' | 'use', at?: { x: number; z: number }, color: Rgb = [0.5, 1.6, 0.6]): void {
    const fx = this.s.fx, CAM = this.E.CAM;
    if (action === 'buy') fx.sound('coin', CAM.x, CAM.z, 0.8, 0.9);
    else if (action === 'sell') fx.sound('sell', CAM.x, CAM.z, 0.8);
    else if (at) {
      const y = this.heightAt(at.x, at.z);
      for (let i = 0; i < 16; i++) fx.mote(at.x + fx.rr(-0.5, 0.5), y + fx.rr(0.2, 1.4), at.z + fx.rr(-0.5, 0.5), { vel: [0, fx.rr(0.8, 2), 0], life: fx.rr(0.5, 0.9), size: 0.05, color, drag: 1 });
      fx.sound('ignite', at.x, at.z, 0.5, 0.8);
    }
  }

  private kill(id: EntityId): void {
    const s = this.s, last = s.seen.get(id), v = s.views.get(id);
    if (v && last) {
      pose(s, v, last, 0);
      deathFx(s, v, last);
      if (v.light) v.light.alive = false;
      s.views.delete(id);
    }
    this.structures.kill(s, id);
    s.seen.delete(id);
  }

  // ------------------------------------------------------------ drawing

  /** The viewer's fog of war, from the latest snapshot. */
  setFog(f: FogState | undefined): void {
    this.fog.set(f);
  }

  /** How clear the fog is at a point (0 fogged, 1 in sight), as drawn. */
  clearAt(x: number, z: number): number {
    return this.fog.clearAt(x, z);
  }

  /** The fog as drawn, for the minimap. */
  get fogShown(): { grid: FogState; shown: Float32Array } | null {
    return this.fog.shown;
  }

  /** Draw one frame. `units` and `projectiles` are already smoothed. */
  draw(dt: number, units: readonly DrawUnit[], projectiles: readonly DrawProjectile[], focus: { x: number; z: number }): void {
    const E = this.E, s = this.s;
    s.t += dt;
    E.G.t = s.t;
    E.SH.uTime.value = s.t;
    E.beginParts();
    this.bars.length = 0;
    E.updateFX(dt, s.t);

    this.fog.draw(dt);
    const torches: object[] = [];
    // Units that left the snapshot without dying went into the fog: they just go.
    const here = new Set(units.map((u) => u.id));
    for (const [id, v] of s.views) {
      if (here.has(id)) continue;
      if (v.light) v.light.alive = false;
      s.views.delete(id);
      s.seen.delete(id);
    }
    for (const u of units) {
      s.seen.set(u.id, u);
      if (u.kind === 'tower' || u.kind === 'core') this.structures.draw(s, u, dt);
      else this.drawUnit(u, dt, torches);
      const def = unitDef(u.kind), v = s.views.get(u.id);
      const top = u.kind === 'tower' ? 5.2 : u.kind === 'core' ? 10.2 : barTop(v ?? u, v?.e.scale ?? 1);
      this.bars.push({
        x: u.x, y: this.heightAt(u.x, u.z) + top, z: u.z,
        frac: Math.max(0, u.hp / u.hpMax), team: u.team,
        hero: def.category === 'hero', structure: def.category === 'structure' || u.kind === 'jotun',
        invulnerable: u.invulnerable, full: u.hp >= u.hpMax,
      });
    }

    for (const [i, c] of (this.map.camps ?? []).entries()) {
      // (A patrol has no one place to light.)
      if (!c.path && units.some((u) => u.team === NEUTRAL && Math.abs(u.x - c.x) < 6 && Math.abs(u.z - c.z) < 6)) torches.push(this.campLights[i]!);
    }

    this.drawBraziers(dt, torches);
    this.projectiles.draw(s, projectiles, dt, torches);
    s.flights.draw(s, dt);
    this.overlays.draw(s, dt, this.intent, this.aim, this.zone);

    E.updateDebris(dt, E.FX.groundAt, () => {});

    // Camera and lights.
    const CAM = E.CAM;
    CAM.zoom = E.damp(CAM.zoom, this.zoomTo, 12, dt);
    CAM.x = focus.x; CAM.z = focus.z; CAM.y = 0.4;
    // The moon's shadow map only covers ±31 units: carry it with the view.
    E.LT.moon.position.set(this.moonPos[0]! + CAM.x, this.moonPos[1]!, this.moonPos[2]! + CAM.z);
    E.LT.moon.target.position.set(CAM.x, 0, CAM.z);
    E.LT.moon.target.updateMatrixWorld();
    E.updateLights(dt, s.t, CAM.x, CAM.z);
    E.updateTorchLights(dt, torches, CAM.x, CAM.z);
    E.collectMistLights();
    E.endParts();
    E.endFX();

    if (E.AU.ready) E.AU.setAmbience(Math.min(1, 0.35 + this.structures.lit * 0.06), Math.min(1, 0.5 * this.B.bio.wind), 0);
    E.AU.update(dt);
    E.R.frameDt = dt;
    E.R.fade = Math.min(1, E.R.fade + dt * 1.6);
    E.applyCamera();
    E.R.dofD = 22; // applyCamera measures this from the old 36-unit board
    E.renderFrame();
    const c = this.hud.getContext('2d');
    if (c) this.overlays.drawHud(c, E.R, (x, y, z) => this.project(x, y, z), dt);
  }

  /** A unit drawn as a rig: posed, with its buffs, its spell wind-up and the light a hero carries. */
  /** The home braziers near the camera: a glow, tongues of flame, the odd ember, and their light. */
  private drawBraziers(dt: number, torches: object[]): void {
    const fx = this.s.fx, CAM = this.E.CAM;
    for (const b of this.braziers) {
      if (Math.abs(b.x - CAM.x) > 30 || Math.abs(b.z - CAM.z) > 30) continue;
      const k = 0.85 + 0.15 * Math.sin(this.s.t * 11 + b.light.lseed);
      fx.glow(b.x, b.y + 0.15, b.z, { size: b.size * 1.6 * k, color: [3, 1.5, 0.45], alpha: 0.75 });
      fx.glow(b.x, b.y + 0.05, b.z, { size: b.size * 3.2, color: [1.2, 0.5, 0.15], alpha: 0.25 });
      if (fx.rnd() < dt * 26) fx.mote(b.x + fx.rr(-0.15, 0.15), b.y, b.z + fx.rr(-0.15, 0.15), { vel: [fx.rr(-0.15, 0.15), fx.rr(0.9, 1.8), fx.rr(-0.15, 0.15)], life: fx.rr(0.25, 0.45), size: fx.rr(0.1, 0.18) * b.size * 2, color: [3, 1.3, 0.35], drag: 1.5 });
      if (fx.rnd() < dt * 3) fx.embers(b.x, b.y + 0.2, b.z, 1, 0.2);
      torches.push(b.light);
    }
  }

  private drawUnit(u: DrawUnit, dt: number, torches: object[]): void {
    const s = this.s;
    let v = s.views.get(u.id);
    if (!v) s.views.set(u.id, (v = makeView(s, u)));
    pose(s, v, u, dt);
    drawRig(s, v);
    // A hero stands in a faint green ring, so you can pick heroes out of a crowd.
    if (v.hero) s.fx.groundRing(u.x, v.e.y + 0.06, u.z, { size: 1.9, color: [0.5, 0.9, 0.35], alpha: 0.35 });
    drawBuffs(s, u, v, dt);
    if (u.casting) SPELLS[u.casting]?.windup?.(s, u, v);
    if (v.light) {
      v.light.lx = u.x; v.light.ly = v.e.y + 2.2; v.light.lz = u.z;
      torches.push(v.light);
    }
  }

  // ------------------------------------------------------------ overlay

  /** Screen position, in CSS pixels, of a world point. */
  project(x: number, y: number, z: number): { x: number; y: number } {
    const v = this.E._pv ?? (this.E._pv = new THREE.Vector3());
    (v as THREE.Vector3).set(x, y, z).project(this.camera);
    return { x: (v.x * 0.5 + 0.5) * window.innerWidth, y: (1 - (v.y * 0.5 + 0.5)) * window.innerHeight };
  }

  /** Show an order: a ring that closes in on the spot (or on the unit attacked). */
  marker(x: number, z: number, kind: 'move' | 'attack' | 'attackMove', id?: EntityId): void {
    this.overlays.marker(x, z, kind, id);
  }

  /** Text that floats up from a world point and fades: gold for a kill, experience. */
  float(x: number, z: number, text: string, color: string, big = false, up = 1.6): void {
    this.overlays.float(x, this.heightAt(x, z) + up, z, text, color, big);
  }

  // ------------------------------------------------------------ picking

  private readonly ray = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();

  /** The world ray under a screen point (CSS pixels). */
  private rayAt(sx: number, sy: number): THREE.Ray {
    this.ndc.set((sx / window.innerWidth) * 2 - 1, -(sy / window.innerHeight) * 2 + 1);
    this.ray.setFromCamera(this.ndc, this.camera);
    return this.ray.ray;
  }

  /** The point on the terrain under a screen point. */
  groundAt(sx: number, sy: number): { x: number; z: number } | null {
    const r = this.rayAt(sx, sy), o = r.origin, d = r.direction;
    if (d.y > -1e-4) return null;
    let h = 0, x = 0, z = 0;
    for (let i = 0; i < 4; i++) {
      const s = (h - o.y) / d.y;
      x = o.x + d.x * s; z = o.z + d.z * s;
      h = this.heightAt(x, z);
    }
    return { x, z };
  }

  /** The unit drawn under a screen point, if any: tested against an upright capsule per unit. */
  unitAt(sx: number, sy: number, units: readonly UnitState[], filter: (u: UnitState) => boolean): UnitState | undefined {
    const r = this.rayAt(sx, sy), o = r.origin, d = r.direction;
    let best: UnitState | undefined, bestD = Infinity;
    for (const u of units) {
      if (!filter(u)) continue;
      const def = unitDef(u.kind), g = this.heightAt(u.x, u.z), top = u.kind === 'tower' ? 4.5 : u.kind === 'core' ? 8 : 1.5;
      const rad = Math.max(0.55, def.radius + 0.25);
      for (let k = 0; k <= 4; k++) {
        const y = g + (top * k) / 4, s = (y - o.y) / d.y;
        const dd = Math.hypot(o.x + d.x * s - u.x, o.z + d.z * s - u.z);
        if (dd < rad && dd < bestD) { bestD = dd; best = u; }
      }
    }
    return best;
  }

  /** The current zoom (higher is closer; DEFAULT_ZOOM at the start). */
  get zoom(): number {
    return this.E.CAM.zoom;
  }

  /** Zoom in or out, keeping within sensible limits. It eases there over a few frames. */
  zoomBy(f: number, free = false): void {
    this.zoomTo = free ? this.zoomTo * f : Math.min(2.8, Math.max(0.6, this.zoomTo * f));
    if (free) this.E.CAM.zoom = this.zoomTo;
  }
}


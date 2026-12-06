// The Cinderwatch renderer, driven by backend snapshots.
//
// The legacy engine (client/engine/legacy, loaded through the
// `virtual:legacy-engine` plugin) owns the scene: terrain, lighting, post
// effects, particles and the instanced character rigs. This file is the only
// place that talks to it. It knows nothing about game rules: it is handed
// units already smoothed between ticks, plus the events of each tick, and
// turns them into poses, effects and a camera.

import * as THREE from 'three';
import { createLegacyEngine, type LegacyEngine } from 'virtual:legacy-engine';
import { abilityDef, ABILITIES } from '../../shared/data/abilities';
import { RULES } from '../../shared/data/rules';
import { unitDef } from '../../shared/data/units';
import type { MapSpec } from '../../shared/map/spec';
import { NEUTRAL, type EntityId, type FogState, type SimEvent, type Team, type UnitState, type UnitTeam } from '../../shared/protocol';

/** A unit as the renderer sees it: a snapshot unit, smoothed. */
export interface DrawUnit extends UnitState {
  /** Ground speed this frame, world units per second. */
  speed: number;
}
export interface DrawProjectile {
  id: EntityId;
  src: EntityId;
  target: EntityId;
  x: number;
  z: number;
  /** A reaping shot (Reap). */
  reap?: true;
}

// Rig entity: the bag of pose fields rigHuman() reads.
interface Rig {
  x: number; y: number; z: number; yaw: number;
  ph: number; mv: number; atk: number; flash: number; flinch: number; scale: number;
  tint: number[] | null; weapon: unknown; wScale: number; shield: unknown;
  bow?: boolean; draw?: number; pitch?: number; helm?: boolean; plate?: boolean; heavy?: boolean;
  cast?: number; staff?: boolean; hood?: boolean; robe?: boolean; torch?: boolean;
}
interface UnitView {
  kind: string;
  team: UnitTeam;
  e: Rig;
  hero: boolean;
  /** Seconds left of the follow-through after a cast went off. */
  castHold: number;
  /** Shield Bash's swing: time since the bash landed, or -1. */
  bashT: number;
  /** Light the hero carries, in the legacy torch-light pool. */
  light?: { lI: number; lx: number; ly: number; lz: number; alive: boolean; lseed: number; lCol: number };
}
interface TowerView {
  t: LegacyTower;
  team: Team;
  aim: EntityId | null;
  aimT: number;
  windup: number;
  animT: number;
  attacking: boolean;
}
interface CoreView {
  mesh: THREE.Mesh;
  x: number; y: number; z: number;
  flame: { on: number };
}
interface ArrowView {
  x0: number; y0: number; z0: number;
  dist0: number;
  big: boolean;
  /** A Gravecaller's bolt: green soul-fire, not a flaming arrow; a reaping one is a skull. */
  soul: boolean;
  reap: boolean;
  ember: number;
  x: number; y: number; z: number;
  dx: number; dy: number; dz: number;
  lI: number; lx: number; ly: number; lz: number; alive: boolean; lseed: number; lCol: number;
}
// Only the parts of the legacy Tower class used here.
interface LegacyTower {
  x: number; y: number; z: number; yaw: number;
  bt: number; tEnd: number; lvl: number; appear: number;
  group: THREE.Group;
  em: { on: number; alive: boolean; r: number; g: number; b: number; I: number };
  flame: { on: number; r: number; g: number; b: number } | null;
  flame2: { on: number; r: number; g: number; b: number } | null;
  archers: { l: number[]; yaw: number; draw: number; e: Rig }[];
  update(dt: number): void;
  w(l: number[], out: { x: number; y: number; z: number }): { x: number; y: number; z: number };
  clearModel(keep: boolean): void;
}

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
interface Lob { x0: number; y0: number; z0: number; x: number; z: number; t: number; T: number; sm: number }
/** Soul Drain's skull, leaping along its chain: `pts` from the caster's hand to each victim in turn. */
interface Skull { pts: number[][]; src: number; leg: number; t: number; sm: number }
interface Fall { x: number; z: number; r: number; t: number; T: number }

const TEAM_FIRE = [[1, 0.56, 0.26], [0.26, 0.5, 1]] as const;
const SKEL_EYE = [0.058, 0.185, 0.152, 0.07] as const;
/** Jungle creatures: the bestiary rig each is drawn with, its size, eyes (offset and size, colour) and how it dies. */
type Eye = readonly [number, number, number, number];
type Rgb = readonly [number, number, number];
const BEASTS: Record<string, { scale: number; eye: Eye; glow: Rgb; tint: number[] | null; death: 'fur' | 'bug' | 'rock'; top: number }> = {
  wolf: { scale: 1.25, eye: [0.05, 0.27, 0.63, 0.04], glow: [3.4, 2.6, 0.3], tint: [0.8, 0.8, 0.9], death: 'fur', top: 1.15 },
  spider: { scale: 1.9, eye: [0.05, 0.055, 0.19, 0.035], glow: [3.4, 0.3, 0.2], tint: [0.6, 0.55, 0.6], death: 'bug', top: 0.95 },
  golem: { scale: 1.6, eye: [0.04, 0.1, 0.17, 0.05], glow: [3.2, 2.6, 1.6], tint: null, death: 'rock', top: 2.1 },
  // The boss: the bestiary's Frost Jotun, an ogre with an ice club. Shatters like ice.
  jotun: { scale: 3.4, eye: [0.055, 0.125, 0.15, 0.06], glow: [0.8, 2.4, 4], tint: [0.75, 1.0, 2.6], death: 'rock', top: 4.6 },
};

export class World {
  readonly E: LegacyEngine;
  readonly map: MapSpec;
  /** Board terrain height, for picking and overlays. */
  readonly heightAt: (x: number, z: number) => number;
  readonly bars: HealthBar[] = [];
  private readonly B: LegacyEngine;
  private readonly units = new Map<EntityId, UnitView>();
  private readonly towers = new Map<EntityId, TowerView>();
  private readonly cores = new Map<EntityId, CoreView>();
  private readonly arrows = new Map<EntityId, ArrowView>();
  private readonly lastSeen = new Map<EntityId, DrawUnit>();
  private readonly moonPos: number[];
  private nextEmitter = 0;
  private t = 0;
  private lastHorn = -99;
  private readonly hud: HTMLCanvasElement;
  private readonly lobs: Lob[] = [];
  private readonly skulls: Skull[] = [];
  private readonly falls: Fall[] = [];
  /** A pale light over each jungle camp while something lives in it, so camps can be found at night. */
  private readonly campLights: { lI: number; lx: number; ly: number; lz: number; alive: boolean; lseed: number; lCol: number }[];
  /** Set by the frontend while an ability is being aimed. */
  aim: Aim | null = null;
  /** Order markers: a ring that snaps shut where you clicked. */
  private readonly markers: { x: number; z: number; kind: 'move' | 'attack' | 'attackMove'; t: number; id?: EntityId }[] = [];
  /** Floating text: gold, experience. World position, rising as it fades. */
  private readonly floats: { x: number; y: number; z: number; text: string; color: string; t: number; big: boolean }[] = [];
  /** What the player's hero is up to, for the target ring and the attack-move flag. */
  intent: { target?: EntityId; goal?: { t: 'move' | 'attackMove'; x: number; z: number } } | null = null;
  /** Zoom eases toward this. */
  private zoomTo = 1;
  /** Fog of war: the latest from the backend, and what is drawn, easing toward it. */
  private fog: { want: Uint8Array; shown: Float32Array; tex: THREE.DataTexture; grid: FogState } | null = null;

  constructor(map: MapSpec, private readonly biome = 0) {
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
    E.CAM.yaw = 0; // your base bottom left, theirs top right
    E.CAM.elev = (44 * Math.PI) / 180;
    E.CAM.zoom = 1;
    this.campLights = (map.camps ?? []).map((c, i) => ({ lI: 14, lx: c.x, ly: B.heightAt(c.x, c.z) + 2.6, lz: c.z, alive: true, lseed: i * 1.7, lCol: 0x9ec4ff }));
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
    const E = this.E;
    if (e.t === 'hit') {
      const dst = this.lastSeen.get(e.dst), v = this.units.get(e.dst);
      if (e.over) return; // a burn ticking: drawn from the buff
      if (v) { v.e.flash = 1; v.e.flinch = 1; }
      if (!dst) return;
      if (e.absorbed && !e.amount) {
        // All soaked by a shield: a glint, no blood.
        const y = this.heightAt(dst.x, dst.z) + 0.9;
        E.fxTimed(2, dst.x, y, dst.z, 1.4, 1.4, 1.2, 1.4, 2.4, 0.8, 0.15);
        return;
      }
      const y = this.heightAt(dst.x, dst.z) + (unitDef(dst.kind).category === 'structure' ? 2 : 0.8);
      const src = this.lastSeen.get(e.src);
      const ranged = !!src && !!unitDef(src.kind).attack?.projectileSpeed;
      E.fxSparks(dst.x, y, dst.z, ranged ? 5 : 7, 3, 3, 1.5, 0.4, { size: 0.055, grav: 6 });
      if (ranged) E.fxTimed(2, dst.x, y, dst.z, 0.9, 0.9, 1.6, 0.8, 0.25, 0.8, 0.12);
      if (ranged) E.sfx('arrowHit', dst.x, dst.z, 0.5, E.rnd());
      else E.sfx(dst.team === 1 ? 'clash' : 'slash', dst.x, dst.z, 0.45, E.rnd());
    } else if (e.t === 'attack') {
      const tv = this.towers.get(e.src);
      if (tv) { tv.aim = e.dst; tv.aimT = 3; }
    } else if (e.t === 'death') {
      this.kill(e.id);
    } else if (e.t === 'spawn') {
      // A wave is several spawns in one tick: one horn for all of them.
      if (this.t - this.lastHorn > 5) { this.lastHorn = this.t; E.sfx('horn', E.CAM.x, E.CAM.z, 0.6); }
    } else if (e.t === 'cast') {
      this.onCast(e);
    } else if (e.t === 'impact') {
      this.onImpact(e);
    } else if (e.t === 'level') {
      const u = this.lastSeen.get(e.id);
      if (u) {
        const y = this.heightAt(u.x, u.z);
        E.fxTimed(4, u.x, y + 0.06, u.z, 3.2, 3.2, 2.6, 1.9, 0.6, 1, 0.8, { ground: true });
        for (let i = 0; i < 24; i++) E.fxPart(u.x + E.rr(-0.4, 0.4), y + E.rr(0.1, 1.8), u.z + E.rr(-0.4, 0.4), 0, E.rr(1, 3), 0, E.rr(0.5, 1), 0.06, 2.6, 2.0, 0.7, { drag: 1 });
        E.sfx('buildDone', u.x, u.z, 0.8);
      }
    } else if (e.t === 'gold') {
      E.sfx('coin', e.x, e.z, 0.7, E.rnd());
    } else if (e.t === 'boss') {
      E.sfx(e.action === 'spawn' ? 'roar' : 'bossDie', E.CAM.x, E.CAM.z, 1, e.action === 'spawn' ? 0.2 : 1);
    } else if (e.t === 'victory') {
      E.sfx(e.team === 0 ? 'hornBoss' : 'beaconOut', E.CAM.x, E.CAM.z, 1);
    }
  }

  /** The player's own shop and bag: a sound, and a glow on the hero for a used item. */
  itemFx(action: 'buy' | 'sell' | 'use', at?: { x: number; z: number }, color: [number, number, number] = [0.5, 1.6, 0.6]): void {
    const E = this.E;
    if (action === 'buy') E.sfx('coin', E.CAM.x, E.CAM.z, 0.8, 0.9);
    else if (action === 'sell') E.sfx('sell', E.CAM.x, E.CAM.z, 0.8);
    else if (at) {
      const y = this.heightAt(at.x, at.z);
      for (let i = 0; i < 16; i++) E.fxPart(at.x + E.rr(-0.5, 0.5), y + E.rr(0.2, 1.4), at.z + E.rr(-0.5, 0.5), 0, E.rr(0.8, 2), 0, E.rr(0.5, 0.9), 0.05, color[0], color[1], color[2], { drag: 1 });
      E.sfx('ignite', at.x, at.z, 0.5, 0.8);
    }
  }

  private kill(id: EntityId): void {
    const E = this.E, last = this.lastSeen.get(id);
    const uv = this.units.get(id);
    if (uv && last) {
      const a = last.facing + Math.PI; // thrown backwards
      const ix = Math.sin(a) * 1.4, iz = Math.cos(a) * 1.4;
      this.pose(uv, last, 0);
      const beast = BEASTS[uv.kind];
      if (beast?.death === 'rock') {
        E.shatter((e: Rig) => this.rig(uv, e), uv.e, [ix, 1.4, iz], { spread: 1.8, life: 0.9 });
        E.sfx('hammer', uv.e.x, uv.e.z, 1, E.rnd());
        E.fxDust(uv.e.x, uv.e.y + 0.2, uv.e.z, 9, 0.9, { speed: 2.4 });
      } else if (beast) {
        E.shatter((e: Rig) => this.rig(uv, e), uv.e, [ix, beast.death === 'fur' ? 2.2 : 1.8, iz], { spread: beast.death === 'fur' ? 1.2 : 1.6, life: 0.6 });
        E.sfx(beast.death === 'fur' ? 'ratSqueal' : 'squelch', uv.e.x, uv.e.z, 0.6, E.rnd());
        E.fxDust(uv.e.x, uv.e.y + 0.1, uv.e.z, 2, 0.4, { a: 0.3 });
      } else {
        E.shatter((e: Rig) => this.rig(uv, e), uv.e, [ix, 0.8, iz], { spread: 0.9, life: uv.hero ? 1.6 : 0.8 });
        E.fxDust(uv.e.x, uv.e.y + 0.1, uv.e.z, 3, 0.5, { a: 0.35 });
        E.sfx(uv.team === 0 ? 'footmanDie' : 'boneRattle', uv.e.x, uv.e.z, 0.8, E.rnd());
      }
      if (uv.light) uv.light.alive = false;
      this.units.delete(id);
    }
    const tv = this.towers.get(id);
    if (tv) {
      const t = tv.t;
      E.fxExplosion(t.x, t.y + 1.5, t.z, 1.4);
      E.sfx('crumble', t.x, t.z, 1);
      for (let i = 0; i < 40; i++) {
        const a = E.rnd() * Math.PI * 2, s = E.rr(1, 4);
        const m = new THREE.Matrix4().makeTranslation(t.x + Math.cos(a) * 0.6, t.y + E.rr(0.5, 4), t.z + Math.sin(a) * 0.6);
        m.scale(new THREE.Vector3().setScalar(E.rr(0.8, 2.2)));
        E.addDebris(E.KIT.rubble, m, null, Math.cos(a) * s, E.rr(2, 6), Math.sin(a) * s, E.rr(3, 9), E.rr(3, 6), {});
      }
      t.clearModel(false);
      t.group.parent?.remove(t.group);
      t.em.alive = false;
      this.towers.delete(id);
    }
    const cv = this.cores.get(id);
    if (cv) {
      E.fxExplosion(cv.x, cv.y + 4, cv.z, 2.2);
      E.sfx('explode', cv.x, cv.z, 1);
      cv.flame.on = 0;
      cv.mesh.visible = false;
      this.cores.delete(id);
    }
    this.lastSeen.delete(id);
  }

  // ------------------------------------------------------------ drawing

  /** The viewer's fog of war, from the latest snapshot. */
  setFog(f: FogState | undefined): void {
    if (!f) return;
    if (!this.fog || this.fog.want.length !== f.data.length) {
      const data = new Uint8Array(f.w * f.h);
      const tex = new THREE.DataTexture(data, f.w, f.h, THREE.RedFormat, THREE.UnsignedByteType);
      tex.magFilter = tex.minFilter = THREE.LinearFilter;
      tex.needsUpdate = true;
      this.fog = { want: f.data, shown: Float32Array.from(f.data), tex, grid: f };
      this.E.SH.uFog.value = tex;
      this.E.SH.uFogP.value.set(f.x0, f.z0, 1 / (f.w * f.cell), 0.42);
    }
    this.fog.want = f.data;
  }

  /** How clear the fog is at a point (0 fogged, 1 in sight), as drawn. */
  clearAt(x: number, z: number): number {
    const f = this.fog;
    if (!f) return 1;
    const g = f.grid, ix = Math.floor((x - g.x0) / g.cell), iz = Math.floor((z - g.z0) / g.cell);
    return ix < 0 || iz < 0 || ix >= g.w || iz >= g.h ? 0 : f.shown[iz * g.w + ix]!;
  }

  /** The fog as drawn, for the minimap. */
  get fogShown(): { grid: FogState; shown: Float32Array } | null {
    return this.fog;
  }

  private drawFog(dt: number): void {
    const f = this.fog;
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

  /** Draw one frame. `units` and `projectiles` are already smoothed. */
  draw(dt: number, units: readonly DrawUnit[], projectiles: readonly DrawProjectile[], focus: { x: number; z: number }): void {
    const E = this.E, G = E.G;
    this.t += dt;
    G.t = this.t;
    E.SH.uTime.value = this.t;
    E.beginParts();
    this.bars.length = 0;
    E.updateFX(dt, this.t);

    this.drawFog(dt);
    const torches: object[] = [];
    // Units that left the snapshot without dying went into the fog: they just go.
    const here = new Set(units.map((u) => u.id));
    for (const [id, v] of this.units) {
      if (here.has(id)) continue;
      if (v.light) v.light.alive = false;
      this.units.delete(id);
      this.lastSeen.delete(id);
    }
    for (const u of units) {
      this.lastSeen.set(u.id, u);
      const def = unitDef(u.kind);
      if (u.kind === 'tower') this.drawTower(u, dt);
      else if (u.kind === 'core') this.drawCore(u);
      else {
        let v = this.units.get(u.id);
        if (!v) this.units.set(u.id, (v = this.makeUnit(u)));
        this.pose(v, u, dt);
        const M = this.rig(v, v.e);
        if (BEASTS[u.kind]) this.eyes(M, v.e.scale, BEASTS[u.kind]!.eye, BEASTS[u.kind]!.glow);
        else if (u.team === 1) this.eyes(M, v.e.scale);
        if (v.hero) E.FX.add.push(u.x, v.e.y + 0.06, u.z, 1.9, 1.9, 0, 0, 0.5, 0.9, 0.35, 0.35, 4, 0, 0.52, 1);
        if (u.buffs.length) this.drawBuffs(u, v, dt);
        else v.e.tint = this.baseTint(v);
        // Deadeye's aim: a red glint that brightens as the shot nears.
        if (u.casting === 'deadeye') {
          const k = Math.min(1, u.animT / ABILITIES.deadeye.castPoint);
          E.FX.add.push(u.x, v.e.y + 1.35 * v.e.scale, u.z, 0.5 + k * 0.6, 0.5 + k * 0.6, 0, 0, 3, 0.6, 0.3, 0.4 + k * 0.6, 2, 0, 0, 0);
        }
        if (v.light) {
          v.light.lx = u.x; v.light.ly = v.e.y + 2.2; v.light.lz = u.z;
          torches.push(v.light);
        }
      }
      const top = u.kind === 'tower' ? 5.2 : u.kind === 'core' ? 10.2 : BEASTS[u.kind]?.top ?? (v_top(u.kind) * (this.units.get(u.id)?.e.scale ?? 1));
      this.bars.push({
        x: u.x, y: this.heightAt(u.x, u.z) + top, z: u.z,
        frac: Math.max(0, u.hp / u.hpMax), team: u.team,
        hero: def.category === 'hero', structure: def.category === 'structure' || u.kind === 'jotun',
        invulnerable: u.invulnerable, full: u.hp >= u.hpMax,
      });
    }

    for (const [i, c] of (this.map.camps ?? []).entries()) {
      if (units.some((u) => u.team === NEUTRAL && Math.abs(u.x - c.x) < 6 && Math.abs(u.z - c.z) < 6)) torches.push(this.campLights[i]!);
    }

    // Projectiles: flaming arrows, arcing from the shooter to the target.
    const live = new Set<EntityId>();
    for (const p of projectiles) {
      live.add(p.id);
      const tgt = this.lastSeen.get(p.target);
      const ty = tgt ? this.heightAt(tgt.x, tgt.z) + (tgt.kind === 'tower' || tgt.kind === 'core' ? 2 : 0.8) : this.heightAt(p.x, p.z) + 0.8;
      const tx = tgt?.x ?? p.x, tz = tgt?.z ?? p.z;
      let a = this.arrows.get(p.id);
      if (!a) {
        const src = this.lastSeen.get(p.src);
        const big = src?.kind === 'tower', soul = src?.kind === 'gravecaller', reap = !!p.reap;
        const y0 = this.heightAt(p.x, p.z) + (big ? 4.2 : soul ? 1.9 : 1.1);
        a = { x0: p.x, y0, z0: p.z, dist0: Math.max(0.5, Math.hypot(tx - p.x, tz - p.z)), big, soul, reap, ember: 0, x: p.x, y: y0, z: p.z, dx: 0, dy: 0, dz: 1, lI: big ? 28 : reap ? 30 : 16, lx: p.x, ly: y0, lz: p.z, alive: true, lseed: E.rnd() * 9, lCol: soul ? 0x70ff90 : 0xff9040 };
        this.arrows.set(p.id, a);
        if (soul) E.sfx('zap', p.x, p.z, reap ? 0.6 : 0.25, E.rnd());
        else E.sfx('bow', p.x, p.z, 0.5, E.rnd());
      }
      const u = Math.min(1, Math.max(0, 1 - Math.hypot(tx - p.x, tz - p.z) / a.dist0));
      const px = a.x, py = a.y, pz = a.z;
      a.x = p.x; a.z = p.z;
      a.y = a.y0 + (ty - a.y0) * u + (0.25 + a.dist0 * 0.06) * 4 * u * (1 - u);
      const dx = a.x - px, dy = a.y - py, dz = a.z - pz, l = Math.hypot(dx, dy, dz);
      if (l > 1e-4) { a.dx = dx / l; a.dy = dy / l; a.dz = dz / l; }
      a.lx = a.x; a.ly = a.y; a.lz = a.z;
      if (a.soul) {
        this.soulBolt(a, dt);
        torches.push(a);
        continue;
      }
      E.KIT.arrow.put(E.arrowMatrix(a.x, a.y, a.z, a.dx, a.dy, a.dz), 0, null);
      const hx = a.x + a.dx * 0.25, hy = a.y + a.dy * 0.25, hz = a.z + a.dz * 0.25, k = a.big ? 1.6 : 1;
      E.FX.segs.push(hx, hy, hz, 0.055 * k, hx - a.dx * 0.95 * k, hy - a.dy * 0.95 * k, hz - a.dz * 0.95 * k, 0, 2.6, 1.05, 0.25, 0.85);
      E.FX.add.push(hx, hy, hz, 0.3 * k, 0.3 * k, 0, 0, 3.6, 1.9, 0.5, 1, 0, 0, 0, 0);
      E.FX.add.push(hx, hy, hz, 1.0 * k, 1.0 * k, 0, 0, 1, 0.45, 0.12, 0.22, 2, 0, 0, 0);
      a.ember += dt * 26;
      while (a.ember > 1) { a.ember -= 1; E.fxPart(hx, hy, hz, E.rr(-0.4, 0.4), E.rr(-0.1, 0.6), E.rr(-0.4, 0.4), E.rr(0.25, 0.6), 0.05, 2.6, 1.1, 0.2, { drag: 1.5, rise: 0.6 }); }
      torches.push(a);
    }
    for (const [id, a] of this.arrows) if (!live.has(id)) { a.alive = false; this.arrows.delete(id); }

    this.drawLobs(dt);
    this.drawSkulls(dt);
    this.drawFalls(dt);
    this.drawMarkers(dt);
    if (this.aim) this.drawAim(this.aim);

    E.updateDebris(dt, E.FX.groundAt, () => {});

    // Camera and lights.
    const CAM = E.CAM;
    CAM.zoom = E.damp(CAM.zoom, this.zoomTo, 12, dt);
    CAM.x = focus.x; CAM.z = focus.z; CAM.y = 0.4;
    // The moon's shadow map only covers ±31 units: carry it with the view.
    E.LT.moon.position.set(this.moonPos[0]! + CAM.x, this.moonPos[1]!, this.moonPos[2]! + CAM.z);
    E.LT.moon.target.position.set(CAM.x, 0, CAM.z);
    E.LT.moon.target.updateMatrixWorld();
    E.updateLights(dt, this.t, CAM.x, CAM.z);
    E.updateTorchLights(dt, torches, CAM.x, CAM.z);
    E.collectMistLights();
    E.endParts();
    E.endFX();

    if (E.AU.ready) {
      let lit = 0;
      for (const tv of this.towers.values()) if (tv.t.em.on > 0.5) lit++;
      E.AU.setAmbience(Math.min(1, 0.35 + lit * 0.06), Math.min(1, 0.5 * this.B.bio.wind), 0);
    }
    E.AU.update(dt);
    E.R.frameDt = dt;
    E.R.fade = Math.min(1, E.R.fade + dt * 1.6);
    E.applyCamera();
    E.R.dofD = 22; // applyCamera measures this from the old 36-unit board
    E.renderFrame();
    this.drawBars(dt);
  }

  private makeUnit(u: UnitState): UnitView {
    const E = this.E, I = E.KIT.item, hero = unitDef(u.kind).category === 'hero';
    const e: Rig = { x: u.x, y: 0, z: u.z, yaw: u.facing, ph: E.rnd() * 6, mv: 0, atk: -1, flash: 0, flinch: 0, scale: 0.9, tint: null, weapon: null, wScale: 1, shield: null };
    const beast = BEASTS[u.kind];
    if (beast) {
      Object.assign(e, { scale: beast.scale, tint: this.beastTint(u.kind), heavy: u.kind === 'golem' || u.kind === 'jotun' });
      if (u.kind === 'jotun') Object.assign(e, { weapon: I.iceclub, wScale: 1.3 });
    } else if (u.kind === 'ranger') {
      Object.assign(e, { scale: 1.12, bow: true, draw: 0, pitch: 0, hood: true, tint: [0.98, 1.22, 0.86] });
    } else if (u.kind === 'gravecaller') {
      Object.assign(e, { scale: 1.14, weapon: I.staff, wScale: 1.05, staff: true, hood: true, robe: true, tint: [0.85, 0.7, 1.15] });
    } else if (u.kind === 'stormcaller') {
      Object.assign(e, { scale: 1.16, weapon: I.staff, wScale: 1.1, staff: true, hood: true, robe: true, tint: [0.86, 0.95, 1.18] });
    } else if (hero) {
      Object.assign(e, { scale: 1.22, weapon: I.sword, wScale: 1.3, shield: I.shieldR, helm: true, plate: true, tint: [1.08, 1, 0.9] });
    } else if (u.kind === 'guard') {
      Object.assign(e, { scale: 0.95, weapon: I.blade, shield: I.shieldR, helm: true, tint: [1.2, 1.08, 0.82] });
    } else if (u.kind === 'archer') {
      Object.assign(e, { bow: true, draw: 0, pitch: 0, tint: u.team === 0 ? [1, 0.9, 0.7] : null });
    } else {
      Object.assign(e, u.team === 0 ? { weapon: I.blade, shield: I.shieldH } : { weapon: I.sword });
    }
    const v: UnitView = { kind: u.kind, team: u.team, e, hero, castHold: 0, bashT: -1 };
    if (hero) v.light = { lI: 26, lx: u.x, ly: 2, lz: u.z, alive: true, lseed: E.rnd() * 9, lCol: u.kind === 'gravecaller' ? 0x80ffa0 : 0xffb070 };
    return v;
  }

  /** Pose a rig from a unit: walk cycle from ground speed, attack swing from the backend's attack timing. */
  private pose(v: UnitView, u: DrawUnit, dt: number): void {
    const E = this.E, e = v.e, def = unitDef(u.kind), atk = def.attack;
    e.x = u.x; e.z = u.z; e.y = this.heightAt(u.x, u.z); e.yaw = u.facing;
    const moving = u.speed > 0.3 && u.anim !== 'attack';
    e.mv = E.damp(e.mv, moving ? Math.min(1, u.speed / 2.4) : 0, 10, dt);
    e.ph += dt * u.speed * 4.4 / e.scale;
    e.flash = Math.max(0, e.flash - dt * 6);
    e.flinch = Math.max(0, e.flinch - dt * 7);
    e.atk = -1;
    e.cast = 0;
    v.castHold = Math.max(0, v.castHold - dt);
    const buffs = u.buffs;
    if (buffs.includes('dash')) {
      // Vault: a quick bound.
      e.mv = 1;
      e.ph += dt * 16;
      return;
    }
    if (e.bow && u.casting) {
      // Bow abilities: draw over the cast point, aiming a touch high for the long shot.
      e.draw = Math.min(1, u.animT / Math.max(0.1, abilityDef(u.casting).castPoint));
      e.pitch = u.casting === 'deadeye' ? 0.2 : 0.1;
      return;
    }
    if (buffs.includes('charge')) {
      // Shield first, leaning into it.
      e.mv = 1;
      e.ph += dt * 14;
      e.atk = 0.47;
      return;
    }
    if (u.casting === 'shieldBash' || v.bashT >= 0) {
      // The bash is the sword-and-shield swing: raised over the cast point, landing as it goes off.
      if (u.casting) e.atk = 0.45 * Math.min(1, u.animT / ABILITIES.shieldBash.castPoint);
      else {
        v.bashT += dt;
        e.atk = Math.min(0.999, 0.45 + v.bashT * 1.6);
        if (e.atk >= 0.999) v.bashT = -1;
      }
      return;
    }
    if (u.casting) e.cast = Math.min(1, u.animT / Math.max(0.15, abilityDef(u.casting).castPoint));
    else if (v.castHold > 0) e.cast = Math.min(1, v.castHold * 3);
    if (u.anim === 'stun') { e.mv = 0; return; }
    if (atk && u.anim === 'attack') {
      // The blow lands when the windup ends: map that onto the rig's strike (t ≈ 0.45).
      const t = u.animT;
      if (u.kind === 'wolf' || u.kind === 'spider') {
        // Four legs, no arms: lunge in on the bite and spring back.
        const k = t < atk.windup ? Math.pow(t / atk.windup, 2) : Math.max(0, 1 - (t - atk.windup) / Math.max(0.05, atk.backswing));
        const reach = 0.35 * e.scale;
        e.x += Math.sin(u.facing) * k * reach;
        e.z += Math.cos(u.facing) * k * reach;
        e.ph += dt * 10 * k;
      } else if (e.bow) {
        e.draw = Math.min(1, t / atk.windup);
        if (t > atk.windup) e.draw = 0;
      } else {
        e.atk = t < atk.windup ? 0.45 * (t / atk.windup) : Math.min(0.999, 0.45 + 0.55 * ((t - atk.windup) / atk.backswing));
      }
    } else if (e.bow) e.draw = E.damp(e.draw ?? 0, 0, 6, dt);
    if (e.bow) e.pitch = 0.1;
  }

  private rig(v: UnitView, e: Rig): THREE.Matrix4 {
    const E = this.E;
    if (v.kind === 'wolf') return E.rigWolf(e);
    if (v.kind === 'spider') return E.rigSpider(e);
    if (v.kind === 'golem') return E.rigHuman(E.KIT.golem, E.SPEC.golem, e);
    if (v.kind === 'jotun') return E.rigHuman(E.KIT.ogre, E.SPEC.ogre, e);
    return v.team === 0 ? E.rigHuman(E.KIT.foot, E.SPEC.foot, e) : E.rigHuman(E.KIT.skel, E.SPEC.skel, e);
  }

  /** The skeletons' glowing eyes, as drawMonster() does them. */
  private eyes(M: THREE.Matrix4, sc: number, ey: Eye = SKEL_EYE, c: Rgb = [3.4, 0.9, 0.2]): void {
    const E = this.E, v = E._tv, tw = 0.8 + 0.2 * Math.sin(this.t * 9);
    for (const sg of [-1, 1]) {
      v.set(sg * ey[0], ey[1], ey[2]).applyMatrix4(M);
      E.FX.add.push(v.x, v.y, v.z, ey[3] * sc * 1.5, ey[3] * sc * 1.5, 0, 0, c[0], c[1], c[2], tw, 0, 0, 0, 0);
    }
    v.set(0, ey[1], ey[2]).applyMatrix4(M);
    E.FX.add.push(v.x, v.y, v.z, ey[3] * sc * 9, ey[3] * sc * 9, 0, 0, c[0] * 0.3, c[1] * 0.3, c[2] * 0.3, 0.5 * tw, 2, 0, 0, 0);
  }

  // A tower is the legacy archer tower, built instantly, its archers aimed by the backend's choice of target.
  private drawTower(u: DrawUnit, dt: number): void {
    const E = this.E;
    let tv = this.towers.get(u.id);
    if (!tv) {
      const y = this.heightAt(u.x, u.z), core = this.map.structures.find((s) => s.kind === 'core' && s.team !== u.team);
      const face = core ? Math.atan2(core.x - u.x, core.z - u.z) : 0;
      const pad = { x: u.x, y, z: u.z, face, s: 0, tower: null };
      const t: LegacyTower = new E.Tower(pad, 'archer', this.nextEmitter++);
      const tier = this.map.structures.find((s) => Math.hypot(s.x - u.x, s.z - u.z) < 0.5)?.tier ?? 1;
      if (tier >= 2) { t.lvl = 2; t.clearModel(true); (t as unknown as { begin(): void }).begin(); }
      t.bt = t.tEnd;
      t.update(0); // finishes the build
      const fire = TEAM_FIRE[u.team as Team];
      Object.assign(t.em, { r: fire[0], g: fire[1], b: fire[2] });
      for (const f of [t.flame, t.flame2]) if (f) Object.assign(f, { r: fire[0], g: fire[1], b: fire[2] });
      tv = { t, team: u.team as Team, aim: null, aimT: 0, windup: unitDef('tower').attack!.windup, animT: 0, attacking: false };
      this.towers.set(u.id, tv);
    }
    const t = tv.t;
    t.appear = Math.min(1, t.appear + dt * 2.2);
    t.em.on = E.damp(t.em.on, 1, 3, dt);
    if (t.flame) t.flame.on = t.em.on;
    if (t.flame2) t.flame2.on = t.em.on;
    tv.aimT -= dt;
    if (tv.aimT <= 0) tv.aim = null;
    const tgt = tv.aim != null ? this.lastSeen.get(tv.aim) : undefined;
    const p = { x: 0, y: 0, z: 0 };
    for (const a of t.archers) {
      t.w(a.l, p);
      const e = a.e;
      e.x = p.x; e.y = p.y; e.z = p.z; e.scale = 0.82;
      if (tgt) {
        a.yaw = E.angDamp(a.yaw, Math.atan2(tgt.x - p.x, tgt.z - p.z), 12, dt);
        e.pitch = E.clamp(Math.atan2(this.heightAt(tgt.x, tgt.z) + 0.8 - (p.y + 1), Math.hypot(tgt.x - p.x, tgt.z - p.z)) * 0.7 + 0.2, -0.5, 0.6);
        a.draw = u.anim === 'attack' && u.animT < tv.windup ? Math.min(1, u.animT / tv.windup) : Math.max(0, a.draw - dt * 6);
      } else {
        a.draw = Math.max(0, a.draw - dt * 3);
        a.yaw = E.angDamp(a.yaw, t.yaw + Math.sin(this.t * 0.5 + a.l[0]! * 3) * 0.5, 2, dt);
        e.pitch = E.damp(e.pitch ?? 0, 0, 4, dt);
      }
      e.yaw = a.yaw; e.draw = a.draw;
      if (tv.team === 0) E.rigHuman(E.KIT.foot, E.SPEC.foot, e);
      else { e.tint = null; const M = E.rigHuman(E.KIT.skel, E.SPEC.skel, e); this.eyes(M, e.scale); }
    }
  }

  private drawCore(u: DrawUnit): void {
    const E = this.E;
    if (this.cores.has(u.id)) return;
    const c = E.buildMobaCore(this.B, u.x, u.z, u.team);
    E.R.scene.add(c.mesh);
    const fire = TEAM_FIRE[u.team as Team];
    const flame = E.addFlame({ x: c.beacon.x, y: c.beacon.y, z: c.beacon.z, size: 0.75, layers: 2, glow: 0.6, r: fire[0], g: fire[1], b: fire[2] });
    if (u.team === 0) E.LT.beaconPos = { x: c.beacon.x, y: c.beacon.y, z: c.beacon.z };
    else {
      E.LT.emitters[this.nextEmitter++] = { x: c.beacon.x, y: c.beacon.y + 0.3, z: c.beacon.z, r: fire[0], g: fire[1], b: fire[2], I: 220, range: 18, on: 1, alive: true, seed: 3, spot: false, dx: 0, dz: 0, fl: 1, _spot: 0 };
    }
    this.cores.set(u.id, { mesh: c.mesh, x: c.x, y: c.y, z: c.z, flame });
  }

  // ------------------------------------------------------------ abilities

  private onCast(e: Extract<SimEvent, { t: 'cast' }>): void {
    const E = this.E, src = this.lastSeen.get(e.src), v = this.units.get(e.src);
    if (v) v.castHold = 0.35;
    const y = this.heightAt(e.x, e.z);
    switch (e.ability) {
      case 'shieldBash': {
        if (v) v.bashT = 0;
        E.fxSparks(e.x, y + 0.9, e.z, 16, 4.5, 3, 2.2, 1.2, { size: 0.07, grav: 6 });
        E.fxTimed(5, e.x, y + 0.9, e.z, 1.8, 1.8, 3, 2.4, 1.4, 1, 0.12);
        E.lightFlash(e.x, y + 1.2, e.z, 0xffe0a0, 160, 0.18, 8);
        E.FX.shake = Math.min(1, E.FX.shake + 0.12);
        E.sfx('clash', e.x, e.z, 1, 0.2);
        break;
      }
      case 'rally': {
        const r = ABILITIES.rally.radius;
        E.fxTimed(4, e.x, y + 0.07, e.z, r * 2, r * 2, 1.8, 1.5, 0.6, 0.6, 0.6, { ground: true, grow: 0.3 });
        E.fxTimed(4, e.x, y + 0.07, e.z, 2.4, 2.4, 2.6, 2.2, 1.0, 1, 0.5, { ground: true });
        E.sfx('horn', e.x, e.z, 0.8, 0.4);
        break;
      }
      case 'charge':
        if (src) E.fxDust(src.x, this.heightAt(src.x, src.z) + 0.1, src.z, 6, 0.9, { speed: 2 });
        E.sfx('roar', e.x, e.z, 0.6, 0.6);
        break;
      case 'firebomb':
        if (src) {
          const sy = this.heightAt(src.x, src.z) + 1.9;
          this.lobs.push({ x0: src.x, y0: sy, z0: src.z, x: e.x, z: e.z, t: 0, T: ABILITIES.firebomb.values.delay[0]!, sm: 0 });
          E.fxTimed(5, src.x, sy, src.z, 1.2, 1.2, 3, 1.6, 0.6, 1, 0.1);
        }
        E.sfx('cannon', e.x, e.z, 0.5, 0.7);
        break;
      case 'callGuard':
        E.fxTimed(4, e.x, y + 0.07, e.z, 3, 3, 2.4, 1.8, 0.7, 1, 0.6, { ground: true });
        E.fxDust(e.x, y + 0.1, e.z, 10, 1.1, { speed: 2.2 });
        E.sfx('horn', e.x, e.z, 0.9, 0.1);
        break;
      case 'cinderfall':
        this.falls.push({ x: e.x, z: e.z, r: ABILITIES.cinderfall.radius, t: 0, T: ABILITIES.cinderfall.values.delay[0]! });
        E.sfx('charge', e.x, e.z, 1, 0.2);
        break;
      case 'chainLightning':
        E.sfx('zap', e.x, e.z, 1, 0.5);
        break;
      case 'piercingShot':
        E.sfx('bow', e.x, e.z, 1, 0.3);
        break;
      case 'soulDrain':
        E.sfx('zap', e.x, e.z, 0.5, 0.1);
        break;
      case 'reap':
        E.sfx('charge', e.x, e.z, 0.5, 0.6);
        break;
      case 'deathlyShroud':
        E.sfx('charge', e.x, e.z, 0.8, 0.1);
        break;
      case 'vault':
        if (src) E.fxDust(src.x, this.heightAt(src.x, src.z) + 0.1, src.z, 5, 0.7, { speed: 2 });
        E.sfx('slash', e.x, e.z, 0.5, 0.9);
        break;
    }
  }

  private onImpact(e: Extract<SimEvent, { t: 'impact' }>): void {
    const E = this.E, y = this.heightAt(e.x, e.z);
    if (e.ability === 'chainLightning' && e.ids) {
      // From the caster's raised hand, then target to target.
      const src = this.lastSeen.get(e.src);
      let from = src ? [src.x, this.heightAt(src.x, src.z) + 2.1, src.z] : null;
      for (const id of e.ids) {
        const t = this.lastSeen.get(id);
        if (!t) continue;
        const to = [t.x, this.heightAt(t.x, t.z) + 0.9, t.z];
        if (from) {
          E.fxBolt(from, to, 0.3, [0.55, 0.8, 1.6], 0.1);
          E.fxBolt(from, to, 0.22, [0.9, 1.1, 1.8], 0.05);
        }
        E.fxSparks(to[0], to[1], to[2], 6, 3, 0.8, 1.2, 2.4, { size: 0.05 });
        E.lightFlash(to[0], to[1]! + 0.5, to[2], 0x9ac8ff, 90, 0.2, 8);
        from = to;
      }
    } else if (e.ability === 'firebomb') {
      E.fxExplosion(e.x, y, e.z, 0.95);
      E.fxTimed(4, e.x, y + 0.08, e.z, ABILITIES.firebomb.radius * 2.2, ABILITIES.firebomb.radius * 2.2, 2.4, 1.0, 0.3, 0.7, 1.2, { ground: true });
      E.sfx('explode', e.x, e.z, 0.8, 0.4);
    } else if (e.ability === 'cinderfall') {
      E.fxExplosion(e.x, y, e.z, 1.9);
      E.fxTimed(4, e.x, y + 0.08, e.z, ABILITIES.cinderfall.radius * 2.6, ABILITIES.cinderfall.radius * 2.6, 2.8, 1.2, 0.3, 0.9, 2, { ground: true });
      for (let i = 0; i < 18; i++) E.fxEmbers(e.x + E.rr(-1.5, 1.5), y + 0.3, e.z + E.rr(-1.5, 1.5), 2, 0.4);
      E.FX.shake = Math.min(1.4, E.FX.shake + 0.5);
      E.sfx('explode', e.x, e.z, 1.2, 0);
    } else if (e.ability === 'piercingShot') {
      // A streak of light down the arrow's path, and sparks on everything it passed through.
      const src = this.lastSeen.get(e.src);
      if (src) {
        const sy = this.heightAt(src.x, src.z) + 1.1, n = 26;
        for (let i = 0; i <= n; i++) {
          const k = i / n, x = src.x + (e.x - src.x) * k, z = src.z + (e.z - src.z) * k;
          E.fxPart(x, sy + (this.heightAt(x, z) + 1.1 - sy) * k, z, 0, E.rr(0, 0.4), 0, 0.25 + k * 0.2, 0.06, 2.6, 2.2, 1.1, { drag: 3 });
        }
        E.fxBolt([src.x, sy, src.z], [e.x, this.heightAt(e.x, e.z) + 1.1, e.z], 0.12, [2.2, 1.9, 1.0], 0.05);
      }
      for (const id of e.ids ?? []) {
        const t = this.lastSeen.get(id);
        if (t) E.fxSparks(t.x, this.heightAt(t.x, t.z) + 0.9, t.z, 8, 3, 2.4, 2, 1, { size: 0.05 });
      }
      if (e.ids?.length) E.sfx('arrowHit', e.x, e.z, 0.8, 0.2);
    } else if (e.ability === 'deadeye') {
      const src = this.lastSeen.get(e.src), t = e.ids?.[0] !== undefined ? this.lastSeen.get(e.ids[0]) : undefined;
      const to = [t?.x ?? e.x, this.heightAt(e.x, e.z) + 1.0, t?.z ?? e.z];
      if (src) {
        const from = [src.x, this.heightAt(src.x, src.z) + 1.2, src.z];
        E.fxBolt(from, to, 0.35, [3, 1.1, 0.5], 0.09);
        E.fxBolt(from, to, 0.25, [3, 2.6, 1.6], 0.035);
      }
      E.fxSparks(to[0], to[1], to[2], 22, 5, 3, 1.4, 0.6, { size: 0.07, grav: 5 });
      E.lightFlash(to[0], to[1]! + 0.4, to[2], 0xffb070, 150, 0.25, 9);
      E.FX.shake = Math.min(1, E.FX.shake + 0.25);
      E.sfx('cannon', e.x, e.z, 0.9, 0.9);
    } else if (e.ability === 'soulDrain') {
      // A ghastly skull flies from the caster's raised hand and leaps victim to victim.
      const src = this.lastSeen.get(e.src);
      if (src) {
        const pts = [[src.x, this.heightAt(src.x, src.z) + 2.0, src.z]];
        for (const id of e.ids ?? []) {
          const t = this.lastSeen.get(id);
          if (t) pts.push([t.x, this.heightAt(t.x, t.z) + 1.0, t.z]);
        }
        if (pts.length > 1) this.skulls.push({ pts, src: e.src, leg: 0, t: 0, sm: 0 });
      }
      E.sfx('zap', e.x, e.z, 0.6, 0);
    } else if (e.ability === 'reap') {
      // The rot torn out at once: a burst of green fire and bone-white sparks, and a flash.
      const t = e.ids?.[0] !== undefined ? this.lastSeen.get(e.ids[0]) : undefined;
      const x = t?.x ?? e.x, z = t?.z ?? e.z, ty = this.heightAt(x, z) + 0.9;
      E.fxTimed(4, x, this.heightAt(x, z) + 0.07, z, 3.6, 3.6, 0.5, 2.2, 0.9, 1, 0.6, { ground: true, grow: 0.5 });
      for (let i = 0; i < 44; i++) {
        const a = (i / 44) * Math.PI * 2, sp = E.rr(2, 4.5);
        E.fxPart(x, ty, z, Math.cos(a) * sp, E.rr(0.5, 3), Math.sin(a) * sp, E.rr(0.5, 0.9), 0.1, 0.6, 2.4, 0.9, { drag: 2.5 });
      }
      // The rot torn out rises off them as a column of green fire.
      for (let i = 0; i < 18; i++) E.fxPart(x + E.rr(-0.2, 0.2), ty + E.rr(-0.3, 0.6), z + E.rr(-0.2, 0.2), 0, E.rr(2, 4.5), 0, E.rr(0.4, 0.8), 0.09, 0.5, 2.2, 0.8, { drag: 1.2 });
      E.fxSparks(x, ty, z, 14, 4, 2.2, 2.2, 1.8, { size: 0.06 });
      E.lightFlash(x, ty + 0.5, z, 0x80ffa0, 160, 0.3, 9);
      E.FX.shake = Math.min(1, E.FX.shake + 0.15);
      E.sfx('explode', x, z, 0.6, 0.8);
    } else if (e.ability === 'deathlyShroud') {
      // A violet ring the width of the spell, and a wisp on every ally it took.
      const r = ABILITIES.deathlyShroud.radius * 2.2;
      E.fxTimed(4, e.x, y + 0.08, e.z, r, r, 1.6, 0.7, 2.4, 0.9, 1.2, { ground: true });
      for (const id of e.ids ?? []) {
        const t = this.lastSeen.get(id);
        if (!t) continue;
        const ty = this.heightAt(t.x, t.z);
        for (let i = 0; i < 8; i++) E.fxPart(t.x + E.rr(-0.3, 0.3), ty + E.rr(0.2, 1.2), t.z + E.rr(-0.3, 0.3), 0, E.rr(0.5, 1.2), 0, E.rr(0.6, 1), 0.07, 1.4, 0.8, 2.2, { drag: 1 });
      }
      E.lightFlash(e.x, y + 1.5, e.z, 0xb080ff, 140, 0.35, 10);
    } else if (e.ability === 'stomp') {
      // The boss's stomp: a ring of frost the width of its reach, and the ground shakes.
      const r = RULES.stomp.radius * 2.2;
      E.fxTimed(4, e.x, y + 0.08, e.z, r, r, 0.7, 1.5, 3, 0.9, 1.0, { ground: true });
      E.fxDust(e.x, y + 0.1, e.z, 14, 1.8, { speed: 3.4 });
      for (let i = 0; i < 28; i++) {
        const a = (i / 28) * Math.PI * 2;
        E.fxPart(e.x + Math.cos(a) * 1.2, y + 0.2, e.z + Math.sin(a) * 1.2, Math.cos(a) * 4, E.rr(0.5, 1.6), Math.sin(a) * 4, E.rr(0.4, 0.8), 0.06, 1, 1.7, 2.8, { drag: 2.5 });
      }
      E.FX.shake = Math.min(1.4, E.FX.shake + 0.7);
      E.sfx('bossStep', e.x, e.z, 1.2, 1);
    } else if (e.ability === 'charge') {
      E.fxDust(e.x, y + 0.1, e.z, 8, 1.2, { speed: 2.6 });
      E.FX.shake = Math.min(1, E.FX.shake + 0.2);
      E.sfx('bossStep', e.x, e.z, 0.7, 0.5);
    }
  }

  private baseTint(v: UnitView): number[] | null {
    if (v.kind === 'stormcaller') return [0.86, 0.95, 1.18];
    if (v.kind === 'ranger') return [0.98, 1.22, 0.86];
    if (v.kind === 'gravecaller') return [0.85, 0.7, 1.15];
    if (v.kind === 'guard') return [1.2, 1.08, 0.82];
    if (v.hero) return [1.08, 1, 0.9];
    if (v.kind === 'archer' && v.team === 0) return [1, 0.9, 0.7];
    return this.beastTint(v.kind);
  }

  /** A jungle creature's colouring: the biome's, if it has one for the kind (white wolves in the snow). */
  private beastTint(kind: string): number[] | null {
    const t = (this.E.BIOMES[this.biome]?.tints as Record<string, number[]> | undefined)?.[kind];
    return t ?? BEASTS[kind]?.tint ?? null;
  }

  /** What a unit's buffs look like. */
  private drawBuffs(u: DrawUnit, v: UnitView, dt: number): void {
    const E = this.E, e = v.e, y = e.y, sc = e.scale, b = u.buffs, top = y + 1.55 * sc;
    let tint = this.baseTint(v);
    if (b.includes('stun')) {
      // A ring of sparks circling the head.
      for (let i = 0; i < 4; i++) {
        const a = this.t * 5 + (i * Math.PI) / 2;
        E.FX.add.push(u.x + Math.cos(a) * 0.32, top + 0.12 + Math.sin(a * 2) * 0.04, u.z + Math.sin(a) * 0.32, 0.13, 0.13, 0, 0, 3, 2.6, 1.2, 1, 0, 0, 0, 0);
      }
    }
    if (b.includes('slow')) {
      tint = [0.6, 0.8, 1.3];
      if (E.rnd() < dt * 8) E.fxPart(u.x + E.rr(-0.3, 0.3), y + E.rr(0.2, 1.3), u.z + E.rr(-0.3, 0.3), 0, E.rr(-0.4, 0.2), 0, 0.6, 0.04, 0.8, 1.2, 2.4, { drag: 1 });
    }
    if (b.includes('burn')) {
      if (E.rnd() < dt * 26) E.fxPart(u.x + E.rr(-0.25, 0.25), y + E.rr(0.2, 1.3), u.z + E.rr(-0.25, 0.25), E.rr(-0.2, 0.2), E.rr(0.6, 1.6), E.rr(-0.2, 0.2), E.rr(0.3, 0.6), 0.07, 3, 1.3, 0.3, { drag: 0.8, rise: 0.8 });
      E.FX.add.push(u.x, y + 0.8, u.z, 1.4, 1.6, 0, 0, 1, 0.4, 0.1, 0.25, 2, 0, 0, 0);
      tint = [1.4, 0.8, 0.6];
    }
    if (b.includes('shield')) {
      const k = 0.75 + 0.25 * Math.sin(this.t * 5 + u.id);
      E.FX.add.push(u.x, y + 0.85 * sc, u.z, 1.9 * sc, 2.1 * sc, 0, 0, 0.9 * k, 0.8 * k, 0.4 * k, 0.32, 2, 0, 0, 0);
      E.FX.add.push(u.x, y + 0.06, u.z, 1.4, 1.4, 0, 0, 1.6, 1.3, 0.5, 0.35, 4, 0, 0.52, 1);
    }
    if (b.includes('jotunsFrost')) {
      // The boss's reward: an icy glow at the feet, and frost drifting up.
      const k = 0.8 + 0.2 * Math.sin(this.t * 3 + u.id);
      E.FX.add.push(u.x, y + 0.05, u.z, 1.5 * k, 1.5 * k, 0, 0, 0.5, 1.1, 2.2, 0.3, 4, 0, 0.52, 1);
      if (E.rnd() < dt * 10) E.fxPart(u.x + E.rr(-0.35, 0.35), y + E.rr(0.1, 0.6), u.z + E.rr(-0.35, 0.35), 0, E.rr(0.5, 1.4), 0, E.rr(0.5, 1), 0.04, 0.9, 1.6, 2.6, { drag: 1 });
    }
    if (b.includes('rot')) {
      // Grave Rot: green drips and a sickly haze, thicker with every stack.
      const n = u.rot ?? 1;
      if (E.rnd() < dt * 5 * n) E.fxPart(u.x + E.rr(-0.3, 0.3), y + E.rr(0.5, 1.4) * sc, u.z + E.rr(-0.3, 0.3), 0, E.rr(-0.8, -0.2), 0, E.rr(0.4, 0.8), 0.05, 0.5, 1.6, 0.4, { drag: 0.5 });
      E.FX.add.push(u.x, y + 0.05, u.z, 0.6 + n * 0.18, 0.6 + n * 0.18, 0, 0, 0.25, 0.8, 0.2, 0.25, 4, 0, 0.52, 1);
      tint = [0.85 - n * 0.03, 1.15, 0.8 - n * 0.03];
      // One green pip per stack, in a row over the head, so you can count them.
      for (let i = 0; i < n; i++) {
        const px = (i - (n - 1) / 2) * 0.2, k = 0.85 + 0.15 * Math.sin(this.t * 6 + i);
        E.FX.add.push(u.x + px, top + 0.3, u.z, 0.14, 0.14, 0, 0, 0.5 * k, 2.6 * k, 0.9 * k, 1, 0, 0, 0, 0);
      }
    }
    if (b.includes('reaping')) {
      // Reap waiting: green fire round the staff's head.
      const hy = y + 2.0 * sc;
      E.FX.add.push(u.x, hy, u.z, 0.7, 0.7, 0, 0, 0.6, 2.4, 1.0, 0.7, 0, 0, 0, 0);
      if (E.rnd() < dt * 30) E.fxPart(u.x + E.rr(-0.15, 0.15), hy, u.z + E.rr(-0.15, 0.15), 0, E.rr(0.5, 1.2), 0, E.rr(0.3, 0.5), 0.05, 0.5, 2.4, 0.9, { drag: 1 });
    }
    if (b.includes('shroud')) {
      // Grave-cloth: a pale violet haze, and the unit greys out like a ghost.
      const k = 0.7 + 0.3 * Math.sin(this.t * 4 + u.id);
      E.FX.add.push(u.x, y + 0.9 * sc, u.z, 1.8 * sc, 2.2 * sc, 0, 0, 0.9 * k, 0.6 * k, 1.5 * k, 0.3, 2, 0, 0, 0);
      if (E.rnd() < dt * 12) E.fxPart(u.x + E.rr(-0.35, 0.35), y + E.rr(0.2, 1.4), u.z + E.rr(-0.35, 0.35), 0, E.rr(0.3, 0.9), 0, E.rr(0.5, 0.9), 0.05, 1.3, 0.8, 2.1, { drag: 1 });
      tint = [1.1, 1.0, 1.5];
    }
    if (b.includes('bulwark')) E.FX.add.push(u.x, y + 0.05, u.z, 1.1, 1.1, 0, 0, 1.2, 0.9, 0.35, 0.18, 4, 0, 0.52, 1);
    if (b.includes('haste') && E.rnd() < dt * 14) E.fxPart(u.x + E.rr(-0.2, 0.2), y + E.rr(0.1, 0.4), u.z + E.rr(-0.2, 0.2), 0, E.rr(0.2, 0.6), 0, 0.4, 0.04, 1.2, 2, 0.9, { drag: 2 });
    if ((b.includes('knock') || b.includes('charge') || b.includes('dash')) && E.rnd() < dt * 30) E.fxDust(u.x, y + 0.1, u.z, 1, 0.5, { a: 0.4 });
    if (b.includes('charge')) E.FX.add.push(u.x, y + 0.9, u.z, 1.8, 1.8, 0, 0, 1.6, 1.2, 0.5, 0.3, 2, 0, 0, 0);
    e.tint = tint;
  }

  /** A Gravecaller's attack: a mote of green soul-fire with a wispy tail, or for a reaping shot, a skull. */
  private soulBolt(a: ArrowView, dt: number): void {
    const E = this.E, k = a.reap ? 1.8 : 1;
    if (a.reap) E.KIT.gskull.put(E.arrowMatrix(a.x, a.y, a.z, a.dx, 0.8, a.dz).scale(E._tv.set(1.4, 1.4, 1.4)), 0, null);
    else E.FX.add.push(a.x, a.y, a.z, 0.28, 0.28, 0, 0, 1.4, 3.2, 1.6, 1, 0, 0, 0, 0);
    E.FX.add.push(a.x, a.y, a.z, 0.9 * k, 0.9 * k, 0, 0, 0.2, 0.9, 0.35, 0.4, 2, 0, 0, 0);
    E.FX.segs.push(a.x, a.y, a.z, 0.05 * k, a.x - a.dx * 0.7 * k, a.y - a.dy * 0.7 * k, a.z - a.dz * 0.7 * k, 0, 0.5, 2.2, 0.9, 0.7);
    a.ember += dt * (a.reap ? 60 : 24);
    while (a.ember > 1) {
      a.ember -= 1;
      E.fxPart(a.x + E.rr(-0.08, 0.08), a.y + E.rr(-0.08, 0.08), a.z + E.rr(-0.08, 0.08), E.rr(-0.3, 0.3), E.rr(0, 0.5), E.rr(-0.3, 0.3), E.rr(0.25, 0.5), 0.05, 0.5, 2.2, 0.8, { drag: 1.5 });
    }
  }

  /** Soul Drain skulls in flight: each leg at a fixed speed, a green trail behind, and the stolen life streaming back at every bite. */
  private drawSkulls(dt: number): void {
    const E = this.E, SPEED = 15;
    for (let i = this.skulls.length - 1; i >= 0; i--) {
      const s = this.skulls[i]!, a = s.pts[s.leg]!, b = s.pts[s.leg + 1]!;
      const dx = b[0]! - a[0]!, dy = b[1]! - a[1]!, dz = b[2]! - a[2]!, len = Math.max(0.3, Math.hypot(dx, dz));
      s.t += dt;
      const k = Math.min(1, (s.t * SPEED) / len);
      const x = a[0]! + dx * k, z = a[2]! + dz * k, y = a[1]! + dy * k + Math.sin(k * Math.PI) * Math.min(1, len * 0.12) + Math.sin(this.t * 20) * 0.04;
      E.KIT.gskull.put(E.arrowMatrix(x, y, z, dx, len * 0.9, dz).scale(E._tv.set(1.7, 1.7, 1.7)), 0, null);
      E.FX.add.push(x, y, z, 1.3, 1.3, 0, 0, 0.12, 0.8, 0.3, 0.45, 0, 0, 0, 0);
      s.sm += dt * 70;
      while (s.sm > 1) {
        s.sm -= 1;
        E.fxPart(x + E.rr(-0.1, 0.1), y + E.rr(-0.1, 0.1), z + E.rr(-0.1, 0.1), E.rr(-0.3, 0.3), E.rr(0.2, 0.7), E.rr(-0.3, 0.3), E.rr(0.3, 0.6), 0.07, 0.5, 2.2, 0.8, { drag: 2 });
      }
      if (k < 1) continue;
      // A bite: a green burst, and the stolen life streams back to the caster.
      E.fxSparks(b[0]!, b[1]!, b[2]!, 12, 3, 0.5, 2.2, 0.8, { size: 0.06 });
      E.lightFlash(b[0]!, b[1]! + 0.4, b[2]!, 0x80ffa0, 90, 0.2, 7);
      const c = this.lastSeen.get(s.src);
      if (c) {
        const cy = this.heightAt(c.x, c.z) + 1.4;
        E.fxBolt(b, [c.x, cy, c.z], 0.25, [0.5, 1.8, 0.8], 0.06);
        for (let j = 0; j < 6; j++) E.fxPart(c.x + E.rr(-0.3, 0.3), cy + E.rr(-0.6, 0.3), c.z + E.rr(-0.3, 0.3), 0, E.rr(0.6, 1.4), 0, E.rr(0.5, 0.9), 0.06, 0.6, 2.2, 0.9, { drag: 1 });
      }
      E.sfx('zap', b[0]!, b[2]!, 0.35, 0.6);
      s.leg++;
      s.t = 0;
      if (s.leg >= s.pts.length - 1) this.skulls.splice(i, 1);
    }
  }

  /** Firebomb shells in flight. */
  private drawLobs(dt: number): void {
    const E = this.E;
    for (let i = this.lobs.length - 1; i >= 0; i--) {
      const s = this.lobs[i]!;
      s.t += dt;
      const u = Math.min(1, s.t / s.T), ty = this.heightAt(s.x, s.z) + 0.1, dist = Math.hypot(s.x - s.x0, s.z - s.z0);
      const x = s.x0 + (s.x - s.x0) * u, z = s.z0 + (s.z - s.z0) * u, y = s.y0 + (ty - s.y0) * u + (1.2 + dist * 0.25) * 4 * u * (1 - u);
      const m = E._tm.compose(E._tv.set(x, y, z), E._tq.setFromAxisAngle(E._tz, s.t * 9), E._ts.set(1, 1, 1));
      E.KIT.shell.put(m, 0, null);
      E.FX.add.push(x, y + 0.1, z, 0.35, 0.35, 0, 0, 3.2, 1.5, 0.3, 1, 0, 0, 0, 0);
      s.sm += dt * 30;
      while (s.sm > 1) { s.sm -= 1; E.fxSmoke(x, y, z, E.rr(-0.1, 0.1), E.rr(0, 0.2), E.rr(-0.1, 0.1), E.rr(0.5, 0.9), 0.16, 0.3, 0.26, 0.25, 0.25, 0.32, { drag: 1 }); }
      if (u >= 1) this.lobs.splice(i, 1);
    }
  }

  /** Cinderfall: a warning on the ground and fire coming down from the sky. */
  private drawFalls(dt: number): void {
    const E = this.E;
    for (let i = this.falls.length - 1; i >= 0; i--) {
      const f = this.falls[i]!;
      f.t += dt;
      const u = Math.min(1, f.t / f.T), y = this.heightAt(f.x, f.z);
      this.ring(f.x, f.z, f.r, [2.6, 0.9, 0.25], 0.5 + 0.5 * u, 40);
      E.FX.add.push(f.x, y + 0.06, f.z, f.r * 2 * u, f.r * 2 * u, 0, 0, 2.2, 0.7, 0.2, 0.35, 4, 0, 0.52, 1);
      const h = 22 * (1 - u * u), fx = f.x - 4 * (1 - u), fz = f.z + 3 * (1 - u);
      E.FX.add.push(fx, y + h, fz, 0.9, 0.9, 0, 0, 4, 2, 0.6, 1, 0, 0, 0, 0);
      E.FX.add.push(fx, y + h, fz, 3, 3, 0, 0, 1.4, 0.6, 0.15, 0.4, 2, 0, 0, 0);
      E.FX.segs.push(fx, y + h, fz, 0.35, fx - 1.6, y + h + 7, fz + 1.2, 0, 2.6, 1.1, 0.3, 0.7);
      if (E.rnd() < dt * 40) E.fxPart(fx, y + h, fz, E.rr(-0.5, 0.5), E.rr(0, 1), E.rr(-0.5, 0.5), 0.5, 0.08, 2.8, 1.2, 0.3, { drag: 1 });
      if (u >= 1) this.falls.splice(i, 1);
    }
  }

  /** A dotted ring on the ground. */
  private ring(x: number, z: number, r: number, c: readonly number[], a: number, n = Math.max(24, Math.round(r * 9)), dot = 0.14): void {
    const E = this.E;
    for (let i = 0; i < n; i++) {
      const t = (i / n) * Math.PI * 2 + this.t * 0.4, px = x + Math.cos(t) * r, pz = z + Math.sin(t) * r;
      E.FX.add.push(px, this.heightAt(px, pz) + 0.1, pz, dot, dot, 0, 0, c[0], c[1], c[2], a, 0, 0, 0, 0);
    }
  }

  private drawAim(a: Aim): void {
    const ok = a.ok ? [1.6, 1.4, 0.6] : [2.2, 0.5, 0.35];
    if (a.line && a.at) {
      // A strip of glowing dots from the caster out to the arrow's reach.
      const dx = a.at.x - a.x, dz = a.at.z - a.z, l = Math.hypot(dx, dz) || 1, ux = dx / l, uz = dz / l, w = a.radius ?? 0.6;
      for (let d = 0.8; d <= a.range; d += 0.45) {
        for (const s of [-w, w]) {
          const x = a.x + ux * d - uz * s, z = a.z + uz * d + ux * s;
          this.E.FX.add.push(x, this.heightAt(x, z) + 0.1, z, 0.16, 0.16, 0, 0, ok[0]!, ok[1]!, ok[2]!, 0.9, 0, 0, 0, 0);
        }
      }
      return;
    }
    if (a.range > 0) this.ring(a.x, a.z, a.range, [1.2, 1.1, 0.7], 0.55);
    if (a.at && a.radius) {
      this.ring(a.at.x, a.at.z, a.radius, ok, 0.9);
      this.E.FX.add.push(a.at.x, this.heightAt(a.at.x, a.at.z) + 0.06, a.at.z, a.radius * 2, a.radius * 2, 0, 0, ok[0]! * 0.5, ok[1]! * 0.5, ok[2]! * 0.5, 0.25, 4, 0, 0.52, 1);
    } else if (a.at) this.ring(a.at.x, a.at.z, 0.45, ok, 0.9, 14);
    else if (a.radius) this.ring(a.x, a.z, a.radius, ok, 0.8);
  }

  // ------------------------------------------------------------ overlay

  /** Screen position, in CSS pixels, of a world point. */
  project(x: number, y: number, z: number): { x: number; y: number } {
    const v = this.E._pv ?? (this.E._pv = new THREE.Vector3());
    (v as THREE.Vector3).set(x, y, z).project(this.camera);
    return { x: (v.x * 0.5 + 0.5) * window.innerWidth, y: (1 - (v.y * 0.5 + 0.5)) * window.innerHeight };
  }

  private drawBars(dt: number): void {
    const c = this.hud.getContext('2d');
    if (!c) return;
    const R = this.E.R, W = R.dw, H = R.dh, pix = Math.max(1, Math.round(R.dh / R.ih)), k = R.dpr || 1;
    c.clearRect(0, 0, W, H);
    for (const b of this.bars) {
      if (b.full && !b.hero && !b.structure) continue;
      const p = this.project(b.x, b.y, b.z);
      const w = (b.hero ? 16 : b.structure ? 22 : 9) * pix, h = (b.hero || b.structure ? 2 : 1) * pix;
      const x = Math.round(p.x * k - w / 2), y = Math.round(p.y * k);
      if (x < -w || x > W || y < 0 || y > H) continue;
      c.globalAlpha = b.full ? 0.55 : 0.95;
      c.fillStyle = '#08090c';
      c.fillRect(x - pix, y - pix, w + 2 * pix, h + 2 * pix);
      c.fillStyle = b.invulnerable ? '#8a93a2' : b.team === 0 ? (b.hero ? '#9be07a' : '#7fb6ea') : b.team === NEUTRAL ? '#c9b98a' : b.frac > 0.5 ? '#d9a13c' : b.frac > 0.25 ? '#e0762c' : '#e04a32';
      c.fillRect(x, y, Math.max(pix, Math.round(w * b.frac)), h);
    }
    c.globalAlpha = 1;
    this.drawFloats(c, dt, k);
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

  /** A glow on the ground where an order was given. */
  /** Show an order: a ring that closes in on the spot (or on the unit attacked). */
  marker(x: number, z: number, kind: 'move' | 'attack' | 'attackMove', id?: EntityId): void {
    this.markers.push({ x, z, kind, t: 0, ...(id === undefined ? {} : { id }) });
    if (this.markers.length > 6) this.markers.shift();
  }

  /** Text that floats up from a world point and fades: gold for a kill, experience. */
  float(x: number, z: number, text: string, color: string, big = false, up = 1.6): void {
    this.floats.push({ x, y: this.heightAt(x, z) + up, z, text, color, t: 0, big });
  }

  private drawMarkers(dt: number): void {
    const COLS = { move: [0.5, 1.8, 0.6], attack: [2.4, 0.45, 0.3], attackMove: [2.4, 1.3, 0.3] } as const;
    for (let i = this.markers.length - 1; i >= 0; i--) {
      const m = this.markers[i]!;
      m.t += dt;
      const T = 0.55, k = Math.min(1, m.t / T);
      if (k >= 1) { this.markers.splice(i, 1); continue; }
      const at = m.id !== undefined ? this.lastSeen.get(m.id) : undefined;
      const x = at?.x ?? m.x, z = at?.z ?? m.z;
      const ease = 1 - (1 - k) * (1 - k), r = (at ? 1.6 : 1.3) - ease * (at ? 0.9 : 0.95), c = COLS[m.kind];
      this.ring(x, z, r, c, 1 - k * 0.6, 32, 0.24);
      if (!at) this.E.FX.add.push(x, this.heightAt(x, z) + 0.08, z, 0.35, 0.35, 0, 0, c[0], c[1], c[2], 1 - k, 0, 0, 0, 0);
    }
    // The hero's current target: a slowly turning red ring under it, for as long as it lasts.
    const it = this.intent;
    const tgt = it?.target !== undefined ? this.lastSeen.get(it.target) : undefined;
    if (tgt) {
      const r = unitDef(tgt.kind).radius + 0.45, pulse = 0.65 + 0.25 * Math.sin(this.t * 6);
      this.ring(tgt.x, tgt.z, r, [2.6, 0.4, 0.25], pulse, Math.max(22, Math.round(r * 26)), 0.2);
    }
    // Attack-moving: a small amber flag ring at the destination.
    if (it?.goal?.t === 'attackMove') this.ring(it.goal.x, it.goal.z, 0.55, [2.4, 1.3, 0.3], 0.8, 16, 0.2);
  }

  private drawFloats(c: CanvasRenderingContext2D, dt: number, k: number): void {
    const T = 1.3;
    for (let i = this.floats.length - 1; i >= 0; i--) {
      const f = this.floats[i]!;
      f.t += dt;
      if (f.t >= T) { this.floats.splice(i, 1); continue; }
      const p = this.project(f.x, f.y + f.t * 1.1, f.z), a = f.t < 0.15 ? f.t / 0.15 : 1 - Math.max(0, (f.t - 0.6) / (T - 0.6));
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

  /** The current zoom (1 = default; higher is closer). */
  get zoom(): number {
    return this.E.CAM.zoom;
  }

  /** Zoom in or out, keeping within sensible limits. It eases there over a few frames. */
  zoomBy(f: number, free = false): void {
    this.zoomTo = free ? this.zoomTo * f : Math.min(2.8, Math.max(0.6, this.zoomTo * f));
    if (free) this.E.CAM.zoom = this.zoomTo;
  }
}

/** Rough height of a unit's head, for its health bar. */
function v_top(kind: string): number {
  return unitDef(kind).category === 'hero' ? 1.75 : 1.6;
}

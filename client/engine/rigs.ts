// What each kind of unit looks like: the rig it is drawn with, its size, gear
// and colouring, its eyes, the light a hero carries, and how it breaks apart
// when it dies. One entry per kind; a new hero or creature is a new entry.

import type * as THREE from 'three';
import type { LegacyEngine } from 'virtual:legacy-engine';
import { unitDef } from '../../shared/data/units';
import type { UnitState, UnitTeam } from '../../shared/protocol';
import type { Rgb } from './fx';
import { dressesOf, dressLook } from './dress';
import { addGear } from './gear';
import type { DrawUnit, Rig, Stage, UnitView } from './stage';

/** Eye placement on a rig: sideways offset, height and depth, and size. */
type Eye = readonly [number, number, number, number];
/** A colour wash over the whole rig (1 = unchanged). */
export type Tint = readonly [number, number, number];
/** The legacy item kit: weapon and shield meshes. */
type Items = Record<string, unknown>;

export interface UnitLook {
  /** Size and gear, set on the rig once when the unit is first seen. */
  gear: (I: Items, team: UnitTeam) => Partial<Rig>;
  /** Colouring with no buffs on. */
  tint: Tint | null | ((team: UnitTeam) => Tint | null);
  /** A bestiary rig. Without one, a unit is a footman on team 0 and a skeleton otherwise. */
  body?: (E: LegacyEngine, e: Rig) => THREE.Matrix4;
  /** Glowing eyes. Skeletons get theirs anyway. */
  eyes?: { eye: Eye; glow: Rgb };
  /** A jungle creature: the biome can recolour it (white wolves in the snow). */
  wild?: true;
  /** Four legs and no arms: it attacks by lunging in to bite. */
  lunge?: true;
  /** How it breaks apart when it dies; bones by default. */
  death?: Death;
  /** Health bar height over the ground; by default a head's height, scaled with the rig. */
  top?: number;
  /** Colour of the light a hero carries. */
  light?: number;
  /** Extra items (gear.ts) worn on the torso or the head of a human rig. */
  worn?: { torso?: readonly string[]; head?: readonly string[] };
  /** Without a `body`: which human body, a footman's or a skeleton's. By default the footman's on team 0, the skeleton's otherwise. */
  human?: 'foot' | 'skel';
  /** Drawn each frame after the rig (dress.ts: a flaming bow's embers). */
  fx?: (s: Stage, v: UnitView, head: THREE.Matrix4) => void;
}

type Death = 'bones' | 'fur' | 'bug' | 'rock';

const WARDEN: UnitLook = {
  gear: (I) => ({ scale: 1.22, weapon: I.sword, wScale: 1.3, shield: I.shieldR, helm: true, plate: true }),
  tint: [1.08, 1, 0.9],
};
// Lane mobs are a size smaller than the default rig, so a lane full of them reads as a crowd, not a wall.
const FOOTMAN: UnitLook = {
  gear: (I, team) => (team === 0 ? { scale: 0.76, weapon: I.blade, shield: I.shieldH } : { scale: 0.76, weapon: I.sword }),
  tint: null,
};

export const UNIT_LOOKS: Record<string, UnitLook> = {
  // Heroes.
  warden: WARDEN,
  stormcaller: {
    gear: (I) => ({ scale: 1.16, weapon: I.staff, wScale: 1.1, staff: true, hood: true, robe: true }),
    tint: [0.86, 0.95, 1.18],
  },
  ranger: {
    gear: () => ({ scale: 1.12, bow: true, draw: 0, pitch: 0, hood: true }),
    tint: [0.98, 1.22, 0.86],
  },
  gravecaller: {
    gear: (I) => ({ scale: 1.14, weapon: I.staff, wScale: 1.05, staff: true, hood: true, robe: true }),
    tint: [0.85, 0.7, 1.15],
    light: 0x80ffa0,
  },
  // A walking wall: bigger than the Warden, in dark steel, with a warhammer and a tower shield.
  vanguard: {
    gear: (I) => ({ scale: 1.34, weapon: I.warhammer, wScale: 1.15, shield: I.towerShield, helm: true, plate: true }),
    tint: [0.72, 0.78, 0.92],
    light: 0xb8c8ff,
  },
  // Commanders. The Bastion: plate under a robe, a frost staff, a circlet and a banner on its back.
  bastion: {
    gear: (I) => ({ scale: 1.2, weapon: I.frostStaff, wScale: 1.1, staff: true, robe: true, plate: true }),
    tint: [1.0, 1.1, 1.4],
    light: 0x70c8ff,
    worn: { torso: ['bannerBack'], head: ['circlet'] },
  },
  // The Skirmisher: small and quick, a green hood, a poisoned fang and a belt of vials.
  skirmisher: {
    gear: (I) => ({ scale: 1.06, weapon: I.fang, wScale: 1.1 }),
    tint: [1.08, 1.02, 0.7],
    light: 0x9cff50,
    worn: { torso: ['vials'], head: ['hoodGreen'] },
  },
  // The Boneherd: a skull mask over a dark robe, a bone staff, a sickly green-white pallor.
  boneherd: {
    gear: (I) => ({ scale: 1.16, weapon: I.boneStaff, wScale: 1.1, staff: true, robe: true }),
    tint: [0.62, 0.78, 0.6],
    light: 0x90e080,
    worn: { head: ['skullMask'] },
  },
  // The Puppeteer: a violet hood and robe, the control cross of a marionette in hand.
  puppeteer: {
    gear: (I) => ({ scale: 1.12, weapon: I.puppetCross, wScale: 1.15, staff: true, robe: true }),
    tint: [1.12, 0.86, 1.2],
    light: 0xff70f0,
    worn: { head: ['hoodViolet'] },
  },
  // Lane creeps.
  footman: FOOTMAN,
  // Commanders' creeps. The Bastion's Shieldbearer: a small soldier hidden behind a tower shield.
  shieldbearer: {
    gear: (I) => ({ scale: 0.82, weapon: I.blade, wScale: 0.9, shield: I.towerShield, helm: true, plate: true }),
    tint: (team) => (team === 0 ? [1.05, 1.0, 0.85] : [0.85, 0.85, 1.0]),
  },
  // The Skirmisher's Wolf Rider: a big wolf in its side's colours (not the biome's: it isn't wild).
  wolfRider: {
    gear: () => ({ scale: 1.4 }),
    tint: (team) => (team === 0 ? [1.6, 0.85, 0.4] : [0.45, 0.55, 1.15]),
    lunge: true,
    body: (E, e) => E.rigWolf(e),
    eyes: { eye: [0.05, 0.27, 0.63, 0.04], glow: [3.4, 1.8, 0.3] }, death: 'fur', top: 1.3,
  },
  // The Boneherd's skeletons: small, the same bones on either side, lightly tinted for the side.
  skeleton: {
    gear: (I) => ({ scale: 0.72, weapon: I.sword, shamble: true }),
    tint: (team) => (team === 0 ? [1.1, 1.15, 0.85] : [0.95, 0.85, 1.05]),
    human: 'skel',
    eyes: { eye: [0.058, 0.185, 0.152, 0.07], glow: [0.6, 3.2, 0.8] },
  },
  // The Corpse Ogre: a huge grey-green ogre stitched together, a club, green eyes.
  corpseOgre: {
    gear: (I) => ({ scale: 2.4, heavy: true, weapon: I.club, wScale: 1.3 }),
    tint: [0.72, 0.9, 0.7],
    body: (E, e) => E.rigHuman(E.KIT.ogre, E.SPEC.ogre, e),
    eyes: { eye: [0.055, 0.125, 0.15, 0.06], glow: [0.8, 3.2, 0.9] }, death: 'rock', top: 3.4,
  },
  // The Puppeteer's Hex Ward: a carved post with a glowing violet gem. It never moves.
  hexWard: {
    gear: () => ({ scale: 1 }),
    tint: null,
    body: (E, e) => {
      const M = E.xf(E._M[0], null, e.x, e.y, e.z, 0, e.yaw, 0, e.scale, e.scale, e.scale);
      E.KIT.item.hexTotem.put(M, e.flash, null);
      return M;
    },
    eyes: { eye: [0.05, 1.12, 0.0, 0.07], glow: [3.0, 0.8, 3.2] }, death: 'rock', top: 1.5,
  },
  // The cannon: a squat, heavily armoured gunner at a wave's tail, lobbing shells over it.
  cannon: {
    gear: (I) => ({ scale: 1.12, weapon: I.warhammer, wScale: 0.9, shield: I.towerShield, helm: true, plate: true, heavy: true }),
    tint: (team) => (team === 0 ? [1.25, 0.95, 0.6] : [1.1, 0.75, 0.6]),
    top: 1.75,
  },
  guard: {
    gear: (I) => ({ scale: 0.95, weapon: I.blade, shield: I.shieldR, helm: true }),
    tint: [1.2, 1.08, 0.82],
  },
  archer: {
    gear: () => ({ bow: true, draw: 0, pitch: 0 }),
    tint: (team) => (team === 0 ? [1, 0.9, 0.7] : null),
  },
  // Jungle creatures, drawn with bestiary rigs.
  wolf: {
    gear: () => ({ scale: 1.25 }), tint: [0.8, 0.8, 0.9], wild: true, lunge: true,
    body: (E, e) => E.rigWolf(e),
    eyes: { eye: [0.05, 0.27, 0.63, 0.04], glow: [3.4, 2.6, 0.3] }, death: 'fur', top: 1.15,
  },
  spider: {
    gear: () => ({ scale: 1.9 }), tint: [0.6, 0.55, 0.6], wild: true, lunge: true,
    body: (E, e) => E.rigSpider(e),
    eyes: { eye: [0.05, 0.055, 0.19, 0.035], glow: [3.4, 0.3, 0.2] }, death: 'bug', top: 0.95,
  },
  golem: {
    gear: () => ({ scale: 1.6, heavy: true }), tint: null, wild: true,
    body: (E, e) => E.rigHuman(E.KIT.golem, E.SPEC.golem, e),
    eyes: { eye: [0.04, 0.1, 0.17, 0.05], glow: [3.2, 2.6, 1.6] }, death: 'rock', top: 2.1,
  },
  // The boss: the bestiary's Frost Jotun, an ogre with an ice club. Shatters like ice.
  jotun: {
    gear: (I) => ({ scale: 3.4, heavy: true, weapon: I.iceclub, wScale: 1.3 }), tint: [0.75, 1.0, 2.6], wild: true,
    body: (E, e) => E.rigHuman(E.KIT.ogre, E.SPEC.ogre, e),
    eyes: { eye: [0.055, 0.125, 0.15, 0.06], glow: [0.8, 2.4, 4] }, death: 'rock', top: 4.6,
  },
};

/** A kind's look; kinds without an entry borrow the Warden's (heroes) or the footman's. */
export function lookOf(kind: string): UnitLook {
  return UNIT_LOOKS[kind] ?? (unitDef(kind).category === 'hero' ? WARDEN : FOOTMAN);
}

/** A unit's colouring with no buffs on. */
export function baseTint(s: Stage, v: { kind: string; team: UnitTeam; look?: UnitLook }): readonly number[] | null {
  const look = v.look ?? lookOf(v.kind);
  if (look.wild) {
    const t = (s.E.BIOMES[s.biome]?.tints as Record<string, readonly number[]> | undefined)?.[v.kind];
    if (t) return t;
  }
  return typeof look.tint === 'function' ? look.tint(v.team) : look.tint;
}

/** Which human body a look is drawn with on a side (undefined for a bestiary body). */
export const humanOf = (look: UnitLook, team: UnitTeam): 'foot' | 'skel' | undefined => (look.body ? undefined : (look.human ?? (team === 0 ? 'foot' : 'skel')));

/** A fresh rig for a unit seen for the first time: its kind's look, dressed by its Commander (dress.ts). */
export function makeView(s: Stage, u: UnitState): UnitView {
  const E = s.E, look = dressLook(lookOf(u.kind), dressesOf(u)), hero = unitDef(u.kind).category === 'hero';
  addGear(E);
  const e: Rig = { x: u.x, y: 0, z: u.z, yaw: u.facing, ph: E.rnd() * 6, mv: 0, atk: -1, flash: 0, flinch: 0, scale: 0.9, tint: null, weapon: null, wScale: 1, shield: null };
  Object.assign(e, look.gear(E.KIT.item, u.team));
  const v: UnitView = { kind: u.kind, team: u.team, look, e, hero, castHold: 0, strike: null };
  e.tint = baseTint(s, v);
  if (hero) v.light = { lI: 26, lx: u.x, ly: 2, lz: u.z, alive: true, lseed: E.rnd() * 9, lCol: look.light ?? 0xffb070 };
  return v;
}

/** Put a unit's rig (posed in `e`) into this frame's instanced meshes. */
export function rigFor(s: Stage, v: UnitView, e: Rig): THREE.Matrix4 {
  const E = s.E, look = v.look;
  if (look.body) return look.body(E, e);
  const M: THREE.Matrix4 = humanOf(look, v.team) === 'foot' ? E.rigHuman(E.KIT.foot, E.SPEC.foot, e) : E.rigHuman(E.KIT.skel, E.SPEC.skel, e);
  if (look.worn) {
    // rigHuman leaves the torso's matrix in _M[2] and returns the head's.
    const I = E.KIT.item, torso = E._M[2];
    for (const k of look.worn.torso ?? []) I[k].put(torso, e.flash, null);
    for (const k of look.worn.head ?? []) I[k].put(M, e.flash, null);
  }
  return M;
}

const SKELETON_EYES = { eye: [0.058, 0.185, 0.152, 0.07] as Eye, glow: [3.4, 0.9, 0.2] as Rgb };

/** Draw a rig and its eyes, if it has any. */
export function drawRig(s: Stage, v: UnitView): void {
  const M = rigFor(s, v, v.e), eyes = v.look.eyes ?? (humanOf(v.look, v.team) === 'skel' ? SKELETON_EYES : undefined);
  v.look.fx?.(s, v, M);
  if (eyes) drawEyes(s, M, v.e.scale, eyes);
}

/** Glowing eyes on a rig drawn with matrix `M`, as drawMonster() does them: two points and a haze between. */
export function drawEyes(s: Stage, M: THREE.Matrix4, sc: number, o: { eye: Eye; glow: Rgb } = SKELETON_EYES): void {
  const E = s.E, fx = s.fx, p = E._tv, ey = o.eye, c = o.glow, tw = 0.8 + 0.2 * Math.sin(s.t * 9);
  for (const sg of [-1, 1]) {
    p.set(sg * ey[0], ey[1], ey[2]).applyMatrix4(M);
    fx.glow(p.x, p.y, p.z, { size: ey[3] * sc * 1.5, color: c, alpha: tw });
  }
  p.set(0, ey[1], ey[2]).applyMatrix4(M);
  fx.haze(p.x, p.y, p.z, { size: ey[3] * sc * 9, color: [c[0] * 0.3, c[1] * 0.3, c[2] * 0.3], alpha: 0.5 * tw });
}

/** Health bar height over the ground. */
export function barTop(v: { kind: string; look?: UnitLook }, scale: number): number {
  return (v.look ?? lookOf(v.kind)).top ?? (unitDef(v.kind).category === 'hero' ? 1.75 : 1.6) * scale;
}

/** How each kind of body breaks apart: the rig shattered with a push (`ix`, `iz` sideways), dust and a sound. */
const DEATHS: Record<Death, (s: Stage, v: UnitView, ix: number, iz: number) => void> = {
  bones(s, v, ix, iz) {
    const e = v.e;
    shatter(s, v, [ix, 0.8, iz], 0.9, v.hero ? 1.6 : 0.8);
    s.fx.dust(e.x, e.y + 0.1, e.z, { n: 3, size: 0.5, alpha: 0.35 });
    s.fx.sound(humanOf(v.look, v.team) === 'skel' ? 'boneRattle' : 'footmanDie', e.x, e.z, 0.8, s.fx.rnd());
  },
  fur(s, v, ix, iz) {
    const e = v.e;
    shatter(s, v, [ix, 2.2, iz], 1.2, 0.6);
    s.fx.sound('ratSqueal', e.x, e.z, 0.6, s.fx.rnd());
    s.fx.dust(e.x, e.y + 0.1, e.z, { n: 2, size: 0.4, alpha: 0.3 });
  },
  bug(s, v, ix, iz) {
    const e = v.e;
    shatter(s, v, [ix, 1.8, iz], 1.6, 0.6);
    s.fx.sound('squelch', e.x, e.z, 0.6, s.fx.rnd());
    s.fx.dust(e.x, e.y + 0.1, e.z, { n: 2, size: 0.4, alpha: 0.3 });
  },
  rock(s, v, ix, iz) {
    const e = v.e;
    shatter(s, v, [ix, 1.4, iz], 1.8, 0.9);
    s.fx.sound('hammer', e.x, e.z, 1, s.fx.rnd());
    s.fx.dust(e.x, e.y + 0.2, e.z, { n: 9, size: 0.9, speed: 2.4 });
  },
};

function shatter(s: Stage, v: UnitView, impulse: number[], spread: number, life: number): void {
  s.E.shatter((e: Rig) => rigFor(s, v, e), v.e, impulse, { spread, life });
}

/** A unit died, posed as last seen: it breaks apart, thrown backwards. */
export function deathFx(s: Stage, v: UnitView, last: DrawUnit): void {
  const a = last.facing + Math.PI;
  DEATHS[v.look.death ?? 'bones'](s, v, Math.sin(a) * 1.4, Math.cos(a) * 1.4);
}

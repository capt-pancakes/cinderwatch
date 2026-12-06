// How a side's Commander dresses its lane army (shared/data/flair.ts): each
// Commander's skin for its foot soldiers, and each piece of flair. Looks only.
//
// A Dress is laid over a unit's look when its view is made: its gear on top of
// the look's, its tint and eyes instead, its worn items added, its own effect
// drawn each frame. A new skin or piece of flair is a new entry here (and its
// key in flair.ts); new gear goes in gear.ts.

import type * as THREE from 'three';
import { FLAIR } from '../../shared/data/flair';
import type { Archetype } from '../../shared/data/units';
import type { UnitState, UnitTeam } from '../../shared/protocol';
import type { Rgb } from './fx';
import type { Rig, Stage, UnitView } from './stage';
import type { Tint, UnitLook } from './rigs';

type Items = Record<string, unknown>;
type Eye = readonly [number, number, number, number];

export interface Dress {
  gear?: (I: Items, team: UnitTeam) => Partial<Rig>;
  tint?: Tint | null | ((team: UnitTeam) => Tint | null);
  /** Which human body: a footman's or a skeleton's (by default, by team). */
  human?: 'foot' | 'skel';
  eyes?: { eye: Eye; glow: Rgb };
  worn?: { torso?: readonly string[]; head?: readonly string[] };
  /** Drawn each frame after the rig (`head`: its head matrix; the torso's is in E._M[2] meanwhile). */
  fx?: (s: Stage, v: UnitView, head: THREE.Matrix4) => void;
}

const SKULL_EYES: Eye = [0.058, 0.185, 0.152, 0.07];

/** Each Commander's foot soldiers. Team colours stay readable: the body (footman or skeleton) and the tint follow the side. */
export const SKINS: Record<Archetype, Dress> = {
  // Gilded men-at-arms: an arming sword, a gold-rimmed kite shield, a sallet, a blue tabard.
  bastion: {
    gear: (I) => ({ weapon: I.armingSword, shield: I.kiteGold }),
    tint: (team) => (team === 0 ? [1.1, 1.02, 0.85] : [0.95, 0.9, 0.8]),
    worn: { head: ['sallet'], torso: ['tabardBlue'] },
  },
  // Pelt-clad raiders: a hatchet and a fur hood, no shield.
  skirmisher: {
    gear: (I) => ({ weapon: I.hatchet, shield: null }),
    tint: (team) => (team === 0 ? [1.08, 0.95, 0.75] : [0.9, 0.85, 0.7]),
    worn: { head: ['furHood'] },
  },
  // Skeleton warriors on either side: rusted blades, a faint green light in the sockets.
  boneherd: {
    gear: (I) => ({ weapon: I.rustBlade, shield: null }),
    human: 'skel',
    tint: (team) => (team === 0 ? [1.05, 1.08, 0.88] : [0.82, 0.86, 0.8]),
    eyes: { eye: SKULL_EYES, glow: [0.4, 1.8, 0.5] },
  },
  // Cowled, violet-washed soldiers.
  puppeteer: {
    tint: (team) => (team === 0 ? [1.1, 0.9, 1.15] : [0.95, 0.75, 1.05]),
    worn: { head: ['cowlViolet'] },
  },
};

/** Embers off a flaming bow, in the left hand (where rigHuman just left it). */
function fireBow(s: Stage): void {
  const fx = s.fx, h = s.E.RIGOUT.handL, k = 0.8 + 0.2 * Math.sin(s.t * 13);
  fx.glow(h.x, h.y + 0.1, h.z, { size: 0.22, color: [3.4 * k, 1.4 * k, 0.3], alpha: 0.9 });
  fx.haze(h.x, h.y + 0.1, h.z, { size: 0.7, color: [1, 0.4, 0.1], alpha: 0.25 });
  if (fx.rnd() < 0.35) fx.mote(h.x + fx.rr(-0.1, 0.1), h.y + fx.rr(-0.2, 0.3), h.z + fx.rr(-0.1, 0.1), { vel: [fx.rr(-0.2, 0.2), fx.rr(0.4, 0.9), fx.rr(-0.2, 0.2)], life: fx.rr(0.3, 0.6), size: 0.04, color: [3, 1.2, 0.2], drag: 1.5, rise: 0.6 });
}

/** A point on the torso, in the world. */
function onTorso(s: Stage, x: number, y: number, z: number): THREE.Vector3 {
  return s.E._tv.set(x, y, z).applyMatrix4(s.E._M[2]);
}

/** Each piece of flair, by key. */
export const FLAIRS: Record<string, Dress | ((arch: Archetype) => Dress)> = {
  plume: { worn: { head: ['plume'] } },
  towerShield: { gear: (I) => ({ shield: I.towerShield }) },
  banner: (arch) => ({ worn: { torso: [arch === 'boneherd' ? 'bannerTattered' : arch === 'skirmisher' ? 'bannerRed' : 'bannerGold'] } }),
  gilded: { tint: [1.35, 1.15, 0.6], worn: { torso: ['plateGold'] } },
  horns: { worn: { head: ['hornedHelm'] } },
  pelt: { worn: { torso: ['peltMantle'] } },
  warpaint: { worn: { head: ['warpaint'] } },
  fireBow: { gear: () => ({ bow: true, draw: 0, pitch: 0, weapon: null, shield: null }), fx: (s) => fireBow(s) },
  soulEyes: {
    eyes: { eye: [0.058, 0.185, 0.152, 0.11], glow: [0.6, 4.2, 1.0] },
    fx(s, _v, head) {
      const p = s.E._tv.set(0, 0.2, 0.1).applyMatrix4(head);
      if (s.fx.rnd() < 0.3) s.fx.mote(p.x, p.y, p.z, { vel: [0, s.fx.rr(0.3, 0.7), 0], life: 0.5, size: 0.04, color: [0.5, 2.6, 0.7], drag: 1, rise: 0.4 });
    },
  },
  mask: { worn: { head: ['porcelainMask'] } },
  strings: {
    fx(s, v) {
      const fx = s.fx, k = 0.7 + 0.3 * Math.sin(s.t * 3 + v.e.ph), sc = v.e.scale;
      const top: [number, number, number] = [v.e.x, v.e.y + 2.1 * sc, v.e.z];
      for (const sg of [-1, 1, 0]) {
        const p = onTorso(s, sg * 0.2, sg ? 0.42 : 0.6, 0);
        fx.streak([p.x, p.y, p.z], top, { width: 0.012, color: [1.8 * k, 0.6 * k, 2 * k], alpha: 0.45 });
      }
    },
  },
  lantern: {
    worn: { torso: ['hexLantern'] },
    fx(s) {
      const p = onTorso(s, 0.24, -0.11, 0.1), k = 0.75 + 0.25 * Math.sin(s.t * 7);
      s.fx.glow(p.x, p.y, p.z, { size: 0.18, color: [2.6 * k, 0.8 * k, 2.8 * k], alpha: 0.9 });
    },
  },
  crown: { worn: { head: ['jesterCrown'] } },
};

/** The Commander kind whose flair a unit wears: its skin's, or for the Boneherd's skeletons, the Boneherd's. */
const flairArch = (u: UnitState): Archetype | undefined => (u.skin as Archetype | undefined) ?? (u.kind === 'skeleton' ? 'boneherd' : undefined);

/** The dresses laid over a unit's look, in order: its skin, then its flair. */
export function dressesOf(u: UnitState): Dress[] {
  const out: Dress[] = [];
  const skin = u.skin ? SKINS[u.skin as Archetype] : undefined;
  if (skin) out.push(skin);
  const arch = flairArch(u), f = arch && u.flair ? FLAIR[arch]?.[u.flair - 1] : undefined, d = f ? FLAIRS[f.key] : undefined;
  if (d) out.push(typeof d === 'function' ? d(arch!) : d);
  return out;
}

/** A look with dresses laid over it. */
export function dressLook(base: UnitLook, dresses: readonly Dress[]): UnitLook {
  if (!dresses.length) return base;
  let look: UnitLook = { ...base };
  for (const d of dresses) {
    const prev = look;
    look = {
      ...prev,
      ...(d.gear ? { gear: (I: Items, team: UnitTeam) => ({ ...prev.gear(I, team), ...d.gear!(I, team) }) } : {}),
      ...(d.tint !== undefined ? { tint: d.tint } : {}),
      ...(d.human ? { human: d.human } : {}),
      ...(d.eyes ? { eyes: d.eyes } : {}),
      ...(d.worn ? { worn: { torso: [...(prev.worn?.torso ?? []), ...(d.worn.torso ?? [])], head: [...(prev.worn?.head ?? []), ...(d.worn.head ?? [])] } } : {}),
      ...(d.fx ? { fx: prev.fx ? (s: Stage, v: UnitView, M: THREE.Matrix4) => (prev.fx!(s, v, M), d.fx!(s, v, M)) : d.fx } : {}),
    };
  }
  return look;
}

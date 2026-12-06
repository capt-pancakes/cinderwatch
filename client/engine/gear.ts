// Hero gear the legacy item kit lacks: the Vanguard's warhammer and tower
// shield, the Bastion's frost staff, circlet and back banner, the Skirmisher's
// green hood, fang and vials, the Boneherd's bone staff and skull mask, the
// Puppeteer's control cross and violet hood, and its Hex Ward's totem. Built once with the legacy mesh soup, the same
// way 50-rig.js builds its items, and added to E.KIT.item so looks can use
// them like any other item.

import type { LegacyEngine } from 'virtual:legacy-engine';

/* eslint-disable @typescript-eslint/no-explicit-any -- the legacy soup is untyped */
type Soup = any;
type Col = readonly number[];

/** Gear-building recipes, keyed by item name. `cap` is the most drawn at once. */
const RECIPES: Record<string, { cap: number; rad: number; build: (S: Soup, E: LegacyEngine) => void }> = {
  // A long-hafted warhammer: a heavy block head swinging in the arm's plane, a spike behind.
  warhammer: {
    cap: 8, rad: 0.2,
    build(S, E) {
      const C = E.COL, iron = E.mulC(C.iron, 0.9), steel = E.mulC(C.steel, 0.95), M = E.L_METAL;
      S.seg([0, -0.22, 0], [0, 0.72, 0], 0.03, 0.026, C.woodD, { l: E.L_WOOD, n: 5 });
      S.box(0.05, 0.16, 0.05, 0, -0.08, 0, C.leather, {});
      S.box(0.17, 0.19, 0.36, 0, 0.78, 0.04, iron, { l: M, rough: 0.5 });
      S.box(0.19, 0.21, 0.06, 0, 0.78, 0.23, steel, { l: M, rough: 0.4 });
      for (const y of [0.66, 0.9]) S.box(0.19, 0.03, 0.38, 0, y, 0.04, E.mulC(C.gold, 0.75), { l: M, rough: 0.4, jit: 0 });
      S.cone(0.06, 0.2, 0, 0.78, -0.22, steel, { n: 4, l: M, r: [-E.HPI, 0, 0] });
      S.cone(0.03, 0.12, 0, 0.94, 0.04, steel, { n: 4, l: M });
    },
  },
  // A tall tower shield: dark steel, a gold rim and stripe, a boss.
  towerShield: {
    cap: 96, rad: 0.3,
    build(S, E) {
      const C = E.COL, face = E.mulC(C.iron, 1.05), gold = E.mulC(C.gold, 0.7), M = E.L_METAL;
      S.box(0.46, 0.76, 0.05, 0, 0.04, 0, face, { l: M, rough: 0.55, jit: 0 });
      S.box(0.36, 0.12, 0.05, 0, -0.38, 0, face, { l: M, rough: 0.55, jit: 0 });
      for (const sg of [-1, 1]) S.box(0.04, 0.78, 0.06, sg * 0.23, 0.04, 0.01, gold, { l: M, rough: 0.4, jit: 0 });
      S.box(0.48, 0.04, 0.06, 0, 0.42, 0.01, gold, { l: M, rough: 0.4, jit: 0 });
      S.box(0.07, 0.8, 0.06, 0, 0.0, 0.02, gold, { l: M, rough: 0.4, jit: 0 });
      S.box(0.46, 0.06, 0.06, 0, 0.12, 0.02, gold, { l: M, rough: 0.4, jit: 0 });
      S.sph(0.08, 0, 0.12, 0.05, C.ironL, { l: M, w: 6, h: 4, smooth: false });
    },
  },
  // A pale staff crowned with a floating ice crystal in silver prongs.
  frostStaff: {
    cap: 8, rad: 0.2,
    build(S, E) {
      const C = E.COL, silver = E.mulC(C.steel, 1.2), M = E.L_METAL;
      S.seg([0, -0.55, 0], [0, 0.95, 0], 0.028, 0.024, E.mulC(C.woodL, 0.9), { l: E.L_WOOD, n: 5 });
      for (const y of [-0.1, 0.4, 0.9]) S.cyl(0.036, 0.04, 0, y, 0, silver, { n: 6, l: M });
      for (let a = 0; a < 4; a++) S.seg([0, 0.92, 0], [Math.cos(a * 1.57) * 0.1, 1.1, Math.sin(a * 1.57) * 0.1], 0.016, 0.008, silver, { l: M, n: 4 });
      S.add(E.gOct(), { s: [0.08, 0.2, 0.08], p: [0, 1.14, 0], c: C.ice, rough: 0.15, emis: 0.35, jit: 0 });
    },
  },
  // A silver circlet with an ice-blue gem and short spikes.
  circlet: {
    cap: 8, rad: 0.2,
    build(S, E) {
      const C = E.COL, silver = E.mulC(C.steel, 1.25), M = E.L_METAL;
      S.cyl(0.17, 0.05, 0, 0.27, 0, silver, { n: 8, l: M, rough: 0.3 });
      for (let a = 0; a < 5; a++) {
        const t = -0.9 + a * 0.45;
        S.cone(0.022, 0.1, Math.sin(t) * 0.16, 0.33, Math.cos(t) * 0.16, silver, { n: 4, l: M, rough: 0.3 });
      }
      S.ico(0.035, 0, 0.28, 0.17, C.crystal, { d: 0, emis: 0.5, jit: 0 });
    },
  },
  // A banner on the back: a pole, a crossbar, an icy blue cloth with a white chevron, a crystal finial.
  bannerBack: {
    cap: 8, rad: 0.4,
    build(S, E) {
      const C = E.COL, blue = E.C(0x2e5f96), white = E.mulC(C.snow, 0.95), silver = E.mulC(C.steel, 1.2), M = E.L_METAL, L = E.L_CLOTH;
      S.seg([0.1, 0.0, -0.17], [0.1, 1.45, -0.2], 0.022, 0.018, C.woodD, { l: E.L_WOOD, n: 4 });
      S.seg([-0.12, 1.32, -0.2], [0.32, 1.32, -0.2], 0.014, 0.014, silver, { l: M, n: 4 });
      S.box(0.4, 0.56, 0.02, 0.1, 1.03, -0.21, blue, { l: L, jit: 0, dbl: true });
      S.box(0.4, 0.06, 0.025, 0.1, 1.24, -0.21, white, { l: L, jit: 0 });
      for (const sg of [-1, 1]) S.box(0.24, 0.06, 0.025, 0.1 + sg * 0.09, 0.92, -0.21, white, { l: L, jit: 0, r: [0, 0, sg * 0.6] });
      S.add(E.gOct(), { s: [0.05, 0.1, 0.05], p: [0.1, 1.54, -0.2], c: C.ice, rough: 0.15, emis: 0.4, jit: 0 });
    },
  },
  // The hood, in dark poison green with a moss trim.
  hoodGreen: {
    cap: 8, rad: 0.2,
    build(S, E) {
      const cloth = E.C(0x26381f), trim = E.C(0x6f8f2a), L = E.L_CLOTH;
      S.add(E.gDome(8, 4), { s: [0.2, 0.17, 0.21], p: [0, 0.19, -0.03], c: cloth, l: L });
      S.box(0.34, 0.24, 0.1, 0, 0.1, -0.15, cloth, { l: L });
      S.box(0.3, 0.05, 0.05, 0, 0.2, 0.15, trim, { l: L });
      for (const s of [-1, 1]) S.box(0.06, 0.26, 0.2, s * 0.18, 0.1, -0.04, E.mulC(cloth, 0.8), { l: L });
      S.cone(0.07, 0.16, 0, 0.3, -0.16, cloth, { n: 5, l: L, r: [-0.9, 0, 0] });
    },
  },
  // A short curved fang of a blade, its edge glowing poison-green.
  fang: {
    cap: 8, rad: 0.12,
    build(S, E) {
      const C = E.COL, steel = E.mulC(C.steel, 0.8), glow: Col = [0.45, 1, 0.25], M = E.L_METAL;
      S.box(0.04, 0.14, 0.04, 0, 0, 0, C.leather, {});
      S.box(0.14, 0.03, 0.05, 0, 0.08, 0, C.brass, { l: M });
      let p: [number, number] = [0.09, 0];
      for (const [y, z] of [[0.22, 0.02], [0.34, 0.06], [0.44, 0.13], [0.5, 0.22]] as const) {
        const dy = y - p[0], dz = z - p[1], l = Math.hypot(dy, dz), a = Math.atan2(dz, dy);
        S.box(0.018, l + 0.02, 0.06, 0, (y + p[0]) / 2, (z + p[1]) / 2, steel, { l: M, rough: 0.35, r: [a, 0, 0] });
        S.box(0.022, l, 0.012, 0, (y + p[0]) / 2, (z + p[1]) / 2 - 0.03, glow, { emis: 0.8, jit: 0, r: [a, 0, 0] });
        p = [y, z];
      }
    },
  },
  // A belt of three glowing green vials.
  vials: {
    cap: 8, rad: 0.2,
    build(S, E) {
      const C = E.COL, glow: Col = [0.4, 1, 0.2];
      S.box(0.36, 0.05, 0.27, 0, 0.03, 0, C.leather, {});
      for (const x of [-0.1, 0, 0.1]) {
        S.seg([x, 0.02, 0.15], [x, 0.14, 0.15], 0.025, 0.022, glow, { n: 5, emis: 0.7, jit: 0 });
        S.box(0.03, 0.03, 0.03, x, 0.16, 0.15, C.woodD, {});
      }
    },
  },
  // The Boneherd's staff: a knobbly bone shaft, a ribcage cradle, a skull with green-lit eyes on top.
  boneStaff: {
    cap: 8, rad: 0.2,
    build(S, E) {
      const C = E.COL, bone = E.mulC(C.bone, 1.05), dark = E.mulC(C.bone, 0.6), glow: Col = [0.5, 1, 0.4];
      S.seg([0, -0.55, 0], [0, 0.9, 0], 0.03, 0.026, dark, { n: 5 });
      for (const y of [-0.2, 0.25, 0.65]) S.sph(0.045, 0, y, 0, bone, { w: 6, h: 4, smooth: false });
      for (let a = 0; a < 5; a++) {
        const t = (a / 5) * Math.PI * 2;
        S.seg([0, 0.86, 0], [Math.cos(t) * 0.11, 1.0, Math.sin(t) * 0.11], 0.014, 0.008, bone, { n: 4 });
      }
      S.sph(0.11, 0, 1.08, 0, bone, { w: 8, h: 6, sc: [1, 1.05, 1.15] });
      S.box(0.12, 0.05, 0.1, 0, 1.0, 0.04, dark, {});
      for (const x of [-0.04, 0.04]) S.sph(0.025, x, 1.09, 0.1, glow, { emis: 0.9, jit: 0, w: 5, h: 4 });
    },
  },
  // A bleached skull worn as a mask over the head, with a jaw of bone.
  skullMask: {
    cap: 8, rad: 0.2,
    build(S, E) {
      const C = E.COL, bone = E.mulC(C.bone, 1.1), glow: Col = [0.5, 1, 0.45];
      S.add(E.gDome(8, 4), { s: [0.19, 0.2, 0.21], p: [0, 0.17, 0.02], c: bone });
      S.box(0.22, 0.08, 0.1, 0, 0.06, 0.12, E.mulC(C.bone, 0.85), {});
      for (const x of [-0.065, 0.065]) S.sph(0.035, x, 0.17, 0.19, glow, { emis: 0.9, jit: 0, w: 5, h: 4 });
      for (const sg of [-1, 1]) S.cone(0.035, 0.18, sg * 0.15, 0.32, -0.02, E.mulC(C.bone, 0.95), { n: 4, r: [0, 0, -sg * 0.6] });
    },
  },
  // The Puppeteer's control: a wooden cross on a short handle, strings hanging from its ends, a violet gem.
  puppetCross: {
    cap: 8, rad: 0.2,
    build(S, E) {
      const C = E.COL, wood = E.mulC(C.woodL, 0.9), string: Col = [0.95, 0.85, 1.0], gem: Col = [0.9, 0.3, 1.0];
      S.seg([0, -0.2, 0], [0, 0.62, 0], 0.025, 0.022, wood, { l: E.L_WOOD, n: 4 });
      S.box(0.5, 0.04, 0.04, 0, 0.6, 0, wood, { l: E.L_WOOD });
      S.box(0.04, 0.04, 0.36, 0, 0.6, 0, wood, { l: E.L_WOOD });
      for (const [x, z] of [[-0.24, 0], [0.24, 0], [0, -0.17], [0, 0.17]] as const) S.seg([x, 0.58, z], [x * 1.1, 0.2, z * 1.1], 0.005, 0.005, string, { n: 3, emis: 0.4, jit: 0 });
      S.add(E.gOct(), { s: [0.05, 0.08, 0.05], p: [0, 0.7, 0], c: gem, rough: 0.2, emis: 0.6, jit: 0 });
    },
  },
  // A deep violet hood with a magenta trim, a pointed tip.
  hoodViolet: {
    cap: 8, rad: 0.2,
    build(S, E) {
      const cloth = E.C(0x3a1f48), trim = E.C(0xb04ad0), L = E.L_CLOTH;
      S.add(E.gDome(8, 4), { s: [0.2, 0.18, 0.21], p: [0, 0.19, -0.03], c: cloth, l: L });
      S.box(0.34, 0.24, 0.1, 0, 0.1, -0.15, cloth, { l: L });
      S.box(0.3, 0.05, 0.05, 0, 0.2, 0.15, trim, { l: L, emis: 0.3 });
      for (const s of [-1, 1]) S.box(0.06, 0.26, 0.2, s * 0.18, 0.1, -0.04, E.mulC(cloth, 0.8), { l: L });
      S.cone(0.08, 0.24, 0, 0.36, -0.14, cloth, { n: 5, l: L, r: [-0.7, 0, 0] });
    },
  },
  // The Hex Ward: a carved post on a stone foot, a violet eye-gem in a ring of crossed sticks at its head.
  hexTotem: {
    cap: 24, rad: 0.5,
    build(S, E) {
      const C = E.COL, wood = E.mulC(C.woodD, 1.1), stone = E.mulC(C.stone, 0.9), gem: Col = [1.0, 0.35, 1.0], cord: Col = [0.7, 0.3, 0.8];
      S.cyl(0.22, 0.1, 0, 0.05, 0, stone, { n: 6 });
      S.seg([0, 0.05, 0], [0, 1.0, 0], 0.07, 0.05, wood, { l: E.L_WOOD, n: 6 });
      for (const y of [0.35, 0.6]) S.cyl(0.08, 0.04, 0, y, 0, cord, { n: 6, l: E.L_CLOTH });
      for (let a = 0; a < 3; a++) S.box(0.5, 0.025, 0.025, 0, 1.0, 0, wood, { l: E.L_WOOD, r: [0, (a * Math.PI) / 3, 0.35] });
      S.add(E.gOct(), { s: [0.1, 0.15, 0.1], p: [0, 1.12, 0], c: gem, rough: 0.15, emis: 0.8, jit: 0 });
    },
  },
  // ------------------------------------------------ lane creeps' skins (shared/data/flair.ts): many at once
  // The Bastion's men-at-arms: an arming sword, a gold-rimmed kite shield, a sallet with a gold band, a blue tabard.
  armingSword: {
    cap: 200, rad: 0.05,
    build(S, E) {
      const C = E.COL, steel = E.mulC(C.steel, 1.2), M = E.L_METAL;
      S.box(0.04, 0.12, 0.04, 0, 0, 0, C.leather, {});
      S.box(0.2, 0.035, 0.05, 0, 0.07, 0, E.mulC(C.gold, 0.8), { l: M, rough: 0.4 });
      S.box(0.055, 0.5, 0.02, 0, 0.34, 0, steel, { l: M, rough: 0.3 });
      S.cone(0.03, 0.08, 0, 0.63, 0, steel, { n: 4, l: M });
    },
  },
  kiteGold: {
    cap: 200, rad: 0.2,
    build(S, E) {
      const C = E.COL, face = E.C(0x2c4f86), gold = E.mulC(C.gold, 0.85), M = E.L_METAL;
      S.box(0.32, 0.3, 0.04, 0, 0.08, 0, face, { l: E.L_WOOD, jit: 0 });
      S.box(0.22, 0.14, 0.04, 0, -0.13, 0, face, { l: E.L_WOOD, jit: 0 });
      S.box(0.1, 0.1, 0.04, 0, -0.24, 0, face, { l: E.L_WOOD, jit: 0 });
      for (const sg of [-1, 1]) S.box(0.03, 0.42, 0.05, sg * 0.16, 0.02, 0.005, gold, { l: M, rough: 0.4, jit: 0 });
      S.box(0.34, 0.03, 0.05, 0, 0.23, 0.005, gold, { l: M, rough: 0.4, jit: 0 });
      S.box(0.04, 0.4, 0.05, 0, 0.0, 0.01, gold, { l: M, rough: 0.4, jit: 0 });
    },
  },
  sallet: {
    cap: 200, rad: 0.16,
    build(S, E) {
      const C = E.COL, steel = E.mulC(C.steel, 1.05), M = E.L_METAL;
      S.add(E.gDome(8, 3), { s: [0.19, 0.18, 0.2], p: [0, 0.16, 0], c: steel, l: M, rough: 0.4 });
      S.box(0.36, 0.03, 0.4, 0, 0.17, -0.02, steel, { l: M, rough: 0.4 });
      S.cyl(0.195, 0.035, 0, 0.22, 0, E.mulC(C.gold, 0.85), { n: 8, l: M, rough: 0.35 });
    },
  },
  tabardBlue: {
    cap: 200, rad: 0.2,
    build(S, E) {
      const cloth = E.C(0x2c4f86), gold = E.mulC(E.COL.gold, 0.8), L = E.L_CLOTH;
      S.box(0.3, 0.44, 0.27, 0, 0.21, 0, cloth, { l: L });
      S.box(0.06, 0.3, 0.28, 0, 0.25, 0.0, gold, { l: L, jit: 0 });
    },
  },
  // The Skirmisher's raiders: a hatchet, a fur hood.
  hatchet: {
    cap: 200, rad: 0.06,
    build(S, E) {
      const C = E.COL, iron = E.mulC(C.iron, 1.1), M = E.L_METAL;
      S.seg([0, -0.05, 0], [0, 0.52, 0], 0.022, 0.02, C.woodD, { l: E.L_WOOD, n: 4 });
      S.box(0.04, 0.14, 0.17, 0, 0.44, 0.08, iron, { l: M, rough: 0.5 });
      S.box(0.045, 0.2, 0.04, 0, 0.44, 0.17, E.mulC(C.steel, 1.1), { l: M, rough: 0.35 });
    },
  },
  furHood: {
    cap: 200, rad: 0.2,
    build(S, E) {
      const fur = E.C(0x6a4a2c), furL = E.C(0x9a7650), L = E.L_CLOTH;
      S.add(E.gDome(8, 4), { s: [0.2, 0.17, 0.21], p: [0, 0.19, -0.03], c: fur, l: L });
      S.box(0.36, 0.2, 0.12, 0, 0.08, -0.14, fur, { l: L });
      S.box(0.32, 0.06, 0.06, 0, 0.21, 0.15, furL, { l: L });
      for (const sg of [-1, 1]) S.cone(0.05, 0.1, sg * 0.11, 0.33, -0.02, furL, { n: 4, l: L });
    },
  },
  // The Boneherd's skeletons: a notched, rusted blade.
  rustBlade: {
    cap: 200, rad: 0.05,
    build(S, E) {
      const C = E.COL, rust = E.mixC(C.iron, E.C(0x7a4020), 0.55), M = E.L_METAL;
      S.box(0.035, 0.12, 0.035, 0, 0, 0, C.woodD, {});
      S.box(0.15, 0.03, 0.04, 0, 0.07, 0, rust, { l: M, rough: 0.7 });
      S.box(0.06, 0.46, 0.02, 0, 0.32, 0, rust, { l: M, rough: 0.7 });
      for (const y of [0.2, 0.38]) S.box(0.025, 0.04, 0.025, 0.03, y, 0, C.black, { jit: 0 });
    },
  },
  // The Puppeteer's soldiers: a violet cowl.
  cowlViolet: {
    cap: 200, rad: 0.2,
    build(S, E) {
      const cloth = E.C(0x3a1f48), trim = E.C(0xb04ad0), L = E.L_CLOTH;
      S.add(E.gDome(8, 4), { s: [0.2, 0.18, 0.21], p: [0, 0.19, -0.03], c: cloth, l: L });
      S.box(0.34, 0.22, 0.1, 0, 0.1, -0.15, cloth, { l: L });
      S.box(0.3, 0.04, 0.05, 0, 0.21, 0.15, trim, { l: L, emis: 0.25 });
      for (const sg of [-1, 1]) S.box(0.06, 0.24, 0.2, sg * 0.18, 0.1, -0.04, E.mulC(cloth, 0.8), { l: L });
    },
  },
  // ------------------------------------------------------------------- flair: a share of them
  // A crest of red plumes on the helm.
  plume: {
    cap: 80, rad: 0.2,
    build(S, E) {
      const red = E.C(0xc0302a), redL = E.C(0xe05a40), L = E.L_CLOTH;
      S.box(0.04, 0.06, 0.06, 0, 0.33, 0, E.mulC(E.COL.gold, 0.8), { l: E.L_METAL });
      for (let i = 0; i < 5; i++) {
        const z = -0.14 + i * 0.07;
        S.box(0.05, 0.16 - Math.abs(i - 2) * 0.03, 0.08, 0, 0.42 - Math.abs(i - 2) * 0.02, z, i % 2 ? redL : red, { l: L });
      }
    },
  },
  // A dark iron helm with two great curving horns.
  hornedHelm: {
    cap: 80, rad: 0.3,
    build(S, E) {
      const C = E.COL, iron = E.mulC(C.iron, 0.9), horn = E.mulC(C.bone, 0.95), M = E.L_METAL;
      S.add(E.gDome(8, 3), { s: [0.19, 0.18, 0.2], p: [0, 0.16, 0], c: iron, l: M, rough: 0.5 });
      S.box(0.04, 0.13, 0.03, 0, 0.14, 0.19, C.ironL, { l: M });
      for (const sg of [-1, 1]) {
        S.seg([sg * 0.15, 0.24, 0], [sg * 0.27, 0.32, 0.02], 0.045, 0.035, horn, { n: 5 });
        S.seg([sg * 0.27, 0.32, 0.02], [sg * 0.31, 0.46, 0.06], 0.035, 0.02, horn, { n: 5 });
        S.cone(0.02, 0.08, sg * 0.31, 0.5, 0.07, E.mulC(horn, 0.7), { n: 4 });
      }
    },
  },
  // A wolf pelt over the shoulders, the head on one side.
  peltMantle: {
    cap: 80, rad: 0.3,
    build(S, E) {
      const fur = E.C(0x7a7064), furD = E.C(0x4e463e), L = E.L_CLOTH;
      S.box(0.48, 0.1, 0.32, 0, 0.45, -0.02, fur, { l: L });
      S.box(0.42, 0.34, 0.06, 0, 0.27, -0.16, furD, { l: L });
      for (const sg of [-1, 1]) S.box(0.1, 0.2, 0.28, sg * 0.24, 0.36, -0.02, fur, { l: L });
      S.sph(0.09, 0.2, 0.5, 0.1, fur, { w: 6, h: 4, sc: [1, 0.8, 1.3] });
      for (const x of [0.16, 0.24]) S.cone(0.025, 0.06, x, 0.58, 0.06, furD, { n: 4 });
    },
  },
  // Red war paint: stripes across the eyes and down the cheeks.
  warpaint: {
    cap: 80, rad: 0.2,
    build(S) {
      const red: Col = [0.85, 0.12, 0.08];
      S.box(0.3, 0.035, 0.03, 0, 0.19, 0.175, red, { jit: 0, emis: 0.15 });
      for (const sg of [-1, 1]) S.box(0.03, 0.12, 0.03, sg * 0.09, 0.12, 0.17, red, { jit: 0, emis: 0.15 });
    },
  },
  // A porcelain mask: a pale face with painted cheeks and dark eye slits.
  porcelainMask: {
    cap: 80, rad: 0.2,
    build(S, E) {
      const white: Col = [0.95, 0.92, 0.9], rose: Col = [0.95, 0.35, 0.6], C = E.COL;
      S.box(0.24, 0.26, 0.04, 0, 0.16, 0.19, white, { rough: 0.2, jit: 0 });
      for (const sg of [-1, 1]) {
        S.box(0.06, 0.02, 0.02, sg * 0.06, 0.19, 0.215, C.black, { jit: 0 });
        S.box(0.045, 0.045, 0.02, sg * 0.085, 0.11, 0.212, rose, { jit: 0 });
      }
      S.box(0.08, 0.015, 0.02, 0, 0.07, 0.212, C.black, { jit: 0 });
    },
  },
  // A small iron lantern on a hook at the hip, a violet flame inside.
  hexLantern: {
    cap: 80, rad: 0.15,
    build(S, E) {
      const C = E.COL, iron = E.mulC(C.iron, 0.9), M = E.L_METAL, flame: Col = [1, 0.4, 1];
      S.seg([0.2, 0.12, 0.08], [0.24, -0.04, 0.1], 0.01, 0.01, iron, { l: M, n: 3 });
      S.box(0.09, 0.12, 0.09, 0.24, -0.11, 0.1, flame, { emis: 0.9, jit: 0 });
      for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) S.box(0.015, 0.14, 0.015, 0.24 + x * 0.05, -0.11, 0.1 + z * 0.05, iron, { l: M, jit: 0 });
      S.cone(0.07, 0.06, 0.24, -0.02, 0.1, iron, { n: 4, l: M });
    },
  },
  // A jester's crown: three floppy violet and gold points, a bell at each tip.
  jesterCrown: {
    cap: 80, rad: 0.3,
    build(S, E) {
      const v = E.C(0x6a2a88), g = E.mulC(E.COL.gold, 0.9), L = E.L_CLOTH;
      S.cyl(0.19, 0.06, 0, 0.26, 0, v, { n: 8, l: L });
      for (const [i, sg] of [[0, -1], [1, 0], [2, 1]] as const) {
        const c = i === 1 ? g : v, tx = sg * 0.24, ty = i === 1 ? 0.56 : 0.44;
        S.seg([sg * 0.08, 0.3, 0], [tx, ty, -0.05], 0.06, 0.02, c, { n: 5, l: L });
        S.sph(0.035, tx, ty - 0.03, -0.05, g, { l: E.L_METAL, w: 5, h: 4, emis: 0.2 });
      }
    },
  },
  // Back banners: the Bastion's blue and gold, the Skirmisher's red war banner, the Boneherd's tattered black rag.
  bannerGold: { cap: 64, rad: 0.4, build: (S, E) => banner(S, E, E.C(0x2c4f86), E.mulC(E.COL.gold, 0.9), false) },
  bannerRed: { cap: 64, rad: 0.4, build: (S, E) => banner(S, E, E.C(0xc8321e), E.C(0xe8c060), false) },
  bannerTattered: { cap: 64, rad: 0.4, build: (S, E) => banner(S, E, E.C(0x4a4f46), E.C(0x8ad060), true) },
  // Gilded plate: bright gold over the chest and shoulders.
  plateGold: {
    cap: 80, rad: 0.2,
    build(S, E) {
      const g = E.mulC(E.COL.gold, 1.1), M = E.L_METAL;
      S.box(0.33, 0.3, 0.26, 0, 0.27, 0, g, { l: M, rough: 0.35 });
      for (const sg of [-1, 1]) S.sph(0.1, sg * 0.21, 0.44, 0, g, { l: M, w: 6, h: 4, smooth: false, rough: 0.35 });
    },
  },
};

/** A small banner on a pole on the back: cloth, a stripe, perhaps torn. */
function banner(S: Soup, E: LegacyEngine, cloth: Col, stripe: Col, torn: boolean): void {
  const L = E.L_CLOTH;
  S.seg([0.1, 0.0, -0.17], [0.1, 1.25, -0.2], 0.02, 0.016, E.COL.woodD, { l: E.L_WOOD, n: 4 });
  S.seg([-0.08, 1.15, -0.2], [0.28, 1.15, -0.2], 0.012, 0.012, E.COL.woodD, { l: E.L_WOOD, n: 4 });
  if (torn) {
    for (const [x, h] of [[-0.04, 0.42], [0.06, 0.3], [0.16, 0.46], [0.25, 0.24]] as const) S.box(0.09, h, 0.02, x, 1.14 - h / 2, -0.21, cloth, { l: L, dbl: true });
    S.box(0.3, 0.04, 0.025, 0.1, 1.05, -0.21, stripe, { l: L, jit: 0 });
  } else {
    S.box(0.34, 0.46, 0.02, 0.1, 0.9, -0.21, cloth, { l: L, jit: 0, dbl: true });
    S.box(0.06, 0.46, 0.025, 0.1, 0.9, -0.21, stripe, { l: L, jit: 0 });
    S.cone(0.05, 0.08, 0.1, 1.3, -0.2, stripe, { n: 4, l: E.L_METAL });
  }
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Add the gear to the legacy item kit, once. */
export function addGear(E: LegacyEngine): void {
  const I = E.KIT.item as Record<string, unknown>;
  for (const [key, r] of Object.entries(RECIPES)) {
    if (I[key]) continue;
    I[key] = new E.PartBatch((S: unknown) => r.build(S, E), r.cap, { rad: r.rad, shadow: false });
  }
}

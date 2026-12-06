// The MOBA battlefield, built from a MapSpec (shared/map/spec.ts).
//
// New code, written in the legacy style so it can use the legacy geometry
// builder (Soup), palette (COL), materials (MAT) and props (PROP) directly.
// It replaces buildBoard() from 31-terrain.js, which was tied to the 36-unit
// tower-defence slab. Ground colours, the cobbled road and the jittered
// vertex grid follow buildBoard() closely, so the look matches.
//
// Heights are cosmetic: the backend's world is flat, so the terrain stays
// gentle and the lanes are levelled. The river is a shallow carved bed with
// water in it; where a lane crosses it the road stays dry, as a ford.

function buildMobaBoard(spec, bioIndex) {
  const bio = biomeFor(bioIndex); applyBiomePalette(bio);
  const W = spec.w / 2, MCH = 8, MNCH = Math.round(spec.w / MCH), MCELL = .5;
  const sd = (spec.seed * 53) % 997 + 1, RL = bio.relief;
  const rng = makeRng(spec.seed * 9176 + 11); soupRng = makeRng(spec.seed * 131 + 5);

  // ---- each lane, resampled finely (PATH_STEP) with tangents
  const mkPath = (pts) => {
    const raw = []; for (let i = 0; i < pts.length; i += 2) raw.push([pts[i], pts[i + 1]]);
    const fine = raw.length > 1 ? resample(raw, PATH_STEP) : [];
    const n = fine.length, L = { n, px: new Float32Array(n), pz: new Float32Array(n), py: new Float32Array(n), tx: new Float32Array(n), tz: new Float32Array(n) };
    for (let i = 0; i < n; i++) { L.px[i] = fine[i][0]; L.pz[i] = fine[i][1]; }
    for (let i = 0; i < n; i++) { const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1), dx = L.px[b] - L.px[a], dz = L.pz[b] - L.pz[a], l = Math.hypot(dx, dz) || 1; L.tx[i] = dx / l; L.tz[i] = dz / l; }
    return L;
  };
  const lanes = spec.lanes.map(l => mkPath(l.pts));
  const river = spec.river ? mkPath(spec.river.pts) : null, RH = spec.river ? spec.river.half : 0;

  const cores = spec.structures.filter(s => s.kind === 'core');
  const camps = spec.camps || [];
  const hNoise = (x, z) => (fbm(x * .05 + sd, z * .05 + 3.1, sd, 3) - .5) * RL[0] * .7 + (fbm(x * .17 + 3, z * .17 + 7, sd + 5, 2) - .5) * RL[1] * .6;

  // ---- each side's home: its spawn (behind its core, where heroes appear, heal and command) and the
  // core itself stand on a raised plateau. The lanes run down off it on ramps (their heights are smoothed
  // along their length, and the ground beside a road follows the road). Heights are only for the eye.
  const HOME_R = 5.6, HOME_BANK = 1.6, HOME_UP = 1.5;
  const homes = (spec.spawns || []).map((s, t) => {
    const c = cores.find(k => k.team === t); if (!c) return null;
    const dx = c.x - s.x, dz = c.z - s.z, l = Math.hypot(dx, dz) || 1;
    return { x: s.x, z: s.z, cx: c.x, cz: c.z, dx: dx / l, dz: dz / l, team: t, top: hNoise(s.x, s.z) + HOME_UP };
  }).filter(Boolean);
  /** Distance from a home's spine (spawn to core), and the home, for the nearest one. */
  const homeDist = (x, z) => {
    let best = 99, hb = null;
    for (const h of homes) {
      const ax = h.cx - h.x, az = h.cz - h.z, L2 = ax * ax + az * az, t = clamp(((x - h.x) * ax + (z - h.z) * az) / (L2 || 1), 0, 1);
      const d = Math.hypot(x - h.x - ax * t, z - h.z - az * t); if (d < best) { best = d; hb = h; }
    }
    return [best, hb];
  };
  const hBase = (x, z) => {
    const h = hNoise(x, z), [d, home] = homeDist(x, z);
    return home ? lerp(h, home.top, smooth(HOME_R + HOME_BANK, HOME_R, d)) : h;
  };

  // Distance to the nearest lane (and which point of which lane) on a coarse grid, for colouring and levelling; the same for the river.
  const DS = .5, DN = Math.round(spec.w / DS) + 1;
  const field = (paths, r) => {
    const d = new Float32Array(DN * DN).fill(99), li = new Uint8Array(DN * DN), pi = new Uint16Array(DN * DN);
    paths.forEach((L, l) => {
      for (let i = 0; i < L.n; i += 2) {
        const i0 = Math.max(0, Math.floor((L.px[i] - r + W) / DS)), i1 = Math.min(DN - 1, Math.ceil((L.px[i] + r + W) / DS));
        const j0 = Math.max(0, Math.floor((L.pz[i] - r + W) / DS)), j1 = Math.min(DN - 1, Math.ceil((L.pz[i] + r + W) / DS));
        for (let j = j0; j <= j1; j++) for (let k = i0; k <= i1; k++) {
          const dd = Math.hypot(-W + k * DS - L.px[i], -W + j * DS - L.pz[i]), o = j * DN + k;
          if (dd < d[o]) { d[o] = dd; li[o] = l; pi[o] = i; }
        }
      }
    });
    return { d, li, pi };
  };
  const cell = (x, z) => clamp(Math.round((z + W) / DS), 0, DN - 1) * DN + clamp(Math.round((x + W) / DS), 0, DN - 1);
  const FL = field(lanes, 6), FR = river ? field([river], RH + 5) : null;
  const dRoadAt = (x, z) => FL.d[cell(x, z)];
  const dRiverAt = (x, z) => FR ? FR.d[cell(x, z)] : 99;
  // Patrols' routes (closed loops), worn into the ground.
  const routes = camps.filter(c => c.path).map(c => mkPath([...c.path, c.path[0], c.path[1]]));
  const FP = routes.length ? field(routes, 3) : null;
  const dRouteAt = (x, z) => FP ? FP.d[cell(x, z)] : 99;

  // Lane heights: the ground under each, smoothed along its length.
  for (const L of lanes) {
    for (let i = 0; i < L.n; i++) L.py[i] = hBase(L.px[i], L.pz[i]);
    for (let k = 0; k < 40; k++) for (let i = 1; i < L.n - 1; i++) L.py[i] = L.py[i] * .5 + (L.py[i - 1] + L.py[i + 1]) * .25;
  }
  const coreY = cores.map(c => hBase(c.x, c.z));
  const laneY = (x, z) => { const o = cell(x, z); return lanes[FL.li[o]].py[FL.pi[o]]; };
  const hDry = (x, z) => {
    let h = hBase(x, z);
    const dr = dRoadAt(x, z);
    if (dr < ROAD_HALF + 3.2 && lanes.length) h = lerp(h, laneY(x, z), smooth(ROAD_HALF + 3.2, ROAD_HALF + .4, dr));
    return h;
  };
  // The river's surface: the dry ground along it, smoothed, a little below the banks (and below any road it passes under).
  if (river) {
    for (let i = 0; i < river.n; i++) river.py[i] = hDry(river.px[i], river.pz[i]) - .22;
    for (let k = 0; k < 30; k++) for (let i = 1; i < river.n - 1; i++) river.py[i] = Math.min(river.py[i] * .5 + (river.py[i - 1] + river.py[i + 1]) * .25, hDry(river.px[i], river.pz[i]) - .2);
  }
  const RIVER_DEPTH = .32;

  let _cl = 0;
  const hAt = (x, z) => {
    let h = hDry(x, z);
    const dr = dRoadAt(x, z);
    const dw = dRiverAt(x, z);
    if (dw < RH + 1.4) {
      // The bed: deepest mid-stream, sloping up to the banks. Under a road it stays dry.
      const o = cell(x, z), wl = river.py[FR.pi[o]];
      const bed = wl - RIVER_DEPTH * smooth(RH + .3, RH * .3, dw);
      const k = smooth(RH + 1.4, RH - .2, dw) * smooth(ROAD_HALF + .2, ROAD_HALF + 1.4, dr);
      h = lerp(h, Math.min(h, bed), k);
    }
    if (dr < ROAD_HALF - .15) h -= .07;
    cores.forEach((c, k) => { const d = Math.hypot(x - c.x, z - c.z); if (d < 11) h = lerp(h, coreY[k], smooth(11, 6, d)); });
    // Rocky ground rising toward the map's edge frames the battlefield.
    const de = W - Math.max(Math.abs(x), Math.abs(z)) + (fbm(x * .2 + 1.7, z * .2, sd + 9, 2) - .5) * 2.6;
    let c = smooth(4.5, 1.0, de) * (2.6 + 2.2 * fbm(x * .21, z * .21, sd + 11, 2)) * Math.max(.6, RL[2]);
    if (c > .02) { const v = c / 1.2, f = Math.floor(v); c = (f + smooth(.45, .9, v - f)) * 1.2; }
    _cl = c; return h + c;
  };

  const chunks = [];
  for (let j = 0; j < MNCH; j++) for (let i = 0; i < MNCH; i++) chunks.push({ i, j, soup: new Soup(), water: new Soup(), cx: -W + (i + .5) * MCH, cz: -W + (j + .5) * MCH, extras: [], kind: 'chunk' });
  const chunkAt = (x, z) => chunks[clamp(Math.floor((z + W) / MCH), 0, MNCH - 1) * MNCH + clamp(Math.floor((x + W) / MCH), 0, MNCH - 1)];

  const NV = Math.round(spec.w / MCELL) + 1, CPC = Math.round(MCH / MCELL);
  const VX = new Float32Array(NV * NV), VZ = new Float32Array(NV * NV), VY = new Float32Array(NV * NV), VC = new Float32Array(NV * NV), HG = new Float32Array(NV * NV);
  for (let j = 0; j < NV; j++) for (let i = 0; i < NV; i++) {
    let x = -W + i * MCELL, z = -W + j * MCELL; const o = j * NV + i;
    HG[o] = hAt(x, z);
    if (i % CPC !== 0 && i > 0 && i < NV - 1) x += (h2(i, j, sd) - .5) * .26; if (j % CPC !== 0 && j > 0 && j < NV - 1) z += (h2(i, j, sd + 1) - .5) * .26;
    VX[o] = x; VZ[o] = z; VY[o] = hAt(x, z); VC[o] = _cl;
  }
  const heightAt = (x, z) => {
    const fx = clamp((x + W) / MCELL, 0, NV - 1.001), fz = clamp((z + W) / MCELL, 0, NV - 1.001), i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, o = j * NV + i;
    return (HG[o] * (1 - u) + HG[o + 1] * u) * (1 - v) + (HG[o + NV] * (1 - u) + HG[o + NV + 1] * u) * v;
  };
  const tcol = (x, z, ny, cl) => {
    const nn = fbm(x * .3 + sd, z * .3, 3, 2), n2 = h2(Math.floor(x * 2 + 99), Math.floor(z * 2 + 99), sd + 2);
    if (cl > .5 || ny < .8) {
      let c = mixC(COL.stoneD, COL.stone, nn * .9 + .1); if (ny > .93 && nn > .5) c = mixC(c, COL.grassD, .4);
      return [mulC(c, .82 + .32 * n2), L_ROCK, .96];
    }
    let c = mixC(COL.earth, COL.grass, smooth(.4, .62, nn));
    c = mixC(c, COL.earthD, smooth(2.4, .5, dRoadAt(x, z) - ROAD_HALF) * .55);
    // Trodden earth around each base.
    for (const k of cores) c = mixC(c, COL.earthD, smooth(9, 5, Math.hypot(x - k.x, z - k.z)) * .6);
    // The home plateau: flagstones round the spawn, with a ring of pale stone marking the healing pool.
    for (const h of homes) {
      const d = Math.hypot(x - h.x, z - h.z);
      if (d > HOME_R - .4) continue;
      // Big, calm flagstones (about 1.6 across), so the terrain's triangles don't break them up.
      const u = (x * .9 + z * .35) * .62, v = (z * .9 - x * .35) * .62, fu = u - Math.floor(u), fv = v - Math.floor(v);
      const grout = Math.min(fu, 1 - fu, fv, 1 - fv) < .05;
      let p = mixC(COL.stone, COL.stoneL, .25 + .35 * h2(Math.floor(u), Math.floor(v), sd + 31));
      if (grout) p = mulC(COL.stone, .78);
      if (Math.abs(d - (HOME_R - 1.1)) < .18) p = mixC(COL.stoneL, C(0xd8ecd8), .5);
      c = mixC(c, p, smooth(HOME_R - .4, HOME_R - 1, d));
      if (!grout && d < HOME_R - 1) return [mulC(c, .9 + .14 * n2), L_MASON, .9];
    }
    // Trampled clearings at the camps, and wet mud along the river.
    for (const k of camps) if (!k.path) c = mixC(c, COL.earthD, smooth(4.2, 2, Math.hypot(x - k.x, z - k.z)) * .7);
    c = mixC(c, COL.earthD, smooth(1.3, .4, dRouteAt(x, z)) * .5);
    const dw = dRiverAt(x, z);
    if (dw < RH + 1.6) c = mixC(c, COL.mud, smooth(RH + 1.6, RH - .2, dw) * .8);
    return [mulC(c, .84 + .3 * n2), L_DIRT, .97];
  };
  const vtx = o => [VX[o], VY[o], VZ[o]];
  for (let j = 0; j < NV - 1; j++) for (let i = 0; i < NV - 1; i++) {
    const S = chunks[Math.min(MNCH - 1, Math.floor(j / CPC)) * MNCH + Math.min(MNCH - 1, Math.floor(i / CPC))].soup;
    const oa = j * NV + i, a = vtx(oa), b = vtx(oa + 1), c = vtx(oa + NV + 1), d = vtx(oa + NV);
    const cl = Math.max(VC[oa], VC[oa + 1], VC[oa + NV], VC[oa + NV + 1]);
    const tris = ((i + j) & 1) ? [[a, d, c], [a, c, b]] : [[a, d, b], [b, d, c]];
    for (const t of tris) {
      _sa.set(t[1][0] - t[0][0], t[1][1] - t[0][1], t[1][2] - t[0][2]); _sb.set(t[2][0] - t[0][0], t[2][1] - t[0][1], t[2][2] - t[0][2]); _sn.crossVectors(_sa, _sb).normalize();
      const m = tcol((t[0][0] + t[1][0] + t[2][0]) / 3, (t[0][2] + t[1][2] + t[2][2]) / 3, _sn.y, cl);
      S.tri(t[0], t[1], t[2], m[0], m[1], m[2]);
    }
  }
  // The board's sides, so it reads as a slab when the camera nears an edge.
  const SC = bio.strata.map(h => C(h));
  const skirt = (a, b, ox, oz) => {
    const S = chunkAt((a[0] + b[0]) / 2 - ox, (a[2] + b[2]) / 2 - oz).soup;
    let y = Math.min(a[1], b[1]), k = 0;
    const top = [a, b];
    for (let lv = 0; lv < 6; lv++) {
      const y2 = y - .9 - .5 * h2(lv, k, sd + 47), col = mulC(SC[lv % SC.length], .7);
      const ta = lv ? [a[0], y, a[2]] : top[0], tb = lv ? [b[0], y, b[2]] : top[1];
      const qa = [a[0], y2, a[2]], qb = [b[0], y2, b[2]];
      if (ox + oz > 0) S.quad(ta, qa, qb, tb, col, L_ROCK, .97); else S.quad(ta, tb, qb, qa, col, L_ROCK, .97);
      y = y2;
    }
  };
  for (let k = 0; k < NV - 1; k++) {
    skirt(vtx(k), vtx(k + 1), 0, -1);
    skirt(vtx((NV - 1) * NV + k + 1), vtx((NV - 1) * NV + k), 0, 1);
    skirt(vtx((k + 1) * NV), vtx(k * NV), -1, 0);
    skirt(vtx(k * NV + NV - 1), vtx((k + 1) * NV + NV - 1), 1, 0);
  }

  // ---- the cobbled road along the lane (from buildBoard, minus the bridge)
  const OFF = [-1.62, -1.25, -.85, -.45, 0, .45, .85, 1.25, 1.62];
  const roadVert = (L, i, k) => {
    const off = OFF[k], s = i * PATH_STEP, wj = Math.abs(off) > 1.3 ? 1 + (fbm(s * .5, k, sd + 20, 2) - .5) * .28 : 1;
    const x = L.px[i] - L.tz[i] * off * wj, z = L.pz[i] + L.tx[i] * off * wj;
    let y = L.py[i] + .035 * (1 - (off / 1.25) * (off / 1.25));
    const nz = fbm(x * .45, z * .45, sd + 21, 2);
    let c = mulC(COL.road, .78 + .42 * nz), rough = .6;
    const rut = Math.abs(Math.abs(off) - .62) < .3 ? smooth(.38, .62, fbm(s * .22, off > 0 ? 3 : 9, sd + 23, 2)) : 0;
    c = mixC(c, COL.roadD, rut * .75); y -= rut * .025;
    const mud = Math.max(smooth(.57, .7, fbm(x * .3 + 7, z * .3, sd + 25, 2)), smooth(RH + 1.5, RH, dRiverAt(x, z)));
    c = mixC(c, COL.mud, mud * .85); rough = lerp(rough, .3, mud) - rut * .12;
    if (Math.abs(off) > 1.3) { c = mixC(c, COL.earth, .8); rough = .95; y = heightAt(x, z) + .012; }
    return [x, y, z, c, rough];
  };
  // Where lanes overlap (they all leave the same core), only the first one paves the road.
  const paved = (l, i) => { for (let m = 0; m < l; m++) { const M = lanes[m]; for (let j = 0; j < M.n; j += 2) if (Math.hypot(M.px[j] - lanes[l].px[i], M.pz[j] - lanes[l].pz[i]) < ROAD_HALF * .6) return true; } return false; };
  lanes.forEach((L, l) => {
    if (L.n < 2) return;
    const rows = []; for (let i = 0; i < L.n; i += 2) rows.push(i); if (rows[rows.length - 1] !== L.n - 1) rows.push(L.n - 1);
    const rv = rows.map(i => OFF.map((_, k) => roadVert(L, i, k)));
    const skip = rows.map(i => paved(l, i));
    for (let r = 0; r < rv.length - 1; r++) {
      if (skip[r] && skip[r + 1]) continue;
      for (let k = 0; k < OFF.length - 1; k++) {
        const a = rv[r][k], b = rv[r][k + 1], c = rv[r + 1][k + 1], d = rv[r + 1][k];
        const S = chunkAt((a[0] + c[0]) / 2, (a[2] + c[2]) / 2).soup;
        for (const v of [a, b, c, a, c, d]) S.v(v[0], v[1], v[2], 0, 1, 0, v[3][0], v[3][1], v[3][2], v[0] * .25, v[2] * .25, L_COBBLE, v[4]);
      }
    }
  });

  // ---- the river's water: a strip along it, flowing, clipped at the board's rocky rim
  if (river) {
    const waterV = (S, x, y, z, u, w) => S.v(x, y, z, 0, 1, 0, 1, 1, 1, u, w, 0, .22, 1.1, 0);
    const wh = RH + .45, lim = W - 2.5;
    for (let i = 0; i + 1 < river.n; i++) {
      const a = i, b = i + 1;
      if (Math.max(Math.abs(river.px[a]), Math.abs(river.pz[a]), Math.abs(river.px[b]), Math.abs(river.pz[b])) > lim) continue;
      const q = [[a, -1], [a, 1], [b, 1], [b, -1]].map(([j, sg]) => [river.px[j] - river.tz[j] * sg * wh, river.py[j], river.pz[j] + river.tx[j] * sg * wh, sg * wh, j * PATH_STEP]);
      const S = chunkAt((river.px[a] + river.px[b]) / 2, (river.pz[a] + river.pz[b]) / 2).water;
      for (const k of [0, 1, 2, 0, 2, 3]) waterV(S, q[k][0], q[k][1], q[k][2], q[k][3], q[k][4]);
    }
  }

  // The middle lane stands in for the old single path, for code that reads B.px etc.
  const mid = lanes[Math.floor(lanes.length / 2)] || { n: 0, px: [], pz: [], py: [], tx: [], tz: [] };
  const B = {
    seed: spec.seed, index: bioIndex, bio, spec, n: mid.n, px: mid.px, pz: mid.pz, py: mid.py, tx: mid.tx, tz: mid.tz, lanes, river, dRiverAt, heightAt, hAt, chunks, structs: [], fires: [], glows: [], env: [], pads: [], ponds: [],
    chunkAt, rng, sd, mirrored: false, dRoadAt, dStrAt: () => 99, SP: [],
    put(T, x, z, o = {}) { const y = o.y === undefined ? heightAt(x, z) + (o.dy || 0) : o.y; chunkAt(x, z).soup.merge(T, { p: [x, y, z], ry: o.ry || 0, r: o.r, s: o.s, tint: o.tint, ao: o.ao === undefined ? [0, .55, .6] : o.ao }); },
  };

  // ---- trees where the map has blockers, in this land's kinds
  const kinds = []; for (const [kind, cnt, h0, h1] of bio.trees) for (let k = 0; k < Math.max(1, cnt); k++) kinds.push([kind, h0, h1]);
  for (const t of spec.blockers) {
    const [kind, h0, h1] = kinds[Math.floor(rng() * kinds.length)];
    const T = new Soup(); PROP[kind](T, rng, lerp(h0, h1, rng()) * clamp(t.r / .9, .8, 1.35));
    B.put(T, t.x, t.z, { ry: rng() * TAU });
    if (rng() < .45) { const a = rng() * TAU, d = t.r + rng.range(.2, .6); const T2 = new Soup(); T2.rock(rng.range(.18, .4), 0, 0, 0, mulC(mixC(COL.stoneD, COL.stone, rng()), .9), {}); B.put(T2, t.x + Math.cos(a) * d, t.z + Math.sin(a) * d, {}); }
  }

  // ---- a scatter of small props in open ground, clear of the lane, trees and structures
  const free = (x, z, r) => {
    if (Math.abs(x) > W - 2 - r || Math.abs(z) > W - 2 - r) return false;
    if (dRoadAt(x, z) < ROAD_HALF + 1 + r || dRiverAt(x, z) < RH + .8 + r) return false;
    for (const c of camps) if (!c.path && (c.x - x) ** 2 + (c.z - z) ** 2 < (3 + r) ** 2) return false;
    if (dRouteAt(x, z) < 1.2 + r) return false;
    for (const t of spec.blockers) if ((t.x - x) ** 2 + (t.z - z) ** 2 < (t.r + r + .4) ** 2) return false;
    for (const s of spec.structures) if ((s.x - x) ** 2 + (s.z - z) ** 2 < (5 + r) ** 2) return false;
    if (homeDist(x, z)[0] < HOME_R + HOME_BANK + 1 + r) return false;
    return true;
  };
  const scatter = (count, r, build) => {
    for (let k = 0, tries = 0; k < count && tries < count * 40; tries++) {
      const x = rng.range(-W + 2, W - 2), z = rng.range(-W + 2, W - 2);
      if (!free(x, z, r)) continue;
      const T = new Soup(); build(T); B.put(T, x, z, { ry: rng() * TAU }); k++;
    }
  };
  scatter(46, .3, T => PROP.tuft(T, rng));
  scatter(10, .6, T => PROP.stump(T, rng));
  scatter(6, .7, T => PROP.bones(T, rng, rng.int(3, 6)));
  scatter(5, .8, T => PROP.cairn(T, rng));
  scatter(3, 1.2, T => PROP.statue(T, rng));
  scatter(30, .3, T => T.rock(rng.range(.15, .45), 0, 0, 0, mulC(mixC(COL.stoneD, COL.stone, rng()), .9), {}));

  for (const h of homes) decorateHome(B, h, rng, HOME_R);

  finalizeMobaBoard(B);
  return B;
}

/**
 * Dress a side's home plateau. Everything stands on the back half (away from
 * the core and the lanes) or right at the edge, so the middle and the way
 * down stay clear: a low broken wall along the crest, banners in the side's
 * colours, two braziers (their fire is drawn live: B.fires), a supply stack,
 * a statue looking out from behind the wall, a dais where heroes appear, and
 * rune stones glowing round the healing pool. Rocks and cairns dot the bank.
 */
function decorateHome(B, h, rng, R) {
  const cloth = h.team === 0 ? COL.clothR : COL.clothB, face = Math.atan2(h.dx, h.dz);
  // Polar placement round the spawn: `a` 0 points at the core, PI straight back.
  const at = (a, r) => { const ang = face + a; return [h.x + Math.sin(ang) * r, h.z + Math.cos(ang) * r, ang]; };
  const mc = () => mixC(COL.stoneD, COL.stoneL, rng() * .8 + .1);
  const put = (build, a, r, o = {}) => { const [x, z, ang] = at(a, r); const T = new Soup(); build(T); B.put(T, x, z, Object.assign({ ry: ang + (o.turn || 0) }, o)); };

  // The dais at the spawn, low and round, with a ring of runes let into it.
  put(T => {
    T.cyl(1.45, .14, 0, .07, 0, mc(), { n: 12, l: L_MASON });
    T.cyl(1.15, .05, 0, .16, 0, COL.stoneL, { n: 12, l: L_MASON });
    for (let k = 0; k < 8; k++) { const a = k / 8 * TAU; T.box(.16, .03, .32, Math.cos(a) * .82, .2, Math.sin(a) * .82, C(0x7fe8c0), { emis: .9, jit: 0, r: [0, -a, 0] }); }
  }, 0, 0);
  // Rune stones round the healing pool's edge: short, so they don't get in anyone's way.
  for (let k = 0; k < 8; k++) {
    const a = (k + .5) / 8 * TAU; if (Math.cos(a) > .7) continue; // leave the way to the core open
    put(T => { T.box(.22, .5, .16, 0, .25, 0, mc(), { l: L_MASON }); T.box(.12, .14, .02, 0, .32, .09, C(0x8ff0d0), { emis: 1, jit: 0 }); }, a, R - 1.1, { turn: Math.PI });
  }
  // A low broken wall along the back of the crest.
  for (let k = 0; k < 15; k++) {
    const a = Math.PI * .45 + k / 14 * Math.PI * 1.1; if (rng() < .18) continue;
    put(T => {
      const hgt = .45 + rng() * .35;
      T.box(1.15, hgt, .42, 0, hgt / 2, 0, mc(), { l: L_MASON });
      if (rng() < .6) T.box(.55, .22, .36, rng.range(-.25, .25), hgt + .11, 0, mc(), { l: L_MASON });
    }, a, R + .3, { turn: HPI });
  }
  // Banners in the side's colours, on the back arc.
  for (const a of [Math.PI * .78, Math.PI, Math.PI * 1.22]) put(T => PROP.banner(T, rng, cloth, 2.9), a, R - .5, { turn: Math.PI });
  // Two braziers, flanking the back of the dais: a stone stand, an iron bowl, coals (and live fire).
  for (const s of [-1, 1]) {
    const a = Math.PI * (1 - s * .38), [x, z] = at(a, R - 1.9);
    put(T => {
      T.cyl(.26, .7, 0, .35, 0, mc(), { n: 8, l: L_MASON, rt: .8 });
      T.cyl(.42, .2, 0, .8, 0, COL.iron, { n: 10, l: L_METAL, rt: 1.35, rough: .6 });
      T.cyl(.34, .06, 0, .9, 0, COL.ember, { n: 10, emis: .9, jit: 0 });
    }, a, R - 1.9);
    B.fires.push({ x, y: B.heightAt(x, z) + 1.0, z, size: .55 });
  }
  // Supplies: crates and barrels stacked beside the wall, and a cart.
  for (const s of [-1, 1]) {
    const a = Math.PI * (1 + s * .6);
    put(T => { PROP.crate(T, 0, 0, 0, .62, rng); PROP.crate(T, .1, .62, .05, .48, rng, .4); PROP.crate(T, .66, 0, .1, .5, rng, .2); }, a, R - .6);
    put(T => { PROP.barrel(T, 0, 0, 0, 1.15, rng); PROP.barrel(T, .48, 0, .2, 1.1, rng); }, a + s * .24, R - .9);
  }
  put(T => PROP.cart(T, rng), Math.PI * .62, R + .2, { turn: HPI });
  // A statue keeping watch from behind the wall, and rocks and cairns down the bank.
  put(T => PROP.statue(T, rng), Math.PI, R + 1.6);
  for (let k = 0; k < 10; k++) {
    const a = rng() * TAU; if (Math.cos(a) > .35) continue;
    put(T => (rng() < .3 ? PROP.cairn(T, rng) : T.rock(rng.range(.25, .6), 0, 0, 0, mc(), {})), a, R + rng.range(1, 2.6));
  }
}

/** Chunk meshes, a single shadow-caster mesh, and the lookups other code expects. */
function finalizeMobaBoard(B) {
  B.pieces = []; B.group = new THREE.Group();
  B.topAt = (x, z) => B.heightAt(x, z);
  let total = 0; for (const ch of B.chunks) total += ch.soup.P.length;
  const P = new Float32Array(total); let o = 0;
  for (const ch of B.chunks) { const sp = ch.soup.P; for (let i = 0; i < sp.length; i++) P[o++] = sp[i]; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.computeBoundingSphere();
  B.caster = new THREE.Mesh(g, MAT.caster); B.caster.castShadow = true; B.caster.frustumCulled = false; B.group.add(B.caster);
  for (const ch of B.chunks) {
    const S = ch.soup, Q = S.P; for (let i = 0; i < Q.length; i += 3) { Q[i] -= ch.cx; Q[i + 2] -= ch.cz; }
    const mesh = new THREE.Mesh(S.build(), MAT.world); mesh.castShadow = false; mesh.receiveShadow = true; mesh.position.set(ch.cx, 0, ch.cz);
    if (ch.water && ch.water.P.length) {
      const Wp = ch.water.P; for (let i = 0; i < Wp.length; i += 3) { Wp[i] -= ch.cx; Wp[i + 2] -= ch.cz; }
      const wm = new THREE.Mesh(ch.water.build(), MAT.water); wm.receiveShadow = true; mesh.add(wm);
    }
    B.group.add(mesh); B.pieces.push({ mesh, cx: ch.cx, cy: 0, cz: ch.cz, kind: 'chunk' });
  }
  B.soupsDone = true;
  B.chunks.forEach(c => { c.soup = c.water = null; });
}

/**
 * A team's core: the beacon tower from buildKeep(), standing alone, as its
 * own mesh so it can fall. Origin at its foot; `beaconY` is where the fire sits.
 */
function buildMobaCore(B, x, z, team) {
  const rng = makeRng(B.seed * 31 + team * 7 + 3);
  const S = new Soup(), st = COL.stone, sdk = COL.stoneD, sl = COL.stoneL;
  const mc = () => mixC(sdk, sl, rng() * .8 + .1);
  const mas = (w, h, d, x, y, z, c, o = {}) => S.box(w, h, d, x, y, z, c || mc(), Object.assign({ l: L_MASON }, o));
  const cloth = team === 0 ? COL.clothR : COL.clothB, bh = 7.3;
  S.cyl(2.5, .5, 0, .1, 0, sdk, { n: 8, l: L_MASON, rt: .9 });
  S.cyl(1.9, 1.3, 0, .65, 0, sdk, { n: 8, l: L_MASON, rt: .84 });
  S.cyl(1.52, bh, 0, bh / 2, 0, st, { n: 8, l: L_MASON, rt: .9, jit: .03 });
  for (let c = 0; c < 6; c++) S.cyl(1.54 - c * .027, .2, 0, 1.7 + c * 1.0, 0, mc(), { n: 8, l: L_MASON });
  S.cyl(1.42, .55, 0, bh - .15, 0, sl, { n: 8, l: L_MASON, rt: 1.26 });
  S.cyl(1.82, .22, 0, bh + .22, 0, st, { n: 8, l: L_MASON });
  for (let k = 0; k < 8; k++) { const a = (k + .5) / 8 * TAU; if (k === 1) continue; mas(.6, .5, .32, Math.cos(a) * 1.6, bh + .58, Math.sin(a) * 1.6, null, { r: [0, -a + HPI, 0] }); }
  for (let k = 0; k < 4; k++) { const a = k / 4 * TAU + .4; S.box(.12, .9, .12, Math.cos(a) * 1.45, bh * (.4 + (k & 1) * .22), Math.sin(a) * 1.45, COL.black, { jit: 0, r: [0, -a, 0] }); }
  for (let k = 0; k < 5; k++) { const a = k / 5 * TAU + .2; S.seg([Math.cos(a) * 1.4, bh - .55, Math.sin(a) * 1.4], [Math.cos(a) * 2.2, bh - .4, Math.sin(a) * 2.2], .07, .06, COL.woodD, { l: L_WOOD, n: 4 }); }
  S.cyl(.6, .55, 0, bh + .6, 0, sdk, { n: 8, l: L_MASON });
  S.cyl(.72, .4, 0, bh + 1.06, 0, COL.iron, { n: 8, l: L_METAL, rt: 1.4, rough: .7 });
  for (let k = 0; k < 4; k++) { const a = k / 4 * TAU + .5; S.seg([Math.cos(a) * .72, bh + .35, Math.sin(a) * .72], [Math.cos(a) * .96, bh + 1.22, Math.sin(a) * .96], .04, .04, COL.iron, { l: L_METAL, n: 4 }); }
  S.cyl(.9, .1, 0, bh + 1.24, 0, COL.ember, { n: 8, emis: .5, jit: 0 });
  for (let k = 0; k < 4; k++) { const a = k * 1.3; S.seg([Math.cos(a) * .7, bh + 1.28, Math.sin(a) * .7], [-Math.cos(a) * .6, bh + 1.48, -Math.sin(a) * .6], .1, .09, mulC(COL.bark, .7), { l: L_WOOD, n: 5, emis: .05 }); }
  // Banners on the side facing the middle of the map.
  for (const sx of [-1, 1]) clothPanel(S, { x0: sx * .9 - .4, x1: sx * .9 + .4, yTop: 5.6, len: 2.6, z: 1.52, col: cloth, col2: mulC(COL.gold, .6), rng, sway: .45 });
  for (let k = 0; k < 6; k++) { const a = rng() * TAU, d = rng.range(2.6, 3.4); S.rock(rng.range(.2, .45), Math.cos(a) * d, .05, Math.sin(a) * d, mc()); }
  const y = B.heightAt(x, z), mesh = new THREE.Mesh(S.build(), MAT.world);
  mesh.castShadow = mesh.receiveShadow = true; mesh.position.set(x, y, z);
  mesh.rotation.y = Math.atan2(-x, -z); // banners toward the centre
  return { mesh, x, y, z, beacon: { x, y: y + bh + 1.45, z } };
}

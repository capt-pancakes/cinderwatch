// The MOBA battlefield, built from a MapSpec (shared/map/spec.ts).
//
// New code, written in the legacy style so it can use the legacy geometry
// builder (Soup), palette (COL), materials (MAT) and props (PROP) directly.
// It replaces buildBoard() from 31-terrain.js, which was tied to the 36-unit
// tower-defence slab. Ground colours, the cobbled road and the jittered
// vertex grid follow buildBoard() closely, so the look matches.
//
// Heights are cosmetic: the backend's world is flat, so the terrain stays
// gentle and the lane is levelled.

function buildMobaBoard(spec, bioIndex) {
  const bio = biomeFor(bioIndex); applyBiomePalette(bio);
  const W = spec.w / 2, MCH = 8, MNCH = Math.round(spec.w / MCH), MCELL = .5;
  const sd = (spec.seed * 53) % 997 + 1, RL = bio.relief;
  const rng = makeRng(spec.seed * 9176 + 11); soupRng = makeRng(spec.seed * 131 + 5);

  // ---- the lane, resampled finely (PATH_STEP) with tangents
  const lanePts = []; const LP = spec.lanes.length ? spec.lanes[0].pts : [];
  for (let i = 0; i < LP.length; i += 2) lanePts.push([LP[i], LP[i + 1]]);
  const fine = lanePts.length > 1 ? resample(lanePts, PATH_STEP) : [];
  const n = fine.length, px = new Float32Array(n), pz = new Float32Array(n), py = new Float32Array(n), tx = new Float32Array(n), tz = new Float32Array(n);
  for (let i = 0; i < n; i++) { px[i] = fine[i][0]; pz[i] = fine[i][1]; }
  for (let i = 0; i < n; i++) { const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1), dx = px[b] - px[a], dz = pz[b] - pz[a], l = Math.hypot(dx, dz) || 1; tx[i] = dx / l; tz[i] = dz / l; }

  const cores = spec.structures.filter(s => s.kind === 'core');
  const hBase = (x, z) => (fbm(x * .05 + sd, z * .05 + 3.1, sd, 3) - .5) * RL[0] * .7 + (fbm(x * .17 + 3, z * .17 + 7, sd + 5, 2) - .5) * RL[1] * .6;

  // Distance to the lane on a coarse grid, for colouring and levelling.
  const DS = .5, DN = Math.round(spec.w / DS) + 1, dLane = new Float32Array(DN * DN).fill(99), iLane = new Uint16Array(DN * DN);
  for (let i = 0; i < n; i += 2) {
    const r = 6, i0 = Math.max(0, Math.floor((px[i] - r + W) / DS)), i1 = Math.min(DN - 1, Math.ceil((px[i] + r + W) / DS));
    const j0 = Math.max(0, Math.floor((pz[i] - r + W) / DS)), j1 = Math.min(DN - 1, Math.ceil((pz[i] + r + W) / DS));
    for (let j = j0; j <= j1; j++) for (let k = i0; k <= i1; k++) {
      const d = Math.hypot(-W + k * DS - px[i], -W + j * DS - pz[i]), o = j * DN + k;
      if (d < dLane[o]) { dLane[o] = d; iLane[o] = i; }
    }
  }
  const at = (arr, x, z) => arr[clamp(Math.round((z + W) / DS), 0, DN - 1) * DN + clamp(Math.round((x + W) / DS), 0, DN - 1)];
  const dRoadAt = (x, z) => at(dLane, x, z);

  // Lane heights: the ground under it, smoothed along its length.
  for (let i = 0; i < n; i++) py[i] = hBase(px[i], pz[i]);
  for (let k = 0; k < 40; k++) for (let i = 1; i < n - 1; i++) py[i] = py[i] * .5 + (py[i - 1] + py[i + 1]) * .25;
  const coreY = cores.map(c => hBase(c.x, c.z));

  let _cl = 0;
  const hAt = (x, z) => {
    let h = hBase(x, z);
    const dr = dRoadAt(x, z);
    if (dr < ROAD_HALF + 3.2 && n) h = lerp(h, py[at(iLane, x, z)], smooth(ROAD_HALF + 3.2, ROAD_HALF + .4, dr));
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
  const roadVert = (i, k) => {
    const off = OFF[k], s = i * PATH_STEP, wj = Math.abs(off) > 1.3 ? 1 + (fbm(s * .5, k, sd + 20, 2) - .5) * .28 : 1;
    const x = px[i] - tz[i] * off * wj, z = pz[i] + tx[i] * off * wj;
    let y = py[i] + .035 * (1 - (off / 1.25) * (off / 1.25));
    const nz = fbm(x * .45, z * .45, sd + 21, 2);
    let c = mulC(COL.road, .78 + .42 * nz), rough = .6;
    const rut = Math.abs(Math.abs(off) - .62) < .3 ? smooth(.38, .62, fbm(s * .22, off > 0 ? 3 : 9, sd + 23, 2)) : 0;
    c = mixC(c, COL.roadD, rut * .75); y -= rut * .025;
    const mud = smooth(.57, .7, fbm(x * .3 + 7, z * .3, sd + 25, 2));
    c = mixC(c, COL.mud, mud * .85); rough = lerp(rough, .3, mud) - rut * .12;
    if (Math.abs(off) > 1.3) { c = mixC(c, COL.earth, .8); rough = .95; y = heightAt(x, z) + .012; }
    return [x, y, z, c, rough];
  };
  if (n > 1) {
    const rows = []; for (let i = 0; i < n; i += 2) rows.push(i); if (rows[rows.length - 1] !== n - 1) rows.push(n - 1);
    const rv = rows.map(i => OFF.map((_, k) => roadVert(i, k)));
    for (let r = 0; r < rv.length - 1; r++) for (let k = 0; k < OFF.length - 1; k++) {
      const a = rv[r][k], b = rv[r][k + 1], c = rv[r + 1][k + 1], d = rv[r + 1][k];
      const S = chunkAt((a[0] + c[0]) / 2, (a[2] + c[2]) / 2).soup;
      for (const v of [a, b, c, a, c, d]) S.v(v[0], v[1], v[2], 0, 1, 0, v[3][0], v[3][1], v[3][2], v[0] * .25, v[2] * .25, L_COBBLE, v[4]);
    }
  }

  const B = {
    seed: spec.seed, index: bioIndex, bio, spec, n, px, pz, py, tx, tz, heightAt, hAt, chunks, structs: [], fires: [], glows: [], env: [], pads: [], ponds: [],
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
    if (dRoadAt(x, z) < ROAD_HALF + 1 + r) return false;
    for (const t of spec.blockers) if ((t.x - x) ** 2 + (t.z - z) ** 2 < (t.r + r + .4) ** 2) return false;
    for (const s of spec.structures) if ((s.x - x) ** 2 + (s.z - z) ** 2 < (5 + r) ** 2) return false;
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

  finalizeMobaBoard(B);
  return B;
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

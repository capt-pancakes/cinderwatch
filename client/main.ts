// Frontend entry point.
//
// Debug view: plain shapes drawn from backend snapshots, smoothed between
// ticks, with the real controls. The ported Cinderwatch renderer replaces the
// drawing later in M2; the input and bridge wiring stay.
//
//   Right-click ground    move            Right-click enemy   attack
//   A, then left-click    attack-move     S stop    H hold    Shift queue
//   Space                 centre on hero  Wheel     zoom      R restart

import * as THREE from 'three';
import { unitDef } from '../shared/data/units';
import { RULES } from '../shared/data/rules';
import { clamp, damp, lerp } from '../shared/math';
import { TICK_RATE } from '../shared/protocol';
import type { Command, EntityId, SimEvent, Snapshot, UnitState } from '../shared/protocol';
import { createBridge, type Bridge } from './bridge';
import { demoScenario } from './demo';

const hash = new URLSearchParams(location.hash.replace(/^#/, ''));
const seed = Number(hash.get('seed')) || 1 + Math.floor(Math.random() * 9000);

const canvas = document.getElementById('gl') as HTMLCanvasElement;
const status = document.getElementById('status') as HTMLElement;

// `#worker=1`: run the backend in its own thread, talking only by message.
const bridge: Bridge = await createBridge(demoScenario(seed), hash.get('worker') === '1');
const map = bridge.map;

// ------------------------------------------------------------------ scene

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x020308);

// Looking north (toward -z) and down, so your base is bottom left and the enemy's top right.
const camera = new THREE.PerspectiveCamera(30, 1, 0.5, 400);
const elev = (56 * Math.PI) / 180;
const cam = { x: map.spawns[0]!.x, z: map.spawns[0]!.z, dist: 46, follow: true };
function placeCamera(): void {
  camera.position.set(cam.x, Math.sin(elev) * cam.dist, cam.z + Math.cos(elev) * cam.dist);
  camera.lookAt(cam.x, 0, cam.z);
}
placeCamera();

scene.add(new THREE.HemisphereLight(0x8a9ac8, 0x2a1a10, 1.4));
const sun = new THREE.DirectionalLight(0xffd0a0, 1.6);
sun.position.set(-20, 40, 10);
scene.add(sun);

const ground = new THREE.Mesh(new THREE.PlaneGeometry(map.w, map.h), new THREE.MeshStandardMaterial({ color: 0x3a2e28, roughness: 1 }));
ground.rotation.x = -Math.PI / 2;
scene.add(ground);
// The lane, as a pale ribbon.
{
  const pts = map.lanes.flatMap((l) => {
    const out: THREE.Vector3[] = [];
    for (let i = 0; i < l.pts.length; i += 2) out.push(new THREE.Vector3(l.pts[i], 0.02, l.pts[i + 1]));
    return out;
  });
  if (pts.length > 1) {
    const curve = new THREE.CatmullRomCurve3(pts);
    const lane = new THREE.Mesh(new THREE.TubeGeometry(curve, pts.length * 2, 1.6, 4, false), new THREE.MeshStandardMaterial({ color: 0x6a5848, roughness: 1 }));
    lane.scale.y = 0.02;
    scene.add(lane);
  }
}
// Trees, all in one draw call.
if (map.blockers.length) {
  const trees = new THREE.InstancedMesh(new THREE.ConeGeometry(1, 2.4, 7), new THREE.MeshStandardMaterial({ color: 0x2f4a2c, roughness: 1 }), map.blockers.length);
  const m = new THREE.Matrix4();
  map.blockers.forEach((b, i) => trees.setMatrixAt(i, m.compose(new THREE.Vector3(b.x, b.r * 1.2, b.z), new THREE.Quaternion(), new THREE.Vector3(b.r, b.r, b.r))));
  scene.add(trees);
}
for (const r of map.obstacles) {
  const wall = new THREE.Mesh(new THREE.BoxGeometry(r.x1 - r.x0, 1.6, r.z1 - r.z0), new THREE.MeshStandardMaterial({ color: 0x6b6258 }));
  wall.position.set((r.x0 + r.x1) / 2, 0.8, (r.z0 + r.z1) / 2);
  scene.add(wall);
}

const TEAM_COLOR = [0xff8a3c, 0x5a8cff];

interface View {
  root: THREE.Group;
  body: THREE.Mesh<THREE.CylinderGeometry, THREE.MeshStandardMaterial>;
  hp: THREE.Sprite;
  flash: number;
}
const views = new Map<EntityId, View>();
const projViews = new Map<EntityId, THREE.Mesh>();
const projGeo = new THREE.SphereGeometry(0.12, 8, 6), projMat = new THREE.MeshBasicMaterial({ color: 0xffe2a0 });

function makeView(u: UnitState): View {
  const def = unitDef(u.kind), hero = def.category === 'hero', structure = def.category === 'structure';
  const h = hero ? 1.6 : u.kind === 'tower' ? 3.6 : u.kind === 'core' ? 2.6 : 1.1;
  const root = new THREE.Group();
  const geo = structure ? new THREE.CylinderGeometry(def.radius * 0.8, def.radius, h, u.kind === 'core' ? 6 : 4) : new THREE.CylinderGeometry(def.radius, def.radius, h, 14);
  const body = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: TEAM_COLOR[u.team], emissive: 0xffffff, emissiveIntensity: 0 }));
  body.position.y = h / 2;
  root.add(body);
  if (!structure) {
    const nose = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, def.radius), new THREE.MeshStandardMaterial({ color: 0xffffff }));
    nose.position.set(0, h * 0.8, def.radius);
    root.add(nose);
  }
  if (u.kind === 'archer') body.scale.set(0.8, 1, 0.8);
  if (hero) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(def.radius + 0.1, def.radius + 0.2, 24), new THREE.MeshBasicMaterial({ color: 0xffe2a0 }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.02;
    root.add(ring);
  }
  const hp = new THREE.Sprite(new THREE.SpriteMaterial({ color: 0x6ce07a, depthTest: false }));
  hp.position.y = h + 0.5;
  hp.renderOrder = 10;
  root.add(hp);
  scene.add(root);
  return { root, body, hp, flash: 0 };
}

// --------------------------------------------------- snapshots and events

let prev: Snapshot = bridge.snapshot, cur: Snapshot = bridge.snapshot;
bridge.onTick((snap, events) => {
  prev = cur;
  cur = snap;
  for (const e of events) onEvent(e);
});

function onEvent(e: SimEvent): void {
  if (e.t === 'hit') {
    const v = views.get(e.dst);
    if (v) v.flash = 1;
  }
}

/** Draw everything at `alpha` of the way from the previous tick to the current one. */
function draw(alpha: number, dt: number): void {
  const before = new Map(prev.units.map((u) => [u.id, u]));
  const alive = new Set<EntityId>();
  for (const u of cur.units) {
    alive.add(u.id);
    const v = views.get(u.id) ?? makeView(u);
    views.set(u.id, v);
    const p = before.get(u.id) ?? u;
    v.root.position.set(lerp(p.x, u.x, alpha), 0, lerp(p.z, u.z, alpha));
    const df = Math.atan2(Math.sin(u.facing - p.facing), Math.cos(u.facing - p.facing));
    v.root.rotation.y = p.facing + df * alpha;
    const frac = Math.max(0, u.hp / u.hpMax), wide = unitDef(u.kind).category === 'structure' ? 2.6 : 1.2;
    v.hp.scale.set(wide * frac, 0.12, 1);
    v.hp.material.color.setHex(u.invulnerable ? 0x9aa4b8 : frac > 0.5 ? 0x6ce07a : frac > 0.25 ? 0xe8c04a : 0xe05a4a);
    v.flash = Math.max(0, v.flash - dt * 6);
    v.body.material.emissiveIntensity = v.flash * 0.8 + (u.anim === 'attack' ? 0.15 : 0);
  }
  for (const [id, v] of views) {
    if (!alive.has(id)) {
      scene.remove(v.root);
      views.delete(id);
    }
  }

  const pbefore = new Map(prev.projectiles.map((p) => [p.id, p]));
  const palive = new Set<EntityId>();
  for (const p of cur.projectiles) {
    palive.add(p.id);
    let m = projViews.get(p.id);
    if (!m) {
      m = new THREE.Mesh(projGeo, projMat);
      scene.add(m);
      projViews.set(p.id, m);
    }
    const q = pbefore.get(p.id) ?? p;
    m.position.set(lerp(q.x, p.x, alpha), 1, lerp(q.z, p.z, alpha));
  }
  for (const [id, m] of projViews) {
    if (!palive.has(id)) {
      scene.remove(m);
      projViews.delete(id);
    }
  }
}

// ------------------------------------------------------------------ input

const myHero = (): UnitState | undefined => {
  const id = cur.players[0]?.hero;
  return id == null ? undefined : cur.units.find((u) => u.id === id);
};

const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit = new THREE.Vector3();
function groundAt(ev: MouseEvent): THREE.Vector3 | null {
  ndc.set((ev.clientX / window.innerWidth) * 2 - 1, -(ev.clientY / window.innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  return ray.ray.intersectPlane(groundPlane, hit);
}
function enemyNear(x: number, z: number, team: number): UnitState | undefined {
  let best: UnitState | undefined, bestD = Infinity;
  for (const u of cur.units) {
    if (u.team === team) continue;
    const d = Math.hypot(u.x - x, u.z - z) - unitDef(u.kind).radius;
    if (d < 0.5 && d < bestD) {
      bestD = d;
      best = u;
    }
  }
  return best;
}

const marker = new THREE.Mesh(new THREE.RingGeometry(0.3, 0.45, 24), new THREE.MeshBasicMaterial({ color: 0x6ce07a, transparent: true }));
marker.rotation.x = -Math.PI / 2;
marker.position.y = 0.03;
scene.add(marker);
let markerT = 0;
function showMarker(x: number, z: number, color: number): void {
  marker.position.x = x;
  marker.position.z = z;
  marker.material.color.setHex(color);
  markerT = 1;
}

let attackMode = false;
function send(cmd: Command): void {
  bridge.send(cmd);
}

canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());
canvas.addEventListener('pointerdown', (ev) => {
  const hero = myHero(), p = groundAt(ev);
  if (!hero || !p) return;
  const queue = ev.shiftKey;
  if (ev.button === 2) {
    attackMode = false;
    const foe = enemyNear(p.x, p.z, hero.team);
    if (foe) {
      send({ t: 'attack', unit: hero.id, target: foe.id, queue });
      showMarker(foe.x, foe.z, 0xe05a4a);
    } else {
      send({ t: 'move', unit: hero.id, x: p.x, z: p.z, queue });
      showMarker(p.x, p.z, 0x6ce07a);
    }
  } else if (ev.button === 0 && attackMode) {
    attackMode = false;
    send({ t: 'attackMove', unit: hero.id, x: p.x, z: p.z, queue });
    showMarker(p.x, p.z, 0xe8c04a);
  }
});
window.addEventListener('keydown', (ev) => {
  const hero = myHero(), k = ev.key.toLowerCase();
  if (k === 'r') location.reload();
  if (!hero) return;
  if (k === 'a') attackMode = true;
  else if (k === 's') send({ t: 'stop', unit: hero.id });
  else if (k === 'h') send({ t: 'hold', unit: hero.id });
  else if (k === 'escape') attackMode = false;
  else if (k === ' ') cam.follow = true;
});
canvas.addEventListener('wheel', (ev) => {
  ev.preventDefault();
  cam.dist = clamp(cam.dist * Math.exp(ev.deltaY * 0.001), 18, 110);
}, { passive: false });

// ------------------------------------------------------------------- loop

function resize(): void {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

let last = performance.now();
function frame(now: number): void {
  const dt = Math.min(0.25, (now - last) / 1000);
  last = now;
  const alpha = bridge.advance(dt);
  draw(alpha, dt);

  markerT = Math.max(0, markerT - dt * 2);
  marker.material.opacity = markerT;
  marker.scale.setScalar(1 + (1 - markerT) * 0.6);
  canvas.style.cursor = attackMode ? 'crosshair' : 'default';

  const hero = myHero(), me = cur.players[0];
  if (hero && cam.follow) {
    const hx = lerp(prev.units.find((u) => u.id === hero.id)?.x ?? hero.x, hero.x, alpha), hz = lerp(prev.units.find((u) => u.id === hero.id)?.z ?? hero.z, hero.z, alpha);
    cam.x = damp(cam.x, hx, 6, dt);
    cam.z = damp(cam.z, hz, 6, dt);
  }
  placeCamera();

  const secs = Math.floor(cur.tick / TICK_RATE), clock = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  const first = RULES.firstWave * TICK_RATE, every = RULES.waveInterval * TICK_RATE;
  const nextWave = cur.tick < first ? first : first + Math.ceil((cur.tick - first) / every) * every;
  const heroLine = hero
    ? `Warden ${Math.ceil(hero.hp)}/${hero.hpMax}`
    : me?.respawnAt != null ? `Respawning in ${Math.ceil((me.respawnAt - cur.tick) / TICK_RATE)}s` : 'No hero';
  const result = cur.winner === null ? '' : cur.winner === me?.team ? '\n\nVICTORY! The enemy core has fallen. R to play again.' : '\n\nDEFEAT. R to try again.';
  status.textContent =
    `${clock} · ${heroLine} · gold ${me?.gold ?? 0} · last hits ${me?.lastHits ?? 0} · next wave in ${Math.ceil((nextWave - cur.tick) / TICK_RATE)}s` +
    `\nRight-click: move / attack · A + click: attack-move · S stop · H hold · Shift queues · Space: follow hero · Wheel: zoom` +
    result;
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
document.getElementById('load')?.remove();
requestAnimationFrame(frame);

// Handle for headless tests and debugging.
declare global {
  interface Window {
    __cw?: { bridge: Bridge; latest: () => Snapshot };
  }
}
window.__cw = { bridge, latest: () => cur };

// Frontend entry point.
//
// Draws backend snapshots with the Cinderwatch renderer (client/engine/world.ts),
// smoothed between ticks, and turns mouse and keys into commands.
//
//   Right-click ground    move            Right-click enemy   attack
//   A, then left-click    attack-move     S stop    H hold    Shift queue
//   Space                 follow hero     Wheel     zoom      Screen edge / middle-drag: pan
//   R                     restart

import { RULES } from '../shared/data/rules';
import { damp, lerp } from '../shared/math';
import { TICK_RATE } from '../shared/protocol';
import type { Command, Snapshot, UnitState } from '../shared/protocol';
import { createBridge, type Bridge } from './bridge';
import { demoScenario } from './demo';
import { World, type DrawProjectile, type DrawUnit } from './engine/world';

const hash = new URLSearchParams(location.hash.replace(/^#/, ''));
const seed = Number(hash.get('seed')) || 1 + Math.floor(Math.random() * 9000);

const canvas = document.getElementById('gl') as HTMLCanvasElement;
const status = document.getElementById('status') as HTMLElement;

// `#worker=1`: run the backend in its own thread, talking only by message.
const bridge: Bridge = await createBridge(demoScenario(seed), hash.get('worker') === '1');
const world = new World(bridge.map, Number(hash.get('biome')) || 0);

// --------------------------------------------------- snapshots and events

let prev: Snapshot = bridge.snapshot, cur: Snapshot = bridge.snapshot;
bridge.onTick((snap, events) => {
  prev = cur;
  cur = snap;
  for (const e of events) world.event(e);
});

/** Units `alpha` of the way from the previous tick to the current one. */
function smoothed(alpha: number): { units: DrawUnit[]; projectiles: DrawProjectile[] } {
  const before = new Map(prev.units.map((u) => [u.id, u]));
  const units = cur.units.map((u): DrawUnit => {
    const p = before.get(u.id) ?? u;
    const df = Math.atan2(Math.sin(u.facing - p.facing), Math.cos(u.facing - p.facing));
    return {
      ...u,
      x: lerp(p.x, u.x, alpha),
      z: lerp(p.z, u.z, alpha),
      facing: p.facing + df * alpha,
      animT: u.animT + (alpha - 1) / TICK_RATE,
      speed: Math.hypot(u.x - p.x, u.z - p.z) * TICK_RATE,
    };
  });
  const pbefore = new Map(prev.projectiles.map((p) => [p.id, p]));
  const projectiles = cur.projectiles.map((p) => {
    const q = pbefore.get(p.id) ?? p;
    return { ...p, x: lerp(q.x, p.x, alpha), z: lerp(q.z, p.z, alpha) };
  });
  return { units, projectiles };
}

// ------------------------------------------------------------------ input

const myHero = (): UnitState | undefined => {
  const id = cur.players[0]?.hero;
  return id == null ? undefined : cur.units.find((u) => u.id === id);
};

const start = bridge.map.spawns[0]!;
const cam = { x: start.x, z: start.z, follow: true, mx: -1, my: -1, drag: null as null | { x: number; y: number } };
// `#cam=x,z,zoom`: pin the camera, for screenshots.
const pin = hash.get('cam')?.split(',').map(Number);
if (pin) {
  cam.x = pin[0] ?? 0;
  cam.z = pin[1] ?? 0;
  cam.follow = false;
  world.zoomBy(pin[2] ?? 1);
}
let attackMode = false;
const send = (cmd: Command): void => bridge.send(cmd);

canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());
canvas.addEventListener('pointerdown', (ev) => {
  if (ev.button === 1) {
    cam.drag = { x: ev.clientX, y: ev.clientY };
    cam.follow = false;
    ev.preventDefault();
    return;
  }
  const hero = myHero(), p = world.groundAt(ev.clientX, ev.clientY);
  if (!hero || !p) return;
  const queue = ev.shiftKey;
  if (ev.button === 2) {
    attackMode = false;
    const foe = world.unitAt(ev.clientX, ev.clientY, cur.units, (u) => u.team !== hero.team);
    if (foe) send({ t: 'attack', unit: hero.id, target: foe.id, queue });
    else send({ t: 'move', unit: hero.id, x: p.x, z: p.z, queue });
    world.marker(foe ? foe.x : p.x, foe ? foe.z : p.z, foe ? 'attack' : 'move');
  } else if (ev.button === 0 && attackMode) {
    attackMode = false;
    send({ t: 'attackMove', unit: hero.id, x: p.x, z: p.z, queue });
    world.marker(p.x, p.z, 'attackMove');
  }
});
window.addEventListener('pointerup', (ev) => {
  if (ev.button === 1) cam.drag = null;
});
window.addEventListener('pointermove', (ev) => {
  // Edge panning only once the pointer has really moved: browsers and test
  // drivers can report a pointer parked at 0,0.
  if (ev.movementX || ev.movementY || cam.mx >= 0) {
    cam.mx = ev.clientX;
    cam.my = ev.clientY;
  }
  if (cam.drag) {
    const a = world.groundAt(cam.drag.x, cam.drag.y), b = world.groundAt(ev.clientX, ev.clientY);
    if (a && b) {
      cam.x += a.x - b.x;
      cam.z += a.z - b.z;
    }
    cam.drag = { x: ev.clientX, y: ev.clientY };
  }
});
document.addEventListener('pointerleave', () => {
  cam.mx = cam.my = -1;
});
window.addEventListener('keydown', (ev) => {
  const hero = myHero(), k = ev.key.toLowerCase();
  if (k === 'r') location.reload();
  if (k === ' ') cam.follow = true;
  if (!hero) return;
  if (k === 'a') attackMode = true;
  else if (k === 's') send({ t: 'stop', unit: hero.id });
  else if (k === 'h') send({ t: 'hold', unit: hero.id });
  else if (k === 'escape') attackMode = false;
});
canvas.addEventListener('wheel', (ev) => {
  ev.preventDefault();
  world.zoomBy(Math.exp(-ev.deltaY * 0.001));
}, { passive: false });

// ------------------------------------------------------------------- loop

const EDGE = 10, PAN_SPEED = 26;

let last = performance.now();
function frame(now: number): void {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, Math.max(0.001, (now - last) / 1000));
  last = now;
  const alpha = bridge.advance(dt);
  const { units, projectiles } = smoothed(alpha);

  // Camera: follow the hero, or pan at the screen edge.
  const w = window.innerWidth, h = window.innerHeight;
  if (cam.mx >= 0 && !cam.drag && !pin) {
    const ex = cam.mx < EDGE ? -1 : cam.mx > w - EDGE ? 1 : 0, ez = cam.my < EDGE ? -1 : cam.my > h - EDGE ? 1 : 0;
    if (ex || ez) {
      cam.follow = false;
      cam.x += ex * PAN_SPEED * dt;
      cam.z += ez * PAN_SPEED * dt * 1.3;
    }
  }
  const half = bridge.map.w / 2 - 6;
  cam.x = Math.max(-half, Math.min(half, cam.x));
  cam.z = Math.max(-half, Math.min(half, cam.z));
  const hero = units.find((u) => u.id === cur.players[0]?.hero);
  if (hero && cam.follow) {
    cam.x = damp(cam.x, hero.x, 6, dt);
    cam.z = damp(cam.z, hero.z, 6, dt);
  }
  canvas.style.cursor = attackMode ? 'crosshair' : 'default';
  world.draw(dt, units, projectiles, cam);

  const me = cur.players[0];
  const secs = Math.floor(cur.tick / TICK_RATE), clock = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  const first = RULES.firstWave * TICK_RATE, every = RULES.waveInterval * TICK_RATE;
  const nextWave = cur.tick < first ? first : first + Math.ceil((cur.tick - first) / every) * every;
  const heroLine = hero
    ? `Warden ${Math.ceil(hero.hp)}/${hero.hpMax}`
    : me?.respawnAt != null ? `Respawning in ${Math.ceil((me.respawnAt - cur.tick) / TICK_RATE)}s` : 'No hero';
  const result = cur.winner === null ? '' : cur.winner === me?.team ? '\n\nVICTORY! The enemy core has fallen. R to play again.' : '\n\nDEFEAT. R to try again.';
  status.textContent =
    `${clock} · ${heroLine} · gold ${me?.gold ?? 0} · last hits ${me?.lastHits ?? 0} · next wave in ${Math.ceil((nextWave - cur.tick) / TICK_RATE)}s` +
    `\nRight-click: move / attack · A + click: attack-move · S stop · H hold · Shift queues · Space: follow hero · Wheel: zoom · Edge / middle-drag: pan` +
    result;
}
// `#ff=seconds`: fast-forward the match before the first frame (local backend only), for screenshots.
for (let i = Math.round(Number(hash.get('ff')) * TICK_RATE) || 0; i > 0; i--) bridge.advance(1 / TICK_RATE);
document.getElementById('load')?.remove();
requestAnimationFrame(frame);

// Handle for headless tests and debugging.
declare global {
  interface Window {
    __cw?: { bridge: Bridge; latest: () => Snapshot; world: World };
  }
}
window.__cw = { bridge, latest: () => cur, world };

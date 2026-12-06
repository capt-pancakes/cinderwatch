// Frontend entry point.
//
// Draws backend snapshots with the renderer (client/engine/world.ts),
// smoothed between ticks, and turns mouse and keys into commands.
//
//   Right-click ground    move            Right-click enemy   attack
//   A, then left-click    attack-move     S stop    H hold    Shift queue
//   Q W E R               cast (aim with the mouse, left-click to fire, right-click or Esc to cancel)
//   L, then Q W E R       learn an ability (or click its +)
//   1-6                   use an item       B   the shop (at your base)     Right-click a bag slot: sell
//   Space                 follow hero     Wheel     zoom      Screen edge / middle-drag: pan
//   F5                    restart

import { abilityDef, atLevel, targetsUnit, type AbilityDef } from '../shared/data/abilities';
import { itemDef } from '../shared/data/items';
import { BOT_LEVELS, isBotLevel, type BotLevel } from '../shared/data/bots';
import { RULES } from '../shared/data/rules';
import { unitDef, UNITS } from '../shared/data/units';
import { damp, lerp } from '../shared/math';
import { TICK_RATE } from '../shared/protocol';
import type { Command, PlayerState, Snapshot, UnitState } from '../shared/protocol';
import { createBridge, NetBridge, type Bridge } from './bridge';
import { openLobby } from './lobby';
import { MAP_NAMES } from '../shared/map/twolane';
import { demoScenario } from './demo';
import { BIOMES } from './biomes';
import { Minimap } from './minimap';
import { DEFAULT_ZOOM, World, type DrawProjectile, type DrawUnit } from './engine/world';
import { BUFF_NAMES, COMMAND_KEYS, Hud, ITEM_KEYS, KEYS, LANE_NAMES, pickHero, showSummary } from './hud';
import { ORDERS, orderDef, ordersOf, type OrderDef, type OrderKey } from '../shared/data/orders';
import { FIGHTERS } from '../shared/data/roster';

const hash = new URLSearchParams(location.hash.replace(/^#/, ''));
const seed = Number(hash.get('seed')) || 1 + Math.floor(Math.random() * 9000);

const canvas = document.getElementById('gl') as HTMLCanvasElement;
const status = document.getElementById('status') as HTMLElement;

// `#map=three` plays the old three-lane map, `#map=lane` the one-lane map (the two-lane Commander map otherwise); `#hero=warden|stormcaller` skips the picker; `#level=N` starts the hero at level N (practice).
// `#bot=easy|normal|hard|none` picks the opponent, `#foe=<hero>` the hero it plays (the other one by default),
// `#size=3` plays 3v3 with two bot allies.
const isHero = (k: string | null): k is string => !!k && k in UNITS && !!unitDef(k).hero;
const askedBot = hash.get('bot');
const botArg: BotLevel | null = askedBot === 'none' ? null : isBotLevel(askedBot) ? askedBot : 'normal';
const asked = hash.get('hero');
const sizeArg: 1 | 3 = hash.get('size') === '3' ? 3 : 1;
// `#biome=0..4` picks the map's look (see client/biomes.ts); random otherwise.
const biomeArg = hash.has('biome') ? Math.max(0, Math.min(BIOMES.length - 1, Math.floor(Number(hash.get('biome')) || 0))) : null;
// `#server=ws://host:port`: join a game server instead of playing here. The seat
// token is kept for this tab, so a reload takes the same seat back.
const serverUrl = hash.get('server');
const bridge: Bridge = serverUrl ? await joinServer(serverUrl) : await playHere();
const biome = biomeArg ?? (serverUrl ? bridge.map.seed : seed) % BIOMES.length;
const world = new World(bridge.map, biome, bridge.team);
world.setFog(bridge.snapshot.fog);

async function joinServer(url: string): Promise<Bridge> {
  // `#direct=1`: a one-match server (`npm run server -- --direct`): take a seat straight away.
  if (hash.get('direct') === '1') {
    const key = `bannerfall-seat:${url}`;
    status.textContent = `Joining ${url}...`;
    const token = sessionStorage.getItem(key) ?? undefined;
    const net = await NetBridge.connect(url, token).catch(() => NetBridge.connect(url));
    sessionStorage.setItem(key, net.token);
    status.textContent = '';
    return net;
  }
  // Rooms and lobbies: make or enter a room (`#room=CODE` goes straight to it), then play.
  const { ws, welcome } = await openLobby(url, hash.get('room'));
  return NetBridge.fromLobby(url, ws, welcome);
}

async function playHere(): Promise<Bridge> {
  const pick = isHero(asked) ? { hero: asked, bot: botArg, size: sizeArg, biome: biomeArg } : await pickHero(botArg, sizeArg, biomeArg);
  const heroKind = pick.hero;
  // The enemy you face is a Fighter (their side's Commander is a bot of its own).
  const foeKind = isHero(hash.get('foe')) ? hash.get('foe')! : (FIGHTERS.find((k) => k !== heroKind) ?? FIGHTERS[0]!);
  // `#worker=1`: run the backend in its own thread, talking only by message.
  return createBridge(
    demoScenario({ seed, hero: heroKind, level: Number(hash.get('level')) || 1, bot: pick.bot, foe: foeKind, size: pick.size, map: MAP_NAMES.find((n) => n === hash.get('map')) ?? 'two' }),
    hash.get('worker') === '1',
  );
}

/** Our player in a snapshot. */
const meIn = (snap: Snapshot): PlayerState | undefined => snap.players.find((p) => p.id === bridge.player);

// --------------------------------------------------- snapshots and events

let prev: Snapshot = bridge.snapshot, cur: Snapshot = bridge.snapshot;
bridge.onTick((snap, events) => {
  prev = cur;
  cur = snap;
  world.setFog(snap.fog);
  const me = meIn(snap);
  for (const e of events) {
    world.event(e);
    if (e.t === 'rejected' && e.player === bridge.player) hud.toast(e.reason);
    // A camp cleared: our hero's new buff, or news of a teammate taking a patrol.
    if (e.t === 'camp' && e.team === me?.team) {
      if (e.player === me.id && e.buff) hud.toast(`${BUFF_NAMES[e.buff] ?? e.buff}, for ${RULES.campBuffs.duration} s`);
      else if (bridge.map.camps?.[e.camp]?.path) hud.announce('Your side cleared a patrol', '#9be07a');
    }
    // Our side's Commander gave an order.
    if (e.t === 'order' && e.team === me?.team) {
      const def = orderDef(e.key), where = e.lane >= 0 ? `, ${LANE_NAMES[e.lane] ?? ''} lane` : '';
      if (def && e.player === me.id) hud.toast(`${def.name}${where}`);
      else if (def && e.key !== 'wave') hud.announce(`Your Commander: ${def.name}${where}`, '#9be07a');
      minimap.ping(e.x, e.z);
    }
    if (e.t === 'buyback') {
      const p = snap.players.find((q) => q.id === e.player);
      if (e.player === me?.id) hud.toast(`Bought back for ${e.cost} gold`);
      else if (p?.heroKind) hud.announce(`${p.team === me?.team ? 'Your' : 'The enemy'} ${unitDef(p.heroKind).name} bought back`, p.team === me?.team ? '#9be07a' : '#e0603a');
      world.itemFx('buy');
    }
    if (e.t === 'boss') {
      const ours = e.team === me?.team;
      if (e.action === 'spawn') hud.announce('The Frost Jotun wakes in the river', '#9ec4ff');
      else if (e.team === undefined) hud.announce('The Frost Jotun has fallen', '#9ec4ff');
      else hud.announce(ours ? `Your side slew the Frost Jotun: +${RULES.bossReward.gold} gold, and Jotun's Frost` : 'The enemy slew the Frost Jotun', ours ? '#9be07a' : '#e0603a');
      minimap.ping(e.x, e.z);
    }
    if (e.t === 'item' && e.player === bridge.player) {
      const h = snap.units.find((u) => u.id === me?.hero);
      world.itemFx(e.action, h, e.item === 'clarity' ? [0.5, 0.9, 2] : [0.5, 1.6, 0.6]);
      if (e.action === 'buy') hud.toast(`Bought ${itemDef(e.item).name}`);
    }
    // Your gold, where it was earned: a last hit, a kill.
    if (e.t === 'gold' && e.player === bridge.player) world.float(e.x, e.z, `+${e.amount}`, '#ffd04a', e.amount >= 100);
    if (e.t === 'level' && e.id === me?.hero) {
      const h = snap.units.find((u) => u.id === e.id);
      if (h) world.float(h.x, h.z, `Level ${e.level}`, '#9be07a', true, 2.6);
    }
  }
  // Experience gained this tick, over your hero.
  const before = meIn(prev);
  if (me && before && me.xp > before.xp && me.level === before.level) {
    const h = snap.units.find((u) => u.id === me.hero);
    if (h) world.float(h.x + 0.4, h.z, `+${Math.round(me.xp - before.xp)} xp`, '#b6a6ff', false, 2.2);
  }
});

/** Where prediction drew our hero last frame, and how long the frame was: its walking speed, for the walk cycle. */
let lastGuess: { x: number; z: number } | null = null, frameDt = 1 / 60;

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
  // Our own hero, where prediction has it (when the backend is a round trip away).
  const guess = bridge.predicted?.(), me = meIn(cur);
  if (guess && me?.hero != null) {
    const i = units.findIndex((u) => u.id === me.hero), u = units[i];
    const step = lastGuess ? Math.hypot(guess.x - lastGuess.x, guess.z - lastGuess.z) : 0;
    if (u) units[i] = { ...u, x: guess.x, z: guess.z, facing: guess.facing, speed: step / Math.max(1e-3, frameDt) };
  }
  lastGuess = guess ?? null;
  const pbefore = new Map(prev.projectiles.map((p) => [p.id, p]));
  const projectiles = cur.projectiles.map((p) => {
    const q = pbefore.get(p.id) ?? p;
    return { ...p, x: lerp(q.x, p.x, alpha), z: lerp(q.z, p.z, alpha) };
  });
  return { units, projectiles };
}

// ------------------------------------------------------------------ input

const myHero = (): UnitState | undefined => {
  const id = meIn(cur)?.hero;
  return id == null ? undefined : cur.units.find((u) => u.id === id);
};

const start = bridge.map.spawns[bridge.team]!;
const cam = { x: start.x, z: start.z, vx: 0, vz: 0, ui: false, follow: true, mx: -1, my: -1, drag: null as null | { x: number; y: number } };
// `#cam=x,z,zoom`: pin the camera (zoom absolute, 1 = the old default), for screenshots.
const pin = hash.get('cam')?.split(',').map(Number);
if (pin) {
  cam.x = pin[0] ?? 0;
  cam.z = pin[1] ?? 0;
  cam.follow = false;
  world.zoomBy((pin[2] ?? DEFAULT_ZOOM) / world.zoom, true);
}
let attackMode = false;
/** Online: whether we've said the connection is gone for good. */
let shownClosed = false;
/** The ability slot being aimed, or -1. */
let aiming = -1;
/** Pressed L: the next Q/W/E/R learns instead of casts. */
let learning = false;
const send = (cmd: Command): void => bridge.send(cmd);

const hud = new Hud({
  cast: (slot) => pressAbility(slot, false),
  learn: (slot) => learn(slot),
  use: (slot) => useItem(slot),
  sell: (slot) => {
    if (!meIn(cur)?.items[slot]) return;
    if (!atShop()) return hud.toast('Return to your base to sell');
    send({ t: 'sell', slot });
  },
  buy: (item) => send({ t: 'buy', item }),
  buyback: () => send({ t: 'buyback' }),
  order: (key, lane) => pressOrder(key, lane),
});

/** What each targeted order needs, for the toast when a click misses. */
const ORDER_PICK: Record<string, string> = { tower: 'one of your towers', ally: 'an allied hero', enemy: 'an enemy creep' };

/** The Commander order being aimed at a unit, or null. */
let aimingOrder: OrderKey | null = null;

/** A Commander order: lane and self orders go at once; the rest aim at a unit. */
function pressOrder(key: OrderKey, lane: number): void {
  const def: OrderDef = ORDERS[key];
  attackMode = false;
  aiming = -1;
  if (def.targeting === 'lane') return send({ t: 'order', key, lane });
  if (def.targeting === 'self') return send({ t: 'order', key });
  aimingOrder = aimingOrder === key ? null : key;
}

/** The unit under a screen point that the aimed order could take. */
function orderTarget(key: OrderKey, sx: number, sy: number): UnitState | undefined {
  const def: OrderDef = ORDERS[key], team = meIn(cur)?.team;
  return world.unitAt(sx, sy, cur.units, (u) => {
    const cat = unitDef(u.kind).category;
    if (def.targeting === 'tower') return u.team === team && u.kind === 'tower';
    if (def.targeting === 'ally') return u.team === team && cat === 'hero';
    return u.team !== team && (cat === 'creep' || (cat === 'neutral' && u.kind !== 'jotun'));
  });
}

/** Commanders: whether it stands in its base zone, where it can spawn (as the backend decides). */
function inBase(): boolean {
  const p = meIn(cur), hero = myHero(), home = bridge.map.spawns[p?.team ?? 0];
  return !!hero && !!home && Math.hypot(hero.x - home.x, hero.z - home.z) <= RULES.commander.baseRadius;
}

/** Whether the player can shop: its hero dead, or near its base (as the backend decides). */
function atShop(): boolean {
  const p = meIn(cur), hero = myHero(), home = bridge.map.spawns[p?.team ?? 0];
  if (!hero || !home) return true;
  return Math.hypot(hero.x - home.x, hero.z - home.z) <= RULES.shopRadius;
}

function useItem(slot: number): void {
  const it = meIn(cur)?.items[slot], hero = myHero();
  if (!it || !hero) return;
  if (!itemDef(it.key).use) return hud.toast(`${itemDef(it.key).name} is always on`);
  send({ t: 'use', unit: hero.id, slot });
}

const minimap = new Minimap(bridge.map, BIOMES[biome]!.minimap, {
  look(x, z) {
    cam.x = x;
    cam.z = z;
    cam.follow = false;
  },
  go(x, z) {
    const hero = myHero();
    if (!hero) return;
    send(attackMode ? { t: 'attackMove', unit: hero.id, x, z } : { t: 'move', unit: hero.id, x, z });
    world.marker(x, z, attackMode ? 'attackMove' : 'move');
    attackMode = false;
  },
});

function learn(slot: number): void {
  const hero = myHero();
  learning = false;
  if (hero) send({ t: 'levelUp', unit: hero.id, slot });
}

/** Q/W/E/R: cast at once, or start aiming. Checks what the backend would reject, to say why straight away. */
function pressAbility(slot: number, queue: boolean): void {
  const hero = myHero(), p = meIn(cur), a = p?.abilities[slot];
  if (!hero || !a) return;
  const def = abilityDef(a.key);
  if (a.level === 0) return hud.toast(`${def.name} is not learned yet`);
  if (def.targeting === 'passive') return hud.toast(`${def.name} is passive: always on`);
  if (a.cd > 0) return hud.toast(`${def.name} is not ready`);
  if (hero.mana < atLevel(def.mana, a.level)) return hud.toast('Not enough mana');
  attackMode = false;
  if (def.targeting === 'none') {
    aiming = -1;
    send({ t: 'cast', unit: hero.id, slot, queue });
    return;
  }
  // An ally spell's key pressed twice casts it on yourself.
  if (def.targeting === 'ally' && aiming === slot) {
    aiming = -1;
    send({ t: 'cast', unit: hero.id, slot, target: hero.id, queue });
    return;
  }
  aiming = aiming === slot ? -1 : slot;
}

/** The unit under a screen point that a unit-targeted ability could take: an enemy, or for ally spells a friend (yourself included). */
function spellTarget(def: AbilityDef, hero: UnitState, sx: number, sy: number): UnitState | undefined {
  const ally = def.targeting === 'ally';
  return world.unitAt(sx, sy, cur.units, (u) => (ally ? u.team === hero.team : u.team !== hero.team) && unitDef(u.kind).category !== 'structure');
}

/** Fire the aimed ability at a screen point. Returns whether it was sent. */
function fireAim(sx: number, sy: number, queue: boolean): boolean {
  const hero = myHero(), a = meIn(cur)?.abilities[aiming];
  if (!hero || !a) return false;
  const def = abilityDef(a.key);
  if (targetsUnit(def)) {
    const foe = spellTarget(def, hero, sx, sy);
    if (!foe) {
      hud.toast(def.targeting === 'ally' ? `${def.name} needs an ally (press again to cast on yourself)` : `${def.name} needs an enemy`);
      return false;
    }
    send({ t: 'cast', unit: hero.id, slot: aiming, target: foe.id, queue });
    world.marker(foe.x, foe.z, def.targeting === 'ally' ? 'move' : 'attack');
  } else {
    const p = world.groundAt(sx, sy);
    if (!p) return false;
    send({ t: 'cast', unit: hero.id, slot: aiming, x: p.x, z: p.z, queue });
  }
  if (!queue) aiming = -1;
  return true;
}

canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());
// Middle button: the browser would start autoscroll (or paste) and swallow the drag.
canvas.addEventListener('mousedown', (ev) => {
  if (ev.button === 1) ev.preventDefault();
});
canvas.addEventListener('auxclick', (ev) => ev.preventDefault());
canvas.addEventListener('pointerdown', (ev) => {
  if (ev.button === 1) {
    cam.drag = { x: ev.clientX, y: ev.clientY };
    cam.follow = false;
    canvas.setPointerCapture(ev.pointerId);
    ev.preventDefault();
    return;
  }
  const hero = myHero(), p = world.groundAt(ev.clientX, ev.clientY);
  if (!hero || !p) return;
  const queue = ev.shiftKey;
  if (aimingOrder) {
    if (ev.button === 0) {
      const t = orderTarget(aimingOrder, ev.clientX, ev.clientY);
      if (!t) return hud.toast(`${ORDERS[aimingOrder].name}: pick ${ORDER_PICK[ORDERS[aimingOrder].targeting]}`);
      send({ t: 'order', key: aimingOrder, target: t.id });
      world.marker(t.x, t.z, ORDERS[aimingOrder].targeting === 'enemy' ? 'attack' : 'move');
    }
    aimingOrder = null; // right-click cancels
    return;
  }
  if (aiming >= 0) {
    if (ev.button === 0) fireAim(ev.clientX, ev.clientY, queue);
    else aiming = -1; // right-click cancels aiming
    return;
  }
  if (ev.button === 2) {
    attackMode = false;
    const foe = world.unitAt(ev.clientX, ev.clientY, cur.units, (u) => u.team !== hero.team);
    if (foe) send({ t: 'attack', unit: hero.id, target: foe.id, queue });
    else send({ t: 'move', unit: hero.id, x: p.x, z: p.z, queue });
    if (foe) world.marker(foe.x, foe.z, 'attack', foe.id);
    else world.marker(p.x, p.z, 'move');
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
  // Over the ability bar or the minimap: no edge panning.
  cam.ui = ev.target !== canvas && !cam.drag;
  if (cam.drag) {
    const a = world.groundAt(cam.drag.x, cam.drag.y), b = world.groundAt(ev.clientX, ev.clientY);
    if (a && b) {
      cam.x += a.x - b.x;
      cam.z += a.z - b.z;
    }
    cam.drag = { x: ev.clientX, y: ev.clientY };
  }
});
// Leaving the window across an edge keeps the camera panning that way (the
// pointer usually overshoots in a windowed browser); leaving elsewhere, or
// switching away, stops it.
document.addEventListener('pointerleave', () => {
  const w = window.innerWidth, h = window.innerHeight;
  if (cam.mx < EDGE || cam.mx > w - EDGE || cam.my < EDGE || cam.my > h - EDGE) return;
  cam.mx = cam.my = -1;
});
window.addEventListener('blur', () => {
  cam.mx = cam.my = -1;
  cam.vx = cam.vz = 0;
});
/** Arrow keys held down: they pan the camera. */
const arrows = new Set<string>();
window.addEventListener('keyup', (ev) => arrows.delete(ev.key));
window.addEventListener('blur', () => arrows.clear());
window.addEventListener('keydown', (ev) => {
  if (ev.key.startsWith('Arrow') && !(ev.target instanceof HTMLInputElement)) {
    arrows.add(ev.key);
    ev.preventDefault(); // no page scroll
    return;
  }
  const hero = myHero(), k = ev.key.toLowerCase();
  if (k === ' ') cam.follow = true;
  if (k === 'b' && !ev.repeat) hud.toggleShop();
  const item = ITEM_KEYS.indexOf(ev.key as (typeof ITEM_KEYS)[number]);
  if (item >= 0 && !ev.repeat) return useItem(item);
  if (k === 'escape') {
    hud.toggleShop(false);
    attackMode = false;
    aiming = -1;
    aimingOrder = null;
    learning = false;
  }
  if (!hero || ev.repeat) return;
  const slot = KEYS.findIndex((key) => key.toLowerCase() === k);
  if (slot >= 0) {
    if (learning || ev.ctrlKey || ev.altKey) {
      ev.preventDefault();
      learn(slot);
    } else pressAbility(slot, ev.shiftKey);
    return;
  }
  // A Commander's keys: the lane for lane orders, and the orders in panel order.
  const p = meIn(cur);
  if (p?.command) {
    if (k === COMMAND_KEYS.lane) return hud.nextLane();
    const i = (COMMAND_KEYS.orders as readonly string[]).indexOf(k), key = ordersOf(unitDef(p.heroKind!).hero?.archetype)[i];
    if (key) return pressOrder(key, hud.orderLane);
  }
  if (k === 'l') learning = !learning && (meIn(cur)?.points ?? 0) > 0;
  else if (k === 'a') {
    attackMode = true;
    aiming = -1;
  } else if (k === 's') send({ t: 'stop', unit: hero.id });
  else if (k === 'h') send({ t: 'hold', unit: hero.id });
});
canvas.addEventListener('wheel', (ev) => {
  ev.preventDefault();
  world.zoomBy(Math.exp(-ev.deltaY * 0.001));
}, { passive: false });

// ------------------------------------------------------------------- loop

/** Edge-pan zone, CSS pixels, and top speed (world units per second at zoom 1). */
const EDGE = 36, PAN_SPEED = 30;

let last = performance.now();
/** When the match ended (frame time), and whether the summary is up (or was). */
let endedAt: number | undefined;
let summaryShown = false;
function frame(now: number): void {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, Math.max(0.001, (now - last) / 1000));
  last = now;
  frameDt = dt;
  const alpha = bridge.advance(dt);
  const { units, projectiles } = smoothed(alpha);

  // Camera: follow the hero, or pan at the screen edge.
  const w = window.innerWidth, h = window.innerHeight;
  // Edge panning: faster the nearer the edge, easing in and out, and quicker when zoomed out.
  let ex = 0, ez = 0;
  if (cam.mx >= 0 && !cam.drag && !cam.ui && !pin) {
    const into = (d: number) => Math.min(1, Math.max(0, 1 - d / EDGE));
    ex = into(w - 1 - cam.mx) - into(cam.mx);
    ez = into(h - 1 - cam.my) - into(cam.my);
  }
  // Arrow keys pan too, at full speed (and win over the edge).
  const ax = (arrows.has('ArrowRight') ? 1 : 0) - (arrows.has('ArrowLeft') ? 1 : 0), az = (arrows.has('ArrowDown') ? 1 : 0) - (arrows.has('ArrowUp') ? 1 : 0);
  if (ax) ex = ax;
  if (az) ez = az;
  const speed = PAN_SPEED / world.zoom;
  cam.vx = damp(cam.vx, ex * speed, 10, dt);
  cam.vz = damp(cam.vz, ez * speed * 1.3, 10, dt);
  if (ex || ez) cam.follow = false;
  if (Math.abs(cam.vx) + Math.abs(cam.vz) > 0.05) {
    cam.x += cam.vx * dt;
    cam.z += cam.vz * dt;
  }
  // Keep the view over the map: the camera looks north, so it sees further past the bottom edge.
  const half = bridge.map.w / 2 - 6;
  cam.x = Math.max(-half, Math.min(half, cam.x));
  cam.z = Math.max(-half, Math.min(half - 6, cam.z));
  const hero = units.find((u) => u.id === meIn(cur)?.hero);
  if (hero && cam.follow) {
    cam.x = damp(cam.x, hero.x, 6, dt);
    cam.z = damp(cam.z, hero.z, 6, dt);
  }
  canvas.style.cursor = attackMode || aiming >= 0 || aimingOrder ? 'crosshair' : 'default';
  world.aim = null;
  if (aimingOrder && hero) {
    const def: OrderDef = ORDERS[aimingOrder], t = cam.mx >= 0 ? orderTarget(aimingOrder, cam.mx, cam.my) : undefined;
    // Orders with a reach show it; a tower can be picked anywhere.
    world.aim = { x: hero.x, z: hero.z, range: def.range ? def.range + unitDef(hero.kind).radius : 0, ok: !!t, ...(t ? { at: { x: t.x, z: t.z } } : {}) };
  }
  const aimed = meIn(cur)?.abilities[aiming];
  if (hero && aimed) {
    const def = abilityDef(aimed.key), at = cam.mx >= 0 ? world.groundAt(cam.mx, cam.my) : null;
    if (targetsUnit(def)) {
      const foe = cam.mx >= 0 ? spellTarget(def, hero, cam.mx, cam.my) : undefined;
      world.aim = { x: hero.x, z: hero.z, range: def.range + unitDef(hero.kind).radius, ok: !!foe, ...(foe ? { at: { x: foe.x, z: foe.z } } : at ? { at } : {}) };
    } else {
      // Direction abilities reach toward the cursor, no further than their range.
      let spot = at;
      if (at && def.direction) {
        const d = Math.hypot(at.x - hero.x, at.z - hero.z), k = d > def.range ? def.range / d : 1;
        spot = { x: hero.x + (at.x - hero.x) * k, z: hero.z + (at.z - hero.z) * k };
      }
      world.aim = { x: hero.x, z: hero.z, range: def.range, ok: true, ...(def.radius ? { radius: def.radius } : {}), ...(def.line ? { line: true } : {}), ...(spot ? { at: spot } : {}) };
    }
  } else if (aiming >= 0) aiming = -1;
  if (!meIn(cur)?.command) aimingOrder = null;
  hud.aimingOrder = aimingOrder;
  const mine = cur.units.find((u) => u.id === meIn(cur)?.hero);
  world.intent = mine ? { ...(mine.target === undefined ? {} : { target: mine.target }), ...(mine.goal ? { goal: mine.goal } : {}) } : null;
  world.draw(dt, units, projectiles, cam);
  minimap.draw(units, meIn(cur)?.team ?? 0, meIn(cur)?.hero ?? null, world.fogShown, [world.groundAt(0, 0), world.groundAt(w, 0), world.groundAt(w, h), world.groundAt(0, h)]);
  hud.aiming = aiming;
  hud.atShop = atShop();
  hud.inBase = inBase();
  const home = bridge.map.spawns[bridge.team];
  world.zone = meIn(cur)?.command && home ? { x: home.x, z: home.z, r: RULES.commander.baseRadius, inside: hud.inBase } : null;
  hud.learning = learning;
  hud.update(dt, meIn(cur), cur.units.find((u) => u.id === meIn(cur)?.hero), cur.tick);

  const me = meIn(cur);
  const secs = Math.floor(cur.tick / TICK_RATE), clock = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  const first = RULES.firstWave * TICK_RATE, every = RULES.waveInterval * TICK_RATE;
  const nextWave = cur.tick < first ? first : first + Math.ceil((cur.tick - first) / every) * every;
  const heroLine = hero ? '' : me?.respawnAt != null ? ` · respawning in ${Math.ceil((me.respawnAt - cur.tick) / TICK_RATE)} s` : '';
  hud.setBanner(cur.winner === null || summaryShown ? '' : cur.winner === me?.team ? 'VICTORY' : 'DEFEAT');
  // The banner first, then the match summary.
  if (cur.winner !== null && !summaryShown && (endedAt ??= now) < now - 2500) {
    summaryShown = true;
    showSummary(cur.players, me, cur.winner, cur.tick);
  }
  const points = me && me.points > 0 ? ` · ${me.points} skill point${me.points > 1 ? 's' : ''}: click + or press L then Q/W/E/R` : '';
  const rival = cur.players.find((p) => p.team !== me?.team && p.heroKind);
  const foes = cur.players.filter((p) => p.team !== me?.team && p.heroKind);
  const teamKills = (mine: boolean) => cur.players.filter((p) => (p.team === me?.team) === mine).reduce((a, p) => a + p.kills, 0);
  const score = foes.length > 1
    ? ` · kills ${me?.kills ?? 0} / deaths ${me?.deaths ?? 0} · team ${teamKills(true)} – ${teamKills(false)} vs ${foes.length} ${rival?.bot ? `${BOT_LEVELS[rival.bot].name} ` : ''}bots`
    : rival
    ? ` · kills ${me?.kills ?? 0} / deaths ${me?.deaths ?? 0} vs ${unitDef(rival.heroKind!).name}${rival.bot ? ` (${BOT_LEVELS[rival.bot].name} bot)` : ''}, level ${rival.level}${rival.hero === null && rival.respawnAt !== null ? `, back in ${Math.ceil((rival.respawnAt - cur.tick) / TICK_RATE)} s` : ''}`
    : '';
  // Online: who came and went, and the connection itself.
  if (bridge instanceof NetBridge) {
    for (const n of bridge.notices.splice(0)) hud.announce(n, '#c9b98a');
    if (bridge.reconnecting) hud.announce(`${bridge.reconnecting}: reconnecting...`, '#e0a040');
    else if (bridge.closed && !shownClosed) {
      shownClosed = true;
      hud.announce(`Disconnected: ${bridge.closed}`, '#e06040');
    }
  }
  status.textContent =
    `${clock} · gold ${me?.gold ?? 0} · last hits ${me?.lastHits ?? 0}${score} · next wave in ${Math.ceil((nextWave - cur.tick) / TICK_RATE)} s${heroLine}${points}` +
    `\nRight-click: move / attack · A + click: attack-move · Q W E R: abilities · 1-6 items · B shop · S stop · H hold · Shift queues · Space: follow hero · Wheel: zoom · Arrows or middle-drag: pan`;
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

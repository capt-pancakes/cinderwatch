// Milestone S1 playtest (spec Milestone 1): two real browsers against a game
// server. The server runs in this process, so the script can set up a scene
// fast (put the heroes side by side, bring one near death), but everything the
// pages see comes over the wire. Run after `npm run build`: `npm run e2e:net`.

import { createRequire } from 'node:module';
import type { Browser, Page } from 'playwright';
import { resolve } from 'node:path';
import { RULES } from '../shared/data/rules';
import { laneMap } from '../shared/map/lane';
import { TICK_RATE } from '../shared/protocol';
import { serve } from '../server/server';

// CommonJS resolution, so a globally installed playwright (NODE_PATH) also works, as in smoke.mjs.
const { chromium } = createRequire(import.meta.url)('playwright') as { chromium: { launch(o: { args: string[] }): Promise<Browser> } };
const PAGE = 'file://' + resolve('dist/index.html');
const results: [string, boolean, string][] = [];
const check = (name: string, ok: boolean, detail = '') => {
  results.push([name, ok, detail]);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};

const server = await serve({ seed: 5, map: laneMap(5), players: [{ id: 0, team: 0, hero: 'warden' }, { id: 1, team: 1, hero: 'ranger' }] }, { port: 0 });
const sim = server.room.sim;
// Both pages keep running at full rate even though only one can have focus.
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows'] });
// The server's own record of each hero's health, tick by tick: what every page must agree with.
const history = new Map<number, number[]>();
const tick = server.room.tick.bind(server.room);
server.room.tick = () => {
  const ev = tick();
  history.set(sim.state.tick, sim.state.players.map((p) => sim.state.units.find((u) => u.id === p.hero)?.hp ?? -1));
  return ev;
};
const errors: string[] = [];

async function open(viewport: { width: number; height: number }): Promise<Page> {
  const page = await browser.newPage({ viewport });
  page.on('pageerror', (e) => errors.push(e.message));
  // tsx names the functions this script hands to page.evaluate with a __name() helper; give the page one.
  await page.addInitScript('window.__name = (f) => f;');
  await page.goto(`${PAGE}#server=ws://localhost:${server.port}&direct=1`);
  await page.waitForFunction(() => !!(window as unknown as { __cw?: unknown }).__cw, null, { timeout: 20000 });
  return page;
}
type Snap = { tick: number; players: { id: number; hero: number | null }[]; units: { id: number; hp: number; x: number; z: number }[] };
type Cw = { __cw: { bridge: { player: number; received: Snap; gaps: number; send(c: unknown): void }; latest(): { tick: number; players: { id: number; hero: number | null }[]; units: { id: number; hp: number; x: number; z: number }[] } } };
const state = (page: Page) =>
  page.evaluate(() => {
    // What this browser has been sent: the page draws it on its next frame (which, with software rendering, can be a while).
    const cw = (window as unknown as Cw).__cw, s = cw.bridge.received, me = cw.bridge.player;
    const hero = (p: number) => s.units.find((u) => u.id === s.players[p]?.hero);
    return { me, tick: s.tick, a: hero(0) ?? null, b: hero(1) ?? null };
  });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/**
 * Wait until a page has been sent the server's tick `t` (or later), then read it.
 * With software rendering a page may draw only a couple of frames a second,
 * and it reads the socket between frames, so it can trail the server by a frame.
 */
async function at(page: Page, t: number) {
  await page.waitForFunction((t) => (window as unknown as Cw).__cw.bridge.received.tick >= t, t, { timeout: 15000, polling: 50 });
  return state(page);
}
/** Frames per second the page is managing. */
const fps = (page: Page) => page.evaluate(() => new Promise<number>((done) => {
  let n = 0;
  const t0 = performance.now();
  const f = () => (++n === 5 ? done((n * 1000) / (performance.now() - t0)) : requestAnimationFrame(f));
  requestAnimationFrame(f);
}));

try {
  // A desktop window and a phone-sized one: the same game, the same messages.
  const A = await open({ width: 1920, height: 1080 });
  const B = await open({ width: 390, height: 844 });
  const [sa, sb] = [await state(A), await state(B)];
  check('each browser gets its own seat', sa.me === 0 && sb.me === 1, `A is player ${sa.me}, B is player ${sb.me}`);

  // Side by side, on the server.
  const heroes = sim.state.players.map((p) => sim.state.units.find((u) => u.id === p.hero)!);
  const [wa, rb] = heroes as [NonNullable<(typeof heroes)[0]>, NonNullable<(typeof heroes)[0]>];
  rb.x = wa.x + 3;
  rb.z = wa.z;
  await wait(500);

  // A attacks B; B does nothing.
  const bHp0 = rb.hp, bAt = { x: rb.x, z: rb.z };
  await A.evaluate((target) => {
    const cw = (window as unknown as Cw).__cw, s = cw.latest();
    cw.bridge.send({ t: 'attack', unit: s.players[0]!.hero, target });
  }, rb.id);
  await B.evaluate((unit) => (window as unknown as Cw).__cw.bridge.send({ t: 'hold', unit }), rb.id);
  await wait(3000);
  const now = sim.state.tick;
  const [a1, b1] = [await at(A, now), await at(B, now)];
  check("A's attacks lower B's health, on the server, as both see it", rb.hp < bHp0 && (b1.b?.hp ?? bHp0) < bHp0 && (a1.b?.hp ?? bHp0) < bHp0, `B ${Math.round(bHp0)} -> ${Math.round(history.get(now)![1]!)} at tick ${now}`);
  // Each page shows exactly the server's health for the tick it is showing.
  const agree = (s: typeof a1) => s.a?.hp === history.get(s.tick)?.[0] && s.b?.hp === history.get(s.tick)?.[1];
  check("both browsers show exactly the server's health for their tick", agree(a1) && agree(b1), `A at tick ${a1.tick}: ${a1.a?.hp?.toFixed(1)}/${a1.b?.hp?.toFixed(1)}; server ${history.get(a1.tick)?.map((h) => h.toFixed(1))}`);
  // Every tick reaches each page, in order. (How far behind a page reads depends on how fast it can draw: reported, not judged.)
  const gaps = [await A.evaluate(() => (window as unknown as Cw).__cw.bridge.gaps), await B.evaluate(() => (window as unknown as Cw).__cw.bridge.gaps)];
  check('every tick reaches both browsers, in order', gaps[0] === 0 && gaps[1] === 0, `out-of-order ticks: ${gaps.join(', ')}`);
  const [fa, fb] = [await fps(A), await fps(B)];
  const lagOf = async (page: Page) => {
    const t = sim.state.tick;
    return Math.max(0, t - (await state(page)).tick);
  };
  console.log(`INFO  pages draw ${fa.toFixed(1)} and ${fb.toFixed(1)} frames/s here (software rendering); they read ${await lagOf(A)} and ${await lagOf(B)} ticks behind the server`);
  // Holding means standing its ground (it may still shoot back at what is in reach): it never moved, on the server.
  const moved = Math.hypot(rb.x - bAt.x, rb.z - bAt.z);
  check('B held its ground: it never moved, though under attack', moved < 0.01, `moved ${moved.toFixed(3)} units`);

  // A stands down; B is healed (on the server) for what follows.
  await A.evaluate((unit) => (window as unknown as Cw).__cw.bridge.send({ t: 'stop', unit }), wa.id);
  await wait(300);
  // B may have died and come back as a new unit meanwhile.
  const bNow = () => sim.state.units.find((u) => u.id === sim.state.players[1]!.hero);
  for (let i = 0; i < 400 && !bNow(); i++) await wait(50);
  bNow()!.hp = 500;
  await at(B, sim.state.tick);

  // A client that lies about B's health: the next snapshot puts it right.
  await B.evaluate(() => {
    const cw = (window as unknown as Cw).__cw;
    for (const s of [cw.latest(), cw.bridge.received]) {
      const me = s.units.find((u) => u.id === s.players[1]!.hero);
      if (me) me.hp = 99999;
    }
  });
  const lied = await at(B, sim.state.tick + 2);
  check('a client editing its own health changes nothing', lied.b !== null && lied.b.hp === history.get(lied.tick)?.[1] && bNow()!.hp <= 500, `B's screen ${Math.round(lied.b?.hp ?? -1)}, server ${Math.round(history.get(lied.tick)?.[1] ?? -1)}`);

  // Kill B: it dies for both, and comes back when the server's timer says.
  // A lands the killing blow (B beside A again: it may have respawned at its base).
  bNow()!.x = wa.x + 3;
  bNow()!.z = wa.z;
  bNow()!.hp = 1;
  await A.evaluate(([unit, target]) => (window as unknown as Cw).__cw.bridge.send({ t: 'attack', unit, target }), [wa.id, bNow()!.id]);
  let diedAt = -1;
  for (let i = 0; i < 200 && diedAt < 0; i++) {
    await wait(50);
    if (sim.state.players[1]!.hero === null) diedAt = sim.state.tick;
  }
  const level = sim.state.players[1]!.level;
  const wantTicks = Math.round((RULES.respawn + RULES.respawnPerLevel * level) * TICK_RATE);
  const [goneA, goneB] = [await at(A, diedAt), await at(B, diedAt)];
  check('B dies, and both browsers see it', diedAt > 0 && goneA.b === null && goneB.b === null, `died at tick ${diedAt}`);
  let backAt = -1;
  for (let i = 0; i < 600 && backAt < 0; i++) {
    await wait(25);
    if (sim.state.players[1]!.hero !== null) backAt = sim.state.tick;
  }
  check('B respawns on time (±1 tick)', Math.abs(backAt - diedAt - wantTicks) <= 1, `after ${backAt - diedAt} ticks, rule says ${wantTicks}`);
  const back = await at(B, backAt);
  check("B's browser shows it back", back.b !== null && back.b.hp > 0);
  check('no page errors', errors.length === 0, errors.join(' | '));
} finally {
  await browser.close();
  await server.close();
}
const failed = results.filter((r) => !r[1]).length;
console.log(failed ? `${failed} FAILED` : `all ${results.length} passed`);
process.exit(failed ? 1 : 0);

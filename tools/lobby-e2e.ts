// Milestone S6 playtest (spec Milestone 6): real browsers through the lobby.
// One page makes a room, a second enters it by the code, they take slots and
// heroes, the host starts, and both play. Then the second page reloads mid-
// match and must get its own hero back. Run after `npm run build`: `npm run e2e:lobby`.

import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import type { Browser, Page } from 'playwright';
import { resolve } from 'node:path';
import { serveLobby } from '../server/server';

const { chromium } = createRequire(import.meta.url)('playwright') as { chromium: { launch(o: { args: string[] }): Promise<Browser> } };
const PAGE = 'file://' + resolve('dist/index.html');
const SHOTS = process.argv[2];
let failed = 0;
const check = (name: string, ok: boolean, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};

const server = await serveLobby({ port: 0 });
const URL = `ws://localhost:${server.port}`;
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows'] });
const errors: string[] = [];
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

async function open(hash: string): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript('window.__name = (f) => f;');
  await page.goto(`${PAGE}#server=${URL}${hash}`);
  return page;
}
type Cw = { __cw?: { bridge: { player: number; received: { tick: number } } } };
const inMatch = (page: Page) => page.waitForFunction(() => !!(window as unknown as Cw).__cw, null, { timeout: 30000 });
const me = (page: Page) => page.evaluate(() => (window as unknown as Cw).__cw!.bridge.player);
const tickOf = (page: Page) => page.evaluate(() => (window as unknown as Cw).__cw!.bridge.received.tick);

try {
  // Ann makes a room.
  const ann = await open('');
  await ann.fill('.lobby-input:not(.code)', 'Ann');
  await ann.click('text=Create a room');
  await ann.waitForSelector('.lobby-code b');
  const code = (await ann.textContent('.lobby-code b'))!.trim();
  check('a room is created with a four-letter code', /^[A-Z]{4}$/.test(code), code);
  check('the page address carries the room', ann.url().includes(`room=${code}`));

  // Bo opens the shared link.
  const bo = await open(`&room=${code}`);
  await bo.waitForSelector('.lobby-code b');
  await ann.waitForFunction(() => document.querySelectorAll('.lobby-slot:not(.open)').length === 2);
  check('both see each other in the room', (await ann.locator('.lobby-slot:not(.open)').count()) === 2);

  // Bo moves to the East side's Commander slot and picks the Puppeteer; Ann picks the Ranger.
  await bo.click('.lobby-side:nth-child(2) .lobby-slot.open >> nth=0');
  await bo.waitForSelector('.lobby-side:nth-child(2) .lobby-slot.you');
  await bo.click('.lobby-heroes >> text=Puppeteer');
  await ann.click('.lobby-heroes >> text=Ranger');
  await ann.waitForFunction(() => [...document.querySelectorAll('.lobby-slot .hero')].map((e) => e.textContent).join(',').includes('Puppeteer'));
  await shot(ann, 'lobby');
  check('only the host has the start button', (await ann.locator('.lobby-start').count()) === 1 && (await bo.locator('.lobby-start').count()) === 0);

  await ann.click('.lobby-start');
  await Promise.all([inMatch(ann), inMatch(bo)]);
  const [pa, pb] = [await me(ann), await me(bo)];
  const room = server.lobby.rooms.get(code)!.room!;
  check('both pages are in the match as their own slots', pa === 1 && pb === 3, `Ann ${pa}, Bo ${pb}`);
  check('their picks are their heroes', room.sim.state.players[1]!.heroKind === 'ranger' && room.sim.state.players[3]!.heroKind === 'puppeteer');
  check('bots fill the other four slots', room.sim.state.players.filter((p) => p.bot).length === 4);
  await bo.waitForFunction(() => (window as unknown as Cw).__cw!.bridge.received.tick > 60, null, { timeout: 30000 });
  await shot(bo, 'match');

  // Bo's page reloads mid-match: the same seat, the same hero.
  const heroBefore = room.sim.state.players[3]!.hero;
  await bo.reload();
  await inMatch(bo);
  check('after a reload, Bo is back in the same seat', (await me(bo)) === 3);
  check('with the same hero, and in control again', room.sim.state.players[3]!.hero === heroBefore && !room.sim.state.players[3]!.away);
  const t0 = await tickOf(bo);
  await bo.waitForFunction((t) => (window as unknown as Cw).__cw!.bridge.received.tick > t + 30, t0, { timeout: 30000 });
  check('and the match keeps coming', true);
} catch (e) {
  check('the walk-through ran to the end', false, String(e));
}
check('no page errors', errors.length === 0, errors.join(' | '));
await browser.close();
await server.close();
process.exit(failed ? 1 : 0);

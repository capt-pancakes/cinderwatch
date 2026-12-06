// The HUD: hero portrait, health and mana, the ability bar, the match line,
// short messages, and the hero picker. Plain DOM, styled in index.html.
//
// It only reads snapshots and calls back into main.ts; it never talks to the backend.

import { abilityDef, abilityText, atLevel, maxAbilityLevel } from '../shared/data/abilities';
import { BOT_LEVELS, type BotLevel } from '../shared/data/bots';
import { INVENTORY_SIZE, ITEMS, itemDef, type ItemKey, type ItemTier } from '../shared/data/items';
import { abilityLevelCap, buybackCost, MAX_LEVEL, RULES } from '../shared/data/rules';
import { ORDERS, orderRank, ordersOf, type OrderDef, type OrderKey } from '../shared/data/orders';
import { UNITS, unitDef, type Archetype } from '../shared/data/units';
import type { PlayerState, UnitState } from '../shared/protocol';
import { BIOMES } from './biomes';

export const KEYS = ['Q', 'W', 'E', 'R'] as const;

export interface HudHandlers {
  /** The player pressed an ability button (as if pressing its key). */
  cast(slot: number): void;
  /** The player clicked a learn (+) button. */
  learn(slot: number): void;
  /** Use the item in an inventory slot (click or 1-6). */
  use(slot: number): void;
  /** Sell an inventory slot (right-click). */
  sell(slot: number): void;
  buy(item: ItemKey): void;
  /** Dead: pay to come back now. */
  buyback(): void;
  /** Commanders: give an order (lane orders go down `lane`; targeted ones start aiming). */
  order(key: OrderKey, lane: number): void;
}

/** What the lanes are called on screen: lane 0 runs along the top of the map, lane 1 the bottom. */
export const LANE_NAMES = ['Top', 'Bottom'] as const;
/** Commander keys: X picks the lane for lane orders; the orders themselves, in panel order. */
export const COMMAND_KEYS = { lane: 'x', orders: ['z', 'c', 'v', 't', 'g', 'f'] } as const;

export const ITEM_KEYS = ['1', '2', '3', '4', '5', '6'] as const;
/** Buffs worth naming under the portrait: the camp buffs and the boss's. */
export const BUFF_NAMES: Record<string, string> = {
  might: `Might: +${RULES.campBuffs.might * 100}% damage`,
  fleet: `Fleet: +${RULES.campBuffs.fleet * 100}% speed`,
  ironhide: 'Ironhide: +armor',
  jotunsFrost: "Jotun's Frost",
};
const TIERS: [ItemTier, string][] = [['consumable', 'Consumables'], ['basic', 'Basic'], ['advanced', 'Advanced']];
/** A short tag for an item's slot, from its name: "Iron Blade" → "IB". */
const initials = (name: string) => name.split(/\s+/).map((w) => w[0]).join('').slice(0, 3);

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, parent?: HTMLElement): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  parent?.appendChild(e);
  return e;
};

interface Slot {
  root: HTMLButtonElement;
  name: HTMLElement;
  cost: HTMLElement;
  pips: HTMLElement;
  shade: HTMLElement;
  count: HTMLElement;
  plus: HTMLButtonElement;
}

export class Hud {
  private readonly root = el('div', 'hud');
  private readonly portrait: HTMLElement;
  private readonly heroName: HTMLElement;
  private readonly heroLevel: HTMLElement;
  private readonly xpFill: HTMLElement;
  private readonly hpFill: HTMLElement;
  private readonly hpText: HTMLElement;
  private readonly mpFill: HTMLElement;
  private readonly mpText: HTMLElement;
  private readonly rebuy: HTMLButtonElement;
  private readonly buffLine: HTMLElement;
  private readonly slots: Slot[] = [];
  private readonly tip = el('div', 'hud-tip');
  private readonly toastEl = el('div', 'hud-toast');
  private readonly banner = el('div', 'hud-banner');
  private readonly news = el('div', 'hud-news');
  private newsT = 0;
  private readonly gold: HTMLElement;
  private readonly bag: { root: HTMLButtonElement; name: HTMLElement; charges: HTMLElement }[] = [];
  private readonly shopBtn: HTMLButtonElement;
  private readonly shop = el('div', 'shop');
  private readonly shopNote: HTMLElement;
  private readonly wares = new Map<ItemKey, HTMLButtonElement>();
  private toastT = 0;
  private tipSlot = -1;
  /** An item under the pointer: in the bag (a slot number) or the shop (a key). */
  private tipItem: { slot?: number; key?: ItemKey; at: HTMLElement } | null = null;
  /** Whether the player can shop right now (set by main.ts). */
  atShop = false;
  /** Commanders: whether it stands in its base zone, where it can spawn (set by main.ts). */
  inBase = false;
  private readonly abilityRow: HTMLElement;
  private readonly command: HTMLElement;
  private readonly cmd: { chest: HTMLElement; lane: HTMLButtonElement; row: HTMLElement; orders: { key: OrderKey; b: HTMLButtonElement }[]; arch: string | undefined; note: HTMLElement };
  /** Commanders: the lane that lane orders go down (X switches it). */
  orderLane = 0;
  /** Commanders: the order being aimed at a unit, or null (set by main.ts). */
  aimingOrder: OrderKey | null = null;
  private last: { p?: PlayerState; hero?: UnitState } = {};
  private updateCommand(p: PlayerState, tick: number): void {
    const c = p.command!, k = COMMAND_KEYS, ui = this.cmd;
    const arch = unitDef(p.heroKind ?? 'bastion').hero?.archetype;
    if (ui.arch !== arch) this.buildOrders(arch);
    ui.chest.textContent = `War chest ${Math.floor(p.gold)}${arch === 'boneherd' ? ` · Corpses ${c.corpses}` : ''}`;
    ui.lane.textContent = `${k.lane.toUpperCase()} Lane: ${LANE_NAMES[this.orderLane] ?? this.orderLane}`;
    ui.lane.title = 'The lane your units go down (X switches it)';
    const secs = (at: number | undefined) => Math.max(0, Math.ceil(((at ?? 0) - tick) / 30));
    ui.orders.forEach(({ key, b }, i) => {
      const def: OrderDef = ORDERS[key], rank = orderRank(def, p.level), wait = secs(c.ready[key]);
      const laneWait = def.spawn ? secs(c.laneAt[this.orderLane]) : 0;
      const price = def.resource === 'corpses' ? `${def.cost} corpses` : `${def.cost}`;
      const hot = (k.orders[i] ?? '').toUpperCase();
      b.textContent = rank === 0 ? `${hot} ${def.name} · level ${def.level}` : wait > 0 ? `${hot} ${def.name} · ${wait} s` : laneWait > 0 ? `${hot} ${def.name} · lane ${laneWait} s` : `${hot} ${def.name} · ${price}`;
      b.title = def.text + (def.spawn ? ` Only from your base; a lane takes one of your spawns every ${RULES.commander.laneCooldown} s.` : '');
      const short = def.resource === 'corpses' ? c.corpses < def.cost : p.gold < def.cost;
      b.disabled = rank === 0 || wait > 0 || short || (!!def.spawn && (!this.inBase || laneWait > 0));
      b.classList.toggle('on', this.aimingOrder === key);
    });
    ui.note.textContent = this.aimingOrder ? `${ORDERS[this.aimingOrder].name}: click a target (right-click or Esc cancels)` : this.inBase ? `Units go down the ${LANE_NAMES[this.orderLane] ?? ''} lane` : 'Out of base: units only from your base; other orders work anywhere';
    ui.note.classList.toggle('away', !this.inBase && !this.aimingOrder);
  }

  /** A button per order in this Commander's kit. */
  private buildOrders(arch: Archetype | undefined): void {
    const ui = this.cmd;
    ui.row.replaceChildren();
    ui.orders = ordersOf(arch).map((key) => {
      const b = el('button', 'cmd-btn', ui.row);
      b.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.on.order(key, this.orderLane);
      });
      return { key, b };
    });
    ui.arch = arch;
  }

  /** Commanders: switch the lane that lane orders go down. */
  nextLane(): void {
    this.orderLane = (this.orderLane + 1) % LANE_NAMES.length;
  }

  /** The slot being aimed, highlighted. */
  aiming = -1;
  learning = false;

  constructor(private readonly on: HudHandlers) {
    document.body.append(this.root, this.shop, this.tip, this.toastEl, this.banner, this.news);
    const bar = el('div', 'hud-bar', this.root);

    this.portrait = el('div', 'hud-portrait', bar);
    const head = el('div', 'hud-head', this.portrait);
    this.heroName = el('span', 'hud-name', head);
    this.heroLevel = el('span', 'hud-level', head);
    const xp = el('div', 'hud-xp', this.portrait);
    this.xpFill = el('div', 'fill', xp);
    const hp = el('div', 'hud-meter hp', this.portrait);
    this.hpFill = el('div', 'fill', hp);
    this.hpText = el('span', 'txt', hp);
    const mp = el('div', 'hud-meter mp', this.portrait);
    this.mpFill = el('div', 'fill', mp);
    this.mpText = el('span', 'txt', mp);
    this.buffLine = el('div', 'hud-buffs', this.portrait);
    this.rebuy = el('button', 'hud-rebuy', this.portrait);
    this.rebuy.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.on.buyback();
    });

    const row = (this.abilityRow = el('div', 'hud-abilities', bar));
    KEYS.forEach((key, i) => {
      const cell = el('div', 'hud-cell', row);
      const plus = el('button', 'hud-plus', cell);
      plus.textContent = '+';
      plus.title = `Learn (L, then ${key})`;
      plus.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.on.learn(i);
      });
      const root = el('button', 'hud-slot', cell);
      el('span', 'key', root).textContent = key;
      const name = el('span', 'name', root);
      const cost = el('span', 'cost', root);
      const pips = el('span', 'pips', root);
      const shade = el('span', 'shade', root);
      const count = el('span', 'count', root);
      root.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.on.cast(i);
      });
      root.addEventListener('pointerenter', () => (this.tipSlot = i));
      root.addEventListener('pointerleave', () => {
        if (this.tipSlot === i) this.tipSlot = -1;
      });
      this.slots.push({ root, name, cost, pips, shade, count, plus });
    });
    // The Commander's panel, beside its spells: the war chest, auto-spawn, manual waves, the beacon.
    this.command = el('div', 'hud-command', bar);
    const head1 = el('div', 'cmd-row', this.command);
    const chest = el('span', 'cmd-chest', head1);
    const lane = el('button', 'cmd-btn', head1);
    const orderRow = el('div', 'cmd-row cmd-orders', this.command);
    const note = el('div', 'cmd-note', this.command);
    this.cmd = { chest, lane, row: orderRow, orders: [], arch: undefined, note };
    lane.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.nextLane();
    });
    this.command.style.display = 'none';

    // The bag: gold, six slots, the shop button.
    const side = el('div', 'hud-side', bar);
    const top = el('div', 'hud-goldrow', side);
    this.gold = el('span', 'hud-gold', top);
    this.shopBtn = el('button', 'hud-shopbtn', top);
    this.shopBtn.textContent = 'Shop (B)';
    this.shopBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.toggleShop();
    });
    const grid = el('div', 'hud-bag', side);
    for (let i = 0; i < INVENTORY_SIZE; i++) {
      const root = el('button', 'hud-item empty', grid);
      el('span', 'key', root).textContent = ITEM_KEYS[i]!;
      const name = el('span', 'name', root);
      const charges = el('span', 'charges', root);
      root.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.on.use(i);
      });
      root.addEventListener('contextmenu', (ev) => {
        ev.preventDefault();
        this.on.sell(i);
      });
      this.hoverTip(root, { slot: i });
      this.bag.push({ root, name, charges });
    }

    // The shop panel.
    const shopHead = el('div', 'shop-head', this.shop);
    el('b', '', shopHead).textContent = 'Shop';
    this.shopNote = el('span', 'dim', shopHead);
    const close = el('button', 'shop-close', shopHead);
    close.textContent = '×';
    close.addEventListener('click', () => this.toggleShop(false));
    for (const [tier, label] of TIERS) {
      el('div', 'shop-tier', this.shop).textContent = label;
      const row = el('div', 'shop-row', this.shop);
      for (const key of Object.keys(ITEMS) as ItemKey[]) {
        const d = itemDef(key);
        if (d.tier !== tier) continue;
        const b = el('button', 'shop-item', row);
        el('span', 'name', b).textContent = d.name;
        el('span', 'cost', b).textContent = String(d.cost);
        b.addEventListener('click', () => this.on.buy(key));
        this.hoverTip(b, { key });
        this.wares.set(key, b);
      }
    }
    el('div', 'shop-foot dim', this.shop).textContent = 'Click to buy · right-click a bag slot to sell for half · 1-6 use';

    // Clicks on the HUD are not orders on the map.
    for (const ev of ['pointerdown', 'contextmenu', 'wheel'] as const) {
      this.root.addEventListener(ev, (e) => e.stopPropagation());
      this.shop.addEventListener(ev, (e) => e.stopPropagation());
    }
    this.shop.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private hoverTip(at: HTMLElement, what: { slot?: number; key?: ItemKey }): void {
    at.addEventListener('pointerenter', () => (this.tipItem = { ...what, at }));
    at.addEventListener('pointerleave', () => {
      if (this.tipItem?.at === at) this.tipItem = null;
    });
  }

  get shopOpen(): boolean {
    return this.shop.classList.contains('open');
  }

  toggleShop(open = !this.shopOpen): void {
    this.shop.classList.toggle('open', open);
    if (!open && this.tipItem?.key) this.tipItem = null;
  }

  toast(text: string): void {
    this.toastEl.textContent = text;
    this.toastT = 1.6;
  }

  /** News for everyone (the boss woke, or fell), across the top for a few seconds. */
  announce(text: string, color: string): void {
    this.news.textContent = text;
    this.news.style.color = color;
    this.newsT = 5;
  }

  /** A big line across the middle (victory, defeat), or '' to clear. */
  setBanner(text: string): void {
    this.banner.textContent = text;
    this.banner.style.display = text ? 'block' : 'none';
  }

  update(dt: number, p: PlayerState | undefined, hero: UnitState | undefined, tick: number): void {
    this.toastT -= dt;
    this.toastEl.style.opacity = String(Math.max(0, Math.min(1, this.toastT * 2)));
    this.newsT -= dt;
    this.news.style.opacity = String(Math.max(0, Math.min(1, this.newsT)));
    this.last = { p, hero };
    if (!p?.heroKind) {
      this.root.style.display = 'none';
      return;
    }
    this.root.style.display = '';
    const def = unitDef(p.heroKind);
    this.heroName.textContent = def.name;
    this.heroLevel.textContent = `Level ${p.level}`;
    const t = RULES.xpTable, lo = t[p.level - 1] ?? 0, hi = t[p.level];
    this.xpFill.style.width = `${hi === undefined ? 100 : (100 * (p.xp - lo)) / (hi - lo)}%`;
    this.portrait.title = hi === undefined ? `Level ${MAX_LEVEL}` : `${Math.floor(p.xp)} / ${hi} experience`;

    if (hero) {
      this.hpFill.style.width = `${(100 * hero.hp) / hero.hpMax}%`;
      this.hpText.textContent = `${Math.ceil(hero.hp)} / ${Math.round(hero.hpMax)}`;
      this.mpFill.style.width = `${hero.manaMax ? (100 * hero.mana) / hero.manaMax : 0}%`;
      this.mpText.textContent = `${Math.floor(hero.mana)} / ${Math.round(hero.manaMax)}`;
      this.portrait.classList.remove('dead');
    } else {
      this.hpFill.style.width = '0%';
      this.hpText.textContent = p.respawnAt !== null ? `Back in ${Math.ceil((p.respawnAt - tick) / 30)} s` : '';
      this.mpFill.style.width = '0%';
      this.mpText.textContent = '';
      this.portrait.classList.add('dead');
    }
    // The hero's camp buff (or the boss's), by name.
    const buffs = hero ? hero.buffs.filter((b) => b in BUFF_NAMES).map((b) => BUFF_NAMES[b]) : [];
    this.buffLine.textContent = buffs.join(' · ');
    this.buffLine.style.display = buffs.length ? '' : 'none';
    // Buyback, while dead.
    const dead = !hero && p.respawnAt !== null;
    this.rebuy.style.display = dead ? '' : 'none';
    if (dead) {
      const cost = buybackCost(p.level, tick), wait = Math.ceil((p.buybackAt - tick) / 30);
      this.rebuy.disabled = wait > 0 || p.gold < cost;
      this.rebuy.textContent = wait > 0 ? `Buyback ready in ${wait} s` : `Buy back now · ${cost} gold`;
    }

    // Commanders have spells too: their panel sits beside the ability bar.
    this.command.style.display = p.command ? '' : 'none';
    this.root.classList.toggle('commanding', !!p.command);
    if (p.command) this.updateCommand(p, tick);

    // Heroes with fewer than four abilities (the Vanguard, Commanders) leave the rest of the bar out.
    this.slots.forEach((s, i) => (s.root.parentElement!.style.display = i < p.abilities.length ? '' : 'none'));
    this.abilityRow.style.display = p.abilities.length ? '' : 'none';
    p.abilities.forEach((a, i) => {
      const s = this.slots[i]!, ad = abilityDef(a.key), max = maxAbilityLevel(ad);
      s.name.textContent = ad.name;
      const cost = a.level ? atLevel(ad.mana, a.level) : atLevel(ad.mana, 1);
      s.cost.textContent = ad.innate ? 'innate' : ad.targeting === 'passive' ? 'passive' : String(cost);
      // Innate passives have one level, on from the start: no pips to fill.
      s.pips.textContent = ad.innate ? '' : '●'.repeat(a.level) + '○'.repeat(max - a.level);
      const cdMax = a.level ? atLevel(ad.cooldown, a.level) : 0;
      const frac = a.cd > 0 && cdMax > 0 ? a.cd / cdMax : 0;
      s.shade.style.background = frac > 0 ? `conic-gradient(rgba(4,5,9,.78) ${frac * 360}deg, transparent 0)` : '';
      s.count.textContent = a.cd > 0 ? (a.cd >= 1 ? String(Math.ceil(a.cd)) : a.cd.toFixed(1)) : '';
      const noMana = !!hero && ad.targeting !== 'passive' && hero.mana < cost;
      s.root.classList.toggle('unlearned', a.level === 0);
      s.root.classList.toggle('nomana', a.level > 0 && noMana);
      s.root.classList.toggle('aiming', this.aiming === i);
      s.root.classList.toggle('passive', ad.targeting === 'passive');
      s.root.classList.toggle('cooling', a.cd > 0);
      const can = !ad.innate && p.points > 0 && a.level < max && a.level < abilityLevelCap(p.level, !!ad.ult);
      s.plus.style.visibility = can ? 'visible' : 'hidden';
      s.plus.classList.toggle('pulse', this.learning);
    });

    this.gold.textContent = `${p.gold} gold`;
    this.shopBtn.classList.toggle('here', this.atShop);
    p.items.forEach((it, i) => {
      const b = this.bag[i]!;
      b.root.classList.toggle('empty', !it);
      if (!it) {
        b.name.textContent = '';
        b.charges.textContent = '';
        b.root.dataset.tier = '';
        return;
      }
      const d = itemDef(it.key);
      b.name.textContent = initials(d.name);
      b.charges.textContent = d.maxCharges ? String(it.charges) : '';
      b.root.dataset.tier = d.tier;
      b.root.classList.toggle('usable', !!d.use);
    });
    if (this.shopOpen) {
      this.shopNote.textContent = this.atShop ? `${p.gold} gold` : 'Return to your base to buy';
      const room = p.items.includes(null);
      for (const [key, b] of this.wares) {
        const d = itemDef(key);
        const stacks = !!d.maxCharges && p.items.some((it) => it?.key === key && it.charges < d.maxCharges!);
        b.classList.toggle('poor', p.gold < d.cost);
        b.disabled = !this.atShop || p.gold < d.cost || (!room && !stacks);
      }
    }

    if (this.tipItem) {
      const t = this.tipItem, it = t.slot !== undefined ? p.items[t.slot] : null, key = t.key ?? it?.key;
      if (key) {
        const d = itemDef(key), r = t.at.getBoundingClientRect();
        const lines = [`<b>${d.name}</b> <span class="dim">${d.tier} · ${d.cost} gold</span>`, d.blurb];
        if (it && d.maxCharges) lines.push(`<span class="dim">${it.charges} of ${d.maxCharges} charges</span>`);
        if (t.slot !== undefined) lines.push(`<span class="dim">${d.use ? `${ITEM_KEYS[t.slot]} or click: use · ` : ''}right-click at base: sell for ${Math.floor(d.cost * Math.max(1, it?.charges ?? 0) * RULES.sellBack)}</span>`);
        this.tip.innerHTML = lines.join('<br>');
        this.tip.style.display = 'block';
        this.tip.style.left = `${Math.max(8, Math.min(window.innerWidth - 300, r.left + r.width / 2 - 140))}px`;
        this.tip.style.bottom = `${window.innerHeight - r.top + 8}px`;
        return;
      }
    }

    if (this.tipSlot >= 0 && p.abilities[this.tipSlot]) {
      const a = p.abilities[this.tipSlot]!, ad = abilityDef(a.key), lvl = Math.max(1, a.level);
      const r = this.slots[this.tipSlot]!.root.getBoundingClientRect();
      const lines = [
        `<b>${ad.name}</b> <span class="dim">${KEYS[this.tipSlot]}${ad.ult ? ' · ultimate' : ''}${ad.innate ? ' · innate passive' : a.level ? ` · level ${a.level}` : ' · not learned'}</span>`,
        abilityText(a.key, lvl),
      ];
      if (ad.targeting !== 'passive') lines.push(`<span class="dim">Mana ${atLevel(ad.mana, lvl)} · cooldown ${atLevel(ad.cooldown, lvl)} s${ad.range ? ` · range ${ad.range}` : ''}</span>`);
      this.tip.innerHTML = lines.join('<br>');
      this.tip.style.display = 'block';
      this.tip.style.left = `${Math.max(8, Math.min(window.innerWidth - 300, r.left + r.width / 2 - 140))}px`;
      this.tip.style.bottom = `${window.innerHeight - r.top + 34}px`;
    } else this.tip.style.display = 'none';
  }

  /** The current player state, as last shown. */
  get player(): PlayerState | undefined {
    return this.last.p;
  }
}

/** A player's net worth: gold in hand plus what its items cost. */
export const netWorth = (p: PlayerState): number => p.gold + p.items.reduce((a, it) => a + (it ? itemDef(it.key).cost * Math.max(1, it.charges) : 0), 0);

/**
 * The end-of-match screen: who won, how long it took, and a line per player.
 * "Keep looking" closes it (the map stays as it ended); "Play again" reloads.
 */
export function showSummary(players: readonly PlayerState[], me: PlayerState | undefined, winner: number, tick: number): void {
  const wrap = el('div', 'summary');
  document.body.appendChild(wrap);
  for (const ev of ['pointerdown', 'contextmenu', 'wheel'] as const) wrap.addEventListener(ev, (e) => e.stopPropagation());
  const won = winner === me?.team;
  const box = el('div', 'summary-box', wrap);
  const h = el('h1', won ? 'won' : 'lost', box);
  h.textContent = won ? 'Victory' : 'Defeat';
  const secs = Math.floor(tick / 30);
  el('p', 'dim', box).textContent = `${won ? 'You destroyed their core' : 'Your core has fallen'} after ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;

  const myTeam = me?.team ?? 0;
  for (const team of [myTeam, 1 - myTeam]) {
    const side = players.filter((p) => p.team === team && p.heroKind);
    if (!side.length) continue;
    el('div', 'summary-side', box).textContent = `${team === myTeam ? 'Your side' : 'Enemy side'}${team === winner ? ' · winner' : ''}`;
    const table = el('table', 'summary-table', box);
    const head = el('tr', '', table);
    for (const c of ['Hero', 'Level', 'K / D', 'Last hits', 'Hero damage', 'Building damage', 'Net worth', 'Items']) el('th', '', head).textContent = c;
    const best = (f: (p: PlayerState) => number) => Math.max(...players.filter((p) => p.heroKind).map(f));
    for (const p of side) {
      const tr = el('tr', p.id === me?.id ? 'me' : '', table);
      const who = el('td', '', tr);
      el('b', '', who).textContent = unitDef(p.heroKind!).name;
      el('span', 'dim', who).textContent = p.id === me?.id ? ' you' : p.bot ? ` ${BOT_LEVELS[p.bot].name} bot` : '';
      const cell = (v: number, top: boolean, text = String(Math.round(v))) => {
        const td = el('td', top && v > 0 ? 'top' : '', tr);
        td.textContent = text;
      };
      cell(p.level, false);
      el('td', '', tr).textContent = `${p.kills} / ${p.deaths}`;
      cell(p.lastHits, p.lastHits === best((q) => q.lastHits));
      cell(p.heroDamage, p.heroDamage === best((q) => q.heroDamage));
      cell(p.buildingDamage, p.buildingDamage === best((q) => q.buildingDamage));
      cell(netWorth(p), netWorth(p) === best(netWorth));
      const items = el('td', 'items', tr);
      for (const it of p.items) {
        const chip = el('span', `chip ${it ? itemDef(it.key).tier : 'empty'}`, items);
        if (!it) continue;
        chip.textContent = initials(itemDef(it.key).name);
        chip.title = itemDef(it.key).name;
      }
    }
  }
  const row = el('div', 'summary-buttons', box);
  const look = el('button', '', row);
  look.textContent = 'Keep looking';
  look.addEventListener('click', () => wrap.remove());
  const again = el('button', 'primary', row);
  again.textContent = 'Play again';
  again.addEventListener('click', () => location.reload());
}

export interface Pick {
  hero: string;
  /** The bots' difficulty, or null for an empty enemy side. */
  bot: BotLevel | null;
  /** Heroes per side: 1 (you against one bot) or 3 (you and two bot allies against three). */
  size: 1 | 3;
  /** The map's look (index into BIOMES), or null for a random one. */
  biome: number | null;
}

/** The hero picker: resolves with the chosen hero and opponent. `bot` is the opponent selected at first. */
export function pickHero(bot: BotLevel | null = 'normal', size: 1 | 3 = 1, biome: number | null = null): Promise<Pick> {
  const heroes = Object.entries(UNITS).filter(([, d]) => 'hero' in d && d.hero);
  return new Promise((resolve) => {
    document.getElementById('load')?.remove(); // the picker has its own title
    const wrap = el('div', 'picker');
    document.body.appendChild(wrap);
    el('h1', '', wrap).textContent = 'Bannerfall';
    el('p', 'dim', wrap).textContent = 'Choose the match, your opponents and the map, then your hero or Commander';
    // Online play: rooms and lobbies on a game server (`npm run server`), by default on this host's port 8787.
    const online = el('button', 'picker-foe lobby-online', wrap);
    online.textContent = 'Play online with friends';
    online.title = 'Make a room and share its code, or enter a friend\'s (needs a game server: npm run server)';
    online.addEventListener('click', () => {
      const h = new URLSearchParams(location.hash.slice(1));
      h.set('server', `ws://${location.hostname || 'localhost'}:8787`);
      location.hash = h.toString();
      location.reload();
    });
    const sizes = el('div', 'picker-foes', wrap);
    const sizeOptions: [1 | 3, string][] = [[1, '1 v 1'], [3, '3 v 3, with two bot allies']];
    const sizeButtons = sizeOptions.map(([n, label]) => {
      const b = el('button', 'picker-foe', sizes);
      b.textContent = label;
      b.addEventListener('click', () => {
        size = n;
        sizeButtons.forEach((o, i) => o.classList.toggle('on', sizeOptions[i]![0] === size));
      });
      b.classList.toggle('on', n === size);
      return b;
    });
    const foes = el('div', 'picker-foes', wrap);
    const options: [BotLevel | null, string][] = [...(Object.keys(BOT_LEVELS) as BotLevel[]).map((k): [BotLevel, string] => [k, `${BOT_LEVELS[k].name} bot`]), [null, 'Nobody']];
    const buttons = options.map(([level, label]) => {
      const b = el('button', 'picker-foe', foes);
      b.textContent = label;
      b.addEventListener('click', () => {
        bot = level;
        buttons.forEach((o, i) => o.classList.toggle('on', options[i]![0] === bot));
      });
      b.classList.toggle('on', level === bot);
      return b;
    });
    const looks = el('div', 'picker-foes', wrap);
    const lookOptions: [number | null, string, string][] = [...BIOMES.map((b, i): [number, string, string] => [i, b.name, b.blurb]), [null, 'Random map', 'Any of the five']];
    const lookButtons = lookOptions.map(([i, label, tip]) => {
      const b = el('button', 'picker-foe', looks);
      b.textContent = label;
      b.title = tip;
      b.addEventListener('click', () => {
        biome = i;
        lookButtons.forEach((o, k) => o.classList.toggle('on', lookOptions[k]![0] === biome));
      });
      b.classList.toggle('on', i === biome);
      return b;
    });
    // Fighters, then Commanders (each side of three has one Commander and two Fighters).
    const fighters = el('div', 'picker-row', wrap);
    el('p', 'dim picker-label', wrap).textContent = 'Or command your side: hold the base and buy its waves (always three a side)';
    const commanders = el('div', 'picker-row', wrap);
    for (const [key, d] of heroes) {
      const card = el('button', 'picker-card', (d as { hero: { role?: string } }).hero.role === 'commander' ? commanders : fighters);
      el('b', '', card).textContent = d.name;
      el('span', '', card).textContent = (d as { hero: { blurb: string } }).hero.blurb;
      const list = el('span', 'dim', card);
      const abilities = (d as { hero: { abilities: readonly string[] } }).hero.abilities;
      list.textContent = abilities.length ? abilities.map((a, i) => `${KEYS[i]} ${abilityDef(a).name}`).join(' · ') : 'Spells to come';
      card.addEventListener('click', () => {
        wrap.remove();
        resolve({ hero: key, bot, size, biome });
      });
    }
  });
}

/** Auto-spawn's lane, next in turn: alternate, then each lane. */


// The online lobby (docs/spawn/ADAPTATION.md 4.5): create a room or enter one
// by its code, take a slot (a Commander or a Fighter, on either side), pick a
// hero for it, and, as the host, set the bots and start. Bots fill the slots
// nobody took. Resolves with the open socket and the server's welcome once
// the match starts (or straight away, on rejoining a match under way).
//
// The room's code goes into the address (`#room=CODE`) and the slot's token
// into this browser's storage, so a reload, or opening the link again, takes
// the same slot back.

import { BOT_LEVELS, type BotLevel } from '../shared/data/bots';
import { COMMANDERS, FIGHTERS } from '../shared/data/roster';
import { unitDef } from '../shared/data/units';
import type { ClientMsg, ServerMsg, SlotInfo } from '../shared/net';

type Welcome = Extract<ServerMsg, { t: 'welcome' }>;
type LobbyMsg = Extract<ServerMsg, { t: 'lobby' }>;

const SIDE_NAMES = ['West', 'East'];
const NAME_KEY = 'bannerfall-name';
const tokenKey = (url: string, code: string) => `bannerfall-room:${url}:${code.toUpperCase()}`;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent?: HTMLElement): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  parent?.appendChild(e);
  return e;
}

/** The address with `#room=CODE` set (or cleared), keeping the rest of the hash. */
function setRoomInHash(code: string | null): void {
  const h = new URLSearchParams(location.hash.slice(1));
  if (code) h.set('room', code);
  else h.delete('room');
  history.replaceState(null, '', `#${h.toString()}`);
}

/** The token that takes this browser's slot in a room back, if it has one. */
export const savedToken = (url: string, code: string): string | undefined => localStorage.getItem(tokenKey(url, code)) ?? undefined;

/** Open the lobby on a server; resolves when the match starts with this page in it. */
export function openLobby(url: string, code: string | null): Promise<{ ws: WebSocket; welcome: Welcome }> {
  document.getElementById('load')?.remove();
  const wrap = el('div', 'picker lobby');
  document.body.appendChild(wrap);
  el('h1', '', wrap).textContent = 'Bannerfall';
  const sub = el('p', 'dim', wrap);
  const body = el('div', 'lobby-body', wrap);
  const err = el('p', 'lobby-err', wrap);

  return new Promise((resolve) => {
    let ws: WebSocket | null = null;
    const send = (m: ClientMsg) => ws?.readyState === WebSocket.OPEN && ws.send(JSON.stringify(m));

    const connect = (first: ClientMsg) => {
      ws?.close();
      err.textContent = '';
      sub.textContent = `Connecting to ${url}...`;
      const sock = new WebSocket(url);
      ws = sock;
      sock.onerror = () => {
        err.textContent = `Could not reach the server at ${url}. Is it running? (npm run server)`;
        showEntry();
      };
      sock.onopen = () => sock.send(JSON.stringify(first));
      sock.onmessage = (ev: MessageEvent<string>) => {
        const m = JSON.parse(ev.data) as ServerMsg;
        if (m.t === 'lobby') {
          localStorage.setItem(tokenKey(url, m.code), m.token);
          setRoomInHash(m.code);
          showRoom(m);
        } else if (m.t === 'notice') {
          err.textContent = m.text;
        } else if (m.t === 'refused') {
          err.textContent = m.reason === 'no room with that code' ? 'There is no room with that code (it may have closed).' : `The server said no: ${m.reason}`;
          setRoomInHash(null);
          showEntry();
        } else if (m.t === 'welcome') {
          if (m.code) {
            localStorage.setItem(tokenKey(url, m.code), m.token);
            setRoomInHash(m.code);
          }
          sock.onmessage = null;
          sock.onerror = null;
          wrap.remove();
          resolve({ ws: sock, welcome: m });
        }
      };
    };

    const name = () => localStorage.getItem(NAME_KEY) ?? '';

    /** Create a room, or enter one by its code. */
    function showEntry(): void {
      sub.textContent = 'Play online: make a room and share its code, or enter a friend\'s';
      body.replaceChildren();
      const row = el('div', 'lobby-entry', body);
      const nameIn = el('input', 'lobby-input', row);
      nameIn.placeholder = 'Your name';
      nameIn.maxLength = 16;
      nameIn.value = name();
      nameIn.addEventListener('change', () => localStorage.setItem(NAME_KEY, nameIn.value.trim()));
      const create = el('button', 'picker-foe', row);
      create.textContent = 'Create a room';
      create.addEventListener('click', () => {
        localStorage.setItem(NAME_KEY, nameIn.value.trim());
        connect({ t: 'create', name: nameIn.value });
      });
      const row2 = el('div', 'lobby-entry', body);
      const codeIn = el('input', 'lobby-input code', row2);
      codeIn.placeholder = 'Room code';
      codeIn.maxLength = 4;
      const join = el('button', 'picker-foe', row2);
      join.textContent = 'Enter the room';
      const go = () => {
        const c = codeIn.value.trim().toUpperCase();
        if (c.length !== 4) return void (err.textContent = 'A room code is four letters');
        localStorage.setItem(NAME_KEY, nameIn.value.trim());
        connect({ t: 'enter', code: c, name: nameIn.value, ...(savedToken(url, c) ? { token: savedToken(url, c)! } : {}) });
      };
      join.addEventListener('click', go);
      codeIn.addEventListener('keydown', (e) => e.key === 'Enter' && go());
      const back = el('button', 'picker-foe', body);
      back.textContent = 'Play offline instead';
      back.addEventListener('click', () => {
        const h = new URLSearchParams(location.hash.slice(1));
        h.delete('server');
        h.delete('room');
        location.hash = h.toString();
        location.reload();
      });
    }

    /** The room: its code, both sides' slots, your hero, and (for the host) the bots and the start. */
    function showRoom(m: LobbyMsg): void {
      sub.textContent = '';
      body.replaceChildren();
      const head = el('div', 'lobby-code', body);
      head.innerHTML = `Room <b>${m.code}</b>`;
      const copy = el('button', 'picker-foe', head);
      copy.textContent = 'Copy link';
      copy.addEventListener('click', () => void navigator.clipboard?.writeText(location.href).then(() => (copy.textContent = 'Copied')));
      el('p', 'dim', body).textContent = 'Click a slot to move to it. Empty slots are played by bots.';
      const sides = el('div', 'lobby-sides', body);
      [0, 1].forEach((team) => {
        const col = el('div', 'lobby-side', sides);
        el('h3', '', col).textContent = SIDE_NAMES[team]!;
        m.slots.forEach((s, i) => {
          if (s.team !== team) return;
          const b = el('button', `lobby-slot${i === m.you ? ' you' : ''}${s.name ? '' : ' open'}`, col);
          b.innerHTML = `<span class="role">${s.role === 'commander' ? 'Commander' : 'Fighter'}</span> <b>${s.name ?? 'Bot'}</b> <span class="hero">${s.hero ? unitDef(s.hero).name : ''}</span>`;
          if (!s.name) b.addEventListener('click', () => send({ t: 'claim', slot: i }));
        });
      });
      // Your hero: the ones your slot's role allows, minus your side's other picks.
      const mine = m.slots[m.you]!, pool = mine.role === 'commander' ? COMMANDERS : FIGHTERS;
      el('p', 'picker-label', body).textContent = mine.role === 'commander' ? 'Your Commander' : 'Your Fighter';
      const heroes = el('div', 'picker-foes lobby-heroes', body);
      for (const h of pool) {
        const taken = m.slots.some((s: SlotInfo, i) => i !== m.you && s.team === mine.team && s.hero === h);
        const b = el('button', `picker-foe${mine.hero === h ? ' on' : ''}`, heroes);
        b.textContent = unitDef(h).name;
        b.title = unitDef(h).hero?.blurb ?? '';
        b.disabled = taken;
        b.addEventListener('click', () => send({ t: 'pick', hero: h }));
      }
      if (m.host) {
        el('p', 'picker-label', body).textContent = 'Bots';
        const bots = el('div', 'picker-foes', body);
        for (const level of Object.keys(BOT_LEVELS) as BotLevel[]) {
          const b = el('button', `picker-foe${m.bot === level ? ' on' : ''}`, bots);
          b.textContent = BOT_LEVELS[level].name;
          b.addEventListener('click', () => send({ t: 'settings', bot: level }));
        }
        const start = el('button', 'picker-foe lobby-start', body);
        start.textContent = 'Start the match';
        start.addEventListener('click', () => send({ t: 'start' }));
      } else {
        el('p', 'dim', body).textContent = `Waiting for the host to start (bots: ${BOT_LEVELS[m.bot].name.toLowerCase()})`;
      }
    }

    if (code) connect({ t: 'enter', code, name: name(), ...(savedToken(url, code) ? { token: savedToken(url, code)! } : {}) });
    else showEntry();
  });
}

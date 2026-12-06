// The wire protocol between a game server and its clients (see
// docs/spawn/ADAPTATION.md, milestone S1). Clients send intents only: commands
// for their own units, never positions or health. The server decides which
// player a connection is, so a client can't speak for anyone else.

import { isBotLevel, type BotLevel } from './data/bots';
import type { MapSpec } from './map/spec';
import type { Command, FogState, PlayerId, SimEvent, Snapshot, Team } from './protocol';

/** Where an intent came from. For analytics and debugging only: the server never treats sources differently. */
export type InputSource = 'mouse' | 'touch' | 'keyboard' | 'script';

export type ClientMsg =
  /** Take a seat (a server hosting one match). With the token from an earlier welcome, take that seat back. */
  | { t: 'join'; token?: string }
  /** Lobby servers: open a new room, and sit in it. */
  | { t: 'create'; name?: string }
  /** Lobby servers: go into a room by its code: a free slot before the match, or (with a token) your own slot back, or a free seat in a match under way. */
  | { t: 'enter'; code: string; token?: string; name?: string }
  /** In a room's lobby: move to another slot (0-2 the first side, 3-5 the second; 0 and 3 are the Commanders). */
  | { t: 'claim'; slot: number }
  /** In a room's lobby: the hero for your slot. */
  | { t: 'pick'; hero: string }
  /** The host: bots' difficulty, and starting the match (bots fill empty slots). */
  | { t: 'settings'; bot: BotLevel }
  | { t: 'start' }
  /** A command for this player's units. `seq` counts up; ticks echo the last one applied. */
  | { t: 'cmd'; seq: number; cmd: Command; src?: InputSource }
  /** Round-trip timing. */
  | { t: 'ping'; at: number };

/**
 * Fog on the wire: the grid's 0/1 cells as run lengths, starting with a run of
 * 0s (which may be empty). Vision is a few discs, so this is a few hundred
 * numbers instead of one per cell.
 */
export type PackedFog = Omit<FogState, 'data'> & { runs: number[] };
/** A snapshot as sent: the same, with its fog packed. */
export type WireSnapshot = Omit<Snapshot, 'fog'> & { fog?: PackedFog };

/** One of a room's six slots, as everyone in the room sees it. */
export interface SlotInfo {
  team: Team;
  role: Role;
  /** The hero picked for it, or null (one is chosen at the start). */
  hero: string | null;
  /** Whoever sits in it, or null: a bot takes it at the start. */
  name: string | null;
}
export type Role = 'commander' | 'fighter';

export type ServerMsg =
  /** A room's lobby, before the match: sent to everyone in it on every change. `you`: your slot. `token` takes it back after a reload. */
  | { t: 'lobby'; code: string; you: number; token: string; host: boolean; bot: BotLevel; slots: SlotInfo[] }
  /** Something for the room to hear: who came, went, or was replaced by a bot. */
  | { t: 'notice'; text: string }
  | { t: 'welcome'; player: PlayerId; team: Team; token: string; map: MapSpec; snap: WireSnapshot; tickRate: number; code?: string }
  /** One tick, as this player's side sees it. `ack`: the last command seq applied, up to and including this tick. */
  | { t: 'tick'; snap: WireSnapshot; events: SimEvent[]; ack: number }
  | { t: 'pong'; at: number; tick: number }
  /** The join was refused (the match is full, or the token is unknown). The server closes the connection after this. */
  | { t: 'refused'; reason: string };

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const int = (v: unknown): v is number => Number.isInteger(v);
const optBool = (v: unknown): boolean => v === undefined || typeof v === 'boolean';
const optNum = (v: unknown): boolean => v === undefined || num(v);
const optStr = (v: unknown): boolean => v === undefined || (typeof v === 'string' && v.length <= 64);

/** A player's name as shown: printable, trimmed, at most 16 characters; a default if nothing is left. */
export function cleanName(raw: string | undefined, fallback: string): string {
  const s = (raw ?? '').replace(/[^\p{L}\p{N} _.'-]/gu, '').trim().slice(0, 16);
  return s || fallback;
}

/**
 * Whether untrusted data is a well-formed command. Only the shape is checked
 * here; whether it is allowed (your unit, in range, off cooldown) is the
 * backend's call, which rejects with a reason.
 */
export function isCommand(c: unknown): c is Command {
  if (typeof c !== 'object' || c === null) return false;
  const o = c as Record<string, unknown>;
  switch (o['t']) {
    case 'move': case 'attackMove':
      return int(o['unit']) && num(o['x']) && num(o['z']) && optBool(o['queue']);
    case 'attack':
      return int(o['unit']) && int(o['target']) && optBool(o['queue']);
    case 'cast':
      return int(o['unit']) && int(o['slot']) && (o['target'] === undefined || int(o['target'])) && optNum(o['x']) && optNum(o['z']) && optBool(o['queue']);
    case 'stop': case 'hold':
      return int(o['unit']);
    case 'levelUp': case 'use':
      return int(o['unit']) && int(o['slot']);
    case 'buy':
      return typeof o['item'] === 'string' && o['item'].length < 64;
    case 'sell':
      return int(o['slot']);
    case 'buyback':
      return true;
    case 'order':
      return typeof o['key'] === 'string' && o['key'].length < 64 && (o['lane'] === undefined || int(o['lane'])) && (o['target'] === undefined || int(o['target']));
    default:
      return false;
  }
}

const SOURCES: readonly unknown[] = ['mouse', 'touch', 'keyboard', 'script'];

/** Parse a client's message, or null if it is malformed. */
export function parseClientMsg(raw: string): ClientMsg | null {
  let m: unknown;
  try {
    m = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof m !== 'object' || m === null) return null;
  const o = m as Record<string, unknown>;
  switch (o['t']) {
    case 'join':
      return o['token'] === undefined || typeof o['token'] === 'string' ? { t: 'join', ...(typeof o['token'] === 'string' ? { token: o['token'] } : {}) } : null;
    case 'cmd':
      if (!int(o['seq']) || !isCommand(o['cmd']) || (o['src'] !== undefined && !SOURCES.includes(o['src']))) return null;
      return { t: 'cmd', seq: o['seq'], cmd: o['cmd'], ...(o['src'] === undefined ? {} : { src: o['src'] as InputSource }) };
    case 'ping':
      return num(o['at']) ? { t: 'ping', at: o['at'] } : null;
    case 'create':
      return optStr(o['name']) ? { t: 'create', ...(typeof o['name'] === 'string' ? { name: o['name'] } : {}) } : null;
    case 'enter':
      if (typeof o['code'] !== 'string' || o['code'].length > 8 || !optStr(o['token']) || !optStr(o['name'])) return null;
      return { t: 'enter', code: o['code'], ...(typeof o['token'] === 'string' ? { token: o['token'] } : {}), ...(typeof o['name'] === 'string' ? { name: o['name'] } : {}) };
    case 'claim':
      return int(o['slot']) ? { t: 'claim', slot: o['slot'] } : null;
    case 'pick':
      return typeof o['hero'] === 'string' && o['hero'].length < 32 ? { t: 'pick', hero: o['hero'] } : null;
    case 'settings':
      return isBotLevel(o['bot']) ? { t: 'settings', bot: o['bot'] } : null;
    case 'start':
      return { t: 'start' };
    default:
      return null;
  }
}

export function packFog(f: FogState): PackedFog {
  const runs: number[] = [];
  let want = 0, n = 0;
  for (let i = 0; i < f.data.length; i++) {
    if (f.data[i] === want) {
      n++;
    } else {
      runs.push(n);
      want = 1 - want;
      n = 1;
    }
  }
  runs.push(n);
  return { w: f.w, h: f.h, x0: f.x0, z0: f.z0, cell: f.cell, runs };
}

export function unpackFog(p: PackedFog): FogState {
  const data = new Uint8Array(p.w * p.h);
  let i = 0, v = 0;
  for (const n of p.runs) {
    if (v) data.fill(1, i, Math.min(data.length, i + n));
    i += n;
    v = 1 - v;
  }
  return { w: p.w, h: p.h, x0: p.x0, z0: p.z0, cell: p.cell, data };
}

/** Snapshots to and from the wire. */
export function toWire(s: Snapshot): WireSnapshot {
  const { fog, ...rest } = s;
  return fog ? { ...rest, fog: packFog(fog) } : rest;
}
export function fromWire(s: WireSnapshot): Snapshot {
  const { fog, ...rest } = s;
  return fog ? { ...rest, fog: unpackFog(fog) } : rest;
}

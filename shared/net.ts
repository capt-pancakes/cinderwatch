// The wire protocol between a game server and its clients (see
// docs/spawn/ADAPTATION.md, milestone S1). Clients send intents only: commands
// for their own units, never positions or health. The server decides which
// player a connection is, so a client can't speak for anyone else.

import type { MapSpec } from './map/spec';
import type { Command, PlayerId, SimEvent, Snapshot, Team } from './protocol';

/** Where an intent came from. For analytics and debugging only: the server never treats sources differently. */
export type InputSource = 'mouse' | 'touch' | 'keyboard' | 'script';

export type ClientMsg =
  /** Take a seat. With the token from an earlier welcome, take that seat back. */
  | { t: 'join'; token?: string }
  /** A command for this player's units. `seq` counts up; ticks echo the last one applied. */
  | { t: 'cmd'; seq: number; cmd: Command; src?: InputSource }
  /** Round-trip timing. */
  | { t: 'ping'; at: number };

export type ServerMsg =
  | { t: 'welcome'; player: PlayerId; team: Team; token: string; map: MapSpec; snap: Snapshot; tickRate: number }
  /** One tick, as this player's side sees it. `ack`: the last command seq applied, up to and including this tick. */
  | { t: 'tick'; snap: Snapshot; events: SimEvent[]; ack: number }
  | { t: 'pong'; at: number; tick: number }
  /** The join was refused (the match is full, or the token is unknown). The server closes the connection after this. */
  | { t: 'refused'; reason: string };

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const int = (v: unknown): v is number => Number.isInteger(v);
const optBool = (v: unknown): boolean => v === undefined || typeof v === 'boolean';
const optNum = (v: unknown): boolean => v === undefined || num(v);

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
    default:
      return null;
  }
}

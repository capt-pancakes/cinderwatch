// A game server: one Room behind a WebSocket endpoint, ticking on a fixed
// clock. Every message from a client is untrusted: malformed ones are dropped.

import { WebSocketServer, type WebSocket } from 'ws';
import { parseClientMsg, type ServerMsg } from '../shared/net';
import { TICK } from '../shared/protocol';
import type { SimConfig } from '../sim';
import { Room, type Conn } from './room';

export interface GameServer {
  readonly room: Room;
  readonly port: number;
  close(): Promise<void>;
}

export interface ServeOptions {
  port: number;
  /** Advance on a timer (the default). Tests can turn it off and call room.tick() themselves. */
  clock?: boolean;
  /** Artificial one-way delay on everything sent and received, in ms (for latency tests). */
  lag?: number;
}

export function serve(config: SimConfig, o: ServeOptions): Promise<GameServer> {
  const room = new Room(config);
  const wss = new WebSocketServer({ port: o.port, maxPayload: 16 * 1024 });
  const lag = o.lag ?? 0;
  const later = (fn: () => void) => (lag > 0 ? setTimeout(fn, lag) : fn());

  wss.on('connection', (ws: WebSocket) => {
    const conn: Conn = {
      send(msg: ServerMsg) {
        const data = JSON.stringify(msg);
        later(() => {
          if (ws.readyState === ws.OPEN) ws.send(data);
          if (msg.t === 'refused') ws.close();
        });
      },
    };
    let joined = false;
    ws.on('message', (raw) => {
      const msg = parseClientMsg(String(raw));
      if (!msg) return;
      later(() => {
        if (msg.t === 'join') {
          if (!joined) joined = !!room.join(conn, msg.token);
        } else {
          room.receive(conn, msg);
        }
      });
    });
    ws.on('close', () => room.leave(conn));
  });

  // A fixed-rate loop that catches up after a stall (a few ticks at most), as the page's does.
  let timer: NodeJS.Timeout | null = null;
  if (o.clock ?? true) {
    let last = performance.now(), acc = 0;
    const loop = () => {
      const now = performance.now();
      acc = Math.min(acc + (now - last) / 1000, TICK * 8);
      last = now;
      while (acc >= TICK) {
        room.tick();
        acc -= TICK;
      }
      timer = setTimeout(loop, Math.max(1, (TICK - acc) * 1000));
    };
    timer = setTimeout(loop, TICK * 1000);
  }

  return new Promise((resolve) => {
    wss.on('listening', () => {
      const addr = wss.address();
      resolve({
        room,
        port: typeof addr === 'object' && addr ? addr.port : o.port,
        close: () =>
          new Promise<void>((done) => {
            if (timer) clearTimeout(timer);
            for (const c of wss.clients) c.terminate();
            wss.close(() => done());
          }),
      });
    });
  });
}

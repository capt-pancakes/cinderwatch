// The backend in its own thread. It keeps its own clock, like a server would,
// and talks to the page only by message.

import type { Command, PlayerId, Snapshot, SimEvent } from '../shared/protocol';
import { TICK } from '../shared/protocol';
import { createSim, type Sim, type SimConfig } from '../sim';

export type ToWorker = { t: 'init'; config: SimConfig; player: PlayerId } | { t: 'cmd'; cmd: Command };
export type FromWorker = { t: 'ready'; snap: Snapshot } | { t: 'tick'; snap: Snapshot; events: SimEvent[] };

let sim: Sim | null = null;
let player: PlayerId = 0;
let pending: Command[] = [];
let acc = 0;
let last = 0;

const post = (m: FromWorker) => (self as unknown as Worker).postMessage(m);

self.onmessage = (ev: MessageEvent<ToWorker>) => {
  const m = ev.data;
  if (m.t === 'init') {
    sim = createSim(m.config);
    player = m.player;
    post({ t: 'ready', snap: sim.snapshot() });
    last = performance.now();
    loop();
  } else if (m.t === 'cmd') {
    pending.push(m.cmd);
  }
};

function loop(): void {
  if (!sim) return;
  const now = performance.now();
  acc = Math.min(acc + (now - last) / 1000, TICK * 8);
  last = now;
  while (acc >= TICK) {
    const cmds = pending.map((cmd) => ({ player, cmd }));
    pending = [];
    const { snap, events } = sim.step(cmds);
    post({ t: 'tick', snap, events });
    acc -= TICK;
  }
  setTimeout(loop, Math.max(1, (TICK - acc) * 1000));
}

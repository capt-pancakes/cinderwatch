// Run a game server: `npm run server -- --port 8787` hosts rooms with codes,
// each with its own lobby (players create or enter a room from the page).
// `--direct` instead hosts one match everyone joins straight away:
// `npm run server -- --direct --map two --size 3 --humans 1,1 --bot normal --seats fighter`
// (maps: two, three, lane; seats: which slot people take first in three a side, fighter or commander).

import { parseArgs } from 'node:util';
import type { BotLevel } from '../shared/data/bots';
import { MAP_NAMES, type MapName } from '../shared/map/twolane';
import { matchConfig } from './match';
import { serve, serveLobby } from './server';

const { values } = parseArgs({
  options: {
    port: { type: 'string', default: '8787' },
    seed: { type: 'string' },
    map: { type: 'string', default: 'two' },
    size: { type: 'string', default: '3' },
    humans: { type: 'string', default: '1,1' },
    bot: { type: 'string', default: 'normal' },
    lag: { type: 'string', default: '0' },
    seats: { type: 'string', default: 'fighter' },
    direct: { type: 'boolean', default: false },
  },
});

if (!values.direct) {
  const server = await serveLobby({ port: Number(values.port), lag: Number(values.lag) });
  console.log(`bannerfall server: rooms and lobbies, listening on ws://localhost:${server.port}`);
} else {
  const [h0 = 1, h1 = 0] = values.humans.split(',').map(Number);
  const seed = Number(values.seed ?? 1 + Math.floor(Math.random() * 9000));
  const config = matchConfig({ seed, map: (MAP_NAMES.find((n) => n === values.map) ?? 'two') as MapName, size: Number(values.size), humans: [h0, h1], bot: values.bot as BotLevel, seats: values.seats === 'commander' ? 'commander' : 'fighter' });
  const server = await serve(config, { port: Number(values.port), lag: Number(values.lag) });
  console.log(`bannerfall server: seed ${seed}, ${values.map}, ${values.size}v${values.size}, seats ${h0}+${h1}, listening on ws://localhost:${server.port}`);
}

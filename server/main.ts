// Run a game server: `npm run server -- --port 8787 --map two --size 3 --humans 1,1 --bot normal` (maps: two, three, lane).

import { parseArgs } from 'node:util';
import type { BotLevel } from '../shared/data/bots';
import { MAP_NAMES, type MapName } from '../shared/map/twolane';
import { matchConfig } from './match';
import { serve } from './server';

const { values } = parseArgs({
  options: {
    port: { type: 'string', default: '8787' },
    seed: { type: 'string' },
    map: { type: 'string', default: 'two' },
    size: { type: 'string', default: '3' },
    humans: { type: 'string', default: '1,1' },
    bot: { type: 'string', default: 'normal' },
    lag: { type: 'string', default: '0' },
  },
});

const [h0 = 1, h1 = 0] = values.humans.split(',').map(Number);
const seed = Number(values.seed ?? 1 + Math.floor(Math.random() * 9000));
const config = matchConfig({ seed, map: (MAP_NAMES.find((n) => n === values.map) ?? 'two') as MapName, size: Number(values.size), humans: [h0, h1], bot: values.bot as BotLevel });
const server = await serve(config, { port: Number(values.port), lag: Number(values.lag) });
console.log(`cinderwatch server: seed ${seed}, ${values.map}, ${values.size}v${values.size}, seats ${h0}+${h1}, listening on ws://localhost:${server.port}`);

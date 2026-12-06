# Bannerfall

A 3v3 Commander MOBA, in progress. Each side is a **Commander**, who holds the base and spends the side's war chest on creep waves, and two **Fighters**, who take the lanes and the jungle. Play it in the browser against bots, or over the network.

The design and its milestones are in [docs/spawn/ADAPTATION.md](docs/spawn/ADAPTATION.md), which adapts the original spec ([docs/spawn/SPEC.md](docs/spawn/SPEC.md)). The earlier plan and architecture are in [docs/PLAN.md](docs/PLAN.md).

**Status: milestones S0 to S3 are done.** That covers a deterministic backend, an authoritative game server with prediction, the two-lane map with three towers a side per lane, and the Commander's economy and waves.

- **Fighters:** the Warden, the Stormcaller, the Ranger or the Gravecaller.
- **Commanders:** the Bastion or the Skirmisher.
- **The map:** the lanes fork from each base and run far apart around a wooded jungle with camps and a Frost Jotun. Each side's home is a raised plateau behind its Core, where heroes spawn and heal and the Commander sends its waves.
- **Also in:** levels, four abilities per Fighter, a shop, buyback, fog of war, a minimap and five map themes.

Destroy the enemy Core.

| Input | Action |
| --- | --- |
| Right-click the ground | Move |
| Right-click an enemy | Attack it |
| `A`, then left-click | Attack-move: fight anything on the way |
| `S` / `H` | Stop / hold position |
| Shift + any order | Queue it after the current one |
| Space | Follow your hero again |
| Mouse at the screen edge, or middle-drag | Look around |
| Mouse wheel | Zoom |
| Minimap: left-click or drag / right-click | Look there / send your hero there |
| `Q` `W` `E` `R`, or click the ability bar | Use an ability; targeted ones then need a left-click on the map (right-click or Esc cancels) |
| `L`, then `Q`/`W`/`E`/`R`, or Ctrl + key, or the `+` button | Spend a skill point |
| `B`, or the Shop button | Open the shop (buy at your base, or while dead) |
| Commander: `T` / `X` | Auto-spawn on or off / which lane auto waves take |
| Commander: `Z` / `C` | Send a big manual wave down the top / bottom lane (in your base zone) |
| Commander: `V` | Skirmisher's Vanguard Beacon: mobs where you stand |
| `1`–`6`, or click a bag slot | Use an item |
| Right-click a bag slot | Sell it for half (at your base) |
| "Buy back now", while dead | Pay to come back at once (then wait 4 minutes to do it again) |

## Layout

| Path | Contents |
| --- | --- |
| `shared/` | Code both sides use: math, seeded random numbers, noise, unit stats (`data/`), maps and the navigation grid (`map/`), and `protocol.ts`, the commands, events and snapshots that pass between them |
| `sim/` | The backend: all game logic, as a fixed 30 Hz simulation. `systems/` holds commands, unit behaviour, movement, physics, buffs and the boss's turn; buffs are defined in `buffs.ts`, ability casts in `abilities.ts` and passives in `passives.ts`; the bots are in `bots/`; `nav.ts` is the pathfinder; `harness.ts` runs scripted matches headless |
| `server/` | The game server: a `Room` (one match: the sim, its seats and connections) behind a WebSocket endpoint (`server.ts`). `npm run server` starts one |
| `client/` | The frontend: input and HUD (`main.ts`), the link to the backend (`bridge.ts`: in the page, in a worker, or to a server), prediction for your own hero (`predict.ts`), and the renderer (`engine/world.ts` and the look tables beside it: `rigs.ts`, `spells.ts`, `buffs.ts`, `projectiles.ts`, over the effects helpers in `fx.ts`; they drive the legacy rendering code forked into `engine/legacy/`) |
| `tools/` | Development scripts |
| `docs/` | The plan, and the Commander design (`spawn/`) |

## The one rule

`sim/` and `shared/` must run with no browser: no three.js, no DOM, no `performance` or `requestAnimationFrame`, and no `Math.random` (use `shared/rng.ts`). The frontend never changes backend state; it sends commands. This is what will let the backend move onto a server for multiplayer.

The rule is enforced twice. `sim/` and `shared/` are type-checked without DOM types, so browser globals don't compile there, and ESLint rejects three.js imports, `Math.random` and `Date.now`.

## Develop

Needs Node 22 or newer.

```bash
npm install
npm run dev        # dev server with hot reload
npm run check      # type-check, lint, unit tests and build: what CI runs
npm run build      # dist/index.html, one self-contained file that works from file://
npm test           # unit tests only
npm run smoke      # load dist/index.html in headless Chromium and fail on errors (needs playwright)
npm run e2e:net    # two browsers against a game server: seats, authority, death and respawn (after a build)
```

### Playing over the network

```bash
npm run server -- --port 8787 --map two --size 3 --humans 1,1 --bot normal
```

This starts a 3v3 with one seat for a person on each side; bots play the rest. Each side of three is a Commander and two Fighters: people take Fighter seats first (`--seats commander` gives them the Commander's). Open `dist/index.html#server=ws://localhost:8787` in two browsers, one per seat. A reload takes the same seat back. Each client predicts its own hero's walking, so clicks answer at once; the server decides everything.

URL flags: `#seed=N` fixes the match seed, the two-lane Commander map is the default (`#map=three` plays the old three-lane map, `#map=lane` the one-lane map), `#hero=warden|stormcaller` skips the hero picker, `#level=N` starts the hero at level N, `#bot=easy|normal|hard|none` picks the bots' difficulty, `#foe=warden|stormcaller` the enemy's hero and `#size=3` plays 3v3, `#worker=1` runs the backend in a Web Worker, `#server=ws://host:port` joins a game server, `#biome=N` picks the look, `#cam=x,z,zoom` pins the camera and `#ff=seconds` fast-forwards (the last two are for screenshots).

## License

[MIT](LICENSE). Uses [three.js](https://threejs.org), also MIT. The renderer (`client/engine/legacy/`) and a few helpers ported from it come from earlier MIT-licensed work: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

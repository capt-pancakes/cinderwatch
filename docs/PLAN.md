# Bannerfall: plan

The goal was to turn an earlier tower-defense game (whose renderer this project keeps; see THIRD_PARTY_NOTICES.md) into a single-player MOBA, played against bots. The project has since become Bannerfall, a 3v3 Commander MOBA: see docs/spawn/ADAPTATION.md for where it is going. It is built as two engines:

- **Backend** (`sim`): all game logic.
- **Frontend** (`client`): everything you see and hear.

The split is drawn so that the backend can later move onto an online server without being rewritten.

## 1. Goals and non-goals

**In scope now**
- Single player: you control one hero, and bots play everything else.
- The backend runs in the browser, in the same page, behind a message interface that works like a network.
- Keep the look: the renderer, post-processing, procedural models, biomes, effects and synthesized audio.

**Explicitly not yet**
- Networking, a server process, snapshot diffing, client prediction, lag compensation, matchmaking.
- Bit-exact determinism across browsers. We plan for a server that has the final say over game state, not lockstep, so this isn't needed.

**Keep possible (cheap now, expensive to add later)**
- All backend state is plain, serializable data.
- Every player action goes through a command.
- The frontend never writes to backend state.

## 2. Architecture

```
            commands (MoveTo, Attack, Cast, Stop, ...)
  client  ───────────────────────────────────────────▶  sim
 (render,                                             (fixed 30 Hz tick,
  input,  ◀───────────────────────────────────────────  plain-data state,
  audio)     snapshot (state) + events (Hit, Death...)   seeded rng)
```

### Backend rules (`sim/`)

1. **No browser or rendering code.** It imports nothing from `three`, the DOM, WebAudio, `window`, `performance` or `requestAnimationFrame`. A lint rule enforces this, and so does a test that runs the backend headless in Node.
2. **Fixed tick.** It advances in steps of `TICK = 1/30` s with `step(commands)`. Nothing in it depends on real time or frame rate.
3. **Plain-data state.** Entities are objects or arrays of numbers, strings and booleans. They point at each other by numeric `EntityId`, never by object reference.
4. **Seeded randomness.** It uses its own seeded random number generator, which lives in the state so it can be saved and restored. It never uses `Math.random`.
5. **Events for anything the player should notice.** Hits, deaths, casts, gold, level-ups and tower falls are all events. The backend reports *what happened*; how it looks is the frontend's business.

### Frontend rules (`client/`)

1. **Read-only state.** It reads snapshots and never changes the backend's state.
2. **Smoothing between ticks.** It renders between the previous and current snapshot using `alpha = accumulator / TICK`, so motion is smooth at any refresh rate.
3. **Effects come from events.** Particles, sound, screen shake, floating numbers and coins are all triggered by events. Random numbers used only for visuals come from a separate generator.
4. **Input only produces commands.** Clicking and key presses build commands and send them through the bridge.
5. **A separate view for each entity.** Each backend entity gets a matching view object in the frontend (rig, flame, light, tint, animation phase). It is created on the first snapshot that contains the entity and removed after the entity's death event plus a fade.

### Bridge (`client/bridge.ts`)

- `LocalBridge`: runs the backend in the same thread. This is the default, and it's easy to debug.
- `WorkerBridge`: runs the backend in a Web Worker and talks to it only by message. It's turned on with `#worker=1` and proves the boundary holds. A WebSocket bridge would be the eventual third option.
- All of them implement:

```ts
interface Bridge {
  send(cmd: Command): void;
  // Called once per backend tick with the new state and that tick's events.
  onTick(fn: (snap: Snapshot, events: SimEvent[]) => void): void;
}
```

## 3. Repository layout

```
/shared            imported by both sides; no three.js, no DOM
  math.ts          vectors, angles, clamp/lerp, seeded rng, noise (from src/00-util.js)
  ids.ts           EntityId, Team, PlayerId
  protocol.ts      Command, SimEvent, Snapshot types
  data/
    heroes.ts      hero stats + ability ids
    abilities.ts   ability definitions (named fields, no positional arrays)
    units.ts       creeps, neutrals, towers, structures (converted from MON / TOWER tables)
    items.ts       (milestone M5)
  map/
    gen.ts         seed -> MapDef (lanes, jungle, bases, tower spots, walkability grid)
    biome.ts       biome data the backend needs (none at first; visuals stay in client)

/sim               the backend
  index.ts         createSim(config), step(cmds) -> {snap, events}, plus serialize/restore helpers
  state.ts         State shape, entity storage (stable ids, free list)
  systems/
    commands.ts    validate + apply player commands to orders
    orders.ts      order queue per unit (move, attack-move, attack, cast, hold)
    nav.ts         grid A*, path smoothing, local avoidance
    movement.ts
    combat.ts      targeting, attack wind-up/backswing, projectiles, damage, armor
    abilities.ts   cooldowns, mana, cast points, effect execution
    effects.ts     buffs/debuffs: slow, stun, DoT, shields, auras
    creeps.ts      wave spawning, lane following, aggro rules
    towers.ts      tower targeting and aggro priority
    economy.ts     gold, xp, last-hit bounty, levels
    vision.ts      fog of war per team (M4)
    victory.ts
  bots/
    index.ts       newBot, botCommands, the priority list (decide)
    view.ts        what a bot sees, shared helpers
    shop.ts        builds per hero, buyback, potions
    fight.ts       fight sizing, target choice, kiting, harassment
    spells.ts      when to cast each ability, one section per hero
    lane.ts        last hits, pushing, positioning along the lane
    boss.ts        helping a teammate with the boss
  test/            headless tests, run in Node by vitest

/client            the frontend, mostly code moved from src/
  main.ts          boot, frame loop, accumulator, interpolation
  bridge.ts
  render/          renderer + post (20-post), gfx/materials (10-gfx), camera (from 90-main)
  world/           terrain mesh from MapDef (31), props (32), flora (33), biome look (29)
  actors/          rig system (50), bestiary models (51), hero rigs, structure meshes (from 60)
  fx/              particles, lights, lightning, decals (40), weather (41)
  audio/           synth (80), event -> sound mapping
  ui/              pixel font (70), HUD, ability bar, minimap, shop (72 rewritten)
  input/           mouse/touch/keys/gamepad -> Command

/legacy            the current src/ + index.html, kept as a reference until the port is done, then deleted
/tools             build, headless replay
```

**Build.** Use Vite with TypeScript in strict mode, and `vite-plugin-singlefile` to keep producing one `index.html` that works offline. three.js becomes an npm dependency instead of the vendored copy.

## 4. Core types (first draft)

```ts
// shared/protocol.ts
export type EntityId = number;
export type Team = 0 | 1;                     // 0 = Radiant-like, 1 = Dire-like (we'll name them)

export type Command =
  | { t: 'move';       unit: EntityId; x: number; z: number; queue?: boolean }
  | { t: 'attackMove'; unit: EntityId; x: number; z: number; queue?: boolean }
  | { t: 'attack';     unit: EntityId; target: EntityId; queue?: boolean }
  | { t: 'cast';       unit: EntityId; slot: number; target?: EntityId; x?: number; z?: number }
  | { t: 'stop';       unit: EntityId }
  | { t: 'hold';       unit: EntityId }
  | { t: 'levelUp';    unit: EntityId; slot: number }
  | { t: 'buy';        unit: EntityId; item: string };          // M5

export type SimEvent =
  | { t: 'spawn';   id: EntityId }
  | { t: 'attack';  src: EntityId; dst: EntityId }              // wind-up began (play swing)
  | { t: 'launch';  src: EntityId; proj: EntityId }             // projectile fired
  | { t: 'hit';     src: EntityId; dst: EntityId; amount: number; kind: DamageKind; crit?: boolean }
  | { t: 'death';   id: EntityId; killer?: EntityId; bounty?: number }
  | { t: 'cast';    src: EntityId; ability: string; x: number; z: number; target?: EntityId }
  | { t: 'buff';    dst: EntityId; buff: string; on: boolean }
  | { t: 'gold';    player: PlayerId; amount: number; x: number; z: number }
  | { t: 'level';   id: EntityId; level: number }
  | { t: 'victory'; team: Team };

export interface UnitState {
  id: EntityId; kind: string;  /* key into data/units or data/heroes */  team: Team;
  x: number; z: number; facing: number;
  hp: number; hpMax: number; mana: number; manaMax: number;
  anim: AnimState; animT: number;        // backend-driven: 'idle'|'move'|'attack'|'cast'|'stun'|'dead'
  buffs: BuffState[];
}

export interface Snapshot {
  tick: number;
  units: UnitState[];
  projectiles: ProjectileState[];
  players: PlayerState[];              // gold, xp, level, ability cooldowns, owned hero
  fog?: Uint8Array[];                  // per team, M4
}
```

`anim` and `animT` live in the backend on purpose. Attack timing (wind-up, the moment of impact, recovery) is gameplay, so the backend decides it and the frontend's animation follows it. Today the opposite holds: the animation phase decides when a hit lands. That has to flip.

## 5. The map

The current board is a 36 × 36 slab built around a single road. A MOBA map needs room for three lanes, a river, jungle camps and two bases. Plan:

- **`shared/map/gen.ts`** produces a `MapDef`:
  - lane polylines (reuse `catmull`, `resample` and `relax` from `30-layout.js`)
  - river polyline (reuse the stream generator)
  - base positions, tower and structure spots
  - jungle camp spots
  - a walkability grid with 0.5-unit cells
  - a height function

  The map is mirrored, so both teams get a fair layout.
- The backend uses the walkability grid and heights. The frontend builds terrain, props and flora from the same `MapDef` and seed.
- **Map size**: start around **96 × 96** with **one lane** (milestone M2), then grow to three lanes (M4).
- **The scale-up is the biggest technical risk on the frontend side.** The current renderer assumes a small board seen whole. On a bigger map we need:
  - terrain in chunks with frustum culling
  - a shadow camera that follows the view instead of covering the whole board
  - props pulled in by distance
  - the tilt-shift focus following the hero

  `CHUNK` and `NCH` in `30-layout.js` show the terrain is already chunked. That helps, but needs checking at scale.

## 6. What to do with each legacy file

| Legacy file | Goes to | Work |
| --- | --- | --- |
| `00-util.js` | `shared/math.ts` | Easy. Add types. |
| `10-gfx.js` | `client/render/` | Easy. Already mostly self-contained. |
| `20-post.js` | `client/render/` | Easy. Uncouple 2 reads of game state. |
| `29-biome.js` | `client/world/biome.ts` (look) + `shared/map` (anything gameplay needs) | Easy. |
| `30-layout.js` | `shared/map/gen.ts` | Medium. Keep the curve helpers, write a new lane and base layout. |
| `31-terrain.js` | `client/world/terrain.ts` | Medium–hard. Build from `MapDef`. Scale-up risk. `pathAt` and `pathNear` move to `shared`. |
| `32-props.js`, `33-flora.js` | `client/world/` | Medium. Place by `MapDef` instead of road and pads. |
| `40-fx.js`, `41-weather.js` | `client/fx/` | Easy–medium. Stop using the gameplay random numbers. Trigger from events. |
| `50-rig.js`, `51-bestiary.js` | `client/actors/` | Medium. Rigs read `UnitState` plus the client-side view object. Add hero rigs. |
| `60-towers.js` | Meshes and build animation → `client/actors/structures.ts`. Logic → rewritten in `sim/systems/towers.ts` | Split. |
| `61-monsters.js` | `MON` table → `shared/data/units.ts` (named fields). Drawing → `client/actors`. Logic → rewritten in `sim/` | Split. Mechanics like split, summon, aura, regen, frenzy and stomp become reusable effects for both creeps and abilities. |
| `62-game.js` | Waves and AI commander: **dropped**. Some balance ideas carry over. | Rewrite. |
| `70-pixelfont.js` | `client/ui/` | Easy. |
| `72-ui.js` | `client/ui/`, `client/input/` | Rewrite. A MOBA HUD is different (ability bar, portrait, minimap, shop). Keep the touch and gesture handling. |
| `80-audio.js` | `client/audio/` | Easy. Add a mapping from events to sounds. |
| `90-main.js` | Camera → `client/render/camera.ts`. Loop → `client/main.ts` | Medium. The camera gains follow-the-hero and edge-pan. |

## 7. Milestones

Each one ends with something playable or checkable and a clear "done" test.

### M0: Tooling (small) — done
Delivered as planned, with these differences:
- `sim/` and `shared/` are type-checked with no DOM types (`tsconfig.core.json`), so browser globals fail to compile there as well as failing lint.
- three.js came from npm as r187. M2 pinned it to **r170**, the version the legacy shaders patch (`ShaderChunk` edits). Moving past r170 means re-checking those patches.
- The video and screenshots (`media/`) and the video recorder were removed after M2, at your request.
- GitHub Pages deployment is not set up. CI builds `dist/index.html` and keeps it as a downloadable artifact.

- Add Vite, TypeScript (strict), ESLint and vitest. Set up a single-file build.
- Move `src/` and `index.html` to `legacy/`, unchanged, so the old game stays playable for reference. (Removed later, at the rebrand to Bannerfall; it is in git history.)
- ESLint rule: no `three`, DOM or `Math.random` in `sim/` or `shared/`.
- CI on GitHub Actions: type-check, lint, tests, build.
- **Done when:** `npm run build` produces `dist/index.html`, CI is green, and the legacy game still opens.

### M1: The boundary, with nothing on screen yet (small–medium) — done
Delivered as planned, plus:
- **Controls decided: classic right-click to move** (Dota/LoL style). Right-click the ground to move, right-click an enemy to attack, `A` + click to attack-move, `S` stop, `H` hold, Shift to queue.
- A throwaway debug view (plain shapes) so the controls can be tried in the browser now. The smoke test right-clicks and checks the hero walks.
- A golden replay: a pinned hash for a scripted battle, so any change to gameplay shows up in review.

Rules worth knowing, now in code:
- Attack cycle: windup → hit (or arrow launched) → backswing. Any other order during the windup cancels the blow and refunds the cooldown. The backswing can be cancelled for free (animation-cancelling, as in Dota).
- Idle units fight back against anything within acquire range. A unit on a plain move order ignores enemies; attack-move fights what it meets, then carries on.
- Units push each other apart. Walkers give way to fighters and to units on hold.
- Facing 0 looks along +z, and forward is `(sin f, cos f)`.

- `shared/protocol.ts`, `sim/index.ts` with state, tick, entity storage and the random number generator.
- A flat test map: a walkability grid, no visuals.
- Units can move (A* on the grid) and fight (melee and ranged auto-attack, wind-up and recovery, projectiles).
- Headless test harness: `runSim(seed, commandScript, ticks)` returns a hash of the final state and the event log.
- **Done when:**
  - Tests pass in Node: two units path around an obstacle and fight to the death.
  - The same seed and commands always give the same state hash.
  - The state survives a JSON round trip mid-match and continues identically.

### M2: First playable, one lane (medium–large) — done
Delivered as planned, with these differences:
- **The renderer is reused, not rewritten.** `client/engine/legacy/` is a fork of the legacy rendering files (terrain look, post effects, lights, particles, rigs, tower models, audio). A Vite plugin (`tools/legacy-engine-plugin.ts`) joins them into one module, `virtual:legacy-engine`, so they keep their shared scope without a rewrite. Only `client/engine/` talks to it: `world.ts` takes smoothed snapshot units and tick events and turns them into poses, effects, sounds and a camera, looking up what each unit kind, ability, buff and shot looks like in tables (`rigs.ts`, `spells.ts`, `buffs.ts`, `projectiles.ts`) written against named effects in `fx.ts`. Typed modules can replace legacy files one at a time later.
- **New in the fork:** `35-moba-board.js` builds the battlefield from a `MapSpec` (lane road, trees at the map's blockers, props, cliffs at the edge) and the cores (the old beacon tower, in team colours). The old game's board, monsters and UI files are left out.
- **Look:** your side are the old footmen and archers with orange fire; the enemy are the skeleton horde with glowing eyes and cold blue fire. Towers are the old archer tower, its archers aimed at whatever the backend's tower targets. Deaths shatter into debris; towers and cores explode.
- **Animation follows gameplay:** the swing's strike frame lines up with the end of the backend's windup, and bows draw over the windup.
- **Camera:** follows the hero; edge-pan or middle-drag to look around, Space to snap back, wheel to zoom. The moon's shadow map moves with the view, since the map is larger than the old board.
- **HUD:** the status line, plus health bars on a 2D overlay (`#hud`). The full HUD came with abilities in M3.
- **Debug flags:** `#cam=x,z,zoom` pins the camera, `#ff=seconds` fast-forwards before the first frame (local backend only), `#biome=N` picks the look.
- **Map size:** 80 × 80 rather than 96. It plays well at this size with one lane. The three-lane map in M4 is 96 × 96.

- Frontend renderer, post-processing, camera, rigs, effects and audio ported into `client/`. They read snapshots and smooth between ticks.
- `MapDef` with one lane and two bases. Terrain, props and flora built from it, in one biome (Ashen Pass).
- Backend: creep waves from both bases every 30 s, lane following, aggro rules (creeps go after a hero who attacks an enemy hero), two towers and a core per team, gold for last hits.
- One hero. Right-click to move or attack, `A` + click to attack-move, `S` to stop. Camera follows the hero, with edge-pan and the existing zoom.
- Minimal HUD: hero HP, gold, creep score, game clock.
- **Done when:** you can play from start to finish and destroy the enemy core, and it runs the same in `#worker=1` mode.

### M3: Heroes and abilities (medium–large) — done
Delivered as planned, with these differences:
- **Two heroes, four abilities each** (data in `shared/data/abilities.ts`; behaviour in `sim/abilities.ts`):
  - *Warden* (melee): Shield Bash (stun), Rally (shields allies nearby), Bulwark Aura (passive armor), and the ultimate Charge (dashes to a point, throwing enemies aside and stunning them).
  - *Stormcaller* (ranged): Chain Lightning (jumps between enemies and slows them), Firebomb (delayed blast that leaves a burn), Call the Guard (summons lane guards for a while), and the ultimate Cinderfall (a delayed meteor that knocks enemies back).
- **Targeting:** none, unit and point. There is no separate "direction" targeting; Charge aims at a point.
- **Casting:** walk into range, turn, cast point, then mana and cooldown are paid. Any new order before the cast point cancels it for free.
- **Effects** (`sim/buffs.ts`): stun, slow, burn, shield, aura (bulwark), knockback and charge. Summons are units with an expiry time. Delayed spells live in `state.effects`. Stats from level and buffs come from one place, `sim/stats.ts`.
  - *Since then:* each buff key is one entry in `BUFFS` (`sim/buffs.ts`): `replace`, `disables`, `stats` (read by `sim/stats.ts`), `onTick`/`onExpire` (run by `sim/systems/buffs.ts`) and `onDamage` (shield, shroud; run by `dealDamage`). A new buff is a new entry. Passive and on-attack ability effects (Bulwark Aura, Quickdraw, Grave Rot, Reap) are entries in `PASSIVES` (`sim/passives.ts`), next to `CASTS` in `sim/abilities.ts`. `sim/` has no import cycles: unit lookups live in `sim/state.ts`, the boss's turn in `sim/systems/boss.ts`, and buff hooks are handed `dealDamage` and stats rather than importing them.
- **XP and levels 1–12:** XP from enemies dying within 10 units, shared among the heroes there. One skill point per level. Basic abilities have 4 levels, capped by hero level; the ultimate has 3, learnable at 6, 9 and 12. Killing a hero pays more with its level. Respawn time grows with level.
- **HUD** (`client/hud.ts`): portrait with level, XP, health and mana; ability bar with keys, mana costs, level pips, cooldown sweep and countdown, tooltips, and "+" learn buttons. The bar is clickable, so it works by touch. Range rings and an area preview show while aiming. A hero picker opens at the start.
- **Debug flags:** `#hero=warden|stormcaller` skips the picker; `#level=N` starts the hero at level N with its points unspent.
- **Tests:** each ability has a backend test in `sim/abilities.test.ts`, as do levels, XP and casting rules.

### M4: Bots and the full map (large) — ready for playtesting
Part 1, bots on the one-lane map, is done:
- **Bots are backend players** (`sim/bots/`; a new hero's bot is a `USES` entry per ability in `spells.ts` plus a build in `shop.ts`). Every few ticks a bot reads the state and decides; its decisions are ordinary commands that go through `applyCommand`, so a bot can do nothing a person couldn't, and matches with bots stay deterministic. Each bot has its own random numbers in `state.bots`.
- **What a bot does**, in priority order:
  1. Goes home to heal when low.
  2. Fights an enemy hero when it expects to kill it before it dies. The estimate counts damage per second from both sides' heroes, ready spells, creeps and towers, and fountain healing.
  3. Backs out of enemy tower range unless creeps are tanking, or finishes a tower that's nearly down.
  4. Gives ground to creeps that would wear it down.
  5. Last-hits, timing the blow against the damage the creep is already taking, and moves into range of creeps about to die.
  6. Hits towers its creeps are tanking, and the core.
  7. Clears packs with spells.
  8. Defends its towers from creeps, and clears waves when no enemy hero is near.
  9. Trades blows with the enemy hero when it's safe.
  10. Otherwise stands behind its own wave.

  Each ability has a rule for when it is worth casting.
- **Difficulty** (`shared/data/bots.ts`): easy, normal and hard differ in reaction time, last-hit success, retreat threshold, how badly they misjudge fights, how often they use abilities, harassment, and leading targets with delayed spells. In simulated games, hard beats easy.
- **Match rules added so games end:**
  - Creeps deal half damage to structures, so taking a tower takes a hero.
  - Waves grow 15% stronger every 4 minutes.
  - A lane where a side has no towers left sends that side mega waves (×1.5, plus a footman).
  - Heroes respawn after 6 s plus 3 s per level.
- **Frontend:** the hero picker also picks the opponent (easy, normal or hard bot, or nobody), and the status line shows kills, deaths and the opponent's level. Flags: `#bot=easy|normal|hard|none`, `#foe=<hero>`.

Part 2, the full map, is done:
- **Three lanes** (`shared/map/moba.ts`, 96 × 96): top and bottom run along the map's edges, mid along the diagonal. Each lane has two towers per side. A tower is protected while the tower in front of it *in the same lane* stands. A core is protected until one of its lanes has no towers left. Waves walk all three lanes, and mega waves are per lane. The map is point-symmetric, so neither side has an edge.
- **The river** runs along the other diagonal, crossing each lane at a ford. It is cosmetic: a carved bed with flowing water. Units walk through it.
- **Jungle camps:** three per side (small: two wolves; medium: three spiders; large: a golem and two spiders), in forest clearings with a trail to the nearest lane. They fill at 0:30 and refill a minute after they're cleared, unless someone is standing in them.
  - Neutrals never start a fight. Hit one and the whole camp turns on the attacker.
  - They give up beyond 9 units from their camp, then walk home healing.
  - Only attack-moving draws your units into them. Walking or lane-pushing past a camp leaves it alone.
- **Bots** play mid and leave the camps alone. They push harder while every enemy hero is dead.
- **Frontend:** the board draws all three roads and the river with flowing water. Neutrals are drawn with the bestiary rigs: wolves and spiders lunge when they bite, the golem swings. They have their own health-bar colour, and each occupied camp has a soft light, so camps can be found at night. `#map=lane` plays the old one-lane map.
- **Known imbalance:** in bot-vs-bot games on the full map, the Warden beats the Stormcaller. In simulated games, 1v1 bots of the same hero often stall past 40 minutes, because the side lanes stay pushed. A human player pushes more. Gameplay testing will decide the tuning. Hero balance, items or a gold sink belong in M5.

Part 3, fog of war and a minimap, is done:
- **Vision** (`shared/vision.ts`, `sim/vision.ts`): each tick the backend works out a 1-unit grid per team of what its units can see. Sight is 11 for heroes, 8 for creeps, 10 for towers and 13 for cores. Neutrals give no vision. Structures are always known; everything else must be in sight.
- **The rules follow it:**
  - You can't order an attack, or cast at a unit, you can't see.
  - Units drop targets that slip into the fog. One you chose is followed to where it was last seen.
  - Creeps and towers only pick fights with what their side can see.
  - Bots only know what their team sees.
- **The snapshot is the viewer's** (`SimConfig.viewer`): hidden units and projectiles are left out, and so are events about them, so nothing in the frontend can leak them. The snapshot carries the viewer's vision grid. With no viewer (tests, replays), everything is sent.
- **Frontend:** the world and water shaders darken and desaturate fogged ground from a world-space texture. The fog clears fast and settles back slowly. Units that leave sight just vanish. The minimap, bottom left, shows lanes, the river, forest, camps, every unit you can see, the fog, and the camera's view. Left-click or drag looks, right-click moves the hero (or attack-moves after A).
- **Not yet:** trees don't block sight, and there are no wards.

Part 4, 3v3, is done:
- **Matches of 1v1 or 3v3** (picker, or `#size=3`). In 3v3 you have two bot allies against three bot enemies, all at the chosen difficulty. Each side mixes the two heroes.
- **Lanes:** people are assumed to go mid. Each side's bots fill mid, top, then bottom, so your allies take the side lanes.
- **Bots fight together:** sizing up a fight, a bot counts the damage of friendly heroes close enough to join in.
- **Simulated 3v3 bot games** end in 31–39 minutes, split evenly between the sides. The backend takes about 0.2 ms per tick.
- **Rendering cost** is about the same as the one-lane game: about 100 draw calls and 1.05M triangles per frame at normal zoom, since off-screen terrain chunks are culled. Building each frame takes about 1.5 ms of JavaScript before the GPU submission.
- **60 fps on a mid-range laptop still has to be confirmed on real hardware.** The headless browser here renders in software.

**Playtest checklist for the M4 checkpoint:**
- 1v1 on each difficulty.
- 3v3.
- Jungling: attack-move into a camp, or right-click a neutral.
- Fog: lose an enemy in the trees, and watch the minimap.
- Frame rate on your machine.

**First playtest feedback, addressed:**
- **Order feedback:** orders show a ring that closes in on the spot or the unit. The hero's current target has a pulsing red ring, and an attack-move destination has an amber one.
- **Floating text:** last hits float the gold earned, and the hero shows experience gained and level-ups.
- **Camera:**
  - Zoom eases, limited to 0.6–2.8×.
  - Middle-drag no longer triggers the browser's autoscroll.
  - Edge panning ramps up across a 36-pixel band and eases in and out.
  - Panning carries on if the pointer leaves the window through an edge, and is off over the HUD and minimap.
- **Hero balance stays as it is:** in play, the Warden vs the Stormcaller felt even.

Known rough edges:
- Trees don't block sight.
- There are only two heroes.
- In bot-vs-bot games the Warden beats the Stormcaller.
- 3v3 games run long.

- Bot heroes:
  - laning (last hits, keeping range, respecting towers)
  - retreating on low HP
  - fights (focus the weakest target, use abilities when they're ready)
  - pushing towers
  - tuneable difficulty
- Three lanes, a river and jungle camps (the bestiary monsters become neutrals). Fog of war per team, and a minimap.
- Scaling the renderer up to the full map (see section 5).
- **Done when:** a 1v1 against a bot is a real match, and 3v3 with bots runs at 60 fps on a mid-range laptop.

### M5: Depth (open-ended)
- Items and a shop, respawn timers, buyback, objectives (a boss from the bestiary as a Roshan-like), the five biomes as map themes, and a post-match screen.

Part 1, items and the shop, is done:
- **Items** (`shared/data/items.ts`, `sim/items.ts`): 14 items in three tiers. Consumables (Healing Salve, Clarity Draught) stack up to 5 charges in one slot and are used for a heal or mana over time. Seven basic items and five advanced ones add damage, armor, health, mana, regeneration, move speed, attack speed or spell damage.
- **Gold:** heroes start with 500 and earn 2 a second on top of last hits and kills.
- **The shop** is at your base: within 10 units of your spawn, or anywhere while dead. Selling returns half the cost. Six slots; items stay through death.
- **Commands:** `buy` and `sell` are player commands (no unit); `use` takes the hero and a slot. Health and mana keep their fraction when an item changes the maximum.
- **Bots** follow a build per hero, buying whenever they are at base with the gold (usually while healing). They sell their cheapest basic item to make room for an advanced one, and drink a salve under 55% health or a clarity under 40% mana.
- **Frontend:** gold and a six-slot bag sit beside the ability bar. `1`–`6` or a click uses an item, and right-click sells it. `B` or the Shop button opens the shop, which greys out what you can't buy and says when you need to go home. Hovering an item shows what it does.
- **Simulated 3v3 bot games** end in 28–48 minutes, and every bot finishes its build.

Part 2, the boss, is done:
- **The Frost Jotun** (from the bestiary) sleeps in a pit by the river, between mid and the bottom lane. The pit is on the x = z diagonal, so it is exactly as far from one base as from the other. The forest has a matching empty clearing on the other side, to keep the map symmetric.
- **It wakes at 4:00**, and again 4 minutes after it falls. Every player hears of it, fog or not. It has 4,200 health and 6 armor, and hits for 72. Like the camps, it never starts a fight and gives up beyond 9 units from its pit.
- **Every 7 s of a fight it stomps** (the first comes 3 s in): 90 magic damage and a 1.4 s stun to everything within 3.6. It takes two or three heroes, or one late in the game.
- **The reward:** the killer gets 300 gold for the last hit. Every player on its side gets 150, and every hero of theirs alive gets Jotun's Frost for 150 s: +15 damage, +4 armor and +5 health regen.
- **Bots** don't go for it alone. A bot joins a teammate fighting it within 30 units, if its health allows.
- **Frontend:**
  - The Jotun is drawn with the bestiary's ogre rig and ice club, tinted blue, with a big health bar.
  - Its stomp throws a frost ring and shakes the camera.
  - News of it waking or falling crosses the top of the screen, and the minimap pings the pit, which is drawn as an icy diamond.
  - Heroes with Jotun's Frost glow pale blue.

Part 3, the match summary, is done:
- When a core falls, the VICTORY or DEFEAT banner holds for 2.5 s. Then a summary shows the match time and a line per hero, your side first: level, kills and deaths, last hits, hero damage, building damage, net worth (gold plus items) and items. The best in each column is highlighted. "Keep looking" closes it; "Play again" starts over.
- The backend counts each player's damage to enemy heroes and structures (`PlayerState.heroDamage`, `buildingDamage`), from all of its units, summons included.

Part 4, a third hero, is done:
- **The Ranger:** a ranged hero (range 5, 38 damage), quick on its feet.
  - **Q Piercing Shot:** an arrow that flies 10 units in the direction of the click, hitting every enemy in its path.
  - **W Vault:** a leap of up to 5 units, then 25–40% more move speed for 2.5 s.
  - **E Quickdraw:** passive, 8–26% faster attacks.
  - **R Deadeye:** a 1 s aim, then a shot up to 14 units away that can't miss, for 250 / 350 / 450. Any order or stun while aiming spoils it, for free.
- **New ability kinds:**
  - `direction` abilities go off at once wherever you click, reaching up to their range, instead of walking into range first.
  - `line` abilities show a strip of dots from the hero instead of a circle.
  - New buffs: `dash` (a leap; no acting meanwhile), `haste` (move speed) and `quickdraw` (attack speed).
- **Bots:**
  - They aim Piercing Shot at heroes (leading them) or down a line of three or more creeps.
  - They Vault away from an enemy hero when escaping.
  - They save Deadeye for a finish.
  - They have a build for the Ranger.
- **Frontend:**
  - The Ranger is drawn with the archer rig: a bow and a hood, in green.
  - It draws its bow for its abilities, and a red glint brightens while Deadeye is aimed.
  - Piercing Shot leaves a streak and sparks on everything it hit. Deadeye is a bright bolt, a flash and a crack.
  - The hero picker shows all three heroes. In 3v3, each side's three heroes all differ.
- **Balance (bot vs bot, one lane, 6 seeds each way):** the Ranger beats the Warden (5 wins, 7 draws at 30 minutes). The Stormcaller beats the Ranger (8–2). A first tuning; playtesting will decide.

Part 5, buyback and map themes, is done:
- **Buyback:** a dead hero's player can pay to bring it back at once, at its base.
  - The price is 100 + 25 per hero level + 10 per minute of the match (`buybackCost`, shared so the HUD can show it).
  - Afterwards, buyback waits 4 minutes before it can be used again.
  - `{ t: 'buyback' }` is a player command. Everyone hears of a buyback.
- **Bots buy back** when the respawn wait is over 15 s, they can spare the gold (150 over the price), and enemies are at their core (a hero counts as three creeps; four creeps' worth is enough).
- **Frontend:**
  - While dead, a button under the portrait shows the price, or how long until buyback is ready.
  - A news line reports anyone else's buyback.
- **Map themes:** the five biomes (Ashen Pass, Frostfall, Mirefen, Emberscar, Duskmesa) are a picker choice, or random (the default). They change only the look:
  - terrain colours, trees, water (lava in Emberscar), weather, light and mist;
  - the minimap's colours;
  - the jungle creatures' colouring (white wolves and blue golems in Frostfall, for example).
  - `#biome=0..4` still picks one directly.

Part 6, a fourth hero, is done:
- **The Gravecaller:** a ranged curse-caster (range 5, 46 damage). It rots one enemy with every attack, reaps the rot in one blow, and keeps its side alive with its ultimate.
  - **Q Soul Drain:** a skull that hits an enemy within 6, then leaps to the nearest enemy within 4 of the last one: 1 / 2 / 3 / 4 targets by rank, 85–175 damage each. The caster heals all it took from the first target and half of it from the rest. (It shares Chain Lightning's chain search.)
  - **W Reap:** the next attack within 6 s reaps what it hits for 40–100 damage, plus 25–55 for each stack of Grave Rot it tears away.
  - **E Grave Rot:** passive. Each attack that lands adds a stack of rot (up to 3 / 4 / 5 / 6 by rank), and each stack deals 4–10 damage a second. A hit refreshes it to 4 s. Hitting a different unit takes the rot off the last one, so it can only be on one unit at a time. It doesn't stick to structures.
  - **R Deathly Shroud:** for 3 / 4 / 5 s, nothing can bring the caster or allies within 7 below 1 health.
- **How it works:**
  - The rot is a `rot` buff whose value is the stack count. `Unit.rotOn` records whom it is on.
  - `attackLanded()` (`sim/passives.ts`) runs when any attack lands, melee or projectile, and calls the hero's `PASSIVES` hooks (Grave Rot's `onAttackLanded`, then Reap's `onRiderLanded`).
  - Reap is a `reaping` buff on the caster that the next attack to go out takes (`attackLaunched`, Reap's `onAttackLaunched`). The projectile carries it (`Projectile.reap`), so a shot already in the air when you press W doesn't count.
- **`ally` targeting:** a new ability kind for spells cast on a friendly unit (yourself included; not on structures). `targetsUnit()` covers both unit kinds. The Gravecaller first had Mend (a heal) and Harvest (health and mana from nearby deaths); playtesting found the heal too weak to invest in, so they became Reap and Grave Rot. No ability uses `ally` targeting now, but it stays for later heroes: ally spells aim at friends, and pressing the key a second time casts on yourself.
- **Bots:**
  - A "support" step comes before fighting: they Shroud when an ally hero nearby is under 25% with an enemy hero close.
  - They Reap when the target is one stack short of full or the burst would kill it.
  - They Soul Drain heroes in a fight, and creeps when hurt.
  - Their build leans on attack speed.
- **Frontend:**
  - The Gravecaller is drawn with a staff, hood and robe, in violet, with a green light.
  - Its attacks are green soul-bolts; a reaping shot is a skull.
  - Soul Drain is a bone skull with green fire in its eyes that flies from the caster's hand to each victim in turn, trailing green. A stream of life runs back to the caster at every bite.
  - Rotting units drip green, with one pip over the head per stack (the snapshot carries `rot`, the stack count).
  - Reap waiting is green fire at the staff's head. The reap itself is a burst and a column of green fire.
  - Shroud is a violet ring, and shrouded units glow pale violet.
- **Balance (bot vs bot):** see the commit; playtesting will decide.

### Later: Multiplayer
- Run `sim/` on a Node server behind a `WebSocketBridge`.
- Send snapshot diffs.
- Let each client predict its own hero's movement and correct when the server disagrees.
- Interest management, so each client is only sent what it can see. This is also what prevents map hacks.

If milestones M0–M5 follow the rules above, this is new code around an unchanged backend.

## 8. Testing

- **Headless backend tests** (vitest, Node): unit tests per system, plus scripted scenarios ("a creep wave meets a tower", "a stun stops a channelled cast").
- **Golden replays:** a few seeds with command scripts, checked against stored state hashes. These catch unintended balance or logic changes. When a change is intended, regenerate them on purpose.
- **Boundary checks:** the ESLint import rules, a JSON round-trip test, and a CI job that runs the bundled backend in plain Node.
- **Frontend smoke test:** headless Chromium (as in `tools/cdp.js`) loads the build, plays 60 s of a bot-vs-bot match, and fails on any exception. It also saves a screenshot to look at.
- **Bot-vs-bot soak test:** runs 100 headless matches at full speed, checks they all end, and checks for runaway entity counts.

## 9. Risks

| Risk | Mitigation |
| --- | --- |
| The renderer doesn't scale from the 36-unit board to a ~96–150 unit map | Chunked terrain, culling, a shadow camera that follows the view. Measure performance in M2 with the one-lane map before building three lanes. |
| Combat feels floaty because the frontend smooths between snapshots | The backend owns attack timing. The frontend plays wind-up animations as soon as the attack event arrives. A 30 Hz tick, with 60 Hz as a fallback. |
| Bot AI eats a lot of time | Start with a simple scored decision list. Keep bot code in the backend so it uses the same commands a player does. |
| Scope creep (MOBAs are huge) | Hold the milestone "done" tests. Hero count and items stay small until M4 feels good. |
| The visual identity is lost on a bigger, busier map | Keep the tilt-shift miniature look and lighting-led style. The camera stays close and follows the hero, so it still reads as a diorama. |
| Legacy code is dense and slow to port | Port by behaviour, not line by line. Use the legacy build as the visual reference, with side-by-side screenshots. |

## 10. Housekeeping

- **README links.** They point to another account's GitHub Pages deployment. Repoint them, or replace them once this repo deploys its own build.
- **Repo size.** The video is gone from the working tree, but `.git` still holds its old copies (about 90 MB). Shrinking that needs a history rewrite and force-push, which needs your explicit go-ahead.
- **Committed build.** `index.html` will no longer be committed to the main branch. CI builds it and deploys to GitHub Pages.

## 11. Open questions for you

1. **Hero count and team size for the first real match:** 1v1, or 3v3 with bots?
2. **Controls:** classic right-click-to-move (Dota/LoL), or WASD movement with aimed abilities (more action game)? This changes the order and targeting system early, so it's best decided before M2.
3. **Theme:** keep the dark-fantasy setting with the current bestiary as creeps and neutrals, with the heroes as new characters?
4. **Touch:** keep phones as a first-class target from day one? The current game supports them, but MOBA controls on touch are a design problem of their own.

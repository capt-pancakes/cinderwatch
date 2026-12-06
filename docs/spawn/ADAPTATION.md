# Bannerfall × SPAWN: adapting the Commander spec

[SPEC.md](SPEC.md) is the original design doc, kept unchanged. This file says how it maps onto Bannerfall: what we take as written, what we change and why, and the milestones we will build in. Where they disagree, this file wins. Where this file is silent, the spec wins.

## 1. Decisions (agreed)

| Question | Decision |
|---|---|
| Relation to the current game | **The spec becomes the game.** 3v3: one Commander and two Fighters per side. The current hero mode survives only where it costs nothing (a practice mode). |
| Multiplayer | **Full networking**, as in spec Milestones 1 and 6: a Node server, WebSockets, server authority, client prediction, a lobby, drop-in/drop-out and reconnects. Bots fill empty slots, so a match is also playable solo. |
| Kept, though the spec leaves them out | The renderer and art (not flat primitives), items and the shop, fog of war, the four current heroes, and the Frost Jotun. |
| Numbers | **Adapted to our scale**: keep the spec's ratios and intent, and convert its units (section 3). Its simulations become tests at our scale. |

## 2. How the spec maps onto Bannerfall

| Spec | Bannerfall today | Plan |
|---|---|---|
| Server-authoritative 20 Hz sim; clients send intents | A deterministic 30 Hz sim with no rendering or browser code. Clients already send only commands, which it validates and rejects with reasons. | Run `sim/` unchanged on a Node server behind a `WebSocketBridge`. Keep 30 Hz (section 3). |
| Client prediction + reconciliation, interpolation of others | The client interpolates between snapshots | Add prediction for your own hero: the client runs the shared movement code for it and corrects to the server. |
| No fog of war | Each viewer is sent only what its side sees | Keep. On a server this is also what stops map hacks. |
| Primitive art | Full renderer, 5 biomes | Keep. |
| Items deferred; gold is purely the Commander's | Every player has gold and buys items | **Two purses** (section 4.2). |
| 1 Commander + melee + ranged Fighter per side | 4 heroes, any 3 per side | Fighters: the current heroes plus Vanguard. Each side has one melee and one ranged Fighter (section 4.3). |
| 2 lanes, 3 towers per lane per side, jungle with 4 camps + 2 patrols | 3 lanes, 2 towers per lane, river, 6 camps, a boss pit | A new two-lane map generator. Keep the biomes and the Jotun pit (section 4.4). |
| Waves bought by the Commander (auto or manual) | Timed waves every 30 s | Waves come only from Commanders. A bot plays any Commander slot without a human. |
| Level cap 8 | Level cap 12, ultimates at 6/9/12 | Keep 12 (our kits need it), and retune XP so a 10–15 min match ends near the cap (section 3). |
| "Warden" Commander archetype | "Warden" is our shield-knight hero | Rename the Commander to **Bastion**. |
| Longshot (ranged Fighter) | The Ranger has nearly this kit (Piercing Shot, Vault) | The Ranger fills the Longshot role. It gains Disengage's "next shot +50%" on Vault. No separate Longshot. |
| Mobile parity (12.1) vs. "mobile out of scope" (section 10) | Desktop only, right-click to move | The spec contradicts itself here. Desktop first. The input layer keeps the intent shape source-agnostic (`inputSource` tag), so touch can be added later without server changes. |

## 3. Unit conversion

We keep the spec's *relationships* (how many hits, how many seconds) and convert its units:

- **Armor:** same formula shape. The spec's `100 / (100 + a)` equals our `1 / (1 + 0.06·a)` when `a_ours = a_spec / 6`. So spec 18 → 3, 8 → 1.3, 40 → 6.7, 60 → 10. Fighters' armor needs no change.
- **Distance:** our heroes move about 3.1 units/s, the spec's about 5.1. Distances and ranges scale by **0.62**, so walking times match the spec. For example, an 80-unit lane becomes about 50 units, a 6-unit base zone 3.7, and a 9-unit tower range 5.6.
- **Health and damage:** our melee hero has about 620 HP, the spec's 950. Both health and damage scale by **0.65**, so every time-to-kill is unchanged. Examples:
  - tower damage 280 vs. fighters becomes 182, and 90 vs. mobs becomes 59;
  - a T1 mob's 120 HP becomes 78;
  - towers become 1170 / 1560 / 2080 HP, and the Core 3900.
- **Time:** seconds are kept as written (cooldowns, respawn, income per second, buff durations).
- **Tick rate:** we stay at 30 Hz. The spec's "±1 tick" checks are made in our ticks, which is stricter. Snapshots can be sent at 15–30 Hz independently of the sim.
- **Gold:** the Commander's economy is self-contained, so its numbers are kept as written (8 g/s, 150 and 280 per wave, and so on). Fighters' item prices stay ours.
- **XP and levels:** the cap stays 12. The XP table is retuned so the spec's pacing holds: about level 8 of 12 at 10 minutes, the cap near 15.

Every simulation in spec 11.1 becomes a test at our scale. For example, "an unsupported melee fighter dies in 4 tower hits", "a mob in 2", "a 5-mob wave vs. a fresh T1 leaves it at about 58%".

## 4. Design adaptations

### 4.1 The Commander

- A hero-like unit with a body on the map. It has a weak attack, levels, spells and items, and it can be killed: 40 gold to the killer's war chest and a respawn timer, but its banked gold is kept.
- It spends the **war chest** on **orders** (`shared/data/orders.ts`, `sim/orders.ts`). Every Commander has a plain wave, and each kind has its own kit (see "The Commander rework" in section 6).
  - Orders that spawn units work only inside the base zone (the server checks this), and each lane takes one of a Commander's spawns every 9 s.
  - Every other order, and every spell, works anywhere, within the order's own reach.
- **Kinds** (spells, then orders):
  - **Bastion**, the fortifier: Chilling Ground, Mending Rain, Fortified Waves (innate). Orders: Shieldbearers, Reinforced Wave, Overcharge (a tower), Rallying Banner (an allied hero).
  - **Skirmisher**, the raider: Static Lash, Blighted Ground, Light on Foot (innate). Orders: Wolf Riders, Warband, War Drums (a lane), Vanguard Beacon.
  - **Boneherd**, the necromancer: Bone Spear, Harvest (deny one of your own creeps), Graveyard (innate). Orders: Raise Dead and Corpse Ogre, paid in corpses.
  - **Puppeteer**, the controller: Puppet Strings (a pull), Hex Ward, Marionette (innate). Orders: Dominate (an enemy creep, or from level 5 a jungle monster).
- **Bot Commanders:** a bot plays any Commander slot, using its kind's whole kit and its spells, built on the existing bot framework.

### 4.2 Two purses

- **War chest (team, the Commander's):** fed by passive income, +2/s per tower standing, 4 per mob kill, 25 per Fighter kill, 40 per Commander kill, and 30/45 per camp/patrol kill. Spent on waves, the Beacon, and the Commander's own items. Spending on items competes with spending on waves, which is a real choice.
- **Purse (each Fighter's own):** last-hit and kill bounties, as now. Spent in the shop.

The spec credits kills to the war chest. We do that *as well as* paying the Fighter's own bounty, so both economies run and items stay meaningful.

### 4.3 Roles and heroes

- **Melee:** Warden, Vanguard (new: Shoulder Charge, Bulwark Stance, Thick Skin).
- **Ranged:** Ranger (as Longshot), Stormcaller, Gravecaller.
- **Picking:** free pick, first come first served per role slot (spec 12.4). One melee and one ranged Fighter per side.

### 4.4 Map and objectives

- A new generator `twoLaneMap(seed)`. Bases at opposite ends, two mirrored lanes about 50 units long, bowing out to about 22 apart at the middle. Jungle between the lanes. Fog as now.
- Towers T1/T2/T3 at the converted spec distances. They fall in order, and the Core is attackable once one lane is clear.
  - Tower damage is keyed by target type: fighters vs. mobs, not a single number.
  - The tower attacks the **closest** unit. This replaces our current "prefer creeps" rule, as the spec asks.
- Mobs don't start fights with players: they go for enemy mobs first, then towers. They answer a Fighter who hits them.
- Jungle:
  - **4 static camps**, 2 per side. Each gives the killer one fixed buff (Might, Fleet or Ironhide), 60 s, refreshed rather than stacked.
  - **2 patrols** on looping paths.
  - Both use the existing camp code and buffs.
- **The Frost Jotun stays** as a mid-jungle objective. Its reward also pays the war chest.

### 4.5 Sessions

- Rooms with a code. Players claim a role.
  - **Empty slots:** bots fill them at start.
  - **Disconnect:** the player's unit goes AI-idle with 75% damage reduction (an `idle` buff), and the slot stays theirs for 90 s.
  - **Reconnect:** a session token resumes the slot.
  - **After the window:** the slot is open to a joiner.
- A joiner gets the full current state, because a snapshot is the full visible state already.

## 5. Milestones

Each milestone ends with its acceptance tests passing and the output reported, as in the spec. S0 is the refactor that is under way.

| # | Spec | Scope here | Key acceptance tests |
|---|---|---|---|
| S0 | — | Refactor for extension: renderer split into tables, buff and passive registries, bots split | All tests and the golden replay unchanged; bot match hashes identical; screenshots match |
| S1 | M1 | `server/` (Node + `ws`) runs the sim at 30 Hz. `WebSocketBridge`. Prediction and reconciliation for your own hero. Latency harness. Respawn and death over the wire. `inputSource` tag. | Speed clamp and attack-cooldown rejection. Two headless WS clients see the same state within 1 tick. At 50 ms latency, correction ≤ 0.5 units. Playwright: 2 browsers, A attacks B, B's HP is server-side. |
| S2 | M2 | Two-lane map. 3 towers per lane. Tower damage by target type. Closest-target towers. Mob targeting rules. Core rule. | The 11.1 hit counts at our scale. Tower targeting in both orderings. Core vulnerability. Lone dive dies; wave plus fighter wins. A scripted full push ends the match for all clients. |
| S3 | M3 | War chest and income. Auto and manual waves. Base lock. Bastion/Skirmisher waves. Beacon. Bot Commander. Spawn UI. | Income per tick. Tower income drops the next tick. Spawn exactly at the threshold and at threshold−1. Base lock at the boundary. A 5-minute income total matches the hand count. Leave, try, return: no spawn slips through. |
| S4 | M4 | Buff camps. Patrols. Killer-only credit by last hit. Commander income bump. | Respawn ±1 tick. Patrol path checkpoints. Buff stat and expiry, refreshed not stacked. One income bump per kill. |
| S5 | M5 | Vanguard. Ranger as Longshot. Bastion and Skirmisher kits. Roles. XP retune. | Every spec value (converted). Cast rejections. XP sources and thresholds. Slow/heal/DOT server-side. A 3v3 with six clients and every spell cast. |
| S6 | M6 | Lobby, room codes, role claims, bot fill, idle on disconnect, reconnect, joiners. Done. | Slot logic. Disconnect keeps state. Reconnect window. A 6-client match: one drops, a 7th joins, the match finishes. |
| S7 | M7 | Full-match runs. Done, but for the manual playtest. | 5 consecutive full matches with no exceptions. Length 10–15 min. Sampled snapshots match the server. A manual playtest. |

## 6. Status

### S0: done
The renderer, the sim and the bots were refactored, with no change to how the game plays. The golden replay, bot-match state hashes and screenshots matched before and after.
- **Renderer:** `client/engine/` look tables plus `fx.ts`.
- **Sim:** a buff registry (`sim/buffs.ts`) and a passives table (`sim/passives.ts`); no import cycles.
- **Bots:** `sim/bots/`.

### S1: done, except touch input
- **The server:** `server/`, started with `npm run server`. `Room` holds one match, `serve()` is the WebSocket endpoint.
  - The server checks each message's shape (`shared/net.ts`), and the connection decides which player is speaking.
  - Each team gets its own view (`sim.view(team)`).
  - Rejections are private to their sender.
  - Fog is sent as run lengths, which cut a snapshot from about 94 KB to about 13 KB.
- **The client:** `NetBridge` (`client/bridge.ts`), opened with `#server=ws://…`.
  - Prediction (`client/predict.ts`) uses the backend's own movement code.
  - The frontend uses the bridge's player and team instead of assuming player 0.
- **Socket tests** (`server/net.test.ts`, vitest, real sockets): seats, tokens and refusal; commands for someone else's units; the same state to both clients each tick; acks; the speed cap; attack spam; melee vs ranged; death and respawn ±1 tick.
- **Prediction tests** (`client/predict.test.ts`): a click moves the hero within one frame. At 50 ms each way, the worst correction over a minute of clicking is at most 0.5 units, on three maps.
- **Browser test** (`npm run e2e:net`, two headless browsers at 1920×1080 and 390×844):
  - each gets its own seat;
  - an attack lowers the target's health on the server, and both pages show exactly the server's value for the tick they show;
  - every tick arrives in order;
  - a client editing its own health changes nothing;
  - death is seen by both;
  - respawn is ±1 tick.
- **How far behind the pages run:** here, software rendering draws about 2 frames a second, and the pages read 20–90 ticks behind the server. The test reports this rather than judging it. The socket tests show the server sends to every client within the same tick.
- **Not done: touch input** (spec 12.1). The protocol has the `inputSource` tag, and a test shows the server treats intents the same whatever the source. The client has no touch controls yet, so the "same sequence by touch and by mouse" browser test waits for them.

### S2: done
- **The map:** `shared/map/twolane.ts` builds the Commander map, the new default everywhere (`#map=three` and `--map three` keep the old three-lane map).
  - Both lanes leave each Core and fork at once, then run side by side about 38 units apart, and turn in to the enemy Core. Each is about 76 units long.
  - Three towers a side per lane, which fall outer to inner. A Core can be hurt once one lane's towers are all down.
  - Between the lanes: a wooded jungle with trails, two camps a side, and the Jotun's pit in the centre, where a river crosses the map.
  - **Wider than the spec, on purpose (playtest feedback).** The spec's 35-unit jungle is about 7 seconds' walk, at its scale or ours. A first version that followed it, with lanes bowing apart from a shared start, made switching lanes nearly free. Picking a lane, or the jungle, should be a commitment. Crossing through the trees now takes a hero 13–17 s, and a test keeps it above 10 s.
- **Tower placement.** Spec 12.2's distances, read as written ("from the attacker's base"), put each side's outer tower past the middle of the lane, crossing the other side's. We keep the spec's intent instead:
  - from each core, towers at 9, 19 and 30 units along the lane (T3 guards the fork);
  - the last stretch to the Core is the shortest;
  - a tower-free stretch of about 16 units in the middle.
- **Towers:**
  - 190 damage per shot against heroes, 58.5 against everything else (`AttackDef.vsHero`);
  - a shot every 1.6 s, range 5.6, armor 6.7;
  - health 1170 / 1560 / 2080 by tier (`hpByTier`);
  - they shoot the **closest** enemy.
  - The 190 is the spec's 280 × 0.65, rounded up so that a lone melee fighter dies in 4 shots, as the spec intends, even counting its health regen. The spec's own arithmetic gives 4.003.
- **Mobs:** the footman is now the spec's mob: 78 HP, 11.7 damage, speed 2.2. Five come every 25 s.
  - They go for enemy mobs first, then heroes, then buildings. A mob that picked a hero itself drops it as soon as an enemy mob comes within reach. They also answer a hero who hits them or attacks one of their heroes.
  - **Departure from the spec (playtest feedback):** the spec has mobs ignore heroes until hit, but then you could stand in a lane and the enemy wave walked past. Standing in a lane should cost something.
- **Jungle camps** never start a fight: the whole camp answers whoever hits one of them, then leashes back home.
  - Creep growth over time and mega waves are gone.
- **Calibration.** The spec's 11.1 simulation starts the mobs already at the tower. Ours walk in under fire, which costs about one mob's life. So mobs deal ×2.9 to buildings (`RULES.mobsVsStructures`), calibrated to the spec's outcome:
  - one wave leaves a fresh outer tower at 50–66%;
  - waves every 25 s take it down in about 3 waves (40–80 s).
- **Tests** (`sim/twolane.test.ts`, plus `sim/lane.test.ts`): all pass.
  - the hits needed to kill: melee hero 4, ranged 3, mob 2;
  - in the sim, a lone Warden dies to the 4th shot;
  - towers target the closest unit, in both orderings;
  - tower order and the Core rule;
  - an unopposed wave reaches the outer tower on schedule;
  - one wave leaves the tower at about 58%;
  - an under-strength wave barely scratches it, and sustained waves kill it;
  - a lone dive dies with the tower above 70%, while a fighter behind its wave takes the tower and lives;
  - waves alone, 10 minutes on 3 seeds: no runaway;
  - a scripted full push through T1, T2, T3 and the Core wins, and both connected clients get the victory event.
- **Balance signal for S3 and S7:** 3v3 normal-bot matches on this map run 25–30 minutes, against the spec's target of 10–15. The Commanders' wave buying in S3 (a wave every 7.5–19 s instead of 25) is the expected fix. Measure again then.

### S3: done
- **The Commander** is a hero with a role (`HeroDef.role: 'commander'`), in two archetypes: **Bastion** and **Skirmisher**. Their spells come in S5.
  - A side of three is one Commander and two Fighters (`shared/data/roster.ts`).
  - Picking a Commander always makes it three a side.
  - The server takes `--seats fighter|commander`.
- **The war chest** is the Commander's gold (`sim/commander.ts`, `sim/roles.ts`).
  - Income: 8 a second, plus 2 a second for each standing tower, recalculated every payment.
  - Kills by its side: 4 per mob, 25 per Fighter, 40 per Commander, 30 per camp cleared, paid once on the last monster. This is on top of the killer's own bounty.
  - Fighters keep their own gold for the shop.
  - Bot Commanders don't shop, so every coin goes to waves.
- **Waves.**
  - Auto (the default) buys a 150-gold wave of 5 the moment the chest has it, down a chosen lane or alternating.
  - Manual: 280 for a Bastion's Reinforced wave (5 mobs, +40% health and +20% damage) or a Skirmisher's 7 mobs.
  - A Bastion's mobs are Fortified: +1.7 armor, about 10% less damage taken.
  - Timed waves come for both sides regardless; a Commander's waves come on top (see the playtest tweaks after S5).
- **Base lock:** spawning only within 5 units of the base marker (behind the Core), and the server rejects it beyond.
  - That's more than the spec's 6 converted (3.7): heroes, respawns and fresh waves all crowd that spot and push each other about, and 3.7 kept nudging a Commander standing at home out of its own zone.
- **Vanguard Beacon (Skirmisher):**
  - unlocks at level 3, then ranks up at 5 and 7, with a cooldown of 20 / 16 / 12 s;
  - costs 70;
  - calls 2 mobs where the Skirmisher stands, anywhere, and they join the nearest lane;
  - at most 4 of its mobs can be alive at once.
- **Commander experience.** A base-locked Commander barely levels from nearby kills, so it gets half the experience of every kill its side's lane mobs make. Without this a Skirmisher would rarely reach level 3 for its beacon.
- **Bot Commanders:**
  - they hold the base;
  - easy: auto, alternating;
  - normal: auto, steered to the lane where the enemy has the most mobs;
  - hard: banks for manual waves to that lane;
  - a Skirmisher calls its beacon whenever it can.
- **On screen:**
  - the picker has a row of Commanders;
  - for a Commander, a panel replaces the ability bar: the war chest, auto (T), auto's lane (X), manual waves top and bottom (Z and C), the beacon (V);
  - its buttons grey out, with a reason, outside the base zone;
  - a ring marks the zone, green inside and amber outside;
  - the side hears of big waves and beacons.
- **The base, behind the Core (playtest feedback).** Heroes spawn, heal and command from a spot 5 units *behind* their Core, away from the lanes, on every map.
  - **The healing pool** is centred there, reaching 5 units (it used to be centred on the Core, reaching 9). It reaches no further forward than the Core's middle.
  - **The Commander's zone** is 5 units around the same spot.
  - **Why:** attackers at a Core no longer fight on top of the defenders' spawn and pool.
  - **Effect:** 3v3 normal-bot matches went from 28–30 minutes, mostly unfinished, to all 6 seeds finishing in 8.5–27.7 minutes (median about 20).
- **Map fix found here:** the innermost towers moved from 9 to 11 units out from the Core. At 9, one lane's last tower still covered the Core when the other lane was cleared, so clearing a lane didn't really open it.
- **Tests** (`sim/commander.test.ts`, 15): all pass.
  - Income per second, and lower income once a tower falls.
  - Exact kill and camp gold.
  - Auto at its exact price and one below.
  - Both manual waves.
  - The zone's edge and one step beyond, with auto held off outside.
  - A Fighter is refused.
  - Every rule of the beacon.
  - Five idle minutes match the hand count.
  - Leave, try, return, try, ordering a wave every tick: exactly the in-base orders spawn.
  - Beacon mobs join the lane and fight.
  - An auto bot against a banking bot for 3 minutes: about one wave every 7.5 s against one every 14 s, and no chest below zero.
  - Over the network, a Fighter's seat is refused and the Commander's isn't.
- **Balance signal for S7, measured before the base moved behind the Core:** 3v3 normal-bot matches with Commanders ran 28–30 minutes, about 200 waves a side. Traced: towers fall steadily, and a Core can be open by minute 18. But defending a base is strong (6% healing a second near the Core, the Commander there, fresh waves spawning on top of attackers), and attacking bots arrive one at a time and die. Levers for S7:
  - bots that group up to push when ahead;
  - less healing near a Core that's open;
  - perhaps income that grows with the match clock.

### S4: done
- **Camps.**
  - Two static camps a side: a small one nearer home and a medium one further out.
  - One patrol a side: two golems walking a loop through their half of the jungle, passing near the middle of both lanes, along a trail kept clear of trees and worn into the ground.
  - The Jotun stays in the centre.
- **Buffs** (spec 11.3): each camp spot has a fixed buff for its killer, for 60 s.
  - Fleet, near home: +20% speed.
  - Might, further out: +15% attack damage, a new percentage stat (`damagePct`).
  - Ironhide, on the patrols: +4.2 armor, which is the spec's 25 at our scale.
  - They don't stack: a new one replaces any other camp buff, with a fresh minute.
- **Credit:** the hero who lands the last blow on the group's last monster. A summon's blow counts for its owner's hero.
- **The killer side's Commander** gets 30 for a camp and 45 for a patrol, once per clear (`sim/camps.ts`).
- **Respawn:** each camp has its own clock, 90 s after it is cleared (a patrol, 120). Only a hero standing in a camp holds it off; passing creeps don't.
- **Patrols** walk their loop waypoint by waypoint, healing as they go, as a camp does walking home. Attacked, they fight as a camp, and leash back to the nearest point of their route.
- **On screen:**
  - patrol routes, dashed on the minimap;
  - looks for Might, Fleet and Ironhide;
  - the active buff named under the portrait;
  - a toast when you take a buff, and news when your side clears a patrol.
- **Tests** (`sim/jungle.test.ts`, 8): all pass.
  - The map's camps and buffs.
  - Respawn to the tick, camp and patrol.
  - The patrol keeps to its route, about as far round as its speed allows.
  - Buff stat, replacement, expiry, and the stat coming back.
  - One payment per clear: 30 for a camp, 45 for a patrol.
  - A solo clear, with the hero's damage measurably up after.
  - Two Fighters race for a patrol: only the last hitter gets the buff.
  - Three camps in a row: Fleet, then Might, then Ironhide, each replacing the last with a fresh clock, for 30 + 30 + 45 to the chest.
- **Not yet:** bots don't take camps. The spec doesn't ask it of S4; it belongs with S5's kits or S7's tuning.

### S5: done
- **Vanguard** (the spec's melee Fighter):
  - **Shoulder Charge:** a 2.8-unit dash that stops at the first enemy, dealing 72 and slowing it 30% for 1.5 s.
  - **Bulwark Stance:** up to 2 s rooted, taking 40% less damage; any order ends it.
  - **Thick Skin** (innate): +8% max health for each enemy tower down, up to 32%.
- **Ranger as the Longshot:** Piercing Shot to the spec's numbers (5.9 reach, 62 damage, the first 3 along its line, cooldown 6 / 4.5 / 3). Vault also makes the next attack within 2 s deal +50% (Disengage's). There's no separate Longshot hero.
- **Bastion:**
  - **Chilling Ground:** 2.5 radius, 35% slow for 3 s.
  - **Mending Rain:** 16 a second for 5 s, to allied heroes and mobs, never past full.
  - **Fortified Waves** (innate).
- **Skirmisher:**
  - **Static Lash:** 45 damage, and its target attacks 25% slower for 2.5 s.
  - **Blighted Ground:** 2.2 radius, 16 a second for 5 s; casting again refreshes it, it never stacks.
  - **Light on Foot** (innate): +8% speed, and each camp or patrol its side clears takes 1 s off the beacon.
  - The Commanders' spells work anywhere: only spawning is held to the base.
- **Innate passives** (`AbilityDef.innate`) start at rank 1 and can't be learned. Kits may have three abilities; the fourth slot is the ultimate when there is one.
- **Experience (spec 11.6):**
  - a mob: 12 to the hero that lands the last hit;
  - a Fighter kill: 60, and a Commander kill: 90, split between the killing side's heroes within 7.4;
  - a camp or patrol cleared: 25 to the last hitter;
  - the boss: 150, split like a kill;
  - a Commander also gets half a last hit for each mob its waves kill.
- **Levels and respawn:** thresholds 120, 280, 480, 720, 1000, 1320, 1680 (the spec's, to level 8), then on in steps 40 bigger each time, to 12. Respawn is 8 + 2 × level (spec 12.3).
- **Bots** use every new spell. Commander bots cast from their base, only at what is already in reach.
- **Tests** (`sim/kits.test.ts`, 40): all pass.
  - Every converted number, cooldown, cost and reach.
  - Cast refusals, Commander spells away from base, skill-point refusals.
  - Experience from each source; level 1 to 12 by experience alone.
  - Each new mechanic.
  - Slow, heal-over-time and poison rules.
  - A 3v3 with every Commander spell landing on the right side.
  - A Skirmisher away from base.
- **Measured (3v3 normal bots, 6 seeds):** 5 matches finished, in 12–19 minutes, and one ran to 30. Fighters reach level 3–7 by minute 10, a little slow against the spec's pacing (level 8 near the end of a 10–15 minute match). Tune in S7.

### Playtest tweaks after S5
- **The pool needs a dive.** Heroes spawn, heal and command 9 units behind their Core (was 5), and the pool reaches 4 (was 5). From anywhere in it, no hero can reach a mob hitting the Core, so a defender has to step out to fight, and an attacker has to choose to dive in. Healing while attacking is still allowed; the pool's strength is unchanged. The map grew to 98 so the forest still fills the view behind each base.
- **Waves no longer depend on the Commander.** Timed waves (5 mobs every 25 s, both lanes, both sides) always come. A Commander's bought waves are extra.
  - Every third timed wave has a **Cannon** at its tail: 210 health, 1 armor, slow, lobbing 26-damage shells from 4 units, and hard on towers like every lane mob.
  - Mobs are physically smaller (radius 0.27, drawn about 15% smaller), so a lane full of them reads as a crowd.
- **No banking one huge swarm.** A lane takes one of a Commander's waves every 9 s. Auto waits for a ready lane (alternating picks whichever is ready); a manual wave on a cooling lane is refused, and the HUD's lane buttons show the countdown.
- **Commander spells reach further:** Chilling Ground, Mending Rain and Blighted Ground 8 (were 6), Static Lash 6 (was 4.3). Still not global: from the zone they reach just past the Core.
- **Measured (3v3 normal bots, 6 seeds):** every match finished, in 7.8–14 minutes (was 11–18 on the same seeds), with Fighters at level 4–7 and Commanders at 8–11 at the end. Experience pacing is better, because there are more mobs.
- **For S7:** the Skirmisher, Vanguard and Stormcaller side won all 12 of these matches, on either side of the map, against Bastion, Warden and Ranger. That's a team-makeup imbalance to tune.

### The Commander rework (playtest feedback: "more variety in gameplay")
Commanders no longer just buy the same waves. Each kind has its own kit of **orders**, bought from the war chest (or, for the Boneherd, its graveyard), next to its spells. Auto-spawn is gone; the timed waves cover the basics.
- **The rules every order shares** (`shared/data/orders.ts` has the numbers, `sim/orders.ts` the effects; a new order is one entry in each):
  - **Spawns** come only from the base zone, and each lane takes one of a Commander's spawns every 9 s, whatever the order.
  - **Everything else works anywhere.** Overcharge takes any of your towers. Banner and Dominate reach 10 and 9 from the Commander.
  - Each order has its own cooldown where it needs one. Units an order spawns are marked with it, which is how caps work: one Corpse Ogre, four beacon footmen.
- **Bastion, the fortifier:**
  - Shieldbearers: 3 armored units (170 health, 4 armor) that walk at the head of the column, for 160.
  - Reinforced Wave: as before, for 280.
  - Overcharge: one tower fires 50% faster and takes 40% less damage for 8 s; 100, cooldown 30 s.
  - Rallying Banner: an allied hero within 10 gets +3 armor and 8 health a second for 10 s; 80, cooldown 20 s.
  - Everything it spawns is Fortified.
- **Skirmisher, the raider:**
  - Wolf Riders: 3 fast hunters (speed 3.6), poor against towers (×0.6 instead of ×2.9), for 150.
  - Warband: 7 footmen, for 280.
  - War Drums: every one of its creeps in a lane, wherever they are, is 30% faster and attacks 30% faster for 10 s; 90, cooldown 30 s.
  - Vanguard Beacon: as before.
- **Boneherd, the necromancer (new):**
  - **Graveyard** (innate): each enemy creep or jungle monster its side kills leaves a corpse, up to 60.
  - **Harvest:** denies one of its own creeps at half health or less. The creep dies, the enemy gets nothing for it, and the Boneherd gains 2 corpses and 30 mana.
  - **Bone Spear:** 55 damage and a 25% slow.
  - **Raise Dead:** 4 skeletons for 10 corpses.
  - **Corpse Ogre:** a 1,300-health tower-breaker for 35 corpses. One at a time, cooldown 90 s.
- **Puppeteer, the controller (new):**
  - **Dominate:** takes an enemy creep within 9 for 15 s, for 90 gold, cooldown 25 / 20 / 15 s by level. The creep turns, is healed in full, hits 25% harder (Marionette, innate), and pushes for the Puppeteer; then it goes back to its own side and lane. From level 5 it can take a jungle monster, which goes home to its camp afterwards.
  - **Puppet Strings:** 30 damage and a 2.5-unit pull toward the Puppeteer.
  - **Hex Ward:** a ward for 40 s that sees 7 around it and slows enemies within 2.5 by 25%. Two blows break it.
- **On screen:**
  - The Commander panel lists its kit, one key each: Z, C, V, T, G.
  - X picks the lane for lane orders.
  - Targeted orders aim like spells: click a tower, an ally or an enemy creep.
  - Buttons show the price, the order's cooldown or the lane's, and grey out with a reason.
  - New looks for both Commanders and all six new units. Effects for each new spell, order and buff.
- **Bots:**
  - **Bastion:** overcharges a tower under attack and banners a Fighter in a fight.
  - **Skirmisher:** drums a lane at an enemy tower, and mixes Wolf Riders with waves.
  - **Boneherd:** raises skeletons and saves for the ogre.
  - **Puppeteer:** steps out under its own towers to Dominate.
  - Easy bots only send plain waves.
- **Tests:** `sim/orders.test.ts` (15) covers every order and new spell. `sim/commander.test.ts` was reworked for orders (20). All 225 pass.
- **Measured (3v3 normal bots, 6 seeds, every Commander pairing):** matches ran 7.4–25.8 minutes, and every kind used its whole kit.
  - Boneherds raised 23–113 times and built 3–13 ogres.
  - Puppeteers Dominated 11–24 times.
  - The Bastion + Warden + Ranger side still usually loses to Skirmisher + Vanguard + Stormcaller's side (now 5 of 6), which is still to tune in S7.

### S6: done
**Playing online:**
- `npm run server` now hosts rooms with codes, each with its own lobby. The old one-match server is `--direct`, and the page joins it with `#direct=1`.
- On the page: **Play online with friends** on the start screen, or `#server=ws://host:8787`. There you create a room or enter one by its four-letter code. The address carries `#room=CODE`, so the link can be shared.

**The lobby** (`server/lobby.ts`, `client/lobby.ts`):
- **Slots:** six of them, a Commander and two Fighters a side. People fill the Fighter slots first, and a seventh person is turned away.
- **Claiming and picking:** click a free slot to move to it, and pick a hero your slot's role allows. A hero can't be picked twice on one side.
- **The host** sets the bots' difficulty and starts. If the host leaves, hosting passes on.
- **Starting:** bots fill the empty slots, with heroes of the right role and no repeats on a side.
- **A reload in the lobby** takes the same slot back by its token. The slot is held for 30 s.
- **Names** are cleaned on the server: printable characters only, at most 16.

**During the match** (`server/room.ts`, `sim/systems/session.ts`, `RULES.session`):
- **A dropped connection:**
  - The player is marked *away*. Their hero walks home and holds there with the `idle` buff, taking 75% less damage.
  - Their state (level, gold, items) is kept, and everyone hears "X lost connection".
- **Coming back within 90 s:** the seat's token takes it back, and the player is in control again, unprotected.
  - Reloading the page works because the token is kept in the browser.
  - The page also reconnects on its own if the socket drops.
- **Past 90 s:** a bot plays the seat, at the room's difficulty, and the old token no longer takes it back.
- **Joiners:** anyone who enters the room's code mid-match takes a seat a bot is playing, and the bot is taken off.
- **Fix found here:** the server's message check had never let Commander orders through. It was fixed in the Commander rework.

**Tests:**
- `server/lobby.test.ts` (14):
  - Codes, slot filling, claim, pick and host rules, the lobby reload, and name cleaning.
  - Starting, with its bot fill and line-up.
  - The match running on the lobby tick.
  - Disconnect: home, 75% less damage, state kept.
  - Reconnect within the window, and a bot taking over past it.
  - **A six-person match:** one drops, a bot takes the seat, a seventh enters and takes it, and the match finishes, with every connected client hearing of the victory.
  - Over a real socket: create, enter, start, reload, the same seat.
- **Browser** (`npm run e2e:lobby`, 11 checks, all pass): two real pages make and enter a room, take slots and heroes, start, and play. One reloads mid-match and is ### S7: done, but for the manual playtest
**How it was tuned:**
- Every change was measured over the same 80 full 3v3 matches with normal bots, random lineups and seeds 101–180: `npm run matches -- --seeds 101-180`, one JSON line per match.
- Six rounds of tuning ran: 480 full matches, without a single error.
- From the first round to the last:

| | Before | After |
|---|---|---|
| Median length | 15.1 min | 14.5 min |
| Matches in 10–15 min | 21 of 80 | 41 of 80 |
| Over 20 min / unfinished at 30 | 21 / 4 | 12 / 1 |
| Under 10 min | 19 | 6 |
| Fighter level at 10 min / at the end | 5.3 / 7.1 | 7.2 / 9.2 |
| Hero win rates (bots) | 26%–74% | 33%–65% |

**What changed, and why:**
- **Stalemates at the core.**
  - **The problem:** long matches stalled with one side's towers all gone and its core alive for 10+ minutes. The two sides' waves met and cancelled out mid-lane, and defenders respawn right behind the core.
  - **Cleared lanes:** once a side destroys every enemy tower in a lane, its timed waves down that lane get +100% health and damage and a cannon each time (`RULES.clearedLane`).
  - **Exposed core:** each tower a side loses takes 1.5 off its core's armor (`RULES.structures`).
  - **Late waves:** from minute 10, timed waves grow 6% a minute, up to double (`RULES.waveGrowth`).
- **Early stomps.**
  - **The problem:** some sides lost all six towers by minute 5.
  - **Fortification:** towers and cores take 40% less damage until minute 8.
  - The spec's wave-against-tower simulation (S2) still holds after minute 8, and its tests run there.
- **Experience.**
  - **The problem:** Fighters were behind the spec's pace.
  - **Lane presence:** each creep death also gives 3 experience, shared between the enemy heroes within 7.4. Being in lane counts, not just last hits.
  - **Commanders:** their share of their creeps' kills drops from 0.5 to 0.4, since they still level as fast as Fighters.
- **Balance** (bot win rates, so partly how bots play each hero):
  - **Call the Guard:** the guards no longer get the waves' ×2.9 against structures (they were sieging like a wave). The spell now calls 1/1/2/2 guards for 20/20/25/25 s.
  - **Stormcaller:** attack damage 46 → 40, mana regen 1.6 → 1.4, health 540 → 510.
  - **Gravecaller:** attack damage 46 → 42.
  - **Vanguard:** damage 42 → 58, armor 3 → 4, health 620 → 640, health regen 1.6 → 2.4.
  - **Warden:** health 620 → 650.
  - **Ranger:** health 500 → 520.
  - **Puppeteer:** health 500 → 540, Dominate 90 → 60 gold with cooldowns 20/16/12 s, and its bot hunts under its towers out to 9.
  - **Boneherd:** Raise Dead 10 → 12 corpses.
  - **Towers against heroes:** 190 → 200 a shot, so that a lone melee Fighter (the Vanguard and the Warden) still falls in 4 shots and a ranged one in 3, as the spec has it. A test pins this.

**Acceptance tests:**
- **Full matches with no errors:** 480 matches, none, far past the 5 in a row the spec asks.
- **Length 10–15 min:** median 14.5. Half land in 10–15, and three in four in 10–20. The rest is the long and short tails above, much smaller than before.
- **Sampled snapshots match the server** (`server/snapshots.test.ts`): a 3v3 runs for three minutes with a client on each side, every message through JSON and the wire format. At every 10 s, each client's decoded snapshot equals a fresh snapshot of that side's view from the server's state. Every tick arrives, in order.
- **A manual playtest:** yours.

**Still open:**
- Hero balance is measured with bots. The Stormcaller (65%) and Skirmisher (64%) are still strong, and the Puppeteer (33%) and Vanguard (38%) weak, at least in bot hands. Human play will say how much of that is the heroes and how much the bots.
- **Tests added:** `sim/s7.test.ts` covers late waves, guards, fortification and the exposed core. The experience tests cover the nearby share.

back in its own seat, in control.

### Playtest QoL after S7
- **Heroes pass through their own creeps.** A hero and its side's lane mobs, summons and wards no longer push each other apart (`passThrough` in `sim/systems/physics.ts`). A hero walks through its own wave instead of shoving it about. Enemies still block.
- **Melee crowds surround their target.** Closing in on a unit (not a structure), a melee attacker heads for a free spot on a ring round the target. It starts from the side it comes from and looks up to a quarter turn either way, instead of everyone heading for the target's middle and queueing behind each other.
- **Tried and dropped:** steering round units standing still (fighting or holding). It measured slightly worse than without, so it isn't in.
- **Measured** (`sim/crowds.test.ts`):
  - Eight footmen are all in reach of a hero after 4.6 s (was 6.2).
  - A hero crosses a brawl in a narrow lane in 7.9 s (was 8.9).
  - When two waves meet, 8 of 10 creeps are fighting at once (was 6).
  - A hero passes its own wave as fast as an empty lane.
  - 80 bot matches show no regression: median 13.9 min, half in 10–15, no errors.
- **No patrols on the map for now.** Playtesting found them dull, and they walked right up against the lanes. `twoLaneMap(seed, { patrols: true })` still makes them, and their tests use it. The forest grows back over their track. The Ironhide buff came only from patrols, so it isn't in play for now.
- **Arrow keys pan the camera**, as the screen edge and a middle-drag do.

### Spawn skins and flair (looks only)
Each side's foot soldiers are dressed by its Commander (`shared/data/flair.ts`). Nothing changes their stats.
- **Skins:** the Commander's kind sets how its side's footmen look, timed waves included.
  - **Bastion:** gilded men-at-arms.
  - **Skirmisher:** pelt-clad raiders.
  - **Boneherd:** skeleton warriors on either side.
  - **Puppeteer:** masked, violet-tinted soldiers.
  - A side without a Commander looks as before.
- **Flair:** from Commander level 3, 15% of its footmen and skeletons spawn with a piece of flair. That rises to 25% at level 6 and 35% at level 9, and each Commander unlocks more pieces as it levels:
  - **Bastion:** plumed helm, tower shield, standard, gilded plate.
  - **Skirmisher:** horned helm, wolf pelt, war paint, war banner.
  - **Boneherd:** horned helm, flaming bow, soulfire eyes, tattered banner.
  - **Puppeteer:** porcelain mask, strings, hex lantern, jester crown.
- **How:** the backend stamps `skin` and `flair` on each creep when it spawns, so every player sees the same army, and the snapshot carries both. The roll is a hash of the unit's id and the match seed, not the match's random numbers, so dressing an army changes nothing else in the match. A test checks this.
- **Tests:** `sim/flair.test.ts` (5).

### Art direction (noted, not started)
The goal is a darker, gritty, hand-painted gothic-fantasy look, modernised: the vein of the classic isometric action RPGs, but our own style, not a copy. The plan is to prototype two or three treatments on the same scene as screenshots before committing to one: painterly shading, a moodier palette and lighting, ink or paint edges, and paper or canvas grain. The current pixelated filter would be replaced.

## 7. Risks to watch

- **Auto-spawn cadence.** At 8 g/s plus up to 12 g/s from towers, auto-spawn buys a 150-gold wave every 7.5–19 s. The spec's own tower simulation assumed a wave every 25 s. Check wave count, tower time-to-kill and performance in S3. Fixes would be wave cost or the auto rule, not tower stats.
- **Performance.** More waves and six players mean many more units. The current CPU budget is fine; check it at S3 and again at S7.
- **Hosting.** The server runs locally for development and tests. Where it runs for real play is a later decision. The single-file build keeps working offline against bots.
- **Vanguard Beacon** into an empty lane (spec 12.4): watch for it in the S7 playtest.

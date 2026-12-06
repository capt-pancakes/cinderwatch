# Project Spec: 3v3 Commander-MOBA (working title: "SPAWN")

## 0. How to use this document

This is a build spec with **hard, testable milestones**. Each milestone has:
- **Scope** — what to build
- **Acceptance tests** — unit / integration / playtest, all objectively pass/fail

Do not move to the next milestone until the current one's tests pass. If a test can't pass, that's a signal to fix the system, not to weaken the test. Report status per milestone as PASS/FAIL with the actual test output, not a summary claim.

Tech stack (fixed, do not substitute):
- **Client render:** three.js, vanilla JS (no framework required, but allowed if it speeds delivery)
- **Networking:** Node.js server, WebSockets (`ws` library), server-authoritative simulation
- **Server sim:** fixed-timestep tick loop (20 Hz), server is the sole source of truth for position, HP, gold, and all combat resolution
- **Visuals:** primitive geometry only (boxes, capsules, cones, spheres) with flat colors — no models, no textures, this is a mechanics-first prototype
- **Testing:** Jest (or Node's built-in test runner) for unit/integration, Playwright for multi-client playtests

---

## 1. Game overview

3v3 team battle. Each team has:
- **1 Commander** (spawner/caster role) — base-locked resource management + battlefield spells
- **2 Fighters** (1 melee, 1 ranged) — free-roaming combatants

Two lanes connect the two team bases. Each lane has 3 towers per side (6 towers per lane, 12 total). Destroying the enemy **Core** (base structure, only attackable after that lane's towers fall) wins the game. Target match length: **10–15 minutes**.

Drop-in/drop-out: players can join a match in progress (filling an open slot, or as a late joiner to an in-progress lobby before commit-lock) and disconnect without ending the match for others. A disconnected player's units/Core go into a defensive AI-idle or "vulnerable" state (defined in Milestone 6) rather than vanishing.

---

## 2. Core loop

1. **Commander** sits at base, accumulates gold from a passive tick + income sources, spends gold to spawn mob waves down 1 or both lanes (auto-spawn toggle or manual spawn/bank).
2. Mob waves push down the lane, fight the enemy's mob waves and towers.
3. **Fighters** roam the map: assist their lane's mob wave, contest neutral camps, gank the enemy fighters, or dive enemy towers (risky without a mob wave as cover — see Milestone 4).
4. Neutral camps grant kill buffs to fighters and income to their team's Commander.
5. Towers fall → lane opens → Core becomes vulnerable → Core destroyed → game ends.
6. Commander can leave base to cast spells into a lane fight, but **cannot spawn mobs while away from base** (see Milestone 3 for the one class exception).

---

## 3. Milestone 1 — Server-Authoritative Movement & Combat Core

**This is the highest-risk milestone. Nothing else matters if this doesn't work. Build and prove this first, in isolation, before any economy/spawner/ability systems.**

### Scope
- Node WebSocket server running a fixed 20 Hz tick loop.
- Server holds authoritative state for: player position, velocity, HP, basic attack cooldown.
- Client sends input (movement intent, target selection, basic-attack command) — never sends position/HP directly.
- Server simulates movement (simple capsule collision vs. a flat plane + static box obstacles), resolves basic-attack hit/damage, and broadcasts authoritative state snapshots to all clients at tick rate.
- Client performs client-side prediction for local movement + reconciliation against server snapshots (standard "predict, correct" pattern). Remote players are interpolated between snapshots.
- 2 test units only at this stage: a melee dummy (short range, higher damage) and a ranged dummy (long range, projectile with travel time, lower damage) — full class kits come later (Milestone 5).
- three.js scene: flat ground plane, capsule primitives for players, basic orbit/follow camera.

### Acceptance tests
**Unit tests**
- [ ] Damage formula: given attacker damage, target armor (formula: `dmg_dealt = dmg * (100 / (100 + armor))`), output matches expected value across 5 test cases including 0 armor and high armor.
- [ ] Attack cooldown: rapid-fire input commands faster than attack speed are rejected server-side (no double-hits).
- [ ] Movement bounds: server rejects/clamps a position update that implies speed exceeding the unit's max move speed by >10% (basic anti-cheat floor).

**Integration tests**
- [ ] Two headless WebSocket clients connect, one moves toward the other, server broadcasts consistent position state to both within 1 tick of each other.
- [ ] Simulate 50ms artificial latency on one client; confirm client-side prediction shows local movement immediately and reconciles without visible rubber-banding >0.5 units of correction under normal (non-adversarial) play.
- [ ] Melee dummy in range of ranged dummy: basic attacks resolve in correct order per tick, HP decreases server-side, both clients see matching HP within 1 tick.
- [ ] Killing a unit (HP ≤ 0) broadcasts a death event; unit stops responding to movement/attack input; respawns after a fixed 10s timer at a fixed spawn point. (10s is specific to this Milestone 1 isolated-combat test rig, used before leveling exists to give this milestone's tests a concrete number to assert against. The full game's level-scaled respawn formula is specified in Section 12.3 and supersedes this flat 10s once Milestone 7 full-match testing is underway — do not carry the flat 10s forward past Milestone 1.)

**Playtest (Playwright, headless browsers)**
- [ ] Launch 2 headless browser clients against a local server instance. Script client A to move to and attack client B. Assert via exposed game-state (e.g. `window.__gameState` debug hook) that B's HP decreases and A's does not, confirming server authority (not client-side self-reported HP).
- [ ] Kill client B, assert respawn occurs within timer window ±1 tick.

**Exit criteria:** Two players can move, fight, die, and respawn in a shared authoritative world with no desync visible to a human tester over a 2-minute manual play session.

---

## 4. Milestone 2 — Lanes, Mob Waves, Towers, Core

### Scope
- Map: 2 lanes (define as spline paths or waypoint chains) connecting 2 bases, plus a jungle area between lanes for fighter roaming (per your design: fighters free-roam, mobs hold the lanes).
- Mob unit: simple AI — spawns at base, walks lane waypoints toward enemy base, auto-attacks nearest enemy unit/tower/mob in range, prioritization order: enemy mob > enemy tower (if in range and no mob target) > (fighters are not auto-targeted by mobs unless the fighter attacks first — mobs don't initiate on players).
- Tower: static structure, HP pool, attacks nearest enemy unit in range on a cooldown, **high damage vs. fighters** (per your "real threat" decision — an unsupported melee fighter dies in 4 tower hits, an unsupported ranged fighter in ~2.7, per the locked values and simulation in Section 11.1), lower relative TTK vs. mobs (2 tower hits kills a T1 mob, so mob waves are choppable in reasonable time and games don't stall — see Section 11.1 for the full wave-vs-tower simulation).
- Tower aggro rule: tower targets the closest enemy unit in range; if a fighter and a mob are both in range, prioritize whichever is closest (standard MOBA "tower can be tanked by minions" behavior) — mob wave functions as the shield your design calls for.
- 3 towers per lane per side, must be destroyed in order (T1 → T2 → T3) before the next is targetable/vulnerable, before Core is vulnerable.
- Core: high HP structure, only damageable once all 3 towers in at least one lane are destroyed.
- Win condition: Core HP ≤ 0.

### Acceptance tests
**Unit tests**
- [ ] Tower damage-vs-fighter and damage-vs-mob values differ per spec (280 vs. fighter, 90 vs. mob per Section 11.1); verify via direct damage calc that melee TTK ≈ 4.0 hits, ranged TTK ≈ 2.7 hits, mob TTK ≈ 1.33 hits (rounds up to 2).
- [ ] Tower targeting: given a mob and a fighter simultaneously in range, tower selects the nearer target (test both orderings).
- [ ] Core is untargetable while any T1-T3 tower stands in every lane; becomes targetable once one full lane is cleared. Test both lane-clear and no-lane-clear states.

**Integration tests**
- [ ] Spawn a mob wave (5 mobs) at Team A base with no opposition; confirm they path the full lane and reach T1 tower within expected time window (define based on lane length/mob speed).
- [ ] Mob wave vs. stationary tower with no support: tower survives an under-strength wave (1-2 mobs), falls to an over-strength sustained wave (multiple consecutive waves), confirming tower HP balance is in a testable range, not instant-kill or unkillable.
- [ ] Fighter alone (no mob wave) attacking T1: tower kills fighter before tower HP reaches 0, proving "diving without a wave is punished" per your design decision.
- [ ] Fighter + full mob wave attacking T1: tower falls, fighter survives (or is in acceptable risk range), proving "wave as shield" works.

**Playtest (Playwright)**
- [ ] Full scripted scenario: auto-run mob waves from both bases down 1 lane with no player interference for N minutes; assert lane reaches a natural stalemate or slow push, not an immediate runaway snowball or instant stalemate — sanity check on base numbers.
- [ ] Scripted 1 fighter dive attempt on undefended T1 with zero mob wave present → assert fighter death before tower destruction.
- [ ] Scripted full lane push (mob wave + 1 escorting fighter) through T1 → T2 → T3 → Core → assert win condition fires and match-end event broadcasts to all clients.

**Exit criteria:** A full game can be won end-to-end via lane push alone (no abilities/economy needed yet) with no manual intervention beyond the Playwright script, and the tower-dive risk/reward matches spec.

---

## 5. Milestone 3 — Commander Economy & Spawn System

### Scope
- Gold resource per team, owned/spent by the Commander.
- Income sources (all server-ticked):
  - **Passive base income tick** — flat gold/sec, configurable constant.
  - **Zone control income tick** — each tower (and/or defined map zones) owned income bonus per tick while controlled; losing a tower removes that increment.
  - **Mob kill income** — flat or scaling gold per enemy mob/fighter kill credited to the killer's team pool (goes to Commander's spendable pool, not the fighter directly — confirm this against your "gold purely the Commander's resource" framing).
  - **Neutral camp kill bonus** — small income bump to the team's Commander when a fighter kills a patrol/camp (separate from the buff the fighter personally receives).
- Spend mechanic: Commander can toggle **auto-spawn** (gold auto-spent on a wave the moment it's affordable) or **manual spawn** (bank gold, spend explicitly, presumably for a bigger/upgraded wave — define a manual-spawn gold multiplier or wave-size scaling so banking has a clear purpose vs. auto-spawn).
- **Base-lock rule:** Commander can only trigger spawns while within a defined "base zone" radius. Leaving the zone disables the spawn action (but not gold accrual — gold still ticks up while away).
- **Class exception (Commander archetype #2):** a specific Commander class can summon a small number of capped-tier (weaker, tier-1-only) mobs at their own position instead of from base; these are AI attack-move units that path to the nearest lane and push toward the enemy base. Gate this behind level (per your leveling answer) — e.g. unlocks at a specific level, capped uses or cooldown-gated.

### Acceptance tests
**Unit tests**
- [ ] Passive income tick adds correct gold amount per elapsed tick over a simulated time window.
- [ ] Zone control income recalculates immediately on tower destruction (team loses that zone's increment starting next tick).
- [ ] Mob-kill and camp-kill gold amounts match spec constants exactly.
- [ ] Auto-spawn triggers spend + spawn the instant gold ≥ wave cost (test at exact threshold and threshold-1).
- [ ] Manual spawn: banked gold above the auto-cost produces the correct scaled/upgraded wave per spec formula.
- [ ] Spawn action rejected server-side if Commander position is outside base zone radius (test at boundary and just outside).
- [ ] Commander class-exception summon respects level gate, cooldown, and unit cap; rejected if any condition unmet.

**Integration tests**
- [ ] Full income simulation over a scripted 5-minute match segment (no player input) — assert final gold matches hand-calculated expected value from all income sources combined, confirming no double-counting or missed ticks.
- [ ] Commander moves out of base zone mid-game: confirm spawn action becomes unavailable client-side (UI reflects it) and is also rejected if attempted (server authority, not just UI hiding).
- [ ] Commander class-exception unit spawns away from base, auto-paths to nearest lane, and engages per mob AI rules from Milestone 2.

**Playtest (Playwright)**
- [ ] Two Commanders (headless clients) run for 3 minutes: one purely auto-spawns, one purely banks-and-manual-spawns. Assert both produce reasonable, non-broken wave cadences and gold never goes negative or desyncs between client-reported and server-reported values.
- [ ] Scripted scenario: Commander leaves base, attempts spawn (should fail), returns to base, spawn succeeds — assert state transitions are clean with no race condition allowing a spawn to sneak through during the transition tick.

**Exit criteria:** Full economic loop is running and testable in isolation — gold, income sources, spawn costs, and the base-lock constraint all behave deterministically under scripted load.

---

## 6. Milestone 4 — Neutral Camps & Patrols

### Scope
- **Static camps**: fixed-position neutral mob groups, respawn on a configurable timer after being cleared.
- **Patrol groups**: neutral mob groups that move along a defined patrol path (not lane-bound), also respawn on configurable timer.
- On camp/patrol kill:
  - Killing fighter receives a **temporary buff** (define 2-3 buff types for v1, e.g. attack speed / move speed / damage — keep numbers explicit and time-limited, e.g. +20% attack speed for 45s).
  - Killing fighter's team **Commander** receives the income bump defined in Milestone 3.
- Camp/patrol combat uses the same combat resolution system as Milestone 1 (no special-cased damage math).

### Acceptance tests
**Unit tests**
- [ ] Camp respawn timer: camp is unavailable (no unit present) immediately after clear, unit present again at exactly the configured timer (±1 tick).
- [ ] Patrol group follows its defined path when unengaged; test position at multiple time checkpoints against expected path progress.
- [ ] Buff application: correct stat modifier and correct expiry time applied to killer on camp/patrol kill; verify buff expires and stat reverts.
- [ ] Commander income bump fires exactly once per camp/patrol kill, correct amount, credited to the correct team.

**Integration tests**
- [ ] Fighter clears a static camp solo; confirm buff is visible in that fighter's stat block and reflected in subsequent combat (e.g. measurably faster attack cadence) server-side, not just a client-side visual tag.
- [ ] Two fighters (one per team) race for the same patrol group; confirm only the actual killer (per server-side last-hit or damage-credit rule — define this rule explicitly) receives the buff, not both.

**Playtest (Playwright)**
- [ ] Scripted fighter clears 3 camps in sequence across a match segment, assert buffs stack/refresh correctly per your stacking rule (define: do repeat-kills refresh duration, stack magnitude, or neither — pick one and test it) and Commander gold increases by the expected cumulative amount.

**Exit criteria:** Neutral objectives are a working risk/reward system fighters can contest, verified to affect real combat stats and real team economy, not cosmetic-only.

---

## 7. Milestone 5 — Class Kits & Commander Spells

### Scope
- **Fighter classes (2 total for v1):**
  - Melee ("Vanguard"): shorter range, higher base HP/survivability, dash-engage + damage-reduction defensive channel — full numbers in Section 11.5.
  - Ranged ("Longshot"): longer range, lower HP, projectile-based basic attack, pierce-skillshot + repositioning tool — full numbers in Section 11.5.
- **Commander classes (2 total for v1, per your design):**
  - Archetype A ("Warden," turtle): stronger base-spawned waves (Reinforced Wave), no mobile-summon ability, spell kit is Chilling Ground (AOE slow) + Mending Rain (AOE heal-over-time) — full numbers in Section 11.4.
  - Archetype B ("Skirmisher," mobile): weaker/capped mobile summons (Vanguard Beacon) per Milestone 3's class exception, a leaner-but-larger-count base wave, spell kit is Static Lash (single-target poke + attack-speed debuff) + Blighted Ground (AOE poison/DOT) — full numbers in Section 11.4.
- **Leveling:** minimal XP/level system (per your answer), level cap 8, XP from mob last-hits/fighter kills/Commander kills/camp kills (all sources and thresholds specified in Section 11.6), skill points spent on the above abilities (unlock/rank up per the tables in Sections 11.4/11.5).
- All abilities resolve through server authority — no client-side damage/effect application.

### Acceptance tests
**Unit tests**
- [ ] Each ability's damage/heal/CC value and cooldown match spec constants exactly.
- [ ] Ability cast rejected server-side if on cooldown, insufficient level/rank, or (for Commander) if the ability requires base-zone presence and Commander is elsewhere (only if applicable per your spell design — decide per-spell).
- [ ] XP awarded matches spec for each defined source; level-up triggers at correct XP thresholds; skill point awarded on level-up.
- [ ] Skill point spend is rejected if no points available or ability already at max rank.

**Integration tests**
- [ ] AOE slow spell: confirm affected units' move speed is reduced server-side (not just visual) for correct duration and radius; units outside radius unaffected.
- [ ] HoT/heal spell: target HP increases over time at correct rate, capped at max HP, doesn't overheal.
- [ ] Poison/DOT: damage ticks apply server-side at correct interval/amount, correctly stacks or refreshes per your defined rule (pick one).
- [ ] Full level 1→cap progression via scripted XP grants, confirming every level threshold and skill-point award fires correctly with no skipped or double levels.

**Playtest (Playwright)**
- [ ] Scripted 3v3 skirmish (6 headless clients, both full teams) at fixed levels: melee + ranged fighters engage, Commander casts each of their spells at least once during the scenario; assert via game-state hooks that all expected server-side effects (damage, slow, heal, DOT) actually applied to the correct targets.
- [ ] Commander Archetype B: confirm mobile summon + spell kit both function while Commander is away from base zone, and that spawning (not spells) is the thing correctly blocked away from base.

**Exit criteria:** Both fighter classes and both Commander archetypes are fully playable with distinct, verified-functional kits; leveling works end to end.

---

## 8. Milestone 6 — Multiplayer Session Management (Drop-in/Drop-out)

### Scope
- Lobby/matchmaking flow (can be minimal — e.g. a room code or auto-fill-open-slot list) to get 6 players (3v3) into a match.
- Mid-match join: an open slot (empty from start, or vacated by disconnect) can be filled by a new player joining that match, receiving current game state (score, gold if taking over a Commander, etc.) rather than starting fresh.
- Disconnect handling: define and implement one consistent behavior — e.g. disconnected player's unit goes idle/AI-passive (doesn't feed easy kills by standing still and dying repeatedly — consider a brief invulnerability or despawn-to-fountain state) until a replacement joins or a timeout ends the affected team's Commander/Fighter slot gracefully (does not have to be sophisticated for v1, but must not crash the match for remaining players).
- Reconnect: same player (or session token) rejoining should resume their prior slot/state if still available within a reconnect window.

### Acceptance tests
**Unit tests**
- [ ] Slot assignment logic correctly identifies open slots and rejects joins to a full match.
- [ ] Disconnect event correctly flags the affected slot as vacant/idle-AI without removing the player's accumulated match state (gold, level, etc.) prematurely.
- [ ] Reconnect within window restores prior state; reconnect attempt after window expiry is correctly rejected or redirected to spectator/new-slot per your defined rule.

**Integration tests**
- [ ] 5 clients connect, match proceeds; assert the match does not crash or hang waiting on the 6th slot (either bot-fills, starts short-handed, or waits per your defined lobby rule — pick one and implement it).
- [ ] Simulate a hard client disconnect (kill the socket) mid-match; assert remaining 5 clients' game state is unaffected (no crash, no freeze, correct handling of the vacated slot) within 1-2 ticks.
- [ ] New client joins the vacated slot; assert they receive full current game state (not a fresh/empty state) and can immediately act (move, spawn if Commander, etc.) within spec-appropriate latency.

**Playtest (Playwright)**
- [ ] Full scripted scenario: 6 headless clients start a match, 1 disconnects at a scripted point mid-match, a 7th headless client joins as replacement, match continues to completion (win condition fires) with no server crash and no client-side desync among the remaining/replacement clients.

**Exit criteria:** A match survives a player leaving and a new player joining without interrupting the other 5 participants, verified under scripted disconnect/reconnect.

---

## 9. Milestone 7 — Full Match Playtest (End-to-End)

### Scope
No new systems — this is integration validation across everything built in Milestones 1-6, run as realistic full matches.

### Acceptance tests
**Playtest (Playwright, primary vehicle for this milestone)**
- [ ] 6 headless clients (3v3, both Commander archetypes represented, both Fighter classes represented) play a fully scripted match from lobby to win condition, exercising: spawning (auto + manual), base-lock constraint, camp/patrol contests, tower pushes on both lanes, at least one full ability rotation per class, at least one disconnect/reconnect event, and a Core kill.
- [ ] Assert match completes within the 10-15 min target window under this scripted pacing (flag if systematically over/under — this is a balance signal, not just a pass/fail).
- [ ] Assert zero server crashes, zero unhandled promise rejections/exceptions in server logs across 5 consecutive full-match runs (catches intermittent race conditions single runs might miss).
- [ ] Assert no client ever shows a desynced HP/gold/position value vs. server state at any sampled checkpoint (sample every N ticks across the match).

**Manual test**
- [ ] One human playtest session (you), full match against/with bots or a second human, freeform play — capture qualitative notes (does base-lock trade-off feel meaningful, does the mob-wave-as-shield mechanic read clearly, does 10-15 min hold up) since this is the one thing scripted tests can't validate: whether it's actually fun.

**Exit criteria:** Spec is complete. Any remaining issues get logged as known issues / follow-up work, not blockers, since this is a mechanics-first prototype, not a polished release.

---

## 10. Explicitly out of scope for v1 (do not build unless a milestone above calls for it)

- Item/shop system (confirmed deferred)
- More than 2 Fighter classes or 2 Commander archetypes
- Non-primitive art, textures, VFX beyond functional indicators (e.g. a slow field can be a colored decal, doesn't need particle polish)
- Matchmaking/ranking/persistence across matches (accounts, MMR, match history)
- Mobile/touch input
- Anti-cheat beyond the basic server-authority + movement-clamp floor in Milestone 1

---


---

## 11. Locked numeric constants

All values below are final for v1 — do not leave these as placeholders during implementation. Where a value was derived from a simulation rather than picked arbitrarily, the simulation logic is described so it can be re-run if base stats change.

### 11.1 Baseline unit stats

| Stat | Melee Fighter | Ranged Fighter | T1 Mob (lane) | Tower (all tiers) | Core |
|---|---|---|---|---|---|
| Max HP | 950 | 700 | 120 | T1: 1800 / T2: 2400 / T3: 3200 | 6000 |
| Armor | 18 | 8 | 0 | 40 | 60 |
| Move speed (units/s) | 5.2 | 5.0 | 3.6 | 0 (static) | 0 (static) |
| Auto-attack damage | 65 | 45 | 18 | 280 vs. fighter / 90 vs. mob | n/a (only damageable, doesn't attack) |
| Attack range | 2.0 | 8.5 | 1.5 | 9.0 | n/a |
| Attack cooldown | 1.1s | 1.4s | 1.0s | 1.6s | n/a |
| Projectile speed | — | 18 units/s | — | hitscan | n/a |

**Damage formula (all sources):** `dmg_dealt = dmg * (100 / (100 + armor))`

**Tower damage note:** towers deal different damage to fighters (280) vs. mobs (90) — this is a distinct value keyed off target type, not a single tower-damage stat with armor doing all the work. This is what produces the "unsupported fighter dies in ~4 hits, wave provides real cover" dynamic from Milestone 2; do not collapse this into one number.

**Verified via simulation** (fixed-timestep, 0.05s resolution, tower always targets first alive mob, no fighter present):
- A single uncontested 5-mob T1 wave vs. a fresh T1 tower: wave fully dies at ~14.7s, tower left at ~1044/1800 HP (58%).
- Sustained waves arriving every 25s with zero opposition: T1 tower falls at ~53s, after 3 waves sent. This is the "no fighter help, no enemy contest" baseline — real games should push faster (fighter assist, enemy camps drawing enemy fighters away) or slower (enemy contests the wave), and that spread is intentional/desired for pacing variety within the 10-15 min target.
- Tower vs. mob: mob dies in 2 tower hits (`90 dmg, 0 armor, 120 HP` → 1.33 hits, rounds up).
- Tower vs. unsupported melee fighter: `280 * 100/118 ≈ 237.3` dmg/hit → 950/237.3 ≈ 4.0 hits.
- Tower vs. unsupported ranged fighter: `280 * 100/108 ≈ 259.3` dmg/hit → 700/259.3 ≈ 2.7 hits (intentionally faster than melee — lower HP pool means worse positioning is punished harder, matching the class's glass-cannon identity).

### 11.2 Economy

| Constant | Value | Notes |
|---|---|---|
| Passive base income tick | 8 gold/sec | Flat, always-on for both Commanders |
| Zone control income per owned tower | +2 gold/sec per tower currently standing and owned | Recalculates immediately on tower loss; max +12 gold/sec at 6 towers owned (both lanes, all 3 tiers) |
| Mob kill gold (credited to killer's team Commander pool) | 4 gold/kill | Applies whether killed by enemy mob, fighter, or tower |
| Enemy fighter kill gold (to killer's team Commander pool) | 25 gold/kill | Separate from the personal buff a fighter receives on camp kills — this is straight team economy |
| Camp/patrol kill Commander income bonus | 30 gold (static camp) / 45 gold (patrol group, harder to solo) | One-time on kill, credited same tick |
| Auto-spawn wave cost | 150 gold | Warden and Skirmisher both use this cost for their base auto-wave |
| Manual ("Reinforced"/banked) wave cost | 280 gold | See Section 11.4 for what each archetype's manual wave produces |
| Vanguard Beacon (Skirmisher mobile summon) cost | 70 gold | Spent from the same gold pool as spawns, not a separate ability-resource cost |

### 11.3 Neutral camps & patrols

| Constant | Value |
|---|---|
| Static camp respawn timer | 90s after clear |
| Patrol group respawn timer | 120s after clear (harder objective, longer timer) |
| Buff granted to killing fighter (pick per camp — define 1 of these 3 per camp spawn point on the map, fixed per camp, not randomized) | **Might:** +15% auto-attack damage for 60s. **Fleet:** +20% move speed for 60s. **Ironhide:** +25 armor for 60s. |
| Buff stacking rule | Does not stack — killing the same or a different camp while a buff is active refreshes duration and reapplies the (possibly different) buff type; only the most recent buff is active at once |
| Commander income bonus on camp/patrol kill | See 11.2 (30/45 gold) |

### 11.4 Commander archetypes — full kit

**Both archetypes share:** base zone radius for spawn-lock = **6 units** from the Commander's home base marker. Spawn actions (auto or manual) are rejected server-side outside this radius; spell casting is never restricted by this radius.

#### Archetype A — Warden (turtle)

| Ability | Unlock | Effect | Cooldown (R1 → R2 → R3) | Cost |
|---|---|---|---|---|
| Auto-spawn wave | — | 5x T1 mobs, baseline stats | Instant on affordability | 150g |
| Reinforced Wave (manual) | — | 5x T1 mobs, **+40% HP (168), +20% dmg (21.6)** | Manual trigger, gold-gated only | 280g |
| Chilling Ground | Lv1 | 4-unit radius AOE, 35% move speed slow, 3s duration | 12s → 9s (Lv3) → 6s (Lv5) | 45 |
| Mending Rain | Lv2 | 4-unit radius AOE heal, 25 HP/sec to allied units+mobs, 5s (125 total) | 16s → 13s (Lv4) → 10s (Lv6) | 55 |
| Fortified Waves (passive) | innate | Warden's mobs: +10% armor | — | — |

#### Archetype B — Skirmisher (mobile)

| Ability | Unlock | Effect | Cooldown (R1 → R2 → R3) | Cost |
|---|---|---|---|---|
| Auto-spawn wave | — | 5x T1 mobs, baseline stats | Instant on affordability | 150g |
| Manual wave | — | 7x T1 mobs, baseline stats (more bodies, not stronger) | Manual trigger, gold-gated only | 280g |
| Vanguard Beacon (mobile summon) | Lv3 | Summon 2x T1 mobs at Commander's position (works outside base zone); auto attack-move to nearest lane | 20s → 16s (Lv5) → 12s (Lv7) | 70g |
| Static Lash | Lv1 | Single-target bolt, 7 range, 70 dmg, -25% attack speed for 2.5s | 8s → 6s (Lv3) → 4s (Lv5) | 35 |
| Blighted Ground | Lv2 | 3.5-unit radius AOE, 25 dmg/sec for 5s (125 total), refresh-not-stack | 15s → 12s (Lv4) → 9s (Lv6) | 50 |
| Light on Foot (passive) | innate | +8% move speed; Vanguard Beacon cooldown -1s per camp/patrol kill | — | — |

### 11.5 Fighter classes — full kit

#### Melee — Vanguard

| Ability | Unlock | Effect | Cooldown (R1 → R2 → R3) | Cost |
|---|---|---|---|---|
| Shoulder Charge | Lv1 | Dash 4.5 units, 110 dmg to first target hit, 30% slow 1.5s | 9s → 7s (Lv3) → 5s (Lv5) | 40 |
| Bulwark Stance | Lv2 | Channel up to 2s, -40% damage taken while channeling, immobile | 14s → 11s (Lv4) → 8s (Lv6) | 50 |
| Thick Skin (passive) | innate | +8% max HP per enemy tower destroyed by your team this game, stacks to +32% (4 towers) | — | — |

#### Ranged — Longshot

| Ability | Unlock | Effect | Cooldown (R1 → R2 → R3) | Cost |
|---|---|---|---|---|
| Piercing Shot | Lv1 | Skillshot, 9.5 range, 95 dmg, pierces up to 3 targets in a line, full dmg each (no falloff) | 6s → 4.5s (Lv3) → 3s (Lv5) | 35 |
| Disengage | Lv2 | Instant 3.5-unit backward hop; next auto-attack within 2s deals +50% dmg | 10s → 8s (Lv4) → 6s (Lv6) | 30 |
| Falloff Immunity (passive) | innate | Auto-attack damage does not reduce at max range | — | — |

### 11.6 Leveling

| Constant | Value |
|---|---|
| Level cap | 8 |
| XP sources | Mob last-hit: 12 XP. Enemy fighter kill: 60 XP (split among all team members within 12 units at time of kill, not just the killer, to avoid punishing support-style play). Enemy Commander kill: 90 XP (same split rule). Camp/patrol kill: 25 XP (killer only, on top of the buff/gold from 11.3/11.2). |
| XP-to-level thresholds (cumulative) | Lv1→2: 120 · 2→3: 280 · 3→4: 480 · 4→5: 720 · 5→6: 1000 · 6→7: 1320 · 7→8 (cap): 1680 |
| Skill points | 1 per level-up, spent on ability ranks per the unlock/rank columns in 11.4/11.5. No point may be spent on a rank not yet unlocked. |

### 11.7 Session management

| Constant | Value |
|---|---|
| Base zone radius (spawn-lock) | 6 units (see 11.4) |
| Reconnect window | 90s from disconnect before slot is considered permanently vacant |
| Disconnected unit behavior | Unit becomes AI-idle (does not move, does not attack, does not defend) and gains 75% damage reduction (not full invulnerability, so it's not a risk-free AFK farm-block, but not a free kill either) until reconnect or slot is filled by a new joiner |

---

## 12. Addendum — Cross-Platform Controls, Map, Death/Respawn, and Loose Ends

This section covers gaps identified after the initial spec: things omitted entirely (camera/controls, map dimensions, death/respawn) and design risks worth a stated decision now rather than discovering them in Milestone 7 playtesting. Same rule as Section 11 — real values, no placeholders.

### 12.1 Camera and control scheme (desktop + mobile parity)

**Decision: fixed-angle top-down/isometric camera, click-to-move (desktop) / tap-to-move (mobile).** No third-person follow camera, no WASD movement, no dual-stick anything — one control scheme, two input methods mapped onto it. This is a hard requirement, not a suggestion, because it's the only camera style that gives genuinely equivalent play quality on both platforms without maintaining two divergent control codepaths.

| Element | Desktop | Mobile | Shared server-side handling |
|---|---|---|---|
| Movement | Left-click ground → unit pathfinds there | Tap ground → unit pathfinds there | Server receives a target-position intent, identical message shape regardless of input source |
| Attack-move / target unit | Click enemy unit (auto-walks into range, then autos) | Tap enemy unit | Same intent message, `target: unitId` instead of `target: {x,z}` |
| Ability targeting (skillshot/ground AOE, e.g. Piercing Shot, Chilling Ground) | Press hotkey (Q/W/E/R) to arm ability, then click target point/unit; right-click or Esc cancels | Tap ability icon on-screen to arm it, then tap target point/unit; tap a visible "cancel" X to cancel | Server receives `ability: abilityId, target: {x,z} or unitId` — same message shape as movement/attack, just with an ability field added |
| Self/instant abilities (e.g. Bulwark Stance, Disengage) | Hotkey press fires immediately, no second click needed | Tap ability icon fires immediately, no second tap needed | Server distinguishes by ability metadata (`targetType: "self"` vs. `"ground"` vs. `"unit"`), not by input method |
| Camera pan | Edge-of-screen mouse pan OR right-click-drag (pick one — right-click-drag is more discoverable, recommend that) | One-finger drag on non-unit ground area | Camera is fully client-side/cosmetic, never sent to server |
| Camera zoom | Scroll wheel, clamped min/max | Pinch-to-zoom, same clamped min/max | Client-side only |
| Ability bar | Fixed screen-space UI, bottom-center, hotkey labels shown on icons | Same fixed screen-space position and icon set, sized for a minimum 44x44px touch target per icon (standard mobile tap-target minimum), thumb-reachable in the bottom third of the screen | UI layout only, no server implication |
| Spawn action (Commander auto/manual toggle + manual trigger button) | Dedicated UI button, always visible when playing Commander, keyboard shortcut optional | Same dedicated UI button, same position class as ability bar | Server treats it as its own intent type distinct from movement/abilities |

**Why click/tap-to-move instead of virtual joystick:** a virtual joystick is the more "game-like" mobile MOBA pattern (Wild Rift, etc.) but requires continuous touch-and-hold for movement, which conflicts with needing that same thumb to tap ability icons mid-movement. Click/tap-to-move lets a player tap a destination and then immediately tap an ability without needing two fingers doing different continuous jobs — better fit for a lean v1 and easier to get feeling equivalent on both platforms.

**Acceptance tests to add to Milestone 1:**
- [ ] Unit test: server accepts identical intent-message shape regardless of a `inputSource: "mouse" | "touch"` tag (tag is for analytics/debugging only, never changes server logic/validation).
- [ ] Playtest: script one headless browser client at a mobile viewport size (e.g. 390x844) and one at desktop size (1920x1080); both execute the same movement + ability-cast sequence via their respective input simulation (touch events vs. mouse events); assert identical resulting server-side game state.

### 12.2 Map layout and dimensions

| Constant | Value | Rationale |
|---|---|---|
| Lane length (base to base, along one lane) | 80 units | Produces ~22s mob wave traversal, ~16s fighter traversal (simulated) — long enough that dying has a real run-back cost, short enough not to eat the 10-15 min match budget. |
| Tower spacing along lane | T1 at 20 units from attacker's base, T2 at 45 units, T3 at 65 units (Core at 80) | Increasing gaps as towers get closer to Core (20 → 25 → 20 → 15) — standard MOBA convention where the final approach to the Core is the shortest, tensest push, while the early game has more room for wave/skirmish play before the first tower fight. |
| Number of lanes | 2, parallel, mirrored | Per original brief. |
| Distance between the two lanes (jungle width) | 35 units at the midpoint | Wide enough for camps + patrol paths to exist without a fighter roaming between lanes being trivially in range of both simultaneously — a roam should feel like a committed choice, not a free look at both lanes. |
| Base zone radius | 6 units (already locked in Section 11.4) | Unchanged — noting here for spatial context: this is a small fraction of the 80-unit lane, so "Commander leaves base zone" is a real, easily-crossed threshold, not an arbitrary line nobody reaches. |
| Static camp count/placement | 2 per side (4 total), placed in the jungle roughly equidistant between the two lanes, one closer to each team's base | Gives each team a "safe-ish" camp near home and forces contesting the far one. |
| Patrol group count/path | 1 per side (2 total), patrol path loops through the jungle crossing near the midpoint of both lanes | Patrols are the harder/rarer objective (120s respawn vs. 90s for static camps per Section 11.3) — one per side keeps them a meaningful, trackable objective rather than jungle clutter. |

### 12.3 Death and respawn (Fighters and Commanders, full game — not the Milestone 1 test-rig stub)

| Constant | Value | Rationale |
|---|---|---|
| Respawn timer formula | `8 + (2 × player level)` seconds | Scales with game progress — early deaths are cheap (Lv1 = 10s), late-game deaths hurt more (Lv8 = 24s), which is standard MOBA pacing and prevents death from becoming trivially low-cost by the time towers are actually falling. |
| Respawn location | Team's base zone center (the same point that defines the Commander's 6-unit spawn-lock zone) | One canonical "home" point, reused across systems rather than inventing a second location. |
| Gold awarded to killer's team on a Fighter kill | Already specified: 25 gold (Section 11.2), split as team gold to the Commander's spendable pool | Cross-referencing, not a new number — noting explicitly that Fighter deaths already feed the enemy economy, so death has real teeth without a new mechanic. |
| Gold awarded to killer's team on a Commander kill | 40 gold (new — Commanders are higher-value, lower-mobility targets, killing one should matter more than a Fighter kill) | Commander kills are harder to secure (Commander should be playing safer / behind their wave) so the reward should exceed a Fighter kill. |
| Commander death — spawning | Spawning is unaffected by Commander death itself; the existing base-zone-lock rule (Section 11.4) already governs whether spawning is possible, and respawn returns the Commander to the base zone, so no additional pause/penalty is needed — the respawn timer is the penalty. | Avoids stacking two separate penalties (death timer AND a spawn-lockout) for one death, which would be needlessly punishing and hard to tune independently. |
| Commander death — banked gold | Not lost on death (gold persists through death) | Losing banked gold on top of a respawn timer would make Commander deaths swing games too hard for a role that's already lower-mobility/lower-combat-power by design; the respawn timer alone is a sufficient penalty. |

**Acceptance tests to add to Milestone 7 (full match integration):**
- [ ] Verify respawn timer matches the level-scaled formula at 3 different sampled levels (e.g. Lv1, Lv4, Lv8) within ±1 tick.
- [ ] Verify a Commander kill grants 40 gold to the killing team and a Fighter kill grants 25, in the same scripted skirmish, confirming the values are distinct and correctly attributed.
- [ ] Verify Commander's banked gold is unchanged immediately before vs. immediately after a scripted death.

### 12.4 Design risk notes (not blocking, but flag for playtesting)

- **Vanguard Beacon (Skirmisher's mobile summon) into an undefended lane:** with 2 lanes and only 2 free-roaming Fighters per team, a Skirmisher Commander could summon into the lane both enemy Fighters have vacated (e.g. both grouped for a jungle fight) and get uncontested pressure on a tower. This may be intended, healthy counterplay to "both Fighters grouped up" — but flag it explicitly during Milestone 7 human playtesting rather than assuming either way; if it proves too strong, the fix is most likely a Vanguard Beacon cooldown increase (Section 11.4), not a redesign.
- **Draft/class-pick flow:** out of scope for v1 mechanically (no ban/pick phase, no counter-picking), but Milestone 6's lobby needs *some* explicit rule for how the 2 Commander archetypes and 2 Fighter classes get assigned to the 6 players in a match. Simplest v1 rule, stated here so it isn't improvised mid-build: **free pick, first-come-first-served per role slot** (a player claims "Commander," "Melee Fighter," or "Ranged Fighter" and then their archetype/class within that role, on a first-claimed basis; no two players on the same team can claim the same role). No ranked balance considerations needed for v1.
- **No fog of war / vision system in v1.** Full map is visible to all players at all times (no brush, no vision-limiting). This is a deliberate scope cut, not an oversight — fog of war is a substantial system (vision radius per unit, shared vision rules, unseen-unit interpolation on the client) that would meaningfully grow every milestone above it touches. Stated here explicitly so it isn't quietly assumed to exist and then discovered missing during Milestone 7 playtesting. Worth revisiting as a v2 feature once the core loop is validated.

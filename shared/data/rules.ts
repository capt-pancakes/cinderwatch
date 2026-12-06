// Match rules: timings and numbers that aren't any one unit's stats.

export const RULES = {
  /** Seconds before the first creep wave, then between waves (spec 11.1's 25 s cadence, until Commanders buy the waves). */
  firstWave: 3,
  waveInterval: 25,
  /** Each wave, in spawn order: five mobs (spec 11.4). Timed waves come for every side, Commander or not; a Commander's waves come on top. */
  wave: ['footman', 'footman', 'footman', 'footman', 'footman'],
  /**
   * Timed waves grow stronger late in a match, so a stalemate breaks: from
   * minute `from`, each wave's creeps have `perMinute` more health and damage
   * a minute, up to `max` more.
   */
  waveGrowth: { from: 10, perMinute: 0.06, max: 1 },
  /**
   * Structures early and late. Until minute `fortifiedUntil` towers and cores
   * take `fortified` less damage (no stomp in the first minutes). Each tower a
   * side loses takes `coreArmorPerTower` off its core's armor: a core with no
   * towers left falls in reasonable time, rather than holding out behind its
   * respawning defenders for good.
   */
  structures: { fortifiedUntil: 8, fortified: 0.4, coreArmorPerTower: 1.5 },
  /**
   * A cleared lane: once a side has destroyed every enemy tower in a lane,
   * its timed waves down that lane are emboldened: `power` more health and
   * damage, and a cannon in every wave. A lead becomes a finish instead of a
   * stalemate in the middle of the lanes.
   */
  clearedLane: { power: 1 },
  /** Every `cannonEvery`th timed wave brings a cannon at its tail. */
  cannonEvery: 3,
  /**
   * Lane mobs hit structures this many times harder. Spec 11.1's simulation
   * (a five-mob wave leaves a fresh outer tower at about 58%; waves every 25 s
   * take it in about three) starts the mobs already at the tower. Ours walk in
   * under fire, which costs about one mob's life, so this calibrates back to
   * the spec's outcome.
   */
  mobsVsStructures: 2.9,
  /** Jungle camps: who lives in each size of camp. */
  camps: { small: ['wolf', 'wolf'], medium: ['spider', 'spider', 'spider'], large: ['golem', 'spider', 'spider'], boss: ['jotun'], patrol: ['golem', 'golem'] },
  /** Camps first fill at this time (seconds); each comes back `campRespawn` seconds after it is cleared (a patrol, `patrolRespawn`)... */
  firstCamps: 30,
  campRespawn: 90,
  patrolRespawn: 120,
  /**
   * What clearing a camp gives the hero who lands the last blow (spec 11.3),
   * for `duration` seconds: Might, more attack damage (a fraction); Fleet,
   * more move speed (a fraction); Ironhide, more armor (the spec's 25, /6 at
   * our scale). They don't stack: a new one replaces the last, whatever it was.
   */
  campBuffs: { duration: 60, might: 0.15, fleet: 0.2, ironhide: 25 / 6 },
  /** ...unless someone is standing in the camp, this close. */
  campBlock: 4,
  /** Neutrals give up a chase this far from their camp, and heal this fraction of max health a second walking back. */
  campLeash: 9,
  campHeal: 0.15,
  /**
   * The Frost Jotun, the boss in the river pit: it first wakes at `bossFirst`
   * seconds, and again `bossRespawn` seconds after it falls. Every `stomp.every`
   * seconds in a fight it stomps, stunning and hurting everything near it.
   */
  bossFirst: 240,
  bossRespawn: 240,
  stomp: { every: 7, windup: 3, radius: 3.6, damage: 90, stun: 1.4 },
  /**
   * Slaying it: every player on the killing side gets `gold`, and every hero
   * of that side alive then gets the Jotun's Frost buff for `duration` seconds.
   */
  bossReward: { gold: 150, duration: 150, damage: 15, armor: 4, regen: 5 },
  /**
   * Buyback: a dead hero's player can pay to bring it back at once. The price
   * grows with the hero's level and the match clock; after buying back, the
   * player must wait `cooldown` seconds to do it again.
   */
  buyback: { base: 100, perLevel: 25, perMinute: 10, cooldown: 240 },
  /** Seconds a dead hero waits before reappearing at its base, plus `respawnPerLevel` for each hero level (spec 12.3: 8 + 2 x level). */
  respawn: 8,
  respawnPerLevel: 2,
  /**
   * Total experience needed to reach each level: XP_TABLE[n] is level n + 1.
   * Spec 11.6's thresholds to its cap of 8 (120, 280, ... 1680: each step 40
   * more than the last), carried on the same way to our 12.
   */
  xpTable: [0, 120, 280, 480, 720, 1000, 1320, 1680, 2080, 2520, 3000, 3520],
  /**
   * Where experience comes from (spec 11.6). A mob: `mobLastHit` to the hero
   * that lands the killing blow (a summon's, its owner's hero), and
   * `mobNearby` split between the enemy heroes within `xpRange` (ours: being
   * in lane counts, not just last hits). An enemy
   * hero: `fighterKill` or `commanderKill`, split between the killing side's
   * heroes within `xpRange` (the spec's 12, x0.62). A camp or patrol cleared:
   * `camp` to the hero that landed the last blow. The boss: `boss`, split
   * like a hero kill. Nothing else gives any.
   */
  xp: { mobLastHit: 12, mobNearby: 3, fighterKill: 60, commanderKill: 90, camp: 25, boss: 150 },
  xpRange: 7.4,
  /** Ultimates can be learned at these hero levels, one level each. */
  ultLevels: [6, 9, 12],
  /**
   * Units this close to their side's spawn (the pool: well behind the core on
   * the two-lane map, out of reach of the core's front, so attackers must
   * dive to fight in it) heal this fraction of max health per second.
   */
  fountainRadius: 4,
  fountainHeal: 0.06,
  /** The shop: heroes this close to their base can buy and sell (and the dead can, anywhere). */
  shopRadius: 10,
  /**
   * The Commander's economy (spec 11.2 and 11.4; docs/spawn/ADAPTATION.md 4.1).
   * Its player's gold is the war chest: passive income plus `perTower` a
   * second for each of its side's standing towers, plus a share of every kill
   * its side makes. The chest buys its orders (shared/data/orders.ts). Units
   * are spawned only within `baseRadius` of its side's base marker (around the
   * spawn, behind the core), and each lane takes one of its spawns every
   * `laneCooldown` seconds; its other orders work anywhere.
   */
  commander: {
    startGold: 150,
    income: 8,
    perTower: 2,
    killGold: { mob: 4, fighter: 25, commander: 40, camp: 30, patrol: 45 },
    /** Kills by its side's lane mobs teach the Commander this share of their experience. */
    mobXpShare: 0.4,
    laneCooldown: 9,
    baseRadius: 5,
    /** Bastion's Fortified Waves: armor on every unit it spawns (about a tenth less damage taken). */
    fortifiedArmor: 1.7,
  },
  /**
   * Multiplayer sessions (docs/spawn/ADAPTATION.md 4.5). A disconnected
   * player's hero goes home and holds, taking `idleReduction` less damage; the
   * seat stays theirs for `reconnectWindow` seconds, then a bot plays it until
   * someone joins.
   */
  session: { idleReduction: 0.75, reconnectWindow: 90 },
  /** Gold each player starts with, and earns every second just for playing. */
  startGold: 500,
  goldPerSecond: 2,
  /** Selling gives back this fraction of the price. */
  sellBack: 0.5,
  /**
   * When a hero is ordered to attack an enemy hero, the victim's creeps this
   * close to the victim turn on the attacker. Auto-attacks don't count.
   */
  aggroRadius: 6,
  /** For this long (seconds), before going back to what they were doing. */
  aggroTime: 2.5,
  /** Creeps and towers treat a hero as this much further away than it is: they prefer other targets. */
  heroAvoidance: 3,
} as const;

export const MAX_LEVEL = RULES.xpTable.length;

/** The gold it costs a hero of `level` to buy back at `tick`. */
export function buybackCost(level: number, tick: number): number {
  const b = RULES.buyback;
  return Math.round(b.base + b.perLevel * level + (b.perMinute * tick) / (30 * 60));
}

/** The hero level for an amount of experience. */
export function levelForXp(xp: number): number {
  let lvl = 1;
  while (lvl < MAX_LEVEL && xp >= RULES.xpTable[lvl]!) lvl++;
  return lvl;
}

/**
 * The highest level an ability may have at a hero level: basic abilities
 * one level per two hero levels (1, 3, 5, 7), ultimates at 6, 9 and 12.
 */
export function abilityLevelCap(heroLevel: number, ult: boolean): number {
  if (ult) return RULES.ultLevels.filter((l) => heroLevel >= l).length;
  return Math.min(4, Math.ceil(heroLevel / 2));
}

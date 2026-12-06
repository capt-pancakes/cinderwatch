// Match rules: timings and numbers that aren't any one unit's stats.

export const RULES = {
  /** Seconds before the first creep wave, then between waves (spec 11.1's 25 s cadence, until Commanders buy the waves). */
  firstWave: 3,
  waveInterval: 25,
  /** Each wave, in spawn order: five mobs (spec 11.4). */
  wave: ['footman', 'footman', 'footman', 'footman', 'footman'],
  /**
   * Lane mobs hit structures this many times harder. Spec 11.1's simulation
   * (a five-mob wave leaves a fresh outer tower at about 58%; waves every 25 s
   * take it in about three) starts the mobs already at the tower. Ours walk in
   * under fire, which costs about one mob's life, so this calibrates back to
   * the spec's outcome.
   */
  mobsVsStructures: 2.9,
  /** Jungle camps: who lives in each size of camp. */
  camps: { small: ['wolf', 'wolf'], medium: ['spider', 'spider', 'spider'], large: ['golem', 'spider', 'spider'], boss: ['jotun'] },
  /** Camps first fill at this time (seconds), then empty ones refill every `campRespawn`... */
  firstCamps: 30,
  campRespawn: 60,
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
  /** Seconds a dead hero waits before reappearing at its base, plus `respawnPerLevel` for each hero level. */
  respawn: 6,
  respawnPerLevel: 3,
  /**
   * Total experience needed to reach each level: XP_TABLE[n] is level n + 1.
   * A hero gets experience for enemies that die within `xpRange`, split
   * between the heroes there.
   */
  xpTable: [0, 200, 500, 900, 1400, 2000, 2700, 3500, 4400, 5400, 6500, 7700],
  xpRange: 10,
  /** Ultimates can be learned at these hero levels, one level each. */
  ultLevels: [6, 9, 12],
  /** Units near their own base heal this fraction of max health per second. */
  fountainRadius: 9,
  fountainHeal: 0.06,
  /** The shop: heroes this close to their base can buy and sell (and the dead can, anywhere). */
  shopRadius: 10,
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

// Match rules: timings and numbers that aren't any one unit's stats.

export const RULES = {
  /** Seconds before the first creep wave, then between waves. */
  firstWave: 3,
  waveInterval: 30,
  /** Each wave, in spawn order. */
  wave: ['footman', 'footman', 'footman', 'archer'],
  /** Seconds a dead hero waits before reappearing at its base. */
  respawn: 8,
  /** Units near their own base heal this fraction of max health per second. */
  fountainRadius: 9,
  fountainHeal: 0.06,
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

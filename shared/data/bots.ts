// Bot difficulty. Shared so the frontend can offer the choice; only the
// backend reads the numbers.

export type BotLevel = 'easy' | 'normal' | 'hard';

export interface BotTuning {
  name: string;
  /** Seconds between decisions. Slower bots react later to everything. */
  think: number;
  /** Chance a last-hit attempt is timed well; the rest swing too early or let it go. */
  lastHit: number;
  /** Go home to heal below this fraction of health... */
  retreatHp: number;
  /** ...and come back once healed to this fraction. */
  returnHp: number;
  /** How readily it takes a fight: above 1 it takes even and slightly worse ones. */
  aggression: number;
  /** How far off its sense of a fight can be (a fraction, either way). */
  misjudge: number;
  /** Chance it uses a ready ability when it would help. */
  abilityUse: number;
  /** Trade blows with the enemy hero in lane when it is safe to. */
  harass: boolean;
  /** Lead moving targets with delayed spells. */
  predict: boolean;
}

export const BOT_LEVELS: Record<BotLevel, BotTuning> = {
  easy: { name: 'Easy', think: 0.5, lastHit: 0.45, retreatHp: 0.22, returnHp: 0.8, aggression: 0.9, misjudge: 0.45, abilityUse: 0.4, harass: false, predict: false },
  normal: { name: 'Normal', think: 0.3, lastHit: 0.75, retreatHp: 0.3, returnHp: 0.9, aggression: 1.0, misjudge: 0.2, abilityUse: 0.8, harass: true, predict: false },
  hard: { name: 'Hard', think: 0.15, lastHit: 0.95, retreatHp: 0.33, returnHp: 0.95, aggression: 1.05, misjudge: 0.05, abilityUse: 1, harass: true, predict: true },
};

export const isBotLevel = (s: unknown): s is BotLevel => typeof s === 'string' && s in BOT_LEVELS;

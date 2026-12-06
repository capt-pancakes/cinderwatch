// When to cast what. `spell()` walks the hero's ability slots and asks each
// ability's entry in USES whether casting it now helps with what the bot is
// doing (fighting, farming, pushing, escaping, supporting).
//
// Adding a hero's bot: give each of its active abilities a USES entry, in a
// section of its own below, and give the hero a build in shop.ts. Passive
// abilities need nothing; an ability without an entry is never cast.

import { ABILITIES, abilityDef, atLevel, type AbilityDef } from '../../shared/data/abilities';
import { unitDef } from '../../shared/data/units';
import type { Command } from '../../shared/protocol';
import { rngChance } from '../../shared/rng';
import type { Unit } from '../state';
import { maxHp, maxMana, moveSpeed } from '../stats';
import { edgeDist } from '../units';
import { burst } from './fight';
import { dist, hpFrac, towerCovering, type View } from './view';

/** `support`: keep teammates (or itself) alive. */
export type Why = 'fight' | 'farm' | 'push' | 'escape' | 'support';

/**
 * A cast that helps with `why`, or null. Each ability knows when it's worth it.
 * The first slot to say yes wins, ultimate first in a fight.
 */
export function spell(v: View, why: Why, target?: Unit): Command | null {
  const slots = why === 'fight' ? [3, 0, 1, 2] : [0, 1, 2, 3];
  for (const i of slots) {
    const a = v.p.abilities[i];
    if (!a || a.level === 0 || a.cd > 0) continue;
    const def = abilityDef(a.key);
    if (def.targeting === 'passive' || v.me.mana < atLevel(def.mana, a.level)) continue;
    const use = USES[a.key];
    const cmd = use?.(v, why, def, a.level, i, target);
    if (cmd && rngChance(v.b.rng, v.t.abilityUse)) return cmd;
  }
  return null;
}

/**
 * One ability's judgement: the cast to make for `why` (at `target`, in a fight
 * or push), or null when it wouldn't help. Called only when the ability is
 * learned, off cooldown and affordable.
 */
type Use = (v: View, why: Why, def: AbilityDef, lvl: number, slot: number, target: Unit | undefined) => Command | null;

// ------------------------------------------------------------------ helpers

/** Where a unit will be after `s` seconds, if the bot is good enough to lead it. */
function lead(v: View, u: Unit, s: number): { x: number; z: number } {
  if (!v.t.predict || u.anim !== 'move') return { x: u.x, z: u.z };
  const d = moveSpeed(u) * s * 0.7;
  return { x: u.x + Math.sin(u.facing) * d, z: u.z + Math.cos(u.facing) * d };
}

/** The biggest bunch of enemy creeps within `r` of one of them, near enough to reach. */
function pack(v: View, r: number, reach: number): { x: number; z: number; n: number; id: number } | null {
  let best: { x: number; z: number; n: number; id: number } | null = null;
  for (const c of v.foeCreeps) {
    if (dist(c, v.me) > reach || towerCovering(v, c.x, c.z, 0)) continue;
    const n = v.foeCreeps.filter((o) => dist(o, c) <= r).length;
    if (!best || n > best.n) best = { x: c.x, z: c.z, n, id: c.id };
  }
  return best;
}

/** Spend mana on creeps only with plenty left over, and never with an enemy hero around to punish it. */
const spareMana = (v: View): boolean => v.me.mana > maxMana(v.me) * 0.6 && !v.foeHeroes.some((h) => dist(h, v.me) < 9);

// ------------------------------------------------------------------ per ability, by hero

const USES: Record<string, Use> = {
  // ---- Warden (bulwark is passive)

  shieldBash(v, why, def, _l, slot, t) {
    if (why === 'fight' && t && edgeDist(v.me, t) <= def.range + 1.5) return { t: 'cast', unit: v.me.id, slot, target: t.id };
    if (why === 'escape') {
      const h = v.foeHeroes.find((e) => edgeDist(v.me, e) <= def.range);
      if (h) return { t: 'cast', unit: v.me.id, slot, target: h.id };
    }
    return null;
  },
  rally(v, why, _d, _l, slot, t) {
    const pressed = v.me.hp < maxHp(v.me) * 0.85;
    if (why === 'fight' && t && (pressed || dist(t, v.me) < 4)) return { t: 'cast', unit: v.me.id, slot };
    if (why === 'escape' && v.foeHeroes.some((h) => dist(h, v.me) < 6)) return { t: 'cast', unit: v.me.id, slot };
    // Shield the wave while it tanks a tower.
    if (why === 'push' && t && v.allyCreeps.filter((c) => dist(c, v.me) < 6).length >= 3) return { t: 'cast', unit: v.me.id, slot };
    return null;
  },
  charge(v, why, def, _l, slot, t) {
    if (why !== 'fight' || !t) return null;
    const d = dist(t, v.me);
    if (d < 2.5 || d > def.range) return null;
    // Aim a little past the target, to run through it.
    const k = Math.min(def.range, d + 1.5) / d;
    const x = v.me.x + (t.x - v.me.x) * k, z = v.me.z + (t.z - v.me.z) * k;
    if (towerCovering(v, x, z, 0) && burst(v, t) < t.hp) return null;
    return { t: 'cast', unit: v.me.id, slot, x, z };
  },

  // ---- Stormcaller

  chainLightning(v, why, def, _l, slot, t) {
    if (why === 'fight' && t && edgeDist(v.me, t) <= def.range + 1) return { t: 'cast', unit: v.me.id, slot, target: t.id };
    if (why === 'farm' && spareMana(v)) {
      const c = pack(v, def.radius ?? 4, def.range + 1);
      if (c && c.n >= 3) return { t: 'cast', unit: v.me.id, slot, target: c.id };
    }
    return null;
  },
  firebomb(v, why, def, lvl, slot, t) {
    if (why === 'fight' && t && dist(t, v.me) <= def.range + 1) {
      const at = lead(v, t, def.castPoint + atLevel(def.values['delay']!, lvl));
      return { t: 'cast', unit: v.me.id, slot, x: at.x, z: at.z };
    }
    if ((why === 'farm' && spareMana(v)) || why === 'push') {
      const c = pack(v, def.radius ?? 2, def.range + 1);
      if (c && c.n >= 3) return { t: 'cast', unit: v.me.id, slot, x: c.x, z: c.z };
    }
    return null;
  },
  callGuard(v, why, def, _l, slot, t) {
    if ((why === 'fight' || why === 'push') && t && dist(t, v.me) < 9) {
      // Drop them between us and the target, as far forward as the spell reaches.
      const d = dist(t, v.me) || 1, k = Math.min(def.range, d) / d;
      return { t: 'cast', unit: v.me.id, slot, x: v.me.x + (t.x - v.me.x) * k, z: v.me.z + (t.z - v.me.z) * k };
    }
    return null;
  },
  cinderfall(v, why, def, lvl, slot, t) {
    if (why !== 'fight' || !t || dist(t, v.me) > def.range + 1) return null;
    // Land it on someone who can't step out: stunned, slowed, or about to die anyway.
    const stuck = t.buffs.some((b) => b.key === 'stun' || b.key === 'slow');
    if (!stuck && hpFrac(t) > 0.5 && !v.t.predict) return null;
    const at = lead(v, t, def.castPoint + atLevel(def.values['delay']!, lvl));
    return { t: 'cast', unit: v.me.id, slot, x: at.x, z: at.z };
  },

  // ---- Ranger (quickdraw is passive)

  piercingShot(v, why, def, _l, slot, t) {
    if (why === 'fight' && t && dist(t, v.me) <= def.range) {
      const at = lead(v, t, def.castPoint + dist(t, v.me) / 30);
      return { t: 'cast', unit: v.me.id, slot, x: at.x, z: at.z };
    }
    if ((why === 'farm' && spareMana(v)) || why === 'push') {
      // Down the line of the most creeps.
      let best: Unit | undefined, n = 0;
      for (const c of v.foeCreeps) {
        if (dist(c, v.me) > def.range) continue;
        const l = dist(c, v.me) || 1, dx = (c.x - v.me.x) / l, dz = (c.z - v.me.z) / l;
        const k = v.foeCreeps.filter((o) => {
          const along = (o.x - v.me.x) * dx + (o.z - v.me.z) * dz;
          return along > 0 && along < def.range && Math.abs((o.x - v.me.x) * dz - (o.z - v.me.z) * dx) < (def.radius ?? 0.7) + 0.2;
        }).length;
        if (k > n) {
          n = k;
          best = c;
        }
      }
      if (best && n >= 3) return { t: 'cast', unit: v.me.id, slot, x: best.x, z: best.z };
    }
    return null;
  },
  vault(v, why, def, _l, slot) {
    if (why !== 'escape') return null;
    // Away from the nearest enemy hero, toward home.
    const foe = v.foeHeroes.reduce<Unit | undefined>((a, h) => (!a || dist(h, v.me) < dist(a, v.me) ? h : a), undefined);
    if (!foe || dist(foe, v.me) > 7) return null;
    const home = v.ctx.state.map.spawns[v.me.team]!;
    const hx = home.x - v.me.x, hz = home.z - v.me.z, hl = Math.hypot(hx, hz) || 1;
    const ax = v.me.x - foe.x, az = v.me.z - foe.z, al = Math.hypot(ax, az) || 1;
    const dx = hx / hl + ax / al, dz = hz / hl + az / al, l = Math.hypot(dx, dz) || 1;
    return { t: 'cast', unit: v.me.id, slot, x: v.me.x + (dx / l) * def.range, z: v.me.z + (dz / l) * def.range };
  },
  deadeye(v, why, def, lvl, slot, t) {
    if (why !== 'fight' || !t || edgeDist(v.me, t) > def.range) return null;
    // Save it for a finish, or for a target that can't walk off.
    const dmg = atLevel(def.values['damage']!, lvl);
    if (t.hp > dmg * 1.1 && hpFrac(t) > 0.45) return null;
    return { t: 'cast', unit: v.me.id, slot, target: t.id };
  },

  // ---- Gravecaller (graveRot is passive)

  soulDrain(v, why, def, _l, slot, t) {
    if (why === 'fight' && t && edgeDist(v.me, t) <= def.range + 1) return { t: 'cast', unit: v.me.id, slot, target: t.id };
    // Hurt in lane: drink from a creep.
    if (why === 'farm' && hpFrac(v.me) < 0.7 && v.me.mana > maxMana(v.me) * 0.4) {
      const c = v.foeCreeps.find((o) => edgeDist(v.me, o) <= def.range && !towerCovering(v, o.x, o.z, 0));
      if (c) return { t: 'cast', unit: v.me.id, slot, target: c.id };
    }
    return null;
  },
  reap(v, why, def, lvl, slot, t) {
    if (why !== 'fight' || !t || edgeDist(v.me, t) > (unitDef(v.me.kind).attack?.range ?? 0) + 1) return null;
    // Once the rot is deep, or the burst would finish them.
    const rot = t.buffs.find((b) => b.key === 'rot' && b.src === v.me.id), stacks = rot?.value ?? 0;
    const full = atLevel(ABILITIES.graveRot.values.stacks, Math.max(1, rot?.level ?? 1));
    const burst = atLevel(def.values['base']!, lvl) + stacks * atLevel(def.values['perStack']!, lvl);
    return stacks >= full - 1 || burst >= t.hp ? { t: 'cast', unit: v.me.id, slot } : null;
  },
  deathlyShroud(v, why, def, _l, slot) {
    if (why !== 'support' && why !== 'escape') return null;
    // A hero of ours about to die, with an enemy hero on it.
    const r = def.radius ?? 7;
    const dying = [v.me, ...v.allyHeroes].some((h) => dist(h, v.me) <= r - 0.5 && hpFrac(h) < 0.25 && v.foeHeroes.some((f) => dist(f, h) < 7));
    return dying ? { t: 'cast', unit: v.me.id, slot } : null;
  },

  // ---- Vanguard (Thick Skin is innate)
  shoulderCharge(v, why, def, _l, slot, t) {
    if (why !== 'fight' || !t) return null;
    const d = dist(t, v.me);
    if (d < 1.2 || d > def.range + 0.5 || (towerCovering(v, t.x, t.z, 0) && burst(v, t) < t.hp)) return null;
    const at = lead(v, t, 0.15);
    return { t: 'cast', unit: v.me.id, slot, x: at.x, z: at.z };
  },
  bulwarkStance(v, why, _def, _l, slot) {
    if (why !== 'fight' && why !== 'escape') return null;
    // Brace when hurt with enemy heroes right on it.
    const close = v.foeHeroes.filter((f) => dist(f, v.me) < 3).length;
    return close && hpFrac(v.me) < 0.55 ? { t: 'cast', unit: v.me.id, slot } : null;
  },

  // ---- Commanders: only at what is already in reach (a Commander bot never walks out of its base to cast)
  chillingGround(v, why, def, _l, slot, t) {
    if (why !== 'fight' || !t || dist(t, v.me) > def.range) return null;
    const at = lead(v, t, def.castPoint);
    return { t: 'cast', unit: v.me.id, slot, x: at.x, z: at.z };
  },
  mendingRain(v, why, def, _l, slot) {
    if (why !== 'support') return null;
    // Where the most hurt allies (heroes count three) stand in reach.
    let best: { x: number; z: number; n: number } | null = null;
    for (const a of [v.me, ...v.allyHeroes, ...v.allyCreeps]) {
      if (dist(a, v.me) > def.range) continue;
      const r = def.radius ?? 2.5;
      let n = 0;
      for (const o of [v.me, ...v.allyHeroes, ...v.allyCreeps]) if (dist(o, a) <= r && hpFrac(o) < 0.7) n += unitDef(o.kind).category === 'hero' ? 3 : 1;
      if (!best || n > best.n) best = { x: a.x, z: a.z, n };
    }
    return best && best.n >= 3 ? { t: 'cast', unit: v.me.id, slot, x: best.x, z: best.z } : null;
  },
  staticLash(v, why, def, _l, slot, t) {
    if (why !== 'fight' || !t || edgeDist(v.me, t) > def.range) return null;
    return { t: 'cast', unit: v.me.id, slot, target: t.id };
  },
  blightedGround(v, why, def, _l, slot, t) {
    if (why === 'fight' && t && dist(t, v.me) <= def.range) return { t: 'cast', unit: v.me.id, slot, x: t.x, z: t.z };
    if (why === 'push') {
      const p = pack(v, def.radius ?? 2.2, def.range);
      if (p && p.n >= 3) return { t: 'cast', unit: v.me.id, slot, x: p.x, z: p.z };
    }
    return null;
  },

  // ---- Boneherd (graveyard is innate)
  boneSpear(v, why, def, _l, slot, t) {
    if (why !== 'fight' || !t || edgeDist(v.me, t) > def.range) return null;
    return { t: 'cast', unit: v.me.id, slot, target: t.id };
  },
  harvest(v, _why, def, _l, slot) {
    // Deny any of its own creeps low enough, in reach: a corpse and mana, and nothing for the enemy.
    const c = v.allyCreeps.find((o) => o.owner === null && edgeDist(v.me, o) <= def.range && o.hp <= maxHp(o) * (def.creepBelow ?? 0.5));
    return c ? { t: 'cast', unit: v.me.id, slot, target: c.id } : null;
  },

  // ---- Puppeteer (marionette is innate)
  puppetStrings(v, why, def, _l, slot, t) {
    // Yank a foe hero into its own side's reach (and its base's).
    if (why !== 'fight' || !t || unitDef(t.kind).category !== 'hero' || edgeDist(v.me, t) > def.range) return null;
    return { t: 'cast', unit: v.me.id, slot, target: t.id };
  },
  hexWard(v, why, def, _l, slot, t) {
    if (why === 'fight' && t && dist(t, v.me) <= def.range) return { t: 'cast', unit: v.me.id, slot, x: t.x, z: t.z };
    return null;
  },
};

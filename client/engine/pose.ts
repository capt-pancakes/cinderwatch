// Posing a rig from a unit: the walk cycle from ground speed, the attack swing
// from the backend's attack timing, casting from the cast point. Buffs that
// move a unit by force and abilities cast with a weapon or a bow pose it
// through their entries in BUFFS and SPELLS.

import { abilityDef } from '../../shared/data/abilities';
import { unitDef } from '../../shared/data/units';
import { buffPose } from './buffs';
import { lookOf } from './rigs';
import { SPELLS } from './spells';
import type { DrawUnit, Stage, UnitView } from './stage';

export function pose(s: Stage, v: UnitView, u: DrawUnit, dt: number): void {
  const E = s.E, e = v.e, atk = unitDef(u.kind).attack;
  e.x = u.x; e.z = u.z; e.y = s.heightAt(u.x, u.z); e.yaw = u.facing;
  const moving = u.speed > 0.3 && u.anim !== 'attack';
  e.mv = E.damp(e.mv, moving ? Math.min(1, u.speed / 2.4) : 0, 10, dt);
  e.ph += dt * u.speed * 4.4 / e.scale;
  e.flash = Math.max(0, e.flash - dt * 6);
  e.flinch = Math.max(0, e.flinch - dt * 7);
  e.atk = -1;
  e.cast = 0;
  v.castHold = Math.max(0, v.castHold - dt);
  const forced = buffPose(u);
  if (forced) { forced(e, dt); return; }
  const spell = u.casting ? SPELLS[u.casting] : undefined;
  if (e.bow && u.casting) {
    // Bow abilities: draw over the cast point, aiming a touch high (higher for a long shot).
    e.draw = Math.min(1, u.animT / Math.max(0.1, abilityDef(u.casting).castPoint));
    e.pitch = spell?.aimPitch ?? 0.1;
    return;
  }
  if (spell?.swing || v.strike) {
    // A weapon-swing ability: the sword-and-shield swing, raised over the cast point, landing as it goes off.
    if (u.casting) e.atk = 0.45 * Math.min(1, u.animT / abilityDef(spell?.swing ? u.casting : (v.strike?.key ?? u.casting)).castPoint);
    else if (v.strike) {
      v.strike.t += dt;
      e.atk = Math.min(0.999, 0.45 + v.strike.t * 1.6);
      if (e.atk >= 0.999) v.strike = null;
    }
    return;
  }
  if (u.casting) e.cast = Math.min(1, u.animT / Math.max(0.15, abilityDef(u.casting).castPoint));
  else if (v.castHold > 0) e.cast = Math.min(1, v.castHold * 3);
  if (u.anim === 'stun') { e.mv = 0; return; }
  if (atk && u.anim === 'attack') {
    // The blow lands when the windup ends: map that onto the rig's strike (t ≈ 0.45).
    const t = u.animT;
    if (lookOf(u.kind).lunge) {
      // Four legs, no arms: lunge in on the bite and spring back.
      const k = t < atk.windup ? Math.pow(t / atk.windup, 2) : Math.max(0, 1 - (t - atk.windup) / Math.max(0.05, atk.backswing));
      const reach = 0.35 * e.scale;
      e.x += Math.sin(u.facing) * k * reach;
      e.z += Math.cos(u.facing) * k * reach;
      e.ph += dt * 10 * k;
    } else if (e.bow) {
      e.draw = Math.min(1, t / atk.windup);
      if (t > atk.windup) e.draw = 0;
    } else {
      e.atk = t < atk.windup ? 0.45 * (t / atk.windup) : Math.min(0.999, 0.45 + 0.55 * ((t - atk.windup) / atk.backswing));
    }
  } else if (e.bow) e.draw = E.damp(e.draw ?? 0, 0, 6, dt);
  if (e.bow) e.pitch = 0.1;
}

// Towers and cores. A tower is the legacy archer tower, built instantly, its
// archers aimed by the backend's choice of target; a core is the legacy
// board's core with a beacon flame in its team's colour.

import * as THREE from 'three';
import { unitDef } from '../../shared/data/units';
import type { MapSpec } from '../../shared/map/spec';
import type { EntityId, Team } from '../../shared/protocol';
import { drawEyes } from './rigs';
import type { DrawUnit, Rig, Stage } from './stage';

const TEAM_FIRE = [[1, 0.56, 0.26], [0.26, 0.5, 1]] as const;

// Only the parts of the legacy Tower class used here.
interface LegacyTower {
  x: number; y: number; z: number; yaw: number;
  bt: number; tEnd: number; lvl: number; appear: number;
  group: THREE.Group;
  em: { on: number; alive: boolean; r: number; g: number; b: number; I: number };
  flame: { on: number; r: number; g: number; b: number } | null;
  flame2: { on: number; r: number; g: number; b: number } | null;
  archers: { l: number[]; yaw: number; draw: number; e: Rig }[];
  update(dt: number): void;
  w(l: number[], out: { x: number; y: number; z: number }): { x: number; y: number; z: number };
  clearModel(keep: boolean): void;
}
interface TowerView {
  t: LegacyTower;
  team: Team;
  aim: EntityId | null;
  aimT: number;
  windup: number;
}
interface CoreView {
  mesh: THREE.Mesh;
  x: number; y: number; z: number;
  flame: { on: number };
}

export class Structures {
  private readonly towers = new Map<EntityId, TowerView>();
  private readonly cores = new Map<EntityId, CoreView>();
  /** Slots in the legacy emitter list, shared by towers and cores. */
  private nextEmitter = 0;

  constructor(private readonly map: MapSpec, private readonly board: unknown) {}

  /** Towers with their fire lit, for the ambience. */
  get lit(): number {
    let n = 0;
    for (const tv of this.towers.values()) if (tv.t.em.on > 0.5) n++;
    return n;
  }

  /** A tower attacked: its archers turn to the target. */
  attack(src: EntityId, dst: EntityId): void {
    const tv = this.towers.get(src);
    if (tv) { tv.aim = dst; tv.aimT = 3; }
  }

  draw(s: Stage, u: DrawUnit, dt: number): void {
    if (u.kind === 'tower') this.drawTower(s, u, dt);
    else this.drawCore(s, u);
  }

  private drawTower(s: Stage, u: DrawUnit, dt: number): void {
    const E = s.E;
    let tv = this.towers.get(u.id);
    if (!tv) {
      const y = s.heightAt(u.x, u.z), core = this.map.structures.find((c) => c.kind === 'core' && c.team !== u.team);
      const face = core ? Math.atan2(core.x - u.x, core.z - u.z) : 0;
      const pad = { x: u.x, y, z: u.z, face, s: 0, tower: null };
      const t: LegacyTower = new E.Tower(pad, 'archer', this.nextEmitter++);
      const tier = this.map.structures.find((c) => Math.hypot(c.x - u.x, c.z - u.z) < 0.5)?.tier ?? 1;
      if (tier >= 2) { t.lvl = 2; t.clearModel(true); (t as unknown as { begin(): void }).begin(); }
      t.bt = t.tEnd;
      t.update(0); // finishes the build
      const fire = TEAM_FIRE[u.team as Team];
      Object.assign(t.em, { r: fire[0], g: fire[1], b: fire[2] });
      for (const f of [t.flame, t.flame2]) if (f) Object.assign(f, { r: fire[0], g: fire[1], b: fire[2] });
      tv = { t, team: u.team as Team, aim: null, aimT: 0, windup: unitDef('tower').attack!.windup };
      this.towers.set(u.id, tv);
    }
    const t = tv.t;
    t.appear = Math.min(1, t.appear + dt * 2.2);
    t.em.on = E.damp(t.em.on, 1, 3, dt);
    if (t.flame) t.flame.on = t.em.on;
    if (t.flame2) t.flame2.on = t.em.on;
    tv.aimT -= dt;
    if (tv.aimT <= 0) tv.aim = null;
    const tgt = tv.aim != null ? s.seen.get(tv.aim) : undefined;
    const p = { x: 0, y: 0, z: 0 };
    for (const a of t.archers) {
      t.w(a.l, p);
      const e = a.e;
      e.x = p.x; e.y = p.y; e.z = p.z; e.scale = 0.82;
      if (tgt) {
        a.yaw = E.angDamp(a.yaw, Math.atan2(tgt.x - p.x, tgt.z - p.z), 12, dt);
        e.pitch = E.clamp(Math.atan2(s.heightAt(tgt.x, tgt.z) + 0.8 - (p.y + 1), Math.hypot(tgt.x - p.x, tgt.z - p.z)) * 0.7 + 0.2, -0.5, 0.6);
        a.draw = u.anim === 'attack' && u.animT < tv.windup ? Math.min(1, u.animT / tv.windup) : Math.max(0, a.draw - dt * 6);
      } else {
        a.draw = Math.max(0, a.draw - dt * 3);
        a.yaw = E.angDamp(a.yaw, t.yaw + Math.sin(s.t * 0.5 + a.l[0]! * 3) * 0.5, 2, dt);
        e.pitch = E.damp(e.pitch ?? 0, 0, 4, dt);
      }
      e.yaw = a.yaw; e.draw = a.draw;
      if (tv.team === 0) E.rigHuman(E.KIT.foot, E.SPEC.foot, e);
      else { e.tint = null; drawEyes(s, E.rigHuman(E.KIT.skel, E.SPEC.skel, e), e.scale); }
    }
  }

  private drawCore(s: Stage, u: DrawUnit): void {
    const E = s.E;
    if (this.cores.has(u.id)) return;
    const c = E.buildMobaCore(this.board, u.x, u.z, u.team);
    E.R.scene.add(c.mesh);
    const fire = TEAM_FIRE[u.team as Team];
    const flame = E.addFlame({ x: c.beacon.x, y: c.beacon.y, z: c.beacon.z, size: 0.75, layers: 2, glow: 0.6, r: fire[0], g: fire[1], b: fire[2] });
    if (u.team === 0) E.LT.beaconPos = { x: c.beacon.x, y: c.beacon.y, z: c.beacon.z };
    else {
      E.LT.emitters[this.nextEmitter++] = { x: c.beacon.x, y: c.beacon.y + 0.3, z: c.beacon.z, r: fire[0], g: fire[1], b: fire[2], I: 220, range: 18, on: 1, alive: true, seed: 3, spot: false, dx: 0, dz: 0, fl: 1, _spot: 0 };
    }
    this.cores.set(u.id, { mesh: c.mesh, x: c.x, y: c.y, z: c.z, flame });
  }

  /** A structure fell: towers crumble into rubble, cores blow up. */
  kill(s: Stage, id: EntityId): void {
    const E = s.E, fx = s.fx;
    const tv = this.towers.get(id);
    if (tv) {
      const t = tv.t;
      fx.explosion(t.x, t.y + 1.5, t.z, 1.4);
      fx.sound('crumble', t.x, t.z, 1);
      for (let i = 0; i < 40; i++) {
        const a = fx.rnd() * Math.PI * 2, sp = fx.rr(1, 4);
        const m = new THREE.Matrix4().makeTranslation(t.x + Math.cos(a) * 0.6, t.y + fx.rr(0.5, 4), t.z + Math.sin(a) * 0.6);
        m.scale(new THREE.Vector3().setScalar(fx.rr(0.8, 2.2)));
        E.addDebris(E.KIT.rubble, m, null, Math.cos(a) * sp, fx.rr(2, 6), Math.sin(a) * sp, fx.rr(3, 9), fx.rr(3, 6), {});
      }
      t.clearModel(false);
      t.group.parent?.remove(t.group);
      t.em.alive = false;
      this.towers.delete(id);
    }
    const cv = this.cores.get(id);
    if (cv) {
      fx.explosion(cv.x, cv.y + 4, cv.z, 2.2);
      fx.sound('explode', cv.x, cv.z, 1);
      cv.flame.on = 0;
      cv.mesh.visible = false;
      this.cores.delete(id);
    }
  }
}

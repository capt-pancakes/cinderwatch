// What the renderer's parts share: the legacy engine, the effects helpers, the
// clock, and the units as last drawn. World owns one and hands it to the
// look tables (rigs, spells, buffs) and the drawing modules.

import type { LegacyEngine } from 'virtual:legacy-engine';
import type { EntityId, UnitState, UnitTeam } from '../../shared/protocol';
import { Fx } from './fx';
import { InFlight } from './inflight';
import type { UnitLook } from './rigs';

/** A unit as the renderer sees it: a snapshot unit, smoothed. */
export interface DrawUnit extends UnitState {
  /** Ground speed this frame, world units per second. */
  speed: number;
}

export interface DrawProjectile {
  id: EntityId;
  src: EntityId;
  target: EntityId;
  x: number;
  z: number;
  /** A reaping shot (Reap). */
  reap?: true;
}

/** An entry in the legacy torch-light pool: a flickering point light that follows something. */
export interface TorchLight {
  lI: number; lx: number; ly: number; lz: number; alive: boolean; lseed: number; lCol: number;
}

/** Rig entity: the bag of pose fields rigHuman() reads. */
export interface Rig {
  x: number; y: number; z: number; yaw: number;
  ph: number; mv: number; atk: number; flash: number; flinch: number; scale: number;
  tint: readonly number[] | null; weapon: unknown; wScale: number; shield: unknown;
  bow?: boolean; draw?: number; pitch?: number; helm?: boolean; plate?: boolean; heavy?: boolean;
  cast?: number; staff?: boolean; hood?: boolean; robe?: boolean; torch?: boolean;
}

/** A unit drawn as a rig (heroes, creeps, jungle creatures): everything but structures. */
export interface UnitView {
  kind: string;
  team: UnitTeam;
  /** Its look, resolved once: its kind's, dressed by its Commander (dress.ts). */
  look: UnitLook;
  e: Rig;
  hero: boolean;
  /** Seconds left of the follow-through after a cast went off. */
  castHold: number;
  /** A weapon-swing ability (Shield Bash) that just landed, and the time since: the swing follows through. */
  strike: { key: string; t: number } | null;
  /** Light the hero carries. */
  light?: TorchLight;
}

export class Stage {
  readonly fx: Fx;
  /** Seconds since the world was made: drives pulses, spins and flicker. */
  t = 0;
  /** Every unit in sight, as last drawn. */
  readonly seen = new Map<EntityId, DrawUnit>();
  /** The rigs of units drawn as rigs. */
  readonly views = new Map<EntityId, UnitView>();
  /** Effects with a flight of their own: shells, skulls, falling fire. */
  readonly flights = new InFlight();

  constructor(
    readonly E: LegacyEngine,
    /** Board terrain height. */
    readonly heightAt: (x: number, z: number) => number,
    /** Index into the legacy BIOMES, for the jungle creatures' colouring. */
    readonly biome: number,
  ) {
    this.fx = new Fx(E);
  }
}

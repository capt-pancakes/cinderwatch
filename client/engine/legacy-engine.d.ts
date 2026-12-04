// Types for the legacy renderer served by tools/legacy-engine-plugin.ts.
//
// It is untyped JavaScript, so its objects are `any` here. Only
// client/engine/ talks to it; the rest of the frontend goes through the
// typed adapter there.

declare module 'virtual:legacy-engine' {
  /* eslint-disable @typescript-eslint/no-explicit-any */
  export interface LegacyHooks {
    /** Stands in for the legacy HUD (72-ui.js), which is not included. */
    UI: Record<string, any>;
  }
  export type LegacyEngine = Record<string, any>;
  export function createLegacyEngine(hooks: LegacyHooks): LegacyEngine;
}

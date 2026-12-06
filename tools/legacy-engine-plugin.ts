// Vite plugin: serves `virtual:legacy-engine`, the legacy renderer as one module.
//
// The files in client/engine/legacy/ were written for one shared global scope
// (the original build concatenated them). This joins them the same way,
// inside a factory function, and returns every top-level name through a
// getter, so the typed frontend can reach R, CAM, FX, KIT, ... without the
// legacy code being rewritten. Keeping it as plain JS is deliberate: it is
// being moved into typed modules piece by piece (see docs/PLAN.md).

import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Plugin } from 'vite';

const ID = 'virtual:legacy-engine';
const RESOLVED = '\0' + ID;

export function legacyEngine(dir: string): Plugin {
  return {
    name: 'legacy-engine',
    resolveId: (id) => (id === ID ? RESOLVED : null),
    load(id) {
      if (id !== RESOLVED) return null;
      const files = readdirSync(dir).filter((f) => f.endsWith('.js')).sort();
      const names = new Set<string>();
      let body = '';
      for (const f of files) {
        const path = join(dir, f);
        // An absolute path: given a relative one, the dev server takes it for an import and fails to resolve it.
        this.addWatchFile(resolve(path));
        const src = readFileSync(path, 'utf8');
        for (const m of src.matchAll(/^(?:function|const|let|class)\s+([A-Za-z_$][\w$]*)/gm)) names.add(m[1]!);
        // `const A = 1, B = 2` at top level: pick up the later names too.
        for (const m of src.matchAll(/^(?:const|let)\s+([^;\n]*)/gm)) {
          for (const part of m[1]!.split(',')) {
            const n = /^\s*([A-Za-z_$][\w$]*)\s*=/.exec(part);
            if (n && /^[A-Za-z_$]/.test(n[1]!)) names.add(n[1]!);
          }
        }
        body += `\n// ---- ${f}\n${src}\n`;
      }
      const getters = [...names].map((n) => `get ${n}() { return ${n}; }`).join(',\n    ');
      return `import * as THREE_MODULE from 'three';
export function createLegacyEngine(hooks) {
  'use strict';
  const THREE = THREE_MODULE;
  const UI = hooks.UI;
${body}
  return {
    ${getters}
  };
}
`;
    },
  };
}

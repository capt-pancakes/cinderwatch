import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { describe, expect, it } from 'vitest';
import { itemDef, ITEMS } from '../shared/data/items';
import { BOSS_BUFF } from './boss';
import { buffDef } from './buffs';

describe('buff registry', () => {
  it('defines every buff that items and the boss hand out', () => {
    const keys = [BOSS_BUFF, ...Object.keys(ITEMS).flatMap((k) => itemDef(k).use?.buff ?? [])];
    for (const k of keys) expect(buffDef(k), k).toBeDefined();
  });
});

describe('backend imports', () => {
  // A cycle makes load order matter and hides layering; buff and passive hooks exist so none is needed.
  it('has no import cycles in sim/ and shared/', () => {
    const root = join(__dirname, '..');
    const files = ['sim', 'sim/systems', 'shared', 'shared/data', 'shared/map'].flatMap((d) =>
      readdirSync(join(root, d)).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts')).map((f) => normalize(join(d, f))),
    );
    // Value imports only: `import type` is erased, so it can't form a cycle at run time.
    const deps = new Map(files.map((f) => {
      const src = readFileSync(join(root, f), 'utf8');
      const out = [...src.matchAll(/^(?:import|export)\s+(?!type\s)[^;]*?from\s+'(\.[^']+)';/gms)].map((m) => normalize(join(dirname(f), m[1]!)) + '.ts');
      return [f, out.filter((t) => files.includes(t))];
    }));
    const done = new Set<string>(), path: string[] = [];
    const visit = (f: string): void => {
      if (path.includes(f)) throw new Error(`import cycle: ${[...path.slice(path.indexOf(f)), f].join(' -> ')}`);
      if (done.has(f)) return;
      path.push(f);
      for (const d of deps.get(f) ?? []) visit(d);
      path.pop();
      done.add(f);
    };
    for (const f of files) visit(f);
  });
});

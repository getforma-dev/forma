// The exec guard (plan §10 A2, step 2.1): only verify executes. Statically, no
// module that check, info or explain import reaches exec.ts, and only exec.ts
// (and versions.ts, for the shell door's hand-over to an app's own CLI) import
// node:child_process. At run time, `forma check` on an app starts no process.

import { readFileSync, readdirSync } from 'node:fs';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkCommand } from '../src/commands/check.js';
import { infoCommand } from '../src/commands/info.js';
import { tempDir, makeStack, write } from './fixtures.js';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? sourceFiles(path.join(dir, e.name)) : e.name.endsWith('.ts') ? [path.join(dir, e.name)] : [],
  );
}

/** Relative imports and node: builtins a module loads at run time (type-only imports excluded). */
function imports(file: string): string[] {
  const text = readFileSync(file, 'utf8');
  const out: string[] = [];
  for (const m of text.matchAll(/^\s*(?:import|export)\s+(?!type\b)[^'"]*?from\s+'([^']+)'/gm)) out.push(m[1]);
  for (const m of text.matchAll(/import\(\s*'([^']+)'\s*\)/g)) out.push(m[1]);
  return out;
}

function reach(entry: string): Set<string> {
  const seen = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const spec of imports(file)) {
      if (spec.startsWith('.')) visit(path.resolve(path.dirname(file), spec.replace(/\.js$/, '.ts')));
      else seen.add(spec);
    }
  };
  visit(entry);
  return seen;
}

describe('exec guard', () => {
  it('only exec.ts, versions.ts (the hand-over) and new.ts (create-app) import node:child_process', () => {
    const importers = sourceFiles(SRC)
      .filter((f) => imports(f).includes('node:child_process'))
      .map((f) => path.relative(SRC, f).split(path.sep).join('/'))
      .sort();
    // forma new (#250) runs the pinned create-app in its own process group with
    // its own 60 s bound: there is no app yet for exec.ts's pidfile.
    expect(importers).toEqual(['commands/new.ts', 'core/exec.ts', 'core/versions.ts']);
  });

  it('check, info and explain never reach exec.ts', () => {
    const exec = path.join(SRC, 'core', 'exec.ts');
    for (const name of ['check', 'info', 'explain']) {
      expect(reach(path.join(SRC, 'commands', `${name}.ts`)).has(exec), name).toBe(false);
    }
    expect(reach(path.join(SRC, 'commands', 'verify.ts')).has(exec)).toBe(true);
  });

  it('forma check and forma info start no process', async () => {
    const root = makeStack(tempDir(), { core: '3.2.0', build: '3.2.0' });
    write(
      path.join(root, 'admin', 'build.ts'),
      `import { build } from '@getforma/build';\nawait build({ ssr: true, entryPoints: [{ entry: 'src/app.tsx', outfile: 'home.js' }], routes: { '/': { js: ['home'] } } });\n`,
    );
    const cp = createRequire(import.meta.url)('node:child_process') as Record<string, (...a: unknown[]) => unknown>;
    const names = ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync', 'fork'];
    const saved = names.map((n) => cp[n]);
    const calls: string[] = [];
    names.forEach((n, i) => {
      cp[n] = function (this: unknown, ...a: unknown[]) {
        calls.push(`${n} ${String(a[0])}`);
        return saved[i].apply(this, a);
      };
    });
    syncBuiltinESMExports();
    try {
      const ctx = { cwd: root, cliVersion: '3.2.1', env: {} };
      const checked = await checkCommand.run({}, ctx);
      expect(checked.data.layers.compiler).toBe('n/a');
      await infoCommand.run({}, ctx);
    } finally {
      names.forEach((n, i) => (cp[n] = saved[i]));
      syncBuiltinESMExports();
    }
    expect(calls).toEqual([]);
  });
});

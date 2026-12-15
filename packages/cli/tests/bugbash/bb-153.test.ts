// BB-153 (bug bash round 5, G.2): the types layer ran the app's TypeScript on
// the main thread, with no deadline and no memory limit. A program too large
// for the heap killed `forma check` with Node's abort and nothing on stdout,
// and in `forma mcp` no other tool answered while TypeScript ran. It runs in a
// worker that forma owns, and one that stalls or dies makes the layer n/a.
// The stand-ins are typescripts that fill the heap, or block their thread.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir, write } from '../fixtures.js';
import { checkBin, installCli, mcpChild } from './r3-fixtures.js';

/** An app whose typescript runs `body` when the layer asks it for the tsconfig.json. */
function app(body: string): string {
  const root = makeCheckApp(tempDir());
  const admin = path.join(root, 'admin');
  const dir = path.join(admin, 'node_modules', 'typescript');
  write(path.join(dir, 'package.json'), JSON.stringify({ name: 'typescript', version: '9.9.9', main: 'index.js' }));
  write(
    path.join(dir, 'index.js'),
    `module.exports = {
  version: '9.9.9',
  sys: { readFile: () => undefined },
  createSemanticDiagnosticsBuilderProgram() {},
  readConfigFile() { ${body} },
};
`,
  );
  write(path.join(admin, 'tsconfig.json'), '{}');
  return root;
}

describe('BB-153: a TypeScript that dies or stalls does not stop check from answering', () => {
  it.each([
    ['fills its heap', 'const kept = []; for (;;) kept.push(Array.from({ length: 1000 }, (_, i) => ({ i })));', { NODE_OPTIONS: '--max-old-space-size=256' }],
    ['ends its process', 'process.exit(7);', {}],
  ])('one that %s: the layer is n/a with one line, and the other layers’ answer stands', (_name, body, env) => {
    const r = checkBin(app(body), [], 50_000, env as Record<string, string>);
    expect(r.body, `exit ${r.exit}, stderr: ${r.stderr.slice(0, 300)}`).not.toBeNull();
    expect(r.body!.layers).toEqual({ compiler: 'ran', lint: 'ran', types: 'n/a' });
    expect(r.body!.info.filter((line) => line.startsWith('types layer n/a: '))).toHaveLength(1);
    expect(r.exit).toBe(0);
  }, 90_000);

  it('forma mcp: the other tools answer while TypeScript runs', async () => {
    const marker = path.join(tempDir(), 'started');
    const root = app(`require('node:fs').writeFileSync(${JSON.stringify(marker)}, ''); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);`);
    installCli(root);
    const session = await mcpChild(root);
    try {
      void session.call('check', {}, 60_000).catch(() => {});
      for (let left = 200; left > 0 && !existsSync(marker); left--) await new Promise((resolve) => setTimeout(resolve, 100));
      expect(existsSync(marker)).toBe(true);
      const docs = await session.call('docs', {}, 10_000);
      expect(docs.isError).not.toBe(true);
    } finally {
      await session.close();
    }
  }, 90_000);
});

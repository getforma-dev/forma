// BB-113 (bug bash round 4, E.5): after an interrupted install, check in a
// forma mcp session answered CLI-003 'run npm ci' for the rest of the session,
// also once npm ci had repaired the app: Node keeps a module that failed while
// it ran, so a later import of it in the same thread gives the old error. The
// call after a failed load loads it in a fresh worker.
//
// Each package below loads a CommonJS dependency that needs another one that
// is missing, as @babel/code-frame needs js-tokens under @getforma/compiler.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FAKE_COMPILER, FAKE_ESBUILD, makeCheckApp } from '../check-fixtures.js';
import { tempDir, write } from '../fixtures.js';
import { installCli, mcpChild } from './r3-fixtures.js';

const CASES = [
  { pkg: '@getforma/compiler', file: ['@getforma', 'compiler', 'dist', 'index.js'], text: `import 'needs-tokens';\n${FAKE_COMPILER}` },
  { pkg: 'esbuild', file: ['esbuild', 'lib', 'main.js'], text: `require('needs-tokens');\n${FAKE_ESBUILD}` },
];

describe('BB-113: forma mcp, an install repaired after the compiler failed to load', () => {
  it.each(CASES)('$pkg: the call after the repair answers', async ({ pkg, file, text }) => {
    const root = makeCheckApp(tempDir(), { home: "import { mount } from '@getforma/core';\n// report: BUILD-501 3 7 a signal\n" });
    const nm = path.join(root, 'admin', 'node_modules');
    write(path.join(nm, ...file), text);
    write(path.join(nm, 'needs-tokens', 'package.json'), JSON.stringify({ name: 'needs-tokens', version: '1.0.0', main: 'index.js' }));
    write(path.join(nm, 'needs-tokens', 'index.js'), "require('tokens');\n");
    installCli(root);
    const session = await mcpChild(root);
    try {
      // Twice: the refusal itself is the same while the install is broken.
      for (let i = 0; i < 2; i++) {
        const broken = await session.call('check', { noTypes: true });
        expect(broken.isError).toBe(true);
        expect(broken.structuredContent).toMatchObject({ code: 'CLI-003', message: `the installed ${pkg} failed to load (Error); run npm install in admin/`, next: ['cd admin && npm install'] });
      }
      write(path.join(nm, 'tokens', 'package.json'), JSON.stringify({ name: 'tokens', version: '1.0.0', main: 'index.js' }));
      write(path.join(nm, 'tokens', 'index.js'), '');
      for (let i = 0; i < 2; i++) {
        const repaired = await session.call('check', { noTypes: true });
        expect(repaired.isError).not.toBe(true);
        expect(repaired.structuredContent).toMatchObject({ ok: false, total: 1, layers: { compiler: 'ran' }, diagnostics: [{ code: 'BUILD-501', title: 'Fake signal init', fix: 'fix-501' }] });
      }
      expect(session.stderr()).toBe('');
      expect(await session.close()).toBe(0);
    } finally {
      await session.close();
    }
  }, 60_000);
});

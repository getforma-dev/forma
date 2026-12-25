// BB-283 (3.2.6 round 1, D.3): the Babel check of BB-121 held for
// @getforma/compiler 3.2.0 by that one string. Its release candidates have the
// same fault, so an app on 3.2.0-rc.3 got a false BUILD-611 on every page.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { findProject } from '../../src/core/project.js';
import { babelMisread } from '../../src/core/versions.js';
import { makeCheckApp } from '../check-fixtures.js';
import { install, tempDir, write } from '../fixtures.js';
import { call, connect } from '../mcp-client.js';
import { forma } from '../scaffold-app.js';

const REFUSED = "import { mount } from '@getforma/core';\n// throw: BUILD-611 3 7 the core mount import must be called directly\n";

/** An app whose home page the compiler refuses, on this compiler and a Babel that the 3.2.0 compiler misreads. */
function app(compiler: string): string {
  const root = makeCheckApp(tempDir(), { home: REFUSED });
  const admin = path.join(root, 'admin');
  const file = path.join(admin, 'node_modules', '@getforma', 'compiler', 'package.json');
  write(file, JSON.stringify({ name: '@getforma/compiler', version: compiler, type: 'module', exports: { '.': { import: './dist/index.js' } } }));
  install(admin, { core: compiler, build: compiler });
  write(path.join(admin, 'node_modules', '@babel', 'traverse', 'package.json'), JSON.stringify({ name: '@babel/traverse', version: '7.29.20' }));
  return root;
}

describe('BB-283: the Babel check holds for every 3.2.0 of the compiler', () => {
  it('3.2.0-rc.3: CLI-001 that names it in place of the false findings, at both doors', async () => {
    const root = app('3.2.0-rc.3');
    const shell = JSON.parse((await forma(root, ['check', '--no-types', '--json'])).out);
    const tool = (await call(await connect(root), 'check', { noTypes: true })).structuredContent;
    for (const answer of [shell, tool]) {
      expect(answer).toMatchObject({ code: 'CLI-001', message: expect.stringContaining('@getforma/compiler 3.2.0-rc.3:'), next: [expect.stringContaining('@babel/traverse@7.29.15')] });
    }
  });

  it.each([['3.2.0', true], ['3.2.0-rc.1', true], ['3.2.1', false], ['3.2.1-rc.1', false], ['3.2.01', false]])('%s: %s', (compiler, held) => {
    expect(babelMisread(findProject(app(compiler))) !== null).toBe(held);
  });
});

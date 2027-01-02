// BB-216 (bug bash round 12, D.2): with an app that declares its own
// @babel/traverse and a compiler whose nested copy it misreads, BUILD-611's
// npm line replaced the app's own dependency with an exact 7.29.15. Such an
// app is given npm's scoped override, which pins the compiler's copy only.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import type { CliRefusal } from '../../src/core/codes.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir, write } from '../fixtures.js';
import { CLI } from './r3-verify-app.js';

const PAGE = "import { mount } from '@getforma/core';\n// throw: BUILD-611 3 7 the core mount import must be called directly\n";
const NEXT = 'cd admin && npm install --save-dev --save-exact @babel/traverse@7.29.15';
const SCOPED = 'cd admin && npm pkg set "overrides.@getforma/compiler.@babel/traverse=7.29.15" && npm install';

/** check's next lines for a stack app whose compiler nests @babel/traverse 7.29.18, and whose admin/package.json declares it under `field`. */
async function nextOf(field?: 'dependencies' | 'devDependencies'): Promise<string[]> {
  const root = makeCheckApp(tempDir(), { home: PAGE });
  const admin = path.join(root, 'admin');
  write(path.join(admin, 'node_modules', '@babel', 'traverse', 'package.json'), JSON.stringify({ name: '@babel/traverse', version: '8.1.7' }));
  write(
    path.join(admin, 'node_modules', '@getforma', 'compiler', 'node_modules', '@babel', 'traverse', 'package.json'),
    JSON.stringify({ name: '@babel/traverse', version: '7.29.18' }),
  );
  if (field) {
    const pkg = JSON.parse(readFileSync(path.join(admin, 'package.json'), 'utf8'));
    pkg[field] = { ...pkg[field], '@babel/traverse': '^8.1.7' };
    write(path.join(admin, 'package.json'), JSON.stringify(pkg));
  }
  try {
    await checkCommand.run({ noTypes: true }, { cwd: root, cliVersion: CLI });
  } catch (err) {
    expect((err as CliRefusal).code).toBe('CLI-001');
    return (err as CliRefusal).next;
  }
  throw new Error('check did not refuse');
}

describe("BB-216: the npm line never rewrites the app's own @babel/traverse", () => {
  it.each(['dependencies', 'devDependencies'] as const)('declared in %s: the scoped override', async (field) => {
    expect(await nextOf(field)).toEqual([SCOPED]);
  });

  it('not declared: the install line, as before', async () => {
    expect(await nextOf()).toEqual([NEXT]);
  });
});

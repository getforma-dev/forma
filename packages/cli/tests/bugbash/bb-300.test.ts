// BB-300 (3.2.7 bug hunt, D.2): package.json overrides @babel/traverse for every
// package, as the advisory of 2023 made people do, and the compiler misreads the
// copy that this gives. npm refuses to install a package beside an override of it
// (EOVERRIDE), so the install line of BB-121 failed and check gave it again. Such
// an app gets the scoped override of BB-216, which npm puts before the other one.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import type { CliRefusal } from '../../src/core/codes.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir, write } from '../fixtures.js';
import { CLI } from './r3-verify-app.js';

const PAGE = "import { mount } from '@getforma/core';\n// throw: BUILD-611 3 7 the core mount import must be called directly\n";

/** check's next lines for an app whose compiler has @babel/traverse 7.29.18, and whose admin/package.json has these overrides. */
async function nextOf(overrides: object): Promise<string[]> {
  const root = makeCheckApp(tempDir(), { home: PAGE });
  const admin = path.join(root, 'admin');
  write(path.join(admin, 'node_modules', '@babel', 'traverse', 'package.json'), JSON.stringify({ name: '@babel/traverse', version: '7.29.18' }));
  const pkg = JSON.parse(readFileSync(path.join(admin, 'package.json'), 'utf8'));
  write(path.join(admin, 'package.json'), JSON.stringify({ ...pkg, overrides }));
  try {
    await checkCommand.run({ noTypes: true }, { cwd: root, cliVersion: CLI });
  } catch (err) {
    expect((err as CliRefusal).code).toBe('CLI-001');
    return (err as CliRefusal).next;
  }
  throw new Error('check did not refuse');
}

describe('BB-300: the line for the Babel that the compiler misreads, beside an override', () => {
  it.each([
    ['of a version', { '@babel/traverse': '^7.23.2' }],
    ['with overrides of its own', { '@babel/traverse': { '.': '^7.23.2', debug: '4.4.0' } }],
  ])('an override for every package, %s: the scoped one', async (_how, overrides) => {
    expect(await nextOf(overrides)).toEqual(['cd admin && npm pkg set "overrides.@getforma/compiler.@babel/traverse=7.29.15" && npm install']);
  });

  it('control: an override of another package: the install line', async () => {
    expect(await nextOf({ debug: '4.4.0' })).toEqual(['cd admin && npm install --save-dev --save-exact @babel/traverse@7.29.15']);
  });
});

// BB-114 (bug bash round 4, C.7): admin/ as an npm workspace. npm hoists the
// packages to the root's node_modules, forma reads admin/node_modules only
// (D64), and CLI-003 said "Forma is not installed in admin/ ... run npm ci",
// which is false and changes nothing. The refusal says where the packages
// are, and its next line installs them in admin/node_modules. (npm ci
// --install-strategy=nested does not: npm keeps the places the lock names.)

import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CliRefusal } from '../../src/core/codes.js';
import { findProject } from '../../src/core/project.js';
import { readVersions } from '../../src/core/versions.js';
import { install, makeStack, makeTsOnly, tempDir, write } from '../fixtures.js';

const ALL = { core: '3.2.0', build: '3.2.0', compiler: '3.2.0' };

function refusal(root: string): CliRefusal {
  try {
    readVersions(findProject(root), '3.2.1');
  } catch (err) {
    if (err instanceof CliRefusal) return err;
    throw err;
  }
  throw new Error('expected a CliRefusal');
}

describe('BB-114: Forma hoisted to a node_modules above the app', () => {
  it('a stack app, hoisted to its own root: CLI-003 says where Forma is, and the next line puts it in admin/', () => {
    const root = makeStack(tempDir(), {});
    install(root, ALL);
    const err = refusal(root);
    expect([err.code, err.exit]).toEqual(['CLI-003', 3]);
    expect(err.message).toBe(
      'Forma is installed in node_modules above admin/ (a workspace that hoists packages); forma reads admin/node_modules only; run the next line in admin/, and again after each install at the workspace\'s root',
    );
    expect(err.next).toEqual(['npm install --no-workspaces']);
  });

  it('a stack app inside a larger workspace: any folder above counts', () => {
    const base = tempDir();
    const root = makeStack(path.join(base, 'apps', 'shop'), {});
    install(base, ALL);
    expect(refusal(root).next).toEqual(['npm install --no-workspaces']);
  });

  it('a TypeScript-only app: the same, with its own folder', () => {
    const base = tempDir();
    const root = makeTsOnly(path.join(base, 'packages', 'web'), {});
    install(base, ALL);
    const err = refusal(root);
    expect(err.message).toBe(
      "Forma is installed in node_modules above the app root (a workspace that hoists packages); forma reads the app root's node_modules only; run the next line in the app root, and again after each install at the workspace's root",
    );
    expect(err.next).toEqual(['npm install --no-workspaces']);
  });

  it('reads nothing of what is above: the folder is enough', () => {
    const root = makeStack(tempDir(), {});
    write(path.join(root, 'node_modules', '@getforma', 'core', 'package.json'), 'not JSON');
    mkdirSync(path.join(root, 'node_modules', '@getforma', 'build'), { recursive: true });
    expect(refusal(root).message).toMatch(/^Forma is installed in node_modules above admin\//);
  });

  it('control: installed nowhere and no lockfile, the refusal gives npm install', () => {
    const err = refusal(makeStack(tempDir(), {}));
    expect(err.message).toBe('Forma is not installed in admin/: missing @getforma/core, @getforma/build; run npm install in admin/');
    expect(err.next).toEqual(['npm install']);
  });
});

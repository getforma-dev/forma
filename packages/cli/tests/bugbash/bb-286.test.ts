// BB-286 (3.2.6 bug hunt, round 1, C.3), left of BB-263: a merge brings a new
// folder of the workspace in admin/ and keeps the old lockfile. forma said npm
// ci, npm refused it (EUSAGE), and the line came back. A lockfile is complete
// only if it has an entry for every folder that `workspaces` names. Each case
// below was run with npm 11's own npm ci.

import { mkdirSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { npmInstallVerb } from '../../src/core/project.js';
import { tempDir, write } from '../fixtures.js';

type Files = Record<string, object>;
function files(pkg: object, packages: Files, folders: Files): string {
  const dir = tempDir();
  write(path.join(dir, 'package.json'), JSON.stringify(pkg));
  write(path.join(dir, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { '': pkg, ...packages } }));
  for (const [folder, manifest] of Object.entries(folders)) write(path.join(dir, folder, 'package.json'), JSON.stringify(manifest));
  return dir;
}

describe('BB-286: the member folders of the workspace', () => {
  const UI: Files = { 'node_modules/ui': { resolved: 'packages/ui', link: true }, 'packages/ui': { version: '1.0.0' } };
  const verb = (workspaces: unknown, folders: string[], packages: Files = UI) => npmInstallVerb(files({ workspaces } as object, packages, Object.fromEntries(['packages/ui', ...folders].map((folder) => [folder, { name: path.basename(folder) }]))));

  it.each<[string, unknown]>([
    ['dir/*', ['packages/*']],
    ['./dir/*/', ['./packages/*/']],
    ['plain names', ['packages/ui', 'packages/fmt']],
    ['the object form', { packages: ['packages/*'] }],
    ['one form that is read beside another that is not', ['apps/**', 'packages/*']],
  ])('%s, with one that the lockfile lacks: npm install', (_name, workspaces) => {
    expect(verb(workspaces, ['packages/fmt'])).toBe('install');
    expect(verb(workspaces, [])).toBe('ci');
  });

  it('what is no member of it: npm ci', () => {
    expect(verb(['packages/*'], ['other/fmt', 'packages/.old', 'packages/node_modules/x', 'packages/a/b'])).toBe('ci');
    expect(verb(['packages/ui', 'packages/none'], [])).toBe('ci');
  });

  it('where the patterns are not known for certain: npm ci', () => {
    for (const workspaces of [['packages/**'], ['packages/{ui,fmt}'], ['packages/*', '!packages/fmt'], ['../packages/*'], ['/packages/*'], 'packages/*', [null], null]) {
      expect(verb(workspaces, ['packages/fmt']), JSON.stringify(workspaces)).toBe('ci');
    }
  });

  it('a folder that is a link, and a name in another Unicode form than the lockfile has it: npm ci', () => {
    const dir = files({ workspaces: ['packages/*'] }, UI, { 'packages/ui': {}, 'other/z': {} });
    symlinkSync(path.join(dir, 'other', 'z'), path.join(dir, 'packages', 'z'), 'junction');
    mkdirSync(path.join(dir, 'packages', 'empty'));
    expect(npmInstallVerb(dir)).toBe('ci');
    expect(verb(['packages/*'], ['packages/cafe\u0301'], { ...UI, 'node_modules/cafe': { resolved: 'packages/caf\u00e9', link: true }, 'packages/caf\u00e9': {} })).toBe('ci');
  });
});

// BB-285 (3.2.6 bug hunt, round 1, D.6), left of BB-263: a package linked from a
// folder of the app asks for a new peer, and the lockfile lacks it. forma said
// npm ci, npm refused it (EUSAGE), and the line came back. Each case below was
// run with npm 11's own npm ci.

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

describe('BB-285: the peers of a package linked from a folder of the app', () => {
  const link = (entry: object = {}): Files => ({ 'node_modules/kit': { resolved: 'packages/kit', link: true }, 'packages/kit': { version: '1.0.0', ...entry } });
  const kit = (manifest: object, packages: Files = {}, entry: object = {}) => npmInstallVerb(files({ dependencies: { kit: 'file:packages/kit' } }, { ...link(entry), ...packages }, { 'packages/kit': manifest }));
  const PEER = { peerDependencies: { ms: '^2.0.0' } };
  const MS = { 'node_modules/ms': { version: '2.1.3' } };

  it('a required one that the lockfile lacks, or holds out of the range: npm install', () => {
    expect(kit(PEER)).toBe('install');
    expect(kit({ peerDependencies: { ms: '2.1.2' } }, MS, PEER)).toBe('install');
  });

  it.each<[string, () => string]>([
    ['one that is locked', () => kit(PEER, MS)],
    ['an optional one', () => kit({ ...PEER, peerDependenciesMeta: { ms: { optional: true } } })],
    ['one that is no range', () => kit({ peerDependencies: { ms: 'latest' } })],
    ['one that npm left out of the lockfile it wrote, as with legacy-peer-deps', () => kit(PEER, {}, PEER)],
    ['one that npm locked out of the range, as with force', () => kit({ peerDependencies: { ms: '^1.0.0' } }, MS, { peerDependencies: { ms: '^1.0.0' } })],
    ['one whose dev dependency decides', () => kit({ peerDependencies: { ms: '^3.0.0' }, devDependencies: { ms: '2.1.3' } }, MS)],
  ])('%s: npm ci', (_name, verb) => {
    expect(verb()).toBe('ci');
  });
});

// scripts/e2e-npm.mjs packCli (FORMA-550): the package as it is published. npm 11
// and older install every entry of a published npm-shrinkwrap.json for the people
// who install the CLI, development entries included, so the packed lock holds the
// runtime packages only.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CLI_DIR, NPM, packCli } from '../scripts/e2e-npm.mjs';
import { readTarball } from '../scripts/qualify-bridge.mjs';
import { tempDir } from './fixtures.js';

const LOCK = 'package/npm-shrinkwrap.json';
const committed = readFileSync(path.join(CLI_DIR, 'npm-shrinkwrap.json'));
const packed = () => readTarball(readFileSync(packCli(tempDir())));

/** What package.json's dependencies reach in the committed lock, found by name and not by npm's flags. */
function runtimePaths(): string[] {
  const { packages } = JSON.parse(committed.toString('utf8'));
  const reached = new Set<string>();
  const queue = Object.keys(JSON.parse(readFileSync(path.join(CLI_DIR, 'package.json'), 'utf8')).dependencies);
  while (queue.length) {
    const key = `node_modules/${queue.pop()}`;
    if (reached.has(key)) continue;
    reached.add(key);
    queue.push(...Object.keys(packages[key].dependencies ?? {}));
  }
  return [...reached].sort();
}

describe('packCli', () => {
  it('locks what the CLI needs at run time, as committed, and nothing else', () => {
    const lock = JSON.parse(packed().get(LOCK)!.toString('utf8'));
    const { packages } = JSON.parse(committed.toString('utf8'));
    expect(Object.keys(lock.packages).filter(Boolean).sort()).toEqual(runtimePaths());
    for (const key of ['', ...runtimePaths()]) expect(lock.packages[key]).toEqual(packages[key]);
  });

  it('packs every other file as npm pack does, and leaves the committed lock alone', () => {
    const out = tempDir();
    const json = execFileSync(process.execPath, [NPM, 'pack', '--json', '--ignore-scripts', '--pack-destination', out], { cwd: CLI_DIR, encoding: 'utf8' });
    const plain = readTarball(readFileSync(path.join(out, JSON.parse(json)[0].filename)));
    const ours = packed();
    expect([...ours.keys()].sort()).toEqual([...plain.keys()].sort());
    for (const [name, body] of plain) if (name !== LOCK) expect(ours.get(name)!.equals(body), name).toBe(true);
    expect(readFileSync(path.join(CLI_DIR, 'npm-shrinkwrap.json')).equals(committed)).toBe(true);
  });

  it('writes the tarball to a folder named from where the caller stands', () => {
    const [from, dir] = [process.cwd(), tempDir()];
    mkdirSync(path.join(dir, 'out'));
    try {
      process.chdir(dir);
      expect(packCli('out')).toBe(path.join(dir, 'out', readdirSync('out')[0]!));
    } finally {
      process.chdir(from);
    }
  });
});

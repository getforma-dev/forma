import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CliRefusal } from '../src/core/codes.js';
import { findProject } from '../src/core/project.js';
import {
  COMPAT,
  UPGRADE_GUIDE_LINE,
  assertVersionsMatch,
  majorMinor,
  ownVersion,
  parseCargoLock,
  readVersions,
} from '../src/core/versions.js';
import { cargoLock, makeStack, makeTsOnly, tempDir, write } from './fixtures.js';

function refusal(fn: () => unknown): CliRefusal {
  try {
    fn();
  } catch (err) {
    if (err instanceof CliRefusal) return err;
    throw err;
  }
  throw new Error('expected a CliRefusal');
}

const versionsOf = (root: string, cli = '3.2.1') => readVersions(findProject(root), cli);

describe('versions', () => {
  it('reads its own version from package.json, and the compat table serves it', () => {
    const pkg = JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8'));
    expect(ownVersion()).toBe(pkg.version);
    expect(COMPAT[majorMinor(pkg.version)!]).toBe(pkg.version);
  });

  it('matches a 3.2.0 stack app: npm packages and both crates, compiler present, router absent', () => {
    const report = versionsOf(makeStack(tempDir()));
    expect(report.match).toBe(true);
    expect(report.next).toEqual([]);
    expect(report.versions).toEqual({
      cli: '3.2.1',
      core: '3.2.0',
      build: '3.2.0',
      compiler: '3.2.0',
      forma_server: '3.2.0',
      forma_ir: '3.2.0',
    });
    expect(() => assertVersionsMatch(report)).not.toThrow();
  });

  it('matches a TS-only app from the root node_modules, without reading Cargo.lock', () => {
    const root = makeTsOnly(tempDir(), { core: '3.2.0', build: '3.2.0', router: '3.2.0' });
    write(path.join(root, 'Cargo.lock'), cargoLock({ 'forma-ir': '3.1.0' }));
    const report = versionsOf(root);
    expect(report.match).toBe(true);
    expect(report.versions).toEqual({ cli: '3.2.1', core: '3.2.0', build: '3.2.0', router: '3.2.0' });
  });

  it('refuses a minor mismatch with CLI-001, exit 3, and the exact -E install line from the compat table', () => {
    // A 3.3 CLI meeting a 3.2.0 app: the table names 3.2.2 exactly.
    const report = versionsOf(makeStack(tempDir()), '3.3.0');
    expect(report.match).toBe(false);
    expect(report.next).toEqual(['npm i -D -E @getforma/cli@3.2.2']);
    const err = refusal(() => assertVersionsMatch(report));
    expect(err.code).toBe('CLI-001');
    expect(err.exit).toBe(3);
    expect(err.next).toEqual(['npm i -D -E @getforma/cli@3.2.2']);
  });

  it('names the CLI minor and the versions listing for a minor missing from the table', () => {
    const root = makeStack(tempDir(), { core: '3.3.0-dev.2', build: '3.3.0-dev.2' }, null);
    const report = versionsOf(root);
    expect(report.match).toBe(false);
    expect(report.mismatched).toEqual([
      { name: '@getforma/core', version: '3.3.0-dev.2' },
      { name: '@getforma/build', version: '3.3.0-dev.2' },
    ]);
    expect(report.next).toEqual(['npm view @getforma/cli versions', 'npm i -D -E @getforma/cli@<the newest 3.3.x it lists>']);
    expect(refusal(() => assertVersionsMatch(report)).exit).toBe(3);
  });

  it('puts the UPGRADING-3.2.md guide first below 3.2, then the 3.2 CLI line', () => {
    const report = versionsOf(makeStack(tempDir(), { core: '3.1.4', build: '3.1.4' }, { 'forma-server': '3.1.4' }));
    expect(report.match).toBe(false);
    expect(report.next[0]).toBe(UPGRADE_GUIDE_LINE);
    expect(report.next[0]).toContain('docs/UPGRADING-3.2.md');
    expect(report.next).toEqual([UPGRADE_GUIDE_LINE, 'npm i -D -E @getforma/cli@3.2.2']);
  });

  it('refuses a crate mismatch in Cargo.lock even when every npm package matches', () => {
    const report = versionsOf(makeStack(tempDir(), undefined, { 'forma-server': '3.2.0', 'forma-ir': '3.3.1' }));
    expect(report.match).toBe(false);
    expect(report.mismatched).toEqual([{ name: 'forma-ir', version: '3.3.1' }]);
    expect(refusal(() => assertVersionsMatch(report)).code).toBe('CLI-001');
  });

  it('refuses a mismatched optional package (router) too', () => {
    const report = versionsOf(makeStack(tempDir(), { core: '3.2.0', build: '3.2.0', router: '3.1.0' }));
    expect(report.match).toBe(false);
    expect(report.next[0]).toBe(UPGRADE_GUIDE_LINE);
  });

  it('refuses missing core or build with CLI-003, exit 3, next npm install without a lockfile', () => {
    for (const installed of [{ build: '3.2.0' }, { core: '3.2.0' }, {}]) {
      const root = makeStack(tempDir(), installed);
      const err = refusal(() => versionsOf(root));
      expect(err.code).toBe('CLI-003');
      expect(err.exit).toBe(3);
      expect(err.next).toEqual(['npm install']);
      expect(err.message).toContain('admin/');
    }
  });

  it.each(['package-lock.json', 'npm-shrinkwrap.json'])('offers npm ci for missing packages beside %s', (file) => {
    const root = makeTsOnly(tempDir(), {});
    write(path.join(root, file), '{"lockfileVersion":3}');
    expect(refusal(() => versionsOf(root)).next).toEqual(['npm ci']);
  });

  it('parses Cargo.lock by line, CRLF included, keeping every version of a crate', () => {
    const text = cargoLock({ 'forma-server': '3.2.0' }).replace(/\n/g, '\r\n') + '\r\n[[package]]\r\nname = "forma-server"\r\nversion = "3.1.0"\r\n';
    const crates = parseCargoLock(text);
    expect(crates.get('forma-server')).toEqual(['3.2.0', '3.1.0']);
    expect(crates.get('axum')).toEqual(['0.8.4']);
    expect(crates.has('forma-ir')).toBe(false);
  });

  it('reads major.minor from release and prerelease versions only', () => {
    expect(majorMinor('3.2.0')).toBe('3.2');
    expect(majorMinor('3.3.0-dev.1')).toBe('3.3');
    expect(majorMinor('10.20.30+build')).toBe('10.20');
    expect(majorMinor('^3.2.0')).toBeNull();
    expect(majorMinor('3.2')).toBeNull();
  });
});

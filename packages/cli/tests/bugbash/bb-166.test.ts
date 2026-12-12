// BB-166 (bug bash round 6, B.3): in a cargo workspace, cargo uses the
// Cargo.lock of the workspace's root. forma read the member's own leftover one
// and refused a healthy app with CLI-001.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { findProject } from '../../src/core/project.js';
import { readVersions, UPGRADE_GUIDE_LINE } from '../../src/core/versions.js';
import { install, makeStack, tempDir, write } from '../fixtures.js';

const OLD = { 'forma-server': '3.1.0', 'forma-ir': '3.1.0' };
const LINE = "Cargo.lock's crate versions were not compared: with a Cargo.toml in a folder above the app, cargo may use another Cargo.lock";

/** An app below a Cargo.toml, with `crates` in its own Cargo.lock. */
function member(crates: Record<string, string> | null = OLD, above = '[workspace]\nmembers = ["apps/*"]\n'): string {
  const base = tempDir();
  write(path.join(base, 'Cargo.toml'), above);
  return makeStack(path.join(base, 'apps', 'shop'), undefined, crates);
}
const read = (root: string) => readVersions(findProject(root), '3.2.1');

describe("BB-166: a workspace member's own Cargo.lock", () => {
  it('refuses nothing by itself, and one info line says why', () => {
    for (const root of [member(), member(OLD, 'not toml [[['), member({ 'forma-server': '3.2.0' })]) {
      expect(read(root)).toMatchObject({ match: true, mismatched: [], next: [], info: [LINE] });
    }
  });

  it('the npm side refuses, and no line is about the lock', () => {
    const root = member();
    install(path.join(root, 'admin'), { core: '3.1.0', build: '3.1.0', compiler: '3.1.0' });
    const report = read(root);
    expect(report.match).toBe(false);
    expect(report.mismatched.map((m) => m.name)).toEqual(['@getforma/core', '@getforma/build', '@getforma/compiler']);
    expect(report.next).toEqual([UPGRADE_GUIDE_LINE, 'npm i -D -E @getforma/cli@3.2.1']);
    expect(report.message).not.toContain('Cargo.lock');
  });

  it("guard: an app that is its own workspace, or has no Cargo.toml above it, is compared", () => {
    const own = member();
    write(path.join(own, 'Cargo.toml'), '[package]\nname = "app"\n\n[workspace]\n');
    for (const root of [own, makeStack(tempDir(), undefined, OLD)]) {
      const report = read(root);
      expect(report.match).toBe(false);
      expect(report.mismatched.map((m) => m.name)).toEqual(['forma-server', 'forma-ir']);
      expect(report.info).toBeUndefined();
    }
  });

  it('a workspace manifest above the app explains the unknown crate versions even before its lock exists', () => {
    expect(read(member(null)).info).toEqual([LINE]);
  });
});

// BB-147 (bug bash round 5, E.5): CLI-001's `cargo update -p <crate> --precise
// 3.2.0` lines fail in an app whose Cargo.toml pins the crates at `=3.1.0`, as
// create-app 3.1.0 wrote it. The first next line says which to set there.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { findProject } from '../../src/core/project.js';
import { readVersions, UPGRADE_GUIDE_LINE } from '../../src/core/versions.js';
import { makeStack, tempDir, write } from '../fixtures.js';

const CARGO = ['cargo update -p forma-server --precise 3.2.0', 'cargo update -p forma-ir --precise 3.2.0'];

/** The next lines of an app with npm at 3.2.0, its crates locked at 3.1.0, and this Cargo.toml. */
function next(cargoToml: string): string[] {
  const root = makeStack(tempDir(), undefined, { 'forma-server': '3.1.0', 'forma-ir': '3.1.0' });
  write(path.join(root, 'Cargo.toml'), `[package]\nname = "app"\nversion = "0.1.0"\n\n${cargoToml}`);
  return readVersions(findProject(root), '3.2.1').next;
}

describe("BB-147: Cargo.toml pins a Forma crate to a version that is not npm's", () => {
  it('the first next line names the crates to set, then the lines that worked before', () => {
    expect(next('[dependencies]\nforma-ir = "=3.1.0"\nforma-server = { version = "=3.1.0", features = [] }\n')).toEqual([
      'Set forma-server and forma-ir to 3.2.0 in Cargo.toml (in the app root)',
      UPGRADE_GUIDE_LINE,
      ...CARGO,
    ]);
  });

  it('only the crates that are pinned', () => {
    expect(next('[workspace.dependencies]\nforma-ir = "3.1.0, <3.2"\n\n[dependencies]\nforma-ir = { workspace = true }\nforma-server = "3.1.0"\n')[0]).toBe('Set forma-ir to 3.2.0 in Cargo.toml (in the app root)');
  });

  it('one under another key, by the name of its package', () => {
    expect(next('[dependencies]\nfir = { package = "forma-ir", version = "=3.1.0" }\n')[0]).toBe('Set forma-ir to 3.2.0 in Cargo.toml (in the app root)');
    expect(next('[dependencies]\nforma-ir = { package = "another", version = "=1.0.0" }\n')).toEqual([UPGRADE_GUIDE_LINE, ...CARGO]);
  });

  it("guard: a requirement that admits npm's version, as cargo reads it, gets no such line", () => {
    for (const req of ['^3.1.0', '3.1.0', '3', '*', '>=3.1, <4']) {
      expect(next(`[dependencies]\nforma-ir = "${req}"\nforma-server = { version = "${req}" }\n`), req).toEqual([UPGRADE_GUIDE_LINE, ...CARGO]);
    }
  });
});

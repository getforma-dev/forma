// BB-175 (bug bash round 6, E.1): in an app named forma-ir or forma-server the
// app's own package in Cargo.lock was taken for Forma's crate, so check and
// verify refused it with CLI-001; and forma new made such an app.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { refusedAppName } from '../../src/commands/new.js';
import { run } from '../../src/cli.js';
import { findProject } from '../../src/core/project.js';
import { readVersions } from '../../src/core/versions.js';
import { makeStack, tempDir, write } from '../fixtures.js';

const REGISTRY = 'source = "registry+https://github.com/rust-lang/crates.io-index"\n';
const pkg = (name: string, version: string, source = '') => `[[package]]\nname = "${name}"\nversion = "${version}"\n${source}\n`;

/** An app whose own package is `name`, with this Cargo.lock. */
function versions(name: string, lock: string) {
  const root = makeStack(tempDir());
  write(path.join(root, 'Cargo.toml'), `[package]\nname = "${name}"\nversion = "0.1.0"\n`);
  write(path.join(root, 'Cargo.lock'), `version = 4\n\n${lock}`);
  return readVersions(findProject(root), '3.2.1');
}

describe("BB-175: the app's own package is not a Forma crate", () => {
  it('an app named forma-ir or forma-server is not a mismatch, wherever its entry stands', () => {
    for (const name of ['forma-ir', 'forma-server']) {
      const [own, theirs] = [pkg(name, '0.1.0'), pkg(name, '3.2.0', REGISTRY)];
      for (const lock of [own + theirs, theirs + own]) {
        const report = versions(name, lock);
        expect(report, name).toMatchObject({ match: true, mismatched: [] });
        expect(report.versions[name === 'forma-ir' ? 'forma_ir' : 'forma_server']).toBe('3.2.0');
      }
    }
  });

  it("a path dependency on Forma's crate counts, and so does the registry's", () => {
    expect(versions('app', pkg('app', '0.1.0') + pkg('forma-ir', '3.1.0')).mismatched).toEqual([{ name: 'forma-ir', version: '3.1.0' }]);
    expect(versions('forma-ir', pkg('forma-ir', '0.1.0') + pkg('forma-ir', '3.1.0', REGISTRY)).mismatched).toEqual([{ name: 'forma-ir', version: '3.1.0' }]);
  });

  it('forma new refuses the name of a Forma crate, as it refuses "test"', async () => {
    for (const name of ['forma-server', 'forma-ir', 'forma-ir-derive']) {
      let out = '';
      const exit = await run(['new', name, '--template', 'minimal', '--json'], { cwd: tempDir(), env: { FORMA_CLI_NO_EXEC: '1' }, reexec: false, stdout: { write: (s: string) => (out += s) }, stderr: { write: () => true } });
      const body = JSON.parse(out) as { message: string };
      expect(exit, name).toBe(2);
      expect(body).toMatchObject({ code: null, kind: 'usage', next: ['forma new my-app --template minimal'] });
      expect(body.message).toContain("one of Forma's own crates");
    }
    for (const name of ['forma', 'forma-app', 'forma-ir-two']) expect(refusedAppName(name)).toBeNull();
  });
});

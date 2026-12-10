// BB-055 (bug bash stage 1 round 2, T2.13): the Cargo.lock reader took every
// name/version pair under any table header as a package. Cargo itself writes
// `[[patch.unused]]` for a [patch] entry no crate uses, so a lock with
// forma-server 3.2.0 in the build and an unused 3.1.0 patch gave a false
// CLI-001 ("Installed forma-server 3.1.0 does not match this CLI", exit 3)
// that neither next line could clear. Only `[[package]]` tables are packages.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { infoCommand, type InfoData } from '../../src/commands/info.js';
import { parseCargoLock, ownVersion } from '../../src/core/versions.js';
import { cargoLock, makeStack, tempDir, write } from '../fixtures.js';

const CLI = ownVersion();
const LOCK = cargoLock({ 'forma-server': '3.2.0', 'forma-ir': '3.2.0' });
const PATCH_UNUSED = '\n[[patch.unused]]\nname = "forma-server"\nversion = "3.1.0"\nsource = "git+https://example.invalid/forma#0000000"\n';
const METADATA = '\n[metadata]\nname = "forma-ir"\nversion = "3.1.0"\n';

describe('BB-055: only [[package]] tables of Cargo.lock are packages', () => {
  it('a [[patch.unused]] table is not a package', () => {
    expect(parseCargoLock(LOCK + PATCH_UNUSED).get('forma-server')).toEqual(['3.2.0']);
  });

  it('a [metadata] table with name and version keys is not a package', () => {
    expect(parseCargoLock(LOCK + METADATA).get('forma-ir')).toEqual(['3.2.0']);
  });

  it('class: other table headers before, between and after the packages, in any spacing, are not packages', () => {
    const text = [
      '[metadata]', 'name = "forma-server"', 'version = "1.0.0"', '',
      '[[package]]', 'name = "forma-server"', 'version = "3.2.0"', '',
      '[[ patch.unused ]]', 'name = "forma-server"', 'version = "3.1.0"', '',
      '[package]', 'name = "forma-ir"', 'version = "0.0.1"', '',
      '[[package.extra]]', 'name = "forma-ir"', 'version = "0.0.2"', '',
      '[[ package ]]  # a comment', 'name = "forma-ir"', 'version = "3.2.0"', '',
      '[patch.unused]', 'name = "forma-ir"', 'version = "3.1.0"', '',
    ].join('\r\n');
    const crates = parseCargoLock(text);
    expect(crates.get('forma-server')).toEqual(['3.2.0']);
    expect(crates.get('forma-ir')).toEqual(['3.2.0']);
  });

  it('two real [[package]] versions of one crate are still both read', () => {
    const text = `${cargoLock({ 'forma-server': '3.2.0' })}\n[[package]]\nname = "forma-server"\nversion = "3.1.0"\n`;
    expect(parseCargoLock(text).get('forma-server')).toEqual(['3.2.0', '3.1.0']);
  });

  for (const [name, extra] of [['[[patch.unused]]', PATCH_UNUSED], ['[metadata]', METADATA]] as const) {
    it(`door: with a ${name} table at 3.1.0, info says match: yes and check does not refuse`, async () => {
      const root = makeStack(tempDir());
      write(path.join(root, 'Cargo.lock'), LOCK + extra);
      const info = infoCommand.run({}, { cwd: root, cliVersion: CLI }) as { exit: number; data: InfoData };
      expect(info.exit).toBe(0);
      expect(info.data).toMatchObject({ match: true, versions: { forma_server: '3.2.0', forma_ir: '3.2.0' } });
      expect(infoCommand.text(info.data)).toContain('match: yes');
      const check = await checkCommand.run({ noTypes: true }, { cwd: root, cliVersion: CLI });
      expect(check.exit).toBe(0);
    });
  }
});

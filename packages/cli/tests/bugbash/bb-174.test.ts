// BB-174 (bug bash round 6, D.6): what BB-147's fix left. A crate required as
// "3.1.*" was read as "^3.1.*", which admits 3.2; cargo holds it at 3.1, so
// CLI-001's cargo update lines failed with no line that says what to set.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { findProject } from '../../src/core/project.js';
import { readVersions, UPGRADE_GUIDE_LINE } from '../../src/core/versions.js';
import { makeStack, tempDir, write } from '../fixtures.js';

function next(req: string): string[] {
  const root = makeStack(tempDir(), undefined, { 'forma-server': '3.1.0', 'forma-ir': '3.1.0' });
  write(path.join(root, 'Cargo.toml'), `[package]\nname = "app"\n\n[dependencies]\nforma-ir = "${req}"\n`);
  return readVersions(findProject(root), '3.2.1').next;
}

describe('BB-174: a crate requirement with a wildcard is read as cargo reads it', () => {
  it('one that leaves out 3.2 is named, like the other pins', () => {
    for (const req of ['3.1.*', '3.1.x', '3.1.X', '3.1.*, >=3.0']) {
      expect(next(req)[0], req).toBe('Set forma-ir to 3.2.0 in Cargo.toml (in the app root)');
    }
  });

  it('guard: one that admits 3.2 is not', () => {
    for (const req of ['3.*', '3.x', '*', '3.*.*', '3.1', '3.1.0-next.1']) expect(next(req)[0], req).toBe(UPGRADE_GUIDE_LINE);
  });
});

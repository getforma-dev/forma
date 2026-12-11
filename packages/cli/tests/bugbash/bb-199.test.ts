// BB-199 (bug bash round 8, B.2): a cargo workspace member with no Cargo.lock
// of its own (the workspace's lock is in the folder above) got match: yes and
// no line that its crate versions were not compared; BB-166's line came only
// with a lock of the app's own.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { findProject } from '../../src/core/project.js';
import { readVersions } from '../../src/core/versions.js';
import { makeStack, tempDir, write } from '../fixtures.js';

describe('BB-199: a workspace member without a Cargo.lock of its own', () => {
  it("info says the crate versions were not compared", () => {
    const base = tempDir();
    write(path.join(base, 'Cargo.toml'), '[workspace]\nresolver = "3"\nmembers = ["apps/site"]\n');
    write(path.join(base, 'Cargo.lock'), 'version = 4\n');
    const root = makeStack(path.join(base, 'apps', 'site'), undefined, null);
    const report = readVersions(findProject(root), '3.2.1');
    expect(report.info?.join('\n')).toContain('not compared');
  });
});

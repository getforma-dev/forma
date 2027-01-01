// Slow suite: the @getforma/cli tarball as it is published (packCli, after
// `npm run build`) ships the docs bundle and stays within its budget.
//
// Recorded for step 3.1 (FORMA-376), on 2026-12-10 with npm 11 and Node 24:
//   before the docs bundle  52,307 bytes packed, 204,975 unpacked, 123 entries
//   with the docs bundle   265,372 bytes packed, 862,900 unpacked, 151 entries
// The budget leaves room for the recipes (step 3.4) and later bundles.

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PACKAGE_DIR } from '../../scripts/bundle-knowledge.mjs';
import { packCli } from '../../scripts/e2e-npm.mjs';
import { readTarball } from '../../scripts/qualify-bridge.mjs';
import { tempDir } from '../fixtures.js';

/**
 * The most bytes the packed tarball may take.
 *
 * Raised from 400,000 to 600,000 in the wave 5-7 integration (D58.1): verify
 * (#242) plus the MCP door with its bundled SDK (D38) packed 400,750 bytes,
 * and wave 7's recipes and skill add more. FORMA-398 revisits this (for
 * example by minifying the bundled SDK chunk) before 3.3.0.
 *
 * Measured on the package as published since 3.2.5 (FORMA-398). A plain
 * `npm pack` also holds the lock's development entries, about 24,000 bytes,
 * which are not published from 3.2.4 on (FORMA-550).
 */
const PACKED_BUDGET = 600_000;

describe('the packed tarball', () => {
  it(`ships every docs bundle file and stays within ${PACKED_BUDGET} bytes`, () => {
    const tarball = readFileSync(packCli(tempDir()));
    const shipped = readTarball(tarball);
    const docs = readdirSync(path.join(PACKAGE_DIR, 'knowledge', '3.2.0', 'docs'));
    expect(docs.length).toBe(28);
    for (const name of docs) expect(shipped.has(`package/knowledge/3.2.0/docs/${name}`), name).toBe(true);
    expect(shipped.has('package/dist/cli.js')).toBe(true);
    // Left to GitHub, where the README links it: it grows with each release (FORMA-398).
    expect(shipped.has('package/CHANGELOG.md')).toBe(false);
    console.log(`as published: ${tarball.length} bytes packed, ${shipped.size} files`);
    expect(tarball.length).toBeLessThanOrEqual(PACKED_BUDGET);
  });
});

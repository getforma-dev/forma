// Slow suite: the @getforma/cli tarball as the release packs it (packCli in
// scripts/e2e-npm.mjs, after `npm run build`) ships the docs bundle and stays
// within its budget.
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
 * It holds for what people download. A plain `npm pack` in this folder writes
 * about 25,000 bytes more: the development tools in npm-shrinkwrap.json, which
 * packCli leaves out (FORMA-550).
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
    const unpacked = [...shipped.values()].reduce((sum, body) => sum + body.length, 0);
    console.log(`packCli: ${tarball.length} bytes packed, ${unpacked} unpacked, ${shipped.size} entries`);
    expect(tarball.length).toBeLessThanOrEqual(PACKED_BUDGET);
  });
});

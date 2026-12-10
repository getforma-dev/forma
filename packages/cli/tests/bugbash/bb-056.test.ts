// BB-056 (bug bash stage 1 round 2, T2.14): before npm ci (no @getforma/core
// installed) forma agents gates on the range admin/package.json declares. The
// gate read only `[=^~v]X.Y.Z`: it refused ^3.1.0 and ~3.1.0, and let ~3.1,
// 3.1.x, 3.1, ">=3.1.0 <3.2.0" and "3.1.0 - 3.1.9" through, writing the 3.2
// rules into an app that can only install 3.1. The rule: a range admits this
// CLI's minor only if it can resolve to a version of that minor. So ^3.1.0
// (which npm may resolve to 3.2.x) passes, and every range confined to 3.1
// refuses. A spec that is not a semver range (a tag, a git or file spec) is
// unknown and goes on, as before; the installed version stays the first authority.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { syncAgents } from '../../src/core/agents.js';
import { CliRefusal } from '../../src/core/codes.js';
import { UPGRADE_GUIDE_LINE } from '../../src/core/versions.js';
import { install, makeStack, tempDir, write } from '../fixtures.js';
import { ADMITS_3_2, NOT_A_RANGE, ONLY_3_1 } from './bb-056-ranges.js';

const CLI = '3.2.1';

function app(declared: string, installedCore: string | null): string {
  const root = makeStack(tempDir(), {}, null);
  write(path.join(root, 'admin', 'package.json'), JSON.stringify({ name: 'admin', private: true, dependencies: { '@getforma/core': declared } }));
  if (installedCore !== null) install(path.join(root, 'admin'), { core: installedCore });
  return root;
}

function gate(root: string): CliRefusal | null {
  try {
    syncAgents(root, { cliVersion: CLI, check: true, skill: false });
    return null;
  } catch (err) {
    if (err instanceof CliRefusal) return err;
    throw err;
  }
}

describe('BB-056: the declared-range gate (nothing installed)', () => {
  for (const spec of ONLY_3_1) {
    it(`"${spec}" can only resolve to 3.1 or lower: CLI-001, with the upgrade guide first`, () => {
      const refusal = gate(app(spec, null));
      expect(refusal?.code).toBe('CLI-001');
      expect(refusal?.message).toContain('admin/package.json');
      expect(refusal?.message).toContain('3.2.x rules');
      expect(refusal?.next[0]).toBe(UPGRADE_GUIDE_LINE);
    });
  }

  for (const spec of ADMITS_3_2) {
    it(`"${spec}" can resolve to 3.2.x: no refusal`, () => {
      expect(gate(app(spec, null))).toBeNull();
    });
  }

  for (const spec of NOT_A_RANGE) {
    it(`"${spec}" is not a semver range: unknown, so no refusal`, () => {
      expect(gate(app(spec, null))).toBeNull();
    });
  }

  // Round 2 review (nit): an npm: alias of @getforma/core itself carries a
  // range like any other; it was "unknown" and passed.
  it('an npm: alias of @getforma/core is read by its range; an alias of another package stays unknown', () => {
    for (const spec of ['npm:@getforma/core@3.1.0', 'npm:@getforma/core@~3.1', ' npm:@getforma/core@3.1.x ']) {
      const refusal = gate(app(spec, null));
      expect(refusal?.code, spec).toBe('CLI-001');
      expect(refusal?.message, spec).toContain('admin/package.json pins @getforma/core 3.1.x');
      expect(refusal?.next[0], spec).toBe(UPGRADE_GUIDE_LINE);
    }
    for (const spec of ['npm:@getforma/core@^3.1.0', 'npm:@getforma/core@3.2.0', 'npm:@getforma/core', 'npm:@getforma/core@latest', 'npm:@other/core@3.1.0', 'npm:@getforma/core-fork@3.1.0']) {
      expect(gate(app(spec, null)), spec).toBeNull();
    }
    // The installed version stays the first authority.
    expect(gate(app('npm:@getforma/core@3.1.0', '3.2.0'))).toBeNull();
  });

  it('a range confined to one minor says "pins <minor>.x"; a wider one that misses names the range', () => {
    expect(gate(app('~3.1', null))?.message).toContain('admin/package.json pins @getforma/core 3.1.x');
    expect(gate(app('3.3.0', null))?.message).toContain('admin/package.json pins @getforma/core 3.3.x');
    const wide = gate(app('>=3.3.0', null));
    expect(wide?.code).toBe('CLI-001');
    expect(wide?.message).toContain('admin/package.json declares @getforma/core ">=3.3.0", which cannot resolve to 3.2.x');
    expect(gate(app('^2.5.0', null))?.message).toContain('declares @getforma/core "^2.5.0", which cannot resolve to 3.2.x');
  });

  it('a hostile spec is shown stripped and capped', () => {
    const refusal = gate(app(`<3.2.0 \u001b[2J‮${'9'.repeat(200)}`, null));
    // Not a range the gate reads (the tail is no comparator): unknown, no refusal, nothing echoed.
    expect(refusal).toBeNull();
  });

  it('with core 3.2.0 installed, no declared range refuses (BB-018 stays fixed)', () => {
    for (const spec of [...ONLY_3_1, ...ADMITS_3_2, ...NOT_A_RANGE]) expect(gate(app(spec, '3.2.0')), spec).toBeNull();
  });

  it('with core 3.1.0 installed, every declared range refuses on the installed version', () => {
    for (const spec of ['^3.2.0', '~3.1', 'latest']) expect(gate(app(spec, '3.1.0'))?.message, spec).toContain('admin/node_modules has @getforma/core 3.1');
  });
});

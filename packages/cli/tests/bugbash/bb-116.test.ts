// BB-116 (bug bash round 4, C.9): npm's packages at one Forma minor and
// Cargo.lock's crates at another. CLI-001 named the minor of the first
// mismatch and told the user to install that CLI, which then refused the app
// and named the first one again. No CLI version can match such an app: the
// refusal says which side is at which version, and its next lines bring
// Cargo.lock to npm's version, or npm to the CLI's minor when npm is behind.

import { describe, expect, it } from 'vitest';
import { findProject } from '../../src/core/project.js';
import { readVersions, UPGRADE_GUIDE_LINE } from '../../src/core/versions.js';
import { makeStack, tempDir, type Installed } from '../fixtures.js';

const NPM_32: Installed = { core: '3.2.0', build: '3.2.0', compiler: '3.2.0' };
const CRATES_33 = { 'forma-ir': '3.3.0', 'forma-ir-derive': '3.3.0', 'forma-server': '3.3.0' };

const report = (npm: Installed, crates: Record<string, string>, cli = '3.2.1') => readVersions(findProject(makeStack(tempDir(), npm, crates)), cli);

describe('BB-116: npm and Cargo.lock at different Forma minors', () => {
  it('crates ahead of npm: both sides named, and one cargo line per crate, forma-server first', () => {
    const r = report(NPM_32, CRATES_33);
    expect(r.match).toBe(false);
    expect(r.message).toBe(
      'Forma versions differ: npm has 3.2.0 (@getforma/core, @getforma/build, @getforma/compiler) and Cargo.lock has 3.3.0 (forma-server, forma-ir, forma-ir-derive); this CLI (3.2.1) is for Forma 3.2.x; run the next lines in admin/',
    );
    // forma-server pins forma-ir exactly, so cargo refuses to move forma-ir before it.
    expect(r.next).toEqual([
      'cargo update -p forma-server --precise 3.2.0',
      'cargo update -p forma-ir --precise 3.2.0',
      'cargo update -p forma-ir-derive --precise 3.2.0',
    ]);
  });

  it('the CLI on the crates\' minor, npm behind: the npm line, and never a CLI version', () => {
    const r = report(NPM_32, CRATES_33, '3.3.0');
    expect(r.next).toEqual(['npm i @getforma/core@3.3 @getforma/build@3.3 @getforma/compiler@3.3']);
    expect(r.message).toContain('npm has 3.2.0');
  });

  it('crates behind npm, below the oldest Forma served: the upgrade guide, then the cargo lines', () => {
    const r = report(NPM_32, { 'forma-ir': '3.1.0', 'forma-server': '3.1.0' });
    expect(r.next).toEqual([UPGRADE_GUIDE_LINE, 'cargo update -p forma-server --precise 3.2.0', 'cargo update -p forma-ir --precise 3.2.0']);
  });

  it('npm\'s own packages apart, one below the oldest Forma served: the guide, the npm line for it, and the CLI that serves the result', () => {
    const r = report({ ...NPM_32, router: '3.1.0' }, { 'forma-ir': '3.2.0' });
    expect(r.next).toEqual([UPGRADE_GUIDE_LINE, 'npm i @getforma/router@3.2', 'npm i -D -E @getforma/cli@3.2.1']);
    expect(r.message).toContain('npm has 3.2.0 (@getforma/core, @getforma/build, @getforma/compiler) and 3.1.0 (@getforma/router)');
  });

  it('a version that is not one the CLI may use stays out of every next line', () => {
    const r = report({ ...NPM_32, core: '3.2.0 && id' }, CRATES_33);
    expect(r.match).toBe(false);
    expect(r.next.join('\n')).not.toContain('id');
  });

  it('control: both sides at one other minor, the CLI that serves it', () => {
    const r = report(NPM_32, { 'forma-ir': '3.2.0', 'forma-server': '3.2.0' }, '3.3.0');
    expect(r.next).toEqual(['npm i -D -E @getforma/cli@3.2.1']);
    expect(r.message).toContain('does not match this CLI');
  });
});

// BB-211 (bug bash round 11, D.1): a TypeScript-only app whose own Forma
// packages are at two minors (core 3.1.0, build 3.2.0) was told to install the
// CLI that was answering, which changed nothing. With no crates it gets the
// disagreement answer too: each side named, and the npm line that brings the
// off packages to the CLI's minor.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { findProject } from '../../src/core/project.js';
import { readVersions } from '../../src/core/versions.js';
import { makeStack, makeTsOnly, tempDir, write } from '../fixtures.js';

const read = (root: string) => readVersions(findProject(root), '3.2.1');

describe('BB-211: npm packages at two minors, no crates', () => {
  it.each([
    [{ core: '3.1.0', build: '3.2.0' }, '@getforma/core@3.2'],
    [{ core: '3.2.0', build: '3.1.0' }, '@getforma/build@3.2'],
  ])('%o: both sides named, the npm line, and never the answering CLI', (installed, wanted) => {
    const root = makeTsOnly(tempDir(), installed);
    write(path.join(root, 'package.json'), JSON.stringify({ dependencies: { '@getforma/core': installed.core, '@getforma/build': installed.build } }));
    const r = read(root);
    expect(r.match).toBe(false);
    expect(r.message).toContain('3.1.0 (@getforma/');
    expect(r.message).toContain('3.2.0 (@getforma/');
    expect(r.next).toContain(`npm i ${wanted}`);
    expect(r.next.join('\n')).not.toContain('@getforma/cli@3.2.1');
  });

  it('a stack app with no Cargo.lock gets the same npm line', () => {
    const root = makeStack(tempDir(), { core: '3.1.0', build: '3.2.0', compiler: '3.2.0' }, null);
    write(path.join(root, 'admin', 'package.json'), JSON.stringify({ dependencies: { '@getforma/core': '3.1.0' } }));
    const r = read(root);
    expect(r.next).toContain('npm i @getforma/core@3.2');
  });
});

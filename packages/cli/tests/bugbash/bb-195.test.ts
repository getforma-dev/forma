// BB-195 (bug bash round 7, B.4): in an npm workspace where admin/ depends on
// a sibling package of the workspace, the hoisted-workspace refusal (BB-114)
// gave `npm install --no-workspaces`, which fails with E404 there (or fetches
// a stranger's package of that name from the registry). Such an app gets no
// npm line that would fetch from the registry, and is told why.

import { symlinkSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CliRefusal } from '../../src/core/codes.js';
import { findProject } from '../../src/core/project.js';
import { readVersions } from '../../src/core/versions.js';
import { install, makeStack, tempDir, write } from '../fixtures.js';

function refusal(root: string): CliRefusal {
  try {
    readVersions(findProject(root), '3.2.1');
  } catch (err) {
    if (err instanceof CliRefusal) return err;
    throw err;
  }
  throw new Error('expected a CliRefusal');
}

/** A workspace at `<temp>` whose member web/ is a Stack app, Forma hoisted to the workspace's node_modules. */
function workspace(deps: Record<string, string>): { base: string; root: string } {
  const base = tempDir();
  const root = makeStack(path.join(base, 'web'), {});
  write(path.join(root, 'admin', 'package.json'), JSON.stringify({ name: 'web-admin', dependencies: { '@getforma/core': '=3.2.0', ...deps } }));
  install(base, { core: '3.2.0', build: '3.2.0', compiler: '3.2.0' });
  write(path.join(base, 'packages', 'ui', 'package.json'), JSON.stringify({ name: 'shared-ui', version: '1.0.0' }));
  return { base, root };
}

describe.skipIf(process.platform === 'win32')('BB-195: a workspace member that admin/ depends on', () => {
  it('a dependency linked from the workspace into it: no npm line, and its name', () => {
    const { base, root } = workspace({ 'shared-ui': '*' });
    symlinkSync(path.join('..', 'packages', 'ui'), path.join(base, 'node_modules', 'shared-ui'), 'dir');
    const err = refusal(root);
    expect([err.code, err.exit]).toEqual(['CLI-003', 3]);
    expect(err.next.filter((line) => line.startsWith('npm'))).toEqual([]);
    expect(err.message).toContain('shared-ui');
  });

  it('guard: a dependency installed from the registry keeps --no-workspaces', () => {
    const { base, root } = workspace({ 'left-pad': '*' });
    write(path.join(base, 'node_modules', 'left-pad', 'package.json'), JSON.stringify({ name: 'left-pad', version: '1.3.0' }));
    expect(refusal(root).next).toEqual(['npm install --no-workspaces']);
  });
});

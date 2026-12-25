// BB-268 (3.2.6 bug hunt, C.3): in a fresh clone that pins an older CLI,
// npx @getforma/cli agents wrote its own rules and then said npm ci, which
// installs the older CLI. That one calls the rules stale, and lacks commands
// that they name. The install after a written block now brings the CLI that the
// block is stamped with, as --check prints it.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { agentsCommand, type AgentsData } from '../../src/commands/agents.js';
import { makeStack, tempDir, write } from '../fixtures.js';
import { CLI } from './r3-verify-app.js';

const INSTALL = `npm --prefix admin i -D -E @getforma/cli@${CLI}`;

/** The next lines of forma agents in an app that declares the CLI as `spec` and has not installed it, with a lockfile that gives it as `locked`. */
function next(spec: string, locked: string | null, args: { check?: boolean; client?: 'claude' } = {}, name = 'package-lock.json'): string[] {
  const root = makeStack(tempDir());
  const pkg = { name: 'admin', dependencies: { '@getforma/core': '=3.2.0' }, devDependencies: { '@getforma/cli': spec } };
  write(path.join(root, 'admin', 'package.json'), JSON.stringify(pkg));
  const packages = { '': pkg, 'node_modules/@getforma/core': { version: '3.2.0' }, 'node_modules/@getforma/cli': { version: locked } };
  if (locked !== null) write(path.join(root, 'admin', name), JSON.stringify({ lockfileVersion: 3, packages }));
  return (agentsCommand.run(args, { cwd: root, cliVersion: CLI }) as { data: AgentsData }).data.next;
}

describe('BB-268: the install line after forma agents wrote its block', () => {
  it.each<[string, string, string | null]>([
    ['the lockfile gives an older CLI', '3.2.1', '3.2.1'],
    ['the lockfile gives an older CLI, in a range that takes this one', '^3.2.1', '3.2.1'],
    ['no lockfile, and the declared range does not take this one', '3.2.1', null],
  ])('%s: this CLI', (_name, spec, locked) => {
    expect(next(spec, locked)).toEqual([INSTALL]);
    expect(next(spec, locked, { client: 'claude' })).toEqual([INSTALL]);
    expect(next(spec, locked, { client: 'claude', check: true }).at(-1)).toBe(INSTALL);
  });

  it('an npm-shrinkwrap.json gives an older CLI: this CLI', () => {
    expect(next('^3.2.1', '3.2.1', {}, 'npm-shrinkwrap.json')).toEqual([INSTALL]);
  });

  it.each<[string, string, string | null, string]>([
    ['the lockfile gives this CLI', CLI, CLI, 'npm --prefix admin ci'],
    ['no lockfile, and the declared range takes this CLI', '^3.2.1', null, 'npm --prefix admin install'],
    ['a pin that moved to this CLI, and a lockfile that lags it', CLI, '3.2.1', 'npm --prefix admin install'],
    ['a request that is no range', 'file:../cli.tgz', null, 'npm --prefix admin install'],
  ])("%s: the app's own install", (_name, spec, locked, line) => {
    expect(next(spec, locked)).toEqual([line]);
  });
});

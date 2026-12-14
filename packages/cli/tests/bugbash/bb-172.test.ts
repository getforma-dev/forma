// BB-172 (bug bash round 6, D.4): forma agents without --client wrote rules
// whose every command needs the CLI into an app that does not declare it, and
// said nothing of it.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { agentsCommand, type AgentsData } from '../../src/commands/agents.js';
import { makeStack, tempDir, write } from '../fixtures.js';
import { CLI } from './r3-verify-app.js';

const INSTALL = `i -D -E @getforma/cli@${CLI}`;

/** An app whose admin/package.json declares the CLI or not, with or without it installed. */
function app(declared: boolean, installed: boolean): string {
  const root = makeStack(tempDir());
  if (declared) {
    write(path.join(root, 'admin', 'package.json'), JSON.stringify({ name: 'admin', dependencies: { '@getforma/core': '=3.2.0' }, devDependencies: { '@getforma/cli': CLI } }));
  }
  if (installed) write(path.join(root, 'admin', 'node_modules', '@getforma', 'cli', 'bin', 'forma.js'), '');
  return root;
}

const next = (cwd: string, args: { client?: 'claude'; check?: boolean } = {}) => (agentsCommand.run(args, { cwd, cliVersion: CLI }) as { data: AgentsData }).data.next;

describe('BB-172: forma agents in an app without the CLI', () => {
  it('not declared: the install line, whether the block was written or kept, with a client or without', () => {
    for (const installed of [false, true]) {
      const root = app(false, installed);
      expect(next(root)).toEqual([`npm --prefix admin ${INSTALL}`]);
      expect(next(root)).toEqual([`npm --prefix admin ${INSTALL}`]);
      expect(next(path.join(root, 'admin'))).toEqual([`npm ${INSTALL}`]);
      expect(next(root, { client: 'claude' })).toEqual([`npm --prefix admin ${INSTALL}`]);
    }
  });

  it('declared and not installed: npm install without a lockfile', () => {
    const root = app(true, false);
    for (const args of [{}, { client: 'claude' as const }]) {
      expect(next(root, args)).toEqual(['npm --prefix admin install']);
      expect(next(path.join(root, 'admin'), args)).toEqual(['npm install']);
    }
  });

  it('not known, since admin/package.json does not parse: no line that says it is not declared', () => {
    for (const [installed, line] of [[true, []], [false, ['npm --prefix admin install']]] as const) {
      const root = app(true, installed);
      write(path.join(root, 'admin', 'package.json'), '{ "devDependencies": { },, }');
      for (const args of [{}, { client: 'claude' as const }, { check: true, client: 'claude' as const }]) expect(next(root, args)).toEqual(line);
    }
  });

  it('guard: declared and installed: nothing', () => {
    const root = app(true, true);
    expect(next(root)).toEqual([]);
    expect(next(root, { client: 'claude' })).toEqual([]);
  });

  it("guard: --check's next list stays as it was", () => {
    const root = app(false, false);
    expect(next(root, { check: true })).toEqual(['cd admin && npx --offline --no-install @getforma/cli agents']);
    next(root);
    expect(next(root, { check: true })).toEqual([]);
    // The MCP door is on (D56): the client's .mcp.json is not there yet.
    expect(next(root, { check: true, client: 'claude' })).toEqual(['cd admin && npx --offline --no-install @getforma/cli agents --client claude', `npm --prefix admin ${INSTALL}`]);
    next(root, { client: 'claude' });
    expect(next(root, { check: true, client: 'claude' })).toEqual([`npm --prefix admin ${INSTALL}`]);
  });
});

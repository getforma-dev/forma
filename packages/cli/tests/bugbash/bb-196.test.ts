// BB-196 (bug bash round 7, B.5): in an npm workspace that hoists packages,
// forma agents looked for the CLI in admin/node_modules only and gave
// `npm ci` on every run, which changes nothing there. A CLI installed in a
// node_modules above admin/ counts as installed, as the version gate reads
// it; the line is the workspace refusal's own, or none.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { agentsCommand, type AgentsData } from '../../src/commands/agents.js';
import { install, makeStack, tempDir, write } from '../fixtures.js';
import { CLI } from './r3-verify-app.js';

describe('BB-196: forma agents in a hoisted workspace', () => {
  it('the CLI hoisted above admin/: never npm ci', () => {
    const base = tempDir();
    const root = makeStack(path.join(base, 'web'), {});
    write(path.join(root, 'admin', 'package.json'), JSON.stringify({ name: 'web-admin', dependencies: { '@getforma/core': '=3.2.0' }, devDependencies: { '@getforma/cli': CLI } }));
    install(base, { core: '3.2.0', build: '3.2.0', compiler: '3.2.0' });
    write(path.join(base, 'node_modules', '@getforma', 'cli', 'bin', 'forma.js'), '');
    for (let n = 0; n < 2; n++) {
      const r = agentsCommand.run({}, { cwd: path.join(root, 'admin'), cliVersion: CLI }) as { data: AgentsData };
      expect(r.data.next, `run ${n}`).not.toContain('npm ci');
      expect(r.data.next, `run ${n}`).toEqual(['npm install --no-workspaces']);
    }
  });
});

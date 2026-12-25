// BB-284 (3.2.6 bug hunt, round 1, D.5): pnpm 11 and 12 believe their record of
// the last install. With a package gone from node_modules, the pnpm install that
// forma printed said "Already up to date" and the refusal came back. Where that
// record is there and a package is missing all the same, the line has --force,
// as the launcher's has.

import { renameSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { agentsCommand, type AgentsData } from '../../src/commands/agents.js';
import { makeCheckApp } from '../check-fixtures.js';
import { makeStack, tempDir, write } from '../fixtures.js';
import { call, connect } from '../mcp-client.js';
import { forma } from '../scaffold-app.js';
import { CLI } from './r3-verify-app.js';

afterEach(() => vi.unstubAllEnvs());

function pnpm(root: string, record: boolean): string {
  write(path.join(root, 'admin', 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\n");
  if (record) write(path.join(root, 'admin', 'node_modules', '.modules.yaml'), '');
  return root;
}
const check = async (cwd: string) => JSON.parse((await forma(cwd, ['check', '--json', '--no-types'])).out);

describe('BB-284: a package that is missing after an install of pnpm that ended', () => {
  it.each(['esbuild', '@getforma/build'])('%s: pnpm install --force, in the shell and in forma mcp', async (name) => {
    const root = pnpm(makeCheckApp(tempDir()), true);
    renameSync(path.join(root, 'admin', 'node_modules', name), path.join(root, 'admin', 'away'));
    write(path.join(root, 'admin', 'package.json'), JSON.stringify({ dependencies: { '@getforma/core': '=3.2.0' }, devDependencies: { '@getforma/build': '=3.2.0' } }));
    const want = { code: 'CLI-003', next: ['cd admin && pnpm install --force'], message: expect.stringContaining('run pnpm install --force in admin/') };
    expect(await check(root)).toMatchObject(want);
    expect((await call(await connect(root), 'check', { noTypes: true })).structuredContent).toMatchObject(want);
    vi.stubEnv('NODE_ENV', 'production');
    expect(await check(root)).toMatchObject({ next: ['cd admin && pnpm install --force --prod=false'] });
  });

  it('the CLI, for forma agents', () => {
    const root = pnpm(makeStack(tempDir()), true);
    write(path.join(root, 'admin', 'package.json'), JSON.stringify({ dependencies: { '@getforma/core': '=3.2.0' }, devDependencies: { '@getforma/cli': CLI } }));
    expect((agentsCommand.run({}, { cwd: root, cliVersion: CLI }) as { data: AgentsData }).data.next).toEqual(['cd admin && pnpm install --force']);
  });

  it('without the record, and for an install that is only older than package.json: pnpm install', async () => {
    const fresh = pnpm(makeStack(tempDir(), {}), false);
    write(path.join(fresh, 'admin', 'package.json'), JSON.stringify({ dependencies: { '@getforma/core': '=3.2.0', '@getforma/build': '=3.2.0' } }));
    expect(await check(fresh)).toMatchObject({ next: ['cd admin && pnpm install'] });
    const old = pnpm(makeStack(tempDir(), { core: '3.1.0', build: '3.2.0' }), true);
    expect(await check(old)).toMatchObject({ code: 'CLI-001', next: ['cd admin && pnpm install'] });
  });
});

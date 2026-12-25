// BB-282 (3.2.6 bug hunt, round 1, D.1): an app that yarn installed with
// Plug'n'Play, its default, has no node_modules. forma said that Forma was not
// installed and gave yarn install, which changes nothing there, every time. It
// now says what it reads and how the app was installed, and gives the one step
// that leads out: yarn's other linker.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { agentsCommand, type AgentsData } from '../../src/commands/agents.js';
import { makeStack, tempDir, write } from '../fixtures.js';
import { call, connect } from '../mcp-client.js';
import { forma } from '../scaffold-app.js';
import { CLI } from './r3-verify-app.js';

const LOCK = '__metadata:\n  version: 8\n';
const STEP = 'Set nodeLinker: node-modules in admin/.yarnrc.yml, then run yarn install in admin/';
const ABOVE = "Set nodeLinker: node-modules in the .yarnrc.yml beside the workspace's yarn.lock, then run yarn install there";

/** A stack app that declares Forma's packages, and `files` of its folder and the one above. */
function app(files: string[], cli = true): string {
  const base = tempDir();
  const root = makeStack(path.join(base, 'app'), {});
  write(path.join(root, 'admin', 'package.json'), JSON.stringify({ dependencies: { '@getforma/core': '=3.2.0' }, devDependencies: { '@getforma/build': '=3.2.0', ...(cli ? { '@getforma/cli': CLI } : {}) } }));
  for (const file of files) write(path.join(base, file), file.endsWith('yarn.lock') ? LOCK : '');
  return root;
}
const info = async (cwd: string) => JSON.parse((await forma(cwd, ['info', '--json'])).out);
const agents = (cwd: string) => (agentsCommand.run({}, { cwd, cliVersion: CLI }) as { data: AgentsData }).data.next;
const OWN = ['app/admin/.pnp.cjs', 'app/admin/yarn.lock'];

describe("BB-282: an app that yarn installed with Plug'n'Play", () => {
  it('is not called not installed, in the shell and in forma mcp', async () => {
    const root = app(OWN);
    const mcp = (await call(await connect(root), 'check')).structuredContent as Record<string, unknown>;
    for (const refused of [await info(root), await info(path.join(root, 'admin')), mcp]) {
      expect(refused).toMatchObject({ code: 'CLI-003', next: [STEP], message: expect.stringMatching(/admin\/node_modules only.*Plug'n'Play/) });
      expect(refused.message).not.toContain('not installed');
    }
  });

  it('as a member of a workspace, whose files stand above', async () => {
    expect(await info(app(['.pnp.cjs', 'yarn.lock']))).toMatchObject({ next: [ABOVE], message: expect.stringContaining("Plug'n'Play") });
  });

  it('forma agents and a started forma mcp: the same step, after the line that adds the CLI where it is not declared', async () => {
    const started = async (root: string) => JSON.parse((await forma(root, ['mcp', '--json'])).out).next.slice(0, -1);
    const root = app(OWN);
    expect(agents(root)).toEqual([STEP]);
    expect(await started(root)).toEqual([STEP]);
    const bare = app(OWN, false);
    const add = `cd admin && yarn add -D -E @getforma/cli@${CLI}`;
    expect(agents(bare)).toEqual([add, STEP]);
    expect(await started(bare)).toEqual([add, STEP]);
  });

  it.each<[string, string[], string]>([
    ['yarn installed in node_modules since', [...OWN, 'app/admin/node_modules/.yarn-state.yml'], 'cd admin && yarn install'],
    ["npm's lockfile is there, and .pnp.cjs a stray", ['app/admin/.pnp.cjs', 'app/admin/package-lock.json'], 'cd admin && npm install'],
    ['a yarn.lock of its own below such a workspace', ['.pnp.cjs', 'yarn.lock', 'app/admin/yarn.lock'], 'cd admin && yarn install'],
    ['a .pnp.cjs above with no yarn.lock', ['.pnp.cjs'], 'cd admin && npm install'],
  ])('not where %s', async (_name, files, line) => {
    expect((await info(app(files))).next).toEqual([line]);
  });
});

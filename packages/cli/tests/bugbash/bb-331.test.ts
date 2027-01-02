// BB-331 (3.2.8 bug hunt, round 2, C.1 and C.2): forma mcp where there is no app.
// Started from a copy outside any app, as npx brings it, in an empty folder: the
// next line of CLI-015 ran a file that is not there; the other commands give the
// line that makes an app. And in a session whose app was deleted or renamed while
// it ran, and where only the CLI's own package is gone, explain and docs answered
// an internal error: their texts are files of that package. They answer as the
// other tools do now, in both cases.

import { readdirSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { stackAppLine } from '../../src/core/project.js';
import { makeStack, tempDir, write } from '../fixtures.js';
import { call, connect } from '../mcp-client.js';
import { forma } from '../scaffold-app.js';
import { installCli, mcpChild } from './r3-fixtures.js';
import { CLI } from './r3-verify-app.js';

const NEW = `npx -y @getforma/cli@${CLI} new <name> --template minimal`;
const READS: Array<[string, Record<string, unknown>]> = [['explain', { code: 'CHECK-104' }], ['explain', { code: 'NOPE-9' }], ['docs', {}], ['docs', { target: 'recipes/add-page' }], ['docs', { search: 'islands' }]];

describe('BB-331: forma mcp from a copy in no app', () => {
  it.each([
    ['an empty folder', {}],
    ['a folder with a package of something else', { 'package.json': '{ "name": "x", "private": true }' }],
    ['a Rust package without admin/', { 'Cargo.toml': '[package]\nname = "r"\nversion = "0.1.0"\n' }],
  ])('%s: CLI-015, and the way to an app', async (_what, files: Record<string, string>) => {
    const cwd = tempDir();
    for (const [name, text] of Object.entries(files)) write(path.join(cwd, name), text);
    for (const flags of [[], ['--docs-only']]) {
      const { exit, out } = await forma(cwd, ['mcp', ...flags, '--json']);
      expect([exit, JSON.parse(out)]).toMatchObject([3, { code: 'CLI-015', next: [stackAppLine()] }]);
    }
    expect(stackAppLine()).toContain(NEW);
  });
});

// Windows keeps the files of a process that runs.
describe.skipIf(process.platform === 'win32')('BB-331: explain and docs in a session that outlives its files', () => {
  async function session(lose: (root: string) => void): Promise<unknown[]> {
    const root = makeStack(path.join(tempDir(), 'shop'));
    installCli(root);
    const child = await mcpChild(root);
    try {
      lose(root);
      const answers = [];
      for (const [tool, args] of READS) answers.push((await child.call(tool, args)).structuredContent);
      return answers;
    } finally {
      await child.close();
    }
  }

  it.each([
    ['deleted', (root: string) => rmSync(root, { recursive: true })],
    ['emptied', (root: string) => readdirSync(root).forEach((name) => rmSync(path.join(root, name), { recursive: true }))],
    ['renamed', (root: string) => renameSync(root, `${root}-2`)],
  ])('the app was %s: CLI-003 and the line that makes one, as info has it', async (_what, lose) => {
    expect(await session(lose)).toEqual(READS.map(() => expect.objectContaining({ code: 'CLI-003', message: expect.stringMatching(/^No Forma app found/), next: [NEW] })));
  }, 60_000);

  it("the CLI's own package is gone: CLI-003 and the install that brings it back", async () => {
    expect(await session((root) => rmSync(path.join(root, 'admin/node_modules/@getforma/cli'), { recursive: true }))).toEqual(
      READS.map(() => expect.objectContaining({ code: 'CLI-003', message: expect.stringMatching(/^part of @getforma\/cli's install is missing or broken/), next: expect.arrayContaining(['npm --prefix "admin" ci --include=dev']) })),
    );
  }, 60_000);

  it('control: in no app, with its files, explain and docs answer', async () => {
    for (const [tool, args] of [READS[0], ...READS.slice(2)]) expect((await call(await connect(tempDir()), tool, args)).isError ?? false, tool).toBe(false);
  });
});

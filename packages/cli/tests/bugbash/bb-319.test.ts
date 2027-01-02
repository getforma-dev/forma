// BB-319 (3.2.8 bug hunt, round 1, C.3): in an empty folder each command gave
// create-app 3.2.0 to start an app with. In an app from there npm install takes
// away packages that the build needs (FORMA-684), and the router has faults that
// visitors see (FORMA-680). forma new of this CLI makes the same app without
// them, so its line stands there now, and where a Stack app is needed.

import { readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { findProject, MISSING_CWD } from '../../src/core/project.js';
import { makeStack, makeTsOnly, tempDir, write } from '../fixtures.js';
import { call, connect } from '../mcp-client.js';
import { forma, refusal } from '../scaffold-app.js';
import { installCli, mcpChild } from './r3-fixtures.js';
import { CLI } from './r3-verify-app.js';

const LINE = `npx -y @getforma/cli@${CLI} new <name> --template minimal`;
const STACK = `cd to a Forma Stack app root (Cargo.toml beside admin/package.json), or create one: ${LINE}`;
const next = async (cwd: string, ...argv: string[]) => JSON.parse((await forma(cwd, [...argv, '--json'])).out).next;

describe('BB-319: where there is no app, the line that starts one is forma new of this CLI', () => {
  it.each(['info', 'check', 'verify full', 'agents', 'add page visits --route /visits'])('forma %s, in an empty folder', async (command) => {
    expect(await next(tempDir(), ...command.split(' '))).toEqual([LINE]);
  });

  it('forma mcp', async () => {
    expect((await call(await connect(tempDir()), 'info')).structuredContent).toMatchObject({ code: 'CLI-003', next: [LINE] });
  });

  it('where the folder is gone, and after a package.json that does not parse', async () => {
    const gone = path.join(tempDir(), 'gone');
    for (const cwd of [gone, MISSING_CWD]) expect((await refusal(() => findProject(cwd))).next).toEqual([LINE]);
    const broken = tempDir();
    write(path.join(broken, 'package.json'), '{');
    expect((await refusal(() => findProject(broken))).next).toEqual([expect.stringMatching(/^Fix package\.json/), LINE]);
  });

  // The version in the line is the one that runs: here its package went with the app.
  it.skipIf(process.platform === 'win32')('forma mcp, whose app was deleted while it ran', async () => {
    const root = makeStack(tempDir());
    installCli(root);
    const session = await mcpChild(root);
    try {
      for (const name of readdirSync(root)) rmSync(path.join(root, name), { recursive: true });
      expect(await session.call('info', {})).toMatchObject({ isError: true, structuredContent: { code: 'CLI-003', next: [LINE] } });
    } finally {
      await session.close();
    }
  }, 60_000);

  it('in a TypeScript-only app, for a command that needs a Stack app', async () => {
    const web = makeTsOnly(tempDir());
    for (const argv of [['agents'], ['add', 'page', 'visits', '--route', '/visits'], ['mcp']]) expect(await next(web, ...argv)).toEqual([STACK]);
  });

  it('the line makes an app that the CLI knows', async () => {
    const cwd = tempDir();
    const argv = LINE.replace('<name>', 'shop').split(' ').slice(3);
    expect((await forma(cwd, argv)).exit).toBe(0);
    expect(readdirSync(cwd)).toEqual(['shop']);
    expect(findProject(path.join(cwd, 'shop'))).toMatchObject({ mode: 'stack' });
  });
});

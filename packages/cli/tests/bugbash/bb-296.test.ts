// BB-296 (3.2.7 bug hunt, round 1, B.3): in a TypeScript-only app forma mcp
// refused with CLI-015 and its launch line, which runs a file in an admin/
// folder that such an app does not have, and nothing said that the app type is
// not served. It now says what forma agents says there: it needs a Forma Stack
// app, and where one is or how to make one.

import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { mcpLaunch } from '../../src/mcp.js';
import { makeStack, makeTsOnly, tempDir, write } from '../fixtures.js';
import { forma } from '../scaffold-app.js';
import { CLI } from './r3-verify-app.js';

const json = async (cwd: string, ...args: string[]) => JSON.parse((await forma(cwd, [...args, '--json'])).out);

describe('BB-296: forma mcp in a TypeScript-only app', () => {
  it.each([
    ['its root', (dir: string) => makeTsOnly(dir)],
    ['a folder below that', (dir: string) => path.join(makeTsOnly(dir), 'src')],
    ['one inside the folder of a Stack app', (dir: string) => makeTsOnly(path.join(makeStack(dir), 'packages', 'widget'))],
  ])('in %s: it needs a Forma Stack app, with the next line of forma agents', async (_where, make) => {
    const cwd = make(tempDir());
    mkdirSync(cwd, { recursive: true });
    const agents = await json(cwd, 'agents');
    for (const flags of [[], ['--docs-only']]) {
      const mcp = await json(cwd, 'mcp', ...flags);
      expect(mcp).toMatchObject({ code: 'CLI-015', message: agents.message.replace('forma agents', 'forma mcp'), next: agents.next });
      expect(mcp.next.join('\n')).not.toContain('forma.js');
    }
  });

  it("started from the app's own install, as a client starts it", () => {
    const app = makeTsOnly(tempDir());
    const bin = path.join(app, 'node_modules', '@getforma', 'cli', 'bin', 'forma.js');
    write(bin, '');
    expect(() => mcpLaunch(bin, { cwd: app, cliVersion: CLI })).toThrow('forma mcp needs a Forma Stack app');
  });
});

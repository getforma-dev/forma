// BB-259 (3.2.5 bug hunt, round 1, D.5): forma mcp from a global or npx copy, in
// admin/ of an app that has the CLI installed, gave the app root's launch line,
// which there ends in Node's "Cannot find module .../admin/admin/...". BB-241 had
// the line right only while the CLI was missing. In an app the launch line is now
// always written for the folder where forma ran; only the install line before it
// depends on whether the CLI is there. The code's fixed line is for a folder in
// no app.

import { spawnSync } from 'node:child_process';
import { mkdirSync, renameSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CODES } from '../../src/core/codes.js';
import { STACK_APP_LINE } from '../../src/core/project.js';
import { makeStack, makeTsOnly, tempDir } from '../fixtures.js';
import { forma } from '../scaffold-app.js';
import { installCli } from './r3-fixtures.js';

/** The next lines of `forma mcp` in `cwd`, from this checkout: a copy outside any app, as a global one is. */
async function refused(cwd: string): Promise<string[]> {
  const { exit, out } = await forma(cwd, ['mcp', '--json']);
  expect(exit).toBe(3);
  const answer = JSON.parse(out);
  expect(answer.code).toBe('CLI-015');
  return answer.next;
}

describe("BB-259: CLI-015's launch line in an app that has the CLI", () => {
  it.each([
    ['the app root', '.'],
    ['admin/', 'admin'],
    ['a folder below admin/', 'admin/src/home'],
    ['the Rust sources', 'src'],
  ])('in %s, it starts the server where it was printed', async (_name, folder) => {
    const root = makeStack(tempDir());
    const cwd = path.join(root, folder);
    mkdirSync(cwd, { recursive: true });
    const [, before] = await refused(cwd);
    installCli(root);
    const next = await refused(cwd);
    // The line that stood behind the install line, before the CLI was there.
    expect(next).toEqual([before]);
    const started = spawnSync(next[0], { cwd, shell: true, input: '', encoding: 'utf8' });
    expect(started.status, `${next[0]}: ${started.stderr}`).toBe(0);
  }, 60_000);

  /** An app at `<base>/<name>` whose admin/ is a link to `<base>/<folder>`, with the CLI in it. */
  function linked(name: string, folder: string): string {
    const base = tempDir();
    const root = makeStack(path.join(base, name));
    installCli(root);
    const real = path.join(base, folder);
    renameSync(path.join(root, 'admin'), real);
    symlinkSync(real, path.join(root, 'admin'), 'junction');
    return real;
  }

  it('in the real folder of a linked admin/, it goes through the app, whose path alone names the root', async () => {
    const cwd = linked('shop', 'admin');
    const next = await refused(cwd);
    expect(next).toEqual(['node ../shop/admin/node_modules/@getforma/cli/bin/forma.js mcp']);
    const started = spawnSync(next[0], { cwd, shell: true, input: '', encoding: 'utf8' });
    expect(started.status, started.stderr).toBe(0);
  }, 60_000);

  it('guard: an app name that a shell could read otherwise stands in no line', async () => {
    expect(await refused(linked('my shop; echo', 'admin'))).toEqual([CODES['CLI-015'].next]);
  });

  it("guard: a folder in no app gets the code's own line; a TypeScript-only app, which has no admin/, the way to a Stack app (BB-296)", async () => {
    expect(await refused(tempDir())).toEqual([CODES['CLI-015'].next]);
    expect(await refused(makeTsOnly(tempDir()))).toEqual([STACK_APP_LINE]);
  });
});

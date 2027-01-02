// BB-313 (3.2.8 bug hunt, round 1, A.2): the line for a Babel that the compiler
// misreads named no folder. Followed at the app root, where it was printed, it
// made a second package there, and the same refusal came back. The lines of a
// version mismatch did the same. Each now runs where forma ran, as every other
// line that installs.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeCheckApp } from '../check-fixtures.js';
import { makeStack, makeTsOnly, tempDir, write } from '../fixtures.js';
import { call, connect } from '../mcp-client.js';
import { forma } from '../scaffold-app.js';
import { CLI, stackApp } from './r3-verify-app.js';

const PIN = 'npm install --save-dev --save-exact @babel/traverse@7.29.15';
const REFUSED = "import { mount } from '@getforma/core';\n// throw: BUILD-611 3 7 the core mount import must be called directly\n";
const json = async (cwd: string, ...argv: string[]) => JSON.parse((await forma(cwd, [...argv, '--json'])).out);

/** An app whose home page the compiler refuses over its Babel, and `files` of its admin/. */
function misread(files: Record<string, string> = {}, root = makeCheckApp(tempDir(), { home: REFUSED })): string {
  for (const [name, text] of Object.entries({ 'node_modules/@babel/traverse/package.json': '{"version":"7.29.18"}', ...files })) write(path.join(root, 'admin', name), text);
  return root;
}
const check = (cwd: string) => json(cwd, 'check', '--no-types');

describe('BB-313: the line for a Babel that the compiler misreads', () => {
  it('runs in the folder where forma ran: the app root, one of its folders, and admin/', async () => {
    const root = misread();
    write(path.join(root, 'src', 'pages', 'mod.rs'), '');
    for (const [cwd, next, how] of [
      [root, `cd admin && ${PIN}`, 'run the next line, then forma check again'],
      [path.join(root, 'src', 'pages'), `cd ../../admin && ${PIN}`, 'run the next line, then forma check again'],
      [path.join(root, 'admin'), PIN, 'run the next line in admin/, then forma check again'],
      [path.join(root, 'admin', 'src'), PIN, 'run the next line in admin/, then forma check again'],
    ]) {
      expect(await check(cwd)).toMatchObject({ code: 'CLI-001', next: [next], message: expect.stringMatching(new RegExp(`\\(BUILD-611\\); ${how}$`)) });
    }
  });

  it('forma mcp, whose lines are for the app root, and forma info and verify', async () => {
    const root = misread();
    const line = `cd admin && ${PIN}`;
    expect((await call(await connect(root), 'check', { noTypes: true })).structuredContent).toMatchObject({ code: 'CLI-001', next: [line] });
    expect((await json(root, 'info')).next[0]).toBe(line);
    const built = misread({}, stackApp("console.error('(page about)  BUILD-611  the mount callback is not a function');\nprocess.exit(1);\n"));
    expect((await json(built, 'verify', 'build')).next).toEqual([line]);
  }, 60_000);

  it('two commands on one line, and the sentence for pnpm', async () => {
    const pkg = JSON.stringify({ dependencies: { '@getforma/core': '3.2.0' }, devDependencies: { '@babel/traverse': '^7.0.0' } });
    expect((await check(misread({ 'package.json': pkg }))).next).toEqual(['cd admin && npm pkg set "overrides.@getforma/compiler.@babel/traverse=7.29.15" && npm install']);
    expect((await check(misread({ 'yarn.lock': '' }))).next).toEqual(['cd admin && npm pkg set resolutions.@babel/traverse=7.29.15 && yarn install --no-immutable']);
    expect((await check(misread({ 'pnpm-lock.yaml': '' }))).next).toEqual([expect.stringMatching(/, then run pnpm install --no-frozen-lockfile in admin\/ \(pnpm 10\.6 or later\)$/)]);
  });
});

describe('BB-313: the lines of a version mismatch', () => {
  const old = { core: '3.1.0', build: '3.1.0', compiler: '3.1.0' };

  it.each<[string, () => string, string]>([
    ['the CLI for an older app', () => makeStack(tempDir(), old, null), `npm i -D -E @getforma/cli@${CLI}`],
    ['the CLI for a newer one', () => makeStack(tempDir(), { core: '9.9.0', build: '9.9.0' }, null), 'npm i -D -E @getforma/cli@<the newest 9.9.x it lists>'],
    ['the packages that are apart', () => makeStack(tempDir(), { core: '3.2.0', build: '3.1.0' }, null), 'npm i @getforma/build@3.2'],
  ])('%s', async (_name, app, line) => {
    const root = app();
    for (const [cwd, next, how] of [[root, `cd admin && ${line}`, /; run the next lines?$/], [path.join(root, 'admin'), line, /; run the next lines? in admin\/$/]] as const) {
      const at = await json(cwd, 'check');
      expect(at).toMatchObject({ code: 'CLI-001', message: expect.stringMatching(how) });
      expect(at.next.at(-1)).toBe(next);
    }
    expect((await call(await connect(root), 'check')).structuredContent).toMatchObject({ next: expect.arrayContaining([`cd admin && ${line}`]) });
  });

  it('forma agents, before the install', async () => {
    const root = makeStack(tempDir(), {}, null);
    write(path.join(root, 'admin', 'package.json'), '{"dependencies":{"@getforma/core":"~3.1.0"}}');
    expect(await json(root, 'agents')).toMatchObject({ code: 'CLI-001', next: [expect.any(String), `cd admin && npm i -D -E @getforma/cli@${CLI}`], message: expect.stringMatching(/; run the next line$/) });
  });

  it('control: crates are updated from any folder of the app, and a TypeScript-only app has no other', async () => {
    const crates = makeStack(tempDir(), { core: '3.2.0', build: '3.2.0' }, { 'forma-server': '3.1.0' });
    expect((await json(crates, 'check')).next.at(-1)).toBe('cargo update -p forma-server --precise 3.2.0');
    expect(await json(makeTsOnly(tempDir(), { core: '3.1.0', build: '3.1.0' }), 'check')).toMatchObject({ next: [expect.any(String), `npm i -D -E @getforma/cli@${CLI}`], message: expect.stringMatching(/ in the app root$/) });
  });
});

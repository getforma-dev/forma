// BB-096 (bug bash round 4, C.10 and D.1): VERIFY-001's message dropped what
// the build script said: "exited with an error and named no code" for tsc, a
// missing command or a size check, and "@getforma/build: invalid config"
// without the lines under it that name the mistake.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { write } from '../fixtures.js';
import { stackApp, verify } from './r3-verify-app.js';

/** forma verify build on an app whose build script prints these and exits with `code`. */
async function failed(stderr: string, stdout = '', code = 2) {
  const r = await verify(stackApp(`process.stderr.write(${JSON.stringify(stderr)});\nprocess.stdout.write(${JSON.stringify(stdout)});\nprocess.exitCode = ${code};\n`), 'build');
  expect(r.data.diagnostics).toHaveLength(1);
  const d = r.data.diagnostics[0];
  expect(d.code).toBe('VERIFY-001');
  return { message: d.message, place: `${d.file}:${d.line}:${d.column}` };
}

describe('BB-096: VERIFY-001 says what the build script said', () => {
  const CONFIG = "/x/index.js:2245\n    throw new Error(\n          ^\n\nError: @getforma/build: invalid config\n  - routes['/settings'].js names 'settings', but no entryPoint produces 'settings.js'\n- app is missing\n    at validateConfig (/x/index.js:2245:11)\n\nNode.js v24.22.0\n";
  for (const [what, stderr, message] of [
    ['an Error with its list, without the stack', CONFIG, "@getforma/build: invalid config - routes['/settings'].js names 'settings', but no entryPoint produces 'settings.js' - app is missing"],
    ['a missing command', 'sh: rimraf: command not found\n', 'sh: rimraf: command not found'],
    ['a missing command on Windows', "'rimraf' is not recognized as an internal or external command,\r\noperable program or batch file.\r\n", "'rimraf' is not recognized as an internal or external command,"],
    ['a missing file', 'reading the sizes\ncat: sizes.txt: No such file or directory\nbye\n', 'cat: sizes.txt: No such file or directory'],
    ["esbuild's [ERROR] with no place", '✘ [ERROR] Could not read from file\n', '✘ [ERROR] Could not read from file'],
    ['a plain line: the last that is not npm\'s', 'sizes:\nhome.js is 300 kB, over 250 kB\nnpm error code 1\n> admin@1.0.0 size\n> node size.js\n', 'home.js is 300 kB, over 250 kB'],
  ] as const) {
    it(what, async () => expect((await failed(stderr)).message).toBe(message), 60_000);
  }

  it("what it printed on stderr comes before the last line of its stdout", async () => {
    expect((await failed('home.js is 300 kB, over 250 kB\n', 'checked 3 files\n')).message).toBe('home.js is 300 kB, over 250 kB');
    expect((await failed('', 'home.js is 300 kB, over 250 kB\n')).message).toBe('home.js is 300 kB, over 250 kB');
  }, 60_000);

  // Where only npm's own lines are left, npm's error is what the script said.
  for (const [what, stderr, message] of [
    ['a missing script', 'npm error Missing script: "typecheck"\nnpm error\nnpm error To see a list of scripts, run:\nnpm error   npm run\nnpm error A complete log of this run can be found in: /x/0.log\n', 'npm error Missing script: "typecheck"'],
    ['a package npx may not install', 'npm error npx canceled due to missing packages and no YES option: ["rimrafx@1.0.0"]\nnpm error A complete log of this run can be found in: /x/0.log\n', 'npm error npx canceled due to missing packages and no YES option: ["rimrafx@1.0.0"]'],
    ['the fields npm gives first are passed over', 'npm error code ENOENT\nnpm error syscall open\nnpm error path /x/package.json\nnpm error errno -2\nnpm error enoent Could not read package.json\n', 'npm error enoent Could not read package.json'],
    ["npm's own form before npm 10.9", 'npm ERR! code EUSAGE\nnpm ERR!\nnpm ERR! The `npm ci` command needs a lock file\n', 'npm ERR! The `npm ci` command needs a lock file'],
    ['lines of npm that name no error', 'npm warn Unknown env config "x"\nnpm error code 1\n', "the build script exited with 1 and printed only npm's own lines"],
  ] as const) {
    it(`npm's error: ${what}`, async () => expect((await failed(stderr, '', 1)).message).toBe(message), 60_000);
  }

  it('a nested npm run of a script that is not there', async () => {
    const root = stackApp('');
    write(path.join(root, 'admin', 'package.json'), JSON.stringify({ name: 'admin', private: true, scripts: { 'build:ssr': 'npm run typecheck && node build-fake.cjs' }, dependencies: { '@getforma/core': '=3.2.0' } }));
    const r = await verify(root, 'build');
    expect(r.data.diagnostics.map((d) => d.message)).toEqual(['npm error Missing script: "typecheck"']);
  }, 60_000);

  // What ran before a command npm could not run says nothing of the failure.
  it("npm's error comes before the last line of what ran before it, and after a line that names an error", async () => {
    const missing = 'npm error Missing script: "postcheck"\nnpm error\nnpm error To see a list of scripts, run:\nnpm error   npm run\n';
    expect((await failed(missing, 'SW generated: 3 files\n', 1)).message).toBe('npm error Missing script: "postcheck"');
    expect((await failed(`3 warnings\n${missing}`, '', 1)).message).toBe('npm error Missing script: "postcheck"');
    expect((await failed(`TypeError: x is not a function\n${missing}`, '', 1)).message).toBe('x is not a function');
  }, 60_000);

  it('a nested npm script that failed without an error of its own: its last line, as npm says nothing of it but that it failed', async () => {
    const root = stackApp("console.log('home.js is 300 kB, over 250 kB');\nprocess.exit(1);\n");
    write(path.join(root, 'admin', 'package.json'), JSON.stringify({ name: 'admin', version: '1.0.0', private: true, scripts: { 'build:ssr': 'npm run size', size: 'node build-fake.cjs' }, dependencies: { '@getforma/core': '=3.2.0' } }));
    const r = await verify(root, 'build');
    expect(r.data.diagnostics.map((d) => d.message)).toEqual(['home.js is 300 kB, over 250 kB']);
  }, 60_000);

  it('a script that printed nothing is said to have', async () => {
    expect((await failed('', '', 7)).message).toBe('the build script exited with 7 and printed nothing');
  }, 60_000);

  it("a tsc error gives the finding its file, line and column, from the app root, 1-based as tsc's are", async () => {
    const d = await failed('', "src/bad.ts(1,14): error TS2322: Type 'string' is not assignable to type 'number'.\n  Detail under it.\nsrc/worse.ts(2,1): error TS1005: ';' expected.\n");
    expect(d).toEqual({ message: "error TS2322: Type 'string' is not assignable to type 'number'. Detail under it.", place: 'admin/src/bad.ts:1:14' });
  }, 60_000);

  it('an esbuild line outside the available source keeps its file and line', async () => {
    const d = await failed('✘ [ERROR] 1 error\nsrc/home/app.tsx:3:11: ERROR: Could not resolve "./gone"\n');
    expect(d).toEqual({ message: 'Could not resolve "./gone"', place: 'admin/src/home/app.tsx:3:0' });
  }, 60_000);
});

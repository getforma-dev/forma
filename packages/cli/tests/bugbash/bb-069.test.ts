// BB-069 (bug bash stage 1 round 3, T1.8): with no file handle left for
// esbuild's service, `forma check` printed a false CLI-003 ('run npm ci', on a
// healthy install), then Node's "Unhandled 'error' event" stack, and exited 1,
// not CLI-003's 3. Two defects: the errno was read from the rejection's text,
// which has none here (Node's spawn returns without stdio streams, esbuild's
// own code throws a TypeError on them, and the EMFILE arrives a tick later as
// an 'error' event on a child nobody listens to); and nothing held a late
// error, so it replaced the exit code of the answer already printed.
//
// The stand-in esbuild does what the real one does at `ulimit -n 14`, without
// the limit: build() throws the TypeError, and the 'error' event with the
// errno follows on the next tick. D66(f): EMFILE and ENFILE are the machine's
// state, so the pages are skipped with BB-031's line and nothing says npm ci.
// Each case runs the built bin; the exit code and stderr are the door's own.

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir, write } from '../fixtures.js';
import { machinePageInfo } from '../../src/core/render.js';
import { BIN } from './r2-fixtures.js';
import { checkBin } from './r3-fixtures.js';

/** An esbuild whose service cannot be spawned for `errno`, as Node and esbuild 0.28 behave together. */
export function unspawnableEsbuild(errno: string): string {
  return `
const { EventEmitter } = require('node:events');
exports.build = () => {
  // Node's spawn, out of handles: no stdio streams, and 'error' on the next tick.
  const child = new EventEmitter();
  process.nextTick(() => child.emit('error', Object.assign(new Error('spawn /app/admin/node_modules/@esbuild/any/bin/esbuild ${errno}'), { errno: -24, code: '${errno}', syscall: 'spawn', path: '/app/admin/node_modules/@esbuild/any/bin/esbuild' })));
  // esbuild's own next line: it reads the stream that is not there.
  return child.stdout.on('data', () => {});
};
exports.stop = () => {};
`;
}

function app(esbuild: string): string {
  const root = makeCheckApp(tempDir());
  write(path.join(root, 'admin', 'node_modules', 'esbuild', 'lib', 'main.js'), esbuild);
  return root;
}

describe("BB-069: esbuild's service cannot be spawned for lack of file handles", () => {
  for (const errno of ['EMFILE', 'ENFILE']) {
    it(`${errno}: the pages are skipped as the machine's state, nothing says npm ci, and the exit code is the answer's`, () => {
      const r = checkBin(app(unspawnableEsbuild(errno)));
      expect(r.stdout).not.toContain('npm ci');
      expect(r.body!.code ?? null).toBeNull();
      expect(r.body!.info).toContain(machinePageInfo('home', errno));
      expect(r.body!.info).toContain(machinePageInfo('about', errno));
      expect(r.body!.info).toContain('compiler layer n/a: every server-rendered entry was skipped');
      expect(r.body!.diagnostics).toEqual([]);
      expect(r.exit).toBe(0);
      expect(r.stderr).toBe('');
    });
  }

  it('the text door: no Node stack on stderr, and the same skip lines', () => {
    const root = app(unspawnableEsbuild('EMFILE'));
    const r = spawnSync(process.execPath, [BIN, 'check', '--no-types'], { cwd: root, env: { ...process.env, FORMA_CLI_REEXEC: '1' }, encoding: 'utf8', timeout: 20_000 });
    expect(r.stderr).not.toContain('Unhandled');
    expect(r.stderr).not.toContain('node:events');
    expect(r.stdout + r.stderr).not.toContain('npm ci');
    expect(r.stdout).toContain(machinePageInfo('home', 'EMFILE'));
    expect(r.status).toBe(0);
  });
});

describe('BB-069: a late error does not change the exit code of an answer already printed', () => {
  // A compiler that leaves an 'error' event nobody listens to for the moment
  // the process has nothing left to do: after the answer, before the exit.
  const LATE_ON_MAIN = `
import { EventEmitter } from 'node:events';
import { isMainThread } from 'node:worker_threads';
if (isMainThread) process.once('beforeExit', () => new EventEmitter().emit('error', Object.assign(new Error('spawn /app/late EMFILE'), { code: 'EMFILE' })));
export function formaSsrPlugin() {
  return { name: 'none', setup() {} };
}
`;

  it('check --json: the answer stands, exit 0, and stderr holds no stack', () => {
    const root = makeCheckApp(tempDir());
    write(path.join(root, 'admin', 'node_modules', '@getforma', 'compiler', 'dist', 'index.js'), LATE_ON_MAIN);
    const r = checkBin(root);
    expect(r.body).toMatchObject({ ok: true, layers: { compiler: 'ran' } });
    expect(r.stderr).not.toContain('Unhandled');
    expect(r.stderr).not.toContain('node:events');
    expect(r.exit).toBe(0);
  });
});

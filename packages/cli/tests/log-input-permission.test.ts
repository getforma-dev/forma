// BB-037 (bug bash round 2, T1.6): a permission error on `forma check --log`
// is CLI-019 (D62c: the code covers read failures too), exit 3, with the
// catalogue's next line. Before the fix an unreadable log file was an uncoded
// usage refusal (exit 2), and a log inside an unreadable folder an uncoded
// internal error (exit 1) that carried Node's text and the absolute path.
// A mode of 000 stops neither Windows nor root, so the cases are skipped there.

import { chmodSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { explainOwnCode } from '../src/commands/explain.js';
import { CliRefusal, CODES } from '../src/core/codes.js';
import { loadBundle } from '../src/core/knowledge.js';
import { findProject, realWorkingDir } from '../src/core/project.js';
import { failureMessage } from '../src/core/refusal.js';
import { makeCheckApp } from './check-fixtures.js';
import { tempDir } from './fixtures.js';
import { call, connect } from './mcp-client.js';
import * as C from './verify-corpus.js';

const POSIX = process.platform !== 'win32';
const ROOT = typeof process.getuid === 'function' && process.getuid() === 0;

interface Refusal {
  code: string | null;
  kind?: string;
  message: string;
  next: string[];
}

async function checkJson(cwd: string, log: string): Promise<{ exit: number; body: Refusal }> {
  let out = '';
  const exit = await run(['check', '--no-types', '--log', log, '--json'], {
    cwd,
    env: {},
    reexec: false,
    stdout: { write: (s: string) => (out += s) },
    stderr: { write: () => true },
  });
  return { exit, body: JSON.parse(out) as Refusal };
}

describe('check --log: a log forma may not read (BB-037)', () => {
  it.skipIf(!POSIX || ROOT)('a log file without read permission refuses CLI-019, exit 3, with the catalogue next line', async () => {
    const root = makeCheckApp(tempDir());
    const log = path.join(root, 'server.log');
    writeFileSync(log, `${C.BIND_101_LABEL}\n`);
    chmodSync(log, 0o000);
    try {
      const { exit, body } = await checkJson(root, 'server.log');
      expect(body.code).toBe('CLI-019');
      expect(exit).toBe(3);
      expect(body.next[0]).toBe(CODES['CLI-019'].next);
      expect(body.message).toContain('server.log');
    } finally {
      chmodSync(log, 0o644);
    }
  });

  it.skipIf(!POSIX || ROOT)('a log in a folder without permission refuses CLI-019, exit 3, without the absolute path', async () => {
    const root = makeCheckApp(tempDir());
    const logs = path.join(root, 'logs');
    mkdirSync(logs);
    writeFileSync(path.join(logs, 'server.log'), `${C.BIND_101_LABEL}\n`);
    chmodSync(logs, 0o000);
    try {
      const { exit, body } = await checkJson(root, 'logs/server.log');
      expect(body.code).toBe('CLI-019');
      expect(exit).toBe(3);
      expect(body.next[0]).toBe(CODES['CLI-019'].next);
      expect(body.message).toContain('logs/server.log');
      expect(body.message).not.toContain(root);
      expect(body.message).not.toMatch(/EACCES|permission denied/i);
    } finally {
      chmodSync(logs, 0o755);
    }
  });

  it.skipIf(!POSIX || ROOT)('the MCP check tool gives the same CLI-019 for a log in a folder without permission', async () => {
    const root = makeCheckApp(tempDir());
    const logs = path.join(root, 'logs');
    mkdirSync(logs);
    writeFileSync(path.join(logs, 'server.log'), `${C.BIND_101_LABEL}\n`);
    chmodSync(logs, 0o000);
    try {
      const client = await connect(root);
      const result = await call(client, 'check', { log: 'logs/server.log', noTypes: true });
      expect(result.isError).toBe(true);
      const sc = result.structuredContent as unknown as Refusal;
      expect(sc.code).toBe('CLI-019');
      expect(sc.message).not.toContain(root);
    } finally {
      chmodSync(logs, 0o755);
    }
  });
});

// The class (the triage's audit): every read a read-only command makes whose
// permission error was reported as something else.
describe('permission errors on reads: the rest of the class (BB-037)', () => {
  it.skipIf(!POSIX || ROOT)('the text door prints the code, the path as given and the next line, exit 3', async () => {
    const root = makeCheckApp(tempDir());
    const log = path.join(root, 'server.log');
    writeFileSync(log, `${C.BIND_101_LABEL}\n`);
    chmodSync(log, 0o000);
    try {
      let err = '';
      const exit = await run(['check', '--no-types', '--log', 'server.log'], {
        cwd: root,
        env: {},
        reexec: false,
        stdout: { write: () => true },
        stderr: { write: (s: string) => (err += s) },
      });
      expect(exit).toBe(3);
      expect(err).toBe(`forma: CLI-019 Permission denied (cannot read or write here): forma cannot read the log file server.log: permission was denied on its path\nnext: ${CODES['CLI-019'].next}\n`);
    } finally {
      chmodSync(log, 0o644);
    }
  });

  it.skipIf(!POSIX || ROOT)('a working folder under a folder without search permission is CLI-019, not CLI-003 "does not exist"', async () => {
    const root = makeCheckApp(tempDir());
    const admin = path.join(root, 'admin');
    chmodSync(root, 0o000);
    try {
      for (const find of [() => findProject(admin), () => realWorkingDir(admin, [])]) {
        let caught: unknown;
        try {
          find();
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeInstanceOf(CliRefusal);
        expect((caught as CliRefusal).code).toBe('CLI-019');
        expect((caught as CliRefusal).exit).toBe(3);
        expect((caught as CliRefusal).message).not.toContain(root);
        expect((caught as CliRefusal).next).toEqual([CODES['CLI-019'].next]);
      }
      const { exit, body } = await checkJson(admin, 'server.log');
      expect([exit, body.code]).toEqual([3, 'CLI-019']);
    } finally {
      chmodSync(root, 0o755);
    }
  });

  it('a working folder that does not exist is still CLI-003', () => {
    const gone = path.join(tempDir(), 'gone');
    let caught: unknown;
    try {
      findProject(gone);
    } catch (err) {
      caught = err;
    }
    expect((caught as CliRefusal).code).toBe('CLI-003');
  });

  it('an uncoded failure never prints the absolute path of a file-system error', () => {
    const dir = tempDir();
    const file = path.join(dir, 'deep', 'missing.json');
    let caught: unknown;
    try {
      statSync(file);
    } catch (err) {
      caught = err;
    }
    // Node's text is `ENOENT: no such file or directory, stat '<absolute path>'`.
    expect((caught as Error).message).toContain(file);
    const shownText = failureMessage(caught);
    expect(shownText).not.toContain(dir);
    expect(shownText).toContain('ENOENT');
    expect(shownText).toContain("'missing.json'");
    // A rename or a link names two paths.
    const two = Object.assign(new Error(`EXDEV: cross-device link not permitted, rename '${file}' -> '${path.join(dir, 'to.json')}'`), {
      code: 'EXDEV',
      path: file,
      dest: path.join(dir, 'to.json'),
    });
    expect(failureMessage(two)).toBe("EXDEV: cross-device link not permitted, rename 'missing.json' -> 'to.json'");
    // Any other error is printed as before.
    expect(failureMessage(new Error('boom'))).toBe('boom');
    expect(failureMessage('plain')).toBe('plain');
  });

  it('forma explain CLI-019 names the log read', () => {
    const data = explainOwnCode(loadBundle('3.2.0'), 'CLI-019')!;
    expect(data.why).toContain('the log forma check --log was given');
  });
});

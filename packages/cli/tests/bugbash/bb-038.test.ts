// BB-038 (bug bash round 2, T1.7): a log path the file system rejects is a
// usage refusal with one next line, not an uncoded internal error carrying
// Node's text and the app's absolute path. Two doors met it: a NUL byte in
// the MCP check tool's `log`, and a name over NAME_MAX on the command line.

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.js';
import { UsageError } from '../../src/core/codes.js';
import { LOG_NEXT, readLog } from '../../src/core/log-input.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir } from '../fixtures.js';
import { call, connect } from '../mcp-client.js';
import * as C from '../verify-corpus.js';

interface Refusal {
  ok: boolean;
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

function app(): string {
  const root = makeCheckApp(tempDir());
  writeFileSync(path.join(root, 'ok.log'), `${C.BIND_101_LABEL}\n`);
  return root;
}

describe('check --log: a path the file system rejects (BB-038)', () => {
  it('the MCP check tool refuses a NUL byte in the log path as a usage refusal, and the session goes on', async () => {
    const root = app();
    const client = await connect(root);
    const result = await call(client, 'check', { log: 'ok.log\u0000x', noTypes: true });
    expect(result.isError).toBe(true);
    const sc = result.structuredContent as unknown as Refusal;
    expect(sc.kind).toBe('usage');
    expect(sc.code).toBeNull();
    expect(sc.next).toEqual([LOG_NEXT]);
    expect(sc.message).not.toContain(root);
    expect(sc.message).not.toContain('null bytes');
    expect(sc.message).not.toContain('\u0000');
    const after = await call(client, 'check', { log: 'ok.log', noTypes: true });
    expect((after.structuredContent as { total: number }).total).toBe(1);
  });

  it('a log name over NAME_MAX is a usage refusal, exit 2, without the absolute path or Node\'s text', async () => {
    const root = app();
    const { exit, body } = await checkJson(root, `${'a'.repeat(300)}.log`);
    expect(body.kind).toBe('usage');
    expect(exit).toBe(2);
    expect(body.next).toEqual([LOG_NEXT]);
    expect(body.message).not.toContain(root);
    expect(body.message).not.toMatch(/name too long|internal error/i);
  });
});

// The class (the triage's audit): the log path is the one caller-supplied
// string that reaches a file-system call in a read-only command, and every
// error of its read leaves through one mapping (readRefusal).
describe('check --log: the rest of the class (BB-038)', () => {
  it('refuses every C0 control character and DEL in the path before any file-system call, even where such a file exists', async () => {
    const root = app();
    // A file by that very name: the refusal comes before the read, not from it.
    if (process.platform !== 'win32') writeFileSync(path.join(root, 'tab\tname.log'), `${C.BIND_101_LABEL}\n`);
    for (const log of ['tab\tname.log', 'line\nbreak.log', 'esc\u001b[2J.log', 'del\u007f.log', 'nul\u0000.log']) {
      const err = await readLog({ log, cwd: root, root }).catch((e: unknown) => e);
      expect(err, JSON.stringify(log)).toBeInstanceOf(UsageError);
      const usage = err as UsageError;
      expect(usage.message).toContain('holds a control character');
      // eslint-disable-next-line no-control-regex
      expect(usage.message).not.toMatch(/[\x00-\x1f\x7f]/);
      expect(usage.next).toEqual([LOG_NEXT]);
    }
  });

  it('a control character on the command line is the same usage refusal, exit 2', async () => {
    const { exit, body } = await checkJson(app(), 'esc\u001b[31m.log');
    expect([exit, body.kind, body.code]).toEqual([2, 'usage', null]);
    expect(body.message).toContain('holds a control character');
  });

  it('a path longer than the system allows names the path capped and the error code, nothing of Node\'s message', async () => {
    const root = app();
    // 4,000 characters in segments of 200: over PATH_MAX where there is one, a missing file elsewhere.
    const long = Array.from({ length: 20 }, () => 'd'.repeat(199)).join('/');
    for (const log of [`${'a'.repeat(300)}.log`, `${long}/x.log`]) {
      const { exit, body } = await checkJson(root, log);
      expect([exit, body.kind, body.code], log.slice(0, 20)).toEqual([2, 'usage', null]);
      expect(body.message).toMatch(/^(cannot read the log file "?[ad/]{1,119}…"? \([A-Z][A-Z0-9_]+\)|no log file "?[ad/]{1,119}…"?)$/);
      expect(body.message).not.toContain(root);
      expect(body.next).toEqual([LOG_NEXT]);
    }
  });

  it('the text door prints the usage refusal and its next line, never "internal error"', async () => {
    let err = '';
    const exit = await run(['check', '--no-types', '--log', `${'a'.repeat(300)}.log`], {
      cwd: app(),
      env: {},
      reexec: false,
      stdout: { write: () => true },
      stderr: { write: (s: string) => (err += s) },
    });
    expect(exit).toBe(2);
    expect(err).not.toContain('internal error');
    expect(err).toContain(`next: ${LOG_NEXT}`);
  });
});

// BB-038 (bug bash round 2, T1.7): a log path the file system rejects is a
// usage refusal with one next line, not an uncoded internal error carrying
// Node's text and the app's absolute path. Two doors met it: a NUL byte in
// the MCP check tool's `log`, and a name over NAME_MAX on the command line.

import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.js';
import { CliRefusal, UsageError } from '../../src/core/codes.js';
import { LOG_NEXT, readLog } from '../../src/core/log-input.js';
import { containedPath } from '../../src/core/project.js';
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

// The review's nit (PR #259): a link loop inside the root answered CLI-002
// "outside the app root", which it is not. The refusal says what stopped the
// read: a link loop.
describe.skipIf(process.platform === 'win32')('check --log: a link loop inside the root (BB-038)', () => {
  function loops(): string {
    const root = app();
    symlinkSync('self.log', path.join(root, 'self.log'));
    symlinkSync('b.log', path.join(root, 'a.log'));
    symlinkSync('a.log', path.join(root, 'b.log'));
    symlinkSync('loopdir', path.join(root, 'loopdir'));
    mkdirSync(path.join(root, 'logs'));
    symlinkSync('../logs/deep.log', path.join(root, 'logs', 'deep.log'));
    return root;
  }

  it.each(['self.log', 'a.log', 'loopdir/x.log', 'logs/deep.log', './logs/../self.log'])('%s: CLI-002 with a link-loop reason, never "outside the app root"', async (log) => {
    const root = loops();
    const { exit, body } = await checkJson(root, log);
    expect(body.code).toBe('CLI-002');
    expect(body.ok).toBe(false);
    expect(body.message).toContain('link loop');
    expect(body.message).not.toContain('outside the app root');
    expect(body.message).not.toContain(root);
    // Nothing of Node's own text ("ELOOP: too many symbolic links encountered"). The
    // containment check's sentence (BB-029, #261) says "too many links in a row" itself.
    expect(body.message).toBe(`the log file ${log} goes through a link loop, or too many links in a row`);
    expect(body.message).not.toMatch(/ELOOP|symbolic/i);
    // The exit of every other CLI-002 answer.
    const outside = await checkJson(root, '../outside.log');
    expect(outside.body.code).toBe('CLI-002');
    expect(outside.body.message).toContain('outside the app root');
    expect(exit).toBe(outside.exit);
  });

  it('an absolute path to the loop is named root-relative, with the same reason', async () => {
    const root = loops();
    const { body } = await checkJson(root, path.join(root, 'logs', 'deep.log'));
    expect(body.code).toBe('CLI-002');
    expect(body.message).toContain('link loop');
    expect(body.message).toContain('logs/deep.log');
    expect(body.message).not.toContain(root);
  });

  it('containedPath names a link loop as one, and a dangling link as one', () => {
    const root = loops();
    symlinkSync('gone.log', path.join(root, 'dangling.log'));
    const refusal = (target: string) => {
      try {
        containedPath(root, target);
      } catch (err) {
        return err as CliRefusal;
      }
      throw new Error(`no refusal for ${target}`);
    };
    for (const target of ['self.log', 'a.log', 'loopdir/x.log']) {
      expect(refusal(target), target).toBeInstanceOf(CliRefusal);
      expect([refusal(target).code, /link loop/.test(refusal(target).message)], target).toEqual(['CLI-002', true]);
    }
    expect([refusal('dangling.log').code, /dangling link/.test(refusal('dangling.log').message)]).toEqual(['CLI-002', true]);
  });

  // Integration with BB-029 (#261): the containment check's own reason is the
  // one source, so a dangling link is named as one, no longer "outside".
  it('a link out of the root is still "outside the app root", and a dangling link has its own reason (BB-029)', async () => {
    const root = loops();
    symlinkSync('/etc/hosts', path.join(root, 'out.log'));
    symlinkSync('gone.log', path.join(root, 'dangling.log'));
    const out = await checkJson(root, 'out.log');
    expect(out.body.code).toBe('CLI-002');
    expect(out.body.message).toContain('outside the app root');
    const dangling = await checkJson(root, 'dangling.log');
    expect(dangling.body.code).toBe('CLI-002');
    expect(dangling.body.message).toBe('the log file dangling.log goes through a dangling link');
  });
});

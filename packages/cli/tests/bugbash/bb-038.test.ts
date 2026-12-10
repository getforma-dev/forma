// BB-038 (bug bash round 2, T1.7): a log path the file system rejects is a
// usage refusal with one next line, not an uncoded internal error carrying
// Node's text and the app's absolute path. Two doors met it: a NUL byte in
// the MCP check tool's `log`, and a name over NAME_MAX on the command line.

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.js';
import { LOG_NEXT } from '../../src/core/log-input.js';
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

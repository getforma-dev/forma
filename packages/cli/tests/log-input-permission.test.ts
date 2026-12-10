// BB-037 (bug bash round 2, T1.6): a permission error on `forma check --log`
// is CLI-019 (D62c: the code covers read failures too), exit 3, with the
// catalogue's next line. Before the fix an unreadable log file was an uncoded
// usage refusal (exit 2), and a log inside an unreadable folder an uncoded
// internal error (exit 1) that carried Node's text and the absolute path.
// A mode of 000 stops neither Windows nor root, so the cases are skipped there.

import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { CODES } from '../src/core/codes.js';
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

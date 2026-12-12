// BB-212 (bug bash round 11, E.1): a plain stderr line, or a line of a logger
// that is not tracing's, that mentions a catalogued server code failed bind
// in verify full ('bind failed' beside 'listened on loopback') and exited 2 in
// check --log. A code read in no fixed form fails a step only where the run
// shows that step failed; elsewhere it is a warning, still listed.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { serveOutcome, type RunState } from '../../src/commands/verify.js';
import { bundleCodes } from '../../src/core/knowledge.js';
import type { ServeResult } from '../../src/core/serve-probe.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir, write } from '../fixtures.js';

const LISTENING = 'FORMA_LISTENING http://127.0.0.1:3000\n';

async function checkLog(log: string) {
  const root = makeCheckApp(tempDir());
  write(path.join(root, 'server.log'), log);
  const { exit, data } = await checkCommand.run({ noTypes: true, log: 'server.log' }, { cwd: root, cliVersion: ownVersion() });
  return { exit, found: data.diagnostics.map((d) => [d.code, d.severity]) };
}

function verifyServe(stderr: string, listened: boolean): RunState {
  const root = makeCheckApp(tempDir());
  const r: ServeResult = listened
    ? { url: 'http://127.0.0.1:1/', loopback: true, exitedEarly: false, exitCode: null, stdout: '', stderr, findings: [], pages: 2 }
    : { url: null, loopback: false, exitedEarly: true, exitCode: 1, stdout: '', stderr, findings: [], pages: 0 };
  const st: RunState = { diagnostics: [], info: [], steps: {}, next: [] };
  serveOutcome(r, { manifest: null, config: null, root, codes: bundleCodes('3.2.0') }, () => null, st);
  return st;
}

describe('BB-212: a code in free text fails nothing by itself', () => {
  it('check --log, a server that listened: a free-text BIND code is a warning, exit 0', async () => {
    const r = await checkLog(`${LISTENING}Props checked against the manifest (BIND-101 to BIND-105): ok\nnote: BIND-101 checks ran at startup\n`);
    expect(r.found.map(([code]) => code)).toContain('BIND-101');
    expect(r.found.some(([, severity]) => severity === 'error')).toBe(false);
    expect(r.exit).toBe(0);
  });

  it("check --log, another logger's INFO line with a RENDER code: a warning, exit 0", async () => {
    const r = await checkLog('[2026-12-11T10:00:00Z INFO  myapp] RENDER-301 count: 0\n');
    expect(r.found.map(([code]) => code)).toEqual(['RENDER-301']);
    expect(r.found.some(([, severity]) => severity === 'error')).toBe(false);
    expect(r.exit).toBe(0);
  });

  it("control: the same logger's ERROR line, and a BIND code where the log shows no listening, stay errors", async () => {
    expect((await checkLog('[2026-12-11T10:00:00Z ERROR myapp] RENDER-301 count: 0\n')).exit).toBe(2);
    expect((await checkLog('note: BIND-101 checks ran at startup\n')).found).toEqual([['BIND-101', 'error']]);
  });

  it('check --log, a log with no ready line (stderr alone): the answer says it holds no FORMA_LISTENING', async () => {
    const root = makeCheckApp(tempDir());
    write(path.join(root, 'server.log'), 'note: BIND-101 checks ran at startup\n');
    const { data } = await checkCommand.run({ noTypes: true, log: 'server.log' }, { cwd: root, cliVersion: ownVersion() });
    expect(data.info.some((l) => l.includes('FORMA_LISTENING') && l.includes('2>&1'))).toBe(true);
  });

  it('verify full: a server that listened and answered every page fails no step for a code on a plain stderr line', () => {
    const st = verifyServe('Props checked against the manifest (BIND-101 to BIND-105): ok\nRENDER-301 counter: 0\n', true);
    expect(st.steps.bind).toBe('ok');
    expect(st.steps.pages).toBe('ok');
    expect(st.diagnostics.some((d) => d.severity === 'error')).toBe(false);
  });

  it('control: a server that never listened fails bind with it', () => {
    const st = verifyServe('BIND-102 count is not a number\n', false);
    expect(st.steps.bind).toBe('failed');
    expect(st.diagnostics.map((d) => [d.code, d.severity])).toEqual([['BIND-102', 'error']]);
  });
});

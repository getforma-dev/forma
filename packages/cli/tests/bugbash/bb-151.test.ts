// BB-151 (bug bash round 5, F.5): a forma new that was stopped while
// create-app ran said "internal error: create-app was stopped by SIGKILL",
// exit 1, and not that it left a folder; SIGHUP left create-app running. It
// says it was stopped and what it may have left, and dies of the signal.

import { spawn } from 'node:child_process';
import { chmodSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { tempDir, write } from '../fixtures.js';

const BIN = fileURLToPath(new URL('../../bin/forma.js', import.meta.url));

/** forma new in an empty folder, sent `signal` while create-app's first commit runs its hook. */
async function stopped(signal: NodeJS.Signals, flags: string[]): Promise<{ out: string; err: string; code: number | null; signal: NodeJS.Signals | null }> {
  const cwd = tempDir();
  const template = tempDir();
  const marker = path.join(tempDir(), 'committing');
  write(path.join(template, 'hooks', 'pre-commit'), `#!/bin/sh\n: > '${marker}'\nsleep 60\n`);
  chmodSync(path.join(template, 'hooks', 'pre-commit'), 0o755);
  const identity = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' };
  const child = spawn(process.execPath, [BIN, 'new', 'my-app', '--template', 'minimal', ...flags], { cwd, env: { ...process.env, ...identity, GIT_TEMPLATE_DIR: template, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  let err = '';
  child.stdout.on('data', (chunk) => (out += chunk));
  child.stderr.on('data', (chunk) => (err += chunk));
  const ended = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => child.on('close', (code, sig) => resolve({ code, signal: sig })));
  const end = Date.now() + 40_000;
  while (!existsSync(marker) && Date.now() < end) await new Promise((r) => setTimeout(r, 25));
  child.kill(signal);
  const how = await ended;
  return { out, err, ...how };
}

const NEXT = 'Delete the folder my-app/ it may have left, then re-run forma new my-app --template minimal';

describe.skipIf(process.platform === 'win32')('BB-151: forma new that is stopped', () => {
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    it(`${signal}, --json: ok false, what stopped it, what it may have left, and it dies of the signal`, async () => {
      const r = await stopped(signal, ['--json']);
      expect(r).toMatchObject({ code: null, signal });
      const answer = JSON.parse(r.out);
      expect(answer).toMatchObject({ schema: 'forma-refusal/1', ok: false, code: null, kind: 'stopped', next: [NEXT] });
      expect(answer.message).toContain(`stopped by ${signal}`);
    }, 60_000);
  }

  it('the text form says the same, and nothing of an internal error', async () => {
    const r = await stopped('SIGINT', []);
    expect(r).toMatchObject({ out: '', code: null, signal: 'SIGINT' });
    expect(r.err).toContain('stopped by SIGINT');
    expect(r.err).toContain(`next: ${NEXT}`);
    expect(r.err).not.toContain('internal error');
  }, 60_000);
});

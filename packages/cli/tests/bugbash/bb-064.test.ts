// BB-064 (bug bash round 3, T1.9): SIGTERM or SIGINT to forma verify while a
// step ran was reported as the app's failure. The exit was the signal's, which
// is right, but the answer held VERIFY-001 "the build script exited with an
// error" (or VERIFY-003 "the server exited with a signal before it listened"),
// "a failed build leaves the previous admin/dist in place" and the next line
// "Fix each finding at its file:line". An agent shell's timeout sends exactly
// this signal, and the answer then told the agent its code was broken.
//
// A level that returns after a forwarded signal stopped the run adds nothing
// to the answer: its step is `stopped`, the run says "stopped by <signal>;
// nothing after it ran", and the one next line is to run verify again.
//
// The CLI runs as a child here (the built bin/forma.js), because the signal
// goes to verify itself.

import { spawn } from 'node:child_process';
import { chmodSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { stoppable, type Levels, type RunState } from '../../src/commands/verify.js';
import { tempDir, write } from '../fixtures.js';
import { stackApp, stubCargo, verifyEnv, WRITES_MANIFEST } from './r3-verify-app.js';

const BIN = fileURLToPath(new URL('../../bin/forma.js', import.meta.url));
const POSIX = process.platform !== 'win32';

interface Answer {
  ok: boolean;
  done: boolean;
  stale: boolean;
  next: string[];
  steps: Record<string, string>;
  info: string[];
  diagnostics: Array<{ code: string }>;
}

/** forma verify full in `root`, as `form` says; `sig` is sent to it once the file `marker` exists (a step's child wrote it). */
async function stoppedRun(root: string, marker: string, sig: NodeJS.Signals, form: 'json' | 'text', bin?: string) {
  const env = { ...verifyEnv(bin), FORMA_CLI_REEXEC: '1', MARKER: marker };
  const argv = form === 'json' ? ['--json'] : [];
  const child = spawn(process.execPath, [BIN, 'verify', 'full', ...argv], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (chunk) => (out += chunk));
  const closed = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => child.on('close', (code, signal) => resolve({ code, signal })));
  const until = Date.now() + 30_000;
  while (!existsSync(marker) && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
  expect(existsSync(marker)).toBe(true);
  child.kill(sig);
  const end = await closed;
  return { ...end, out };
}

/** The same run with --json, its answer parsed. */
async function stopped(root: string, marker: string, sig: NodeJS.Signals, bin?: string) {
  const r = await stoppedRun(root, marker, sig, 'json', bin);
  return { code: r.code, signal: r.signal, body: JSON.parse(r.out) as Answer };
}

/** How a process that died of `sig` is seen: by the signal, or as 128 + its number. */
const diedOf = (r: { code: number | null; signal: NodeJS.Signals | null }, sig: NodeJS.Signals) => r.signal === sig || r.code === (sig === 'SIGTERM' ? 143 : 130);

const SLEEPS = "require('fs').writeFileSync(process.env.MARKER, '');\nsetTimeout(() => {}, 120000);\n";

describe.skipIf(!POSIX)('BB-064: a signal to verify is not the app failing', () => {
  for (const sig of ['SIGTERM', 'SIGINT'] as const) {
    it(`${sig} while the build script runs: no finding, the build step stopped, and the signal's exit`, async () => {
      const marker = path.join(tempDir(), 'started');
      const r = await stopped(stackApp(SLEEPS), marker, sig);
      expect(diedOf(r, sig)).toBe(true);
      expect(r.body.diagnostics).toEqual([]);
      expect(r.body.ok).toBe(false);
      expect(r.body.done).toBe(false);
      expect(r.body.steps).toEqual({ build: 'stopped' });
      expect(r.body.info).toEqual([`stopped by ${sig}; nothing after it ran`]);
      expect(r.body.next).toEqual(['Run forma verify full again']);
    }, 60_000);
  }

  // The integration review of round 3 (2026-12-11): the answer of a stopped run read `forma verify full: passed` over `build stopped`.
  it("the text's first line says stopped, never passed", async () => {
    const r = await stoppedRun(stackApp(SLEEPS), path.join(tempDir(), 'started'), 'SIGINT', 'text');
    expect(diedOf(r, 'SIGINT')).toBe(true);
    expect(r.out).toContain('\nforma verify full: stopped\n');
    expect(r.out).not.toContain('passed');
    expect(r.out).toContain('\nsteps: build stopped\n');
  }, 60_000);

  it('a run that is stopped and stale says run it again once', async () => {
    const edits = "require('fs').appendFileSync('src/home/app.tsx', '// an edit while verify runs\\n');\n";
    const r = await stopped(stackApp(edits + SLEEPS), path.join(tempDir(), 'started'), 'SIGTERM');
    expect(r.body.stale).toBe(true);
    expect(r.body.info.some((l) => l.startsWith('inputs changed while verify ran: admin/src/home/app.tsx'))).toBe(true);
    expect(r.body.next).toEqual(['Run forma verify full again']);
  }, 60_000);

  it('SIGTERM while the server starts: no VERIFY-003, the bind step stopped', async () => {
    const root = stackApp(WRITES_MANIFEST());
    const marker = path.join(tempDir(), 'started');
    const server = path.join(root, 'target', 'debug', 'app');
    write(server, '#!/bin/sh\n: > "$MARKER"\nsleep 120\n');
    chmodSync(server, 0o755);
    const artifact = JSON.stringify({ reason: 'compiler-artifact', manifest_path: path.join(root, 'Cargo.toml'), target: { kind: ['bin'], name: 'app' }, executable: server, fresh: true });
    const r = await stopped(root, marker, 'SIGTERM', stubCargo(`printf '%s\\n' '${artifact}'\nexit 0`));
    expect(diedOf(r, 'SIGTERM')).toBe(true);
    expect(r.body.diagnostics).toEqual([]);
    expect(r.body.steps).toMatchObject({ build: 'ok', dist: 'ok', cargo: 'ok', bind: 'stopped' });
    expect(r.body.info).toContain('stopped by SIGTERM; nothing after it ran');
    expect(r.body.info.some((l) => l.startsWith('server:'))).toBe(false);
    expect(r.body.next).toEqual(['Run forma verify full again']);
  }, 60_000);
});

describe('BB-064: the one rule, where the levels run', () => {
  const finding = { layer: 'build' as const, code: 'VERIFY-001', severity: 'error' as const, file: '', line: 0, column: 0, message: 'the build script exited with an error and named no code' };
  /** Levels whose build and cargo each report a failure of their child, as a killed child reads. */
  const levels = (st: RunState): Levels => ({
    build: async () => {
      st.steps.build = 'failed';
      st.diagnostics.push(finding);
      st.info.push('build: npm run build:ssr failed in 4.3 s');
      st.next.push('npm ci in admin/ (with network approval), then forma verify again');
      return false;
    },
    dist: () => true,
    tsOnly: () => {},
    cargo: async () => {
      st.steps.cargo = 'ok';
      st.info.push('cargo: 1 unit compiled in 2.0 s');
      return '/work/app/target/debug/app';
    },
    serve: async () => {
      throw new Error('process session was stopped by SIGTERM');
    },
  });
  const fresh = (): RunState => ({ diagnostics: [], info: ['kept'], steps: { build: 'ok' }, next: [] });

  it('a level that returns after the run was stopped leaves nothing but its step, stopped', async () => {
    const st = fresh();
    expect(await stoppable(st, () => false, levels(st)).build()).toBe(false);
    expect(st).toEqual({ diagnostics: [], info: ['kept'], steps: { build: 'stopped' }, next: [] });
  });

  it('a level that passed as the signal landed is stopped too, and one that threw because the session was stopped', async () => {
    const st = fresh();
    expect(await stoppable(st, () => false, levels(st)).cargo()).toBeNull();
    expect(st.steps).toEqual({ build: 'ok', cargo: 'stopped' });
    expect(await stoppable(st, () => false, levels(st)).serve('x')).toBe(false);
    expect(st.steps).toEqual({ build: 'ok', cargo: 'stopped', bind: 'stopped' });
    expect(st.info).toEqual(['kept']);
  });

  it('a run that was not stopped keeps what its levels said, and their errors', async () => {
    const st = fresh();
    const live = stoppable(st, () => true, levels(st));
    expect(await live.build()).toBe(false);
    expect(st.diagnostics).toEqual([finding]);
    expect(st.steps.build).toBe('failed');
    await expect(live.serve('x')).rejects.toThrow('stopped by SIGTERM');
  });
});

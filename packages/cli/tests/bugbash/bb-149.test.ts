// BB-149 (bug bash round 5, F.1): a forma that handed over to the app's own
// CLI waited for it with spawnSync. A SIGTERM or SIGKILL of the forma that was
// typed ended only that one: the app's CLI ran on as an orphan, held verify's
// lock and started the server. A CLI that died of a signal was exit 1.
//
// Now the signals reach the app's CLI, the typed forma ends as it does, and
// the app's CLI stops when the typed forma is gone.

import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { pidAlive } from '../../src/core/exec.js';
import { REEXEC_ENV } from '../../src/core/versions.js';
import { makeStack, tempDir, write } from '../fixtures.js';

const BIN = fileURLToPath(new URL('../../bin/forma.js', import.meta.url));

async function until(cond: () => boolean, ms = 30_000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) await new Promise((r) => setTimeout(r, 25));
  expect(cond()).toBe(true);
}

interface Handed {
  typed: ChildProcess;
  /** The pid of the app's CLI. */
  pid: number;
  out(): string;
  ended: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
}

/** A forma typed in an app whose own CLI, another version, is `launcher` after it says its pid. */
async function handedOver(launcher: string, body: (run: Handed) => Promise<void>): Promise<void> {
  const root = makeStack(tempDir());
  const dir = path.join(root, 'admin', 'node_modules', '@getforma', 'cli');
  write(path.join(dir, 'package.json'), JSON.stringify({ name: '@getforma/cli', version: '3.2.0', type: 'module', bin: { forma: 'bin/forma.js' } }));
  write(path.join(dir, 'bin', 'forma.js'), `console.log('pid ' + process.pid);\n${launcher}\n`);
  const env = { ...process.env };
  delete env[REEXEC_ENV];
  const typed = spawn(process.execPath, [BIN, 'info'], { cwd: root, env, stdio: ['ignore', 'pipe', 'inherit'] });
  let out = '';
  typed.stdout.on('data', (chunk) => (out += chunk));
  const ended = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => typed.on('exit', (code, signal) => resolve({ code, signal })));
  let pid = 0;
  try {
    await until(() => /pid \d+\n/.test(out));
    pid = Number(/pid (\d+)\n/.exec(out)![1]);
    await body({ typed, pid, out: () => out, ended });
  } finally {
    for (const left of [typed.pid!, pid]) {
      try {
        if (left > 0) process.kill(left, 'SIGKILL');
      } catch {
        // Gone, as it should be.
      }
    }
    typed.stdout.destroy();
  }
}

const RUNS_ON = 'setInterval(() => {}, 1000);';

describe.skipIf(process.platform === 'win32')("BB-149: a forma handed over to the app's own CLI", () => {
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    it(`${signal} reaches the app's CLI once, and both die of it`, async () => {
      const says = `process.on('${signal}', () => { console.log('told'); setTimeout(() => { process.removeAllListeners('${signal}'); process.kill(process.pid, '${signal}'); }, 300); });\nconsole.log('ready');\n${RUNS_ON}`;
      await handedOver(says, async (run) => {
        await until(() => run.out().includes('ready'));
        run.typed.kill(signal);
        expect(await run.ended).toEqual({ code: null, signal });
        await until(() => !pidAlive(run.pid));
        expect(run.out().match(/told/g)).toHaveLength(1);
      });
    }, 60_000);
  }

  it("a typed forma that is killed leaves nothing running, and the app's CLI is told with SIGTERM", async () => {
    await handedOver(`process.on('SIGTERM', () => { console.log('told'); process.exit(0); });\nconsole.log('ready');\n${RUNS_ON}`, async (run) => {
      await until(() => run.out().includes('ready'));
      run.typed.kill('SIGKILL');
      await until(() => !pidAlive(run.pid));
      await until(() => run.out().includes('told'));
    });
  }, 60_000);

  it("the signal the app's CLI died of is the typed forma's, and its status is", async () => {
    await handedOver("setTimeout(() => process.kill(process.pid, 'SIGKILL'), 200);", async (run) => expect(await run.ended).toEqual({ code: null, signal: 'SIGKILL' }));
    await handedOver('setTimeout(() => process.exit(7), 200);', async (run) => expect(await run.ended).toEqual({ code: 7, signal: null }));
  }, 60_000);

  it("guard: what the hand-over adds does not keep the app's CLI from ending by itself", async () => {
    await handedOver('process.exitCode = 3;', async (run) => expect(await run.ended).toEqual({ code: 3, signal: null }));
  }, 60_000);
});

// Slow suite (npm run test:slow): a new server-rendered app survives npm install
// (FORMA-684), with the npm that this Node.js brings, on the system that the
// suite runs on. Needs the npm registry.
// - forma new's own minimal and native-router app: npm install, once and again,
//   then a package more; and npm ci, then npm install. After each the build
//   works and check has no finding, and npm install leaves the lockfile as
//   forma new wrote it, byte for byte.
// - minimal as create-app 3.2.0 makes it: npm install breaks it, check and
//   verify give the one command, and that command, as it is printed, mends it.
// The apps are made in a temp directory, never inside the repository.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { npm } from '../../scripts/e2e-npm.mjs';
import { checkCommand } from '../../src/commands/check.js';
import { createAppBin, newCommand } from '../../src/commands/new.js';
import type { CheckData } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';
import { BIN } from '../bugbash/r2-fixtures.js';

const work = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'forma-cli-684-')));
// Windows holds a program that has just ended for a moment longer.
afterAll(() => rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

// create-app makes the app's first git commit; CI runners have no identity.
Object.assign(process.env, { GIT_AUTHOR_NAME: 'forma-cli-test', GIT_AUTHOR_EMAIL: 'forma-cli-test@example.invalid', GIT_COMMITTER_NAME: 'forma-cli-test', GIT_COMMITTER_EMAIL: 'forma-cli-test@example.invalid' });

const ctx = (cwd: string) => ({ cwd, cliVersion: ownVersion() });
const lock = (app: string) => readFileSync(path.join(app, 'admin', 'package-lock.json'), 'utf8');
/** The real build of its server-rendered pages works, and check has no finding, with all its layers. */
async function works(app: string): Promise<void> {
  npm(['run', 'build:ssr'], path.join(app, 'admin'));
  const r = (await checkCommand.run({}, ctx(app))) as { exit: number; data: CheckData };
  expect(r).toMatchObject({ exit: 0, data: { ok: true, total: 0, layers: { compiler: 'ran', lint: 'ran', types: 'ran' } } });
}

describe.each(['minimal', 'native-router'] as const)('FORMA-684, a new %s app', (template) => {
  const written = readFileSync(fileURLToPath(new URL(`../../lockfiles/${template}.json`, import.meta.url)), 'utf8');
  const make = async (name: string) => {
    await newCommand.run({ name, template }, ctx(work));
    return path.join(work, name);
  };

  it('npm install, again, then a package more and npm install once more', async () => {
    const app = await make(`install-${template}`);
    const admin = path.join(app, 'admin');
    npm(['install'], admin);
    await works(app);
    npm(['install'], admin);
    expect(lock(app)).toBe(written);
    await works(app);
    // The line that forma new prints, with a CLI that npm has.
    npm(['i', '-D', '-E', '@getforma/cli@3.2.7'], admin);
    npm(['install'], admin);
    await works(app);
  }, 600_000);

  it('npm ci, then npm install', async () => {
    const app = await make(`ci-${template}`);
    npm(['ci'], path.join(app, 'admin'));
    await works(app);
    npm(['install'], path.join(app, 'admin'));
    expect(lock(app)).toBe(written);
    await works(app);
  }, 600_000);
});

it("FORMA-684, minimal as create-app 3.2.0 makes it: npm install breaks it, and the command that check and verify give mends it", async () => {
  const made = spawnSync(process.execPath, [createAppBin(), 'broken', '--template', 'minimal'], { cwd: work, encoding: 'utf8' });
  expect(made.status, made.stderr).toBe(0);
  const app = path.join(work, 'broken');
  const admin = path.join(app, 'admin');
  npm(['ci'], admin);
  npm(['install'], admin);
  expect(() => npm(['run', 'build:ssr'], admin)).toThrow("Cannot find package '@babel/parser'");

  // The built command, a process of its own each time.
  const forma = (...args: string[]) => JSON.parse(spawnSync(process.execPath, [BIN, ...args, '--json'], { cwd: admin, env: { ...process.env, FORMA_CLI_REEXEC: '1' }, encoding: 'utf8' }).stdout) as { code?: string; next: string[]; diagnostics?: unknown[] };
  const repair = 'npm i -D -E @getforma/compiler@3.2.1';
  expect(forma('check')).toMatchObject({ code: 'CLI-003', next: [repair] });
  expect(forma('verify', 'build')).toMatchObject({ done: false, diagnostics: [{ code: 'CLI-003' }], next: [repair, expect.any(String)] });
  npm(repair.split(' ').slice(1), admin);
  for (const again of [false, true]) {
    if (again) npm(['install'], admin);
    expect(forma('check')).toMatchObject({ ok: true, total: 0 });
    expect(forma('verify', 'build')).toMatchObject({ ok: true, steps: { build: 'ok' } });
  }
}, 600_000);

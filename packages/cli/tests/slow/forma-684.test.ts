// Slow suite (npm run test:slow): a new server-rendered app survives npm install
// (FORMA-684), with the npm that this Node.js brings, on the system that the
// suite runs on. Needs the npm registry.
// - forma new's own minimal and native-router app: npm install, once and again,
//   then a package more; and npm ci, then npm install. After each the build
//   works and check has no finding, and npm install leaves the lockfile as
//   forma new wrote it, byte for byte.
// The apps are made in a temp directory, never inside the repository.

import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { npm } from '../../scripts/e2e-npm.mjs';
import { checkCommand } from '../../src/commands/check.js';
import { newCommand } from '../../src/commands/new.js';
import type { CheckData } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';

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

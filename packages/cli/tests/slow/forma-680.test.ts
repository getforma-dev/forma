// Slow suite (npm run test:slow): router 3.2.1 in real apps (FORMA-680). Needs
// the npm registry.
// - forma new's own native-router and dashboard app: `npm ci` installs it from
//   the lockfile as forma new left it, so npm has the archive that the
//   integrity names, and check, info and forma mcp have nothing to say.
// - The same starter as create-app 3.2.0 makes it has the note. The command of
//   the note, run as it is printed, brings 3.2.1 and leaves every other package
//   of the lockfile as it was, and the note is gone.
// The apps are made in a temp directory, never inside the repository.
// FORMA_CLI_SLOW_WORK does not keep them: they take a few seconds.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { infoCommand, type InfoData } from '../../src/commands/info.js';
import { createAppBin, newCommand } from '../../src/commands/new.js';
import type { CheckData } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';
import { call, connect } from '../mcp-client.js';

const work = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'forma-cli-680-')));
// Windows holds a program that has just ended for a moment longer.
afterAll(() => rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

// create-app makes the app's first git commit; CI runners have no identity.
Object.assign(process.env, { GIT_AUTHOR_NAME: 'forma-cli-test', GIT_AUTHOR_EMAIL: 'forma-cli-test@example.invalid', GIT_COMMITTER_NAME: 'forma-cli-test', GIT_COMMITTER_EMAIL: 'forma-cli-test@example.invalid' });
const QUIET = ['--ignore-scripts', '--no-audit', '--no-fund'];

function run(command: string, args: string[], cwd: string): void {
  const r = spawnSync(command, args, { cwd, encoding: 'utf8', timeout: 300_000 });
  if (r.status !== 0) throw new Error(`${command} ${args.join(' ')} failed in ${cwd}: ${r.error ?? ''}\n${r.stdout}\n${r.stderr}`);
}
function npm(args: string[], cwd: string): void {
  const cli = process.env.npm_execpath;
  if (cli && /\.[cm]?js$/.test(cli)) return run(process.execPath, [cli, ...args], cwd);
  const r = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, { cwd, encoding: 'utf8', timeout: 300_000, shell: process.platform === 'win32' });
  if (r.status !== 0) throw new Error(`npm ${args.join(' ')} failed in ${cwd}: ${r.error ?? ''}\n${r.stdout}\n${r.stderr}`);
}

const ctx = (cwd: string) => ({ cwd, cliVersion: ownVersion() });
const check = async (app: string) => (await checkCommand.run({}, ctx(app))) as { exit: number; data: CheckData };
const routerLines = (app: string) => ((infoCommand.run({}, ctx(app)) as { data: InfoData }).data.info ?? []).filter((line) => line.includes('@getforma/router'));
const installed = (app: string, name: string) => JSON.parse(readFileSync(path.join(app, 'admin', 'node_modules', '@getforma', name, 'package.json'), 'utf8')).version as string;
const lock = (app: string) => readFileSync(path.join(app, 'admin', 'package-lock.json'), 'utf8');
/** Every package of a lockfile at its version, but the router. */
const others = (text: string) => Object.entries(JSON.parse(text).packages as Record<string, { version?: string }>).filter(([at]) => at !== '' && at !== 'node_modules/@getforma/router').map(([at, { version }]) => `${at} ${version}`);

describe.each(['native-router', 'dashboard'] as const)('FORMA-680, %s', (template) => {
  it('a new app installs with npm ci, has router 3.2.1, and no finding', async () => {
    const name = `new-${template}`;
    const made = await newCommand.run({ name, template }, ctx(work));
    expect(made).toMatchObject({ exit: 0, data: { files: [`${name}/admin/package.json`, `${name}/admin/package-lock.json`] } });
    const app = path.join(work, name);
    const before = lock(app);
    npm(['ci', ...QUIET], path.join(app, 'admin'));
    expect(lock(app)).toBe(before);
    expect([installed(app, 'router'), installed(app, 'core'), installed(app, 'build')]).toEqual(['3.2.1', '3.2.0', '3.2.0']);
    expect(await check(app)).toMatchObject({ exit: 0, data: { ok: true, total: 0, diagnostics: [], layers: { lint: 'ran', types: 'ran' } } });
    expect((await call(await connect(app), 'check')).structuredContent).toMatchObject({ ok: true, total: 0 });
    expect(routerLines(app)).toEqual([]);
  }, 600_000);

  it("create-app's own has the note, and its command, as printed, brings 3.2.1 and changes no other package", async () => {
    const app = path.join(work, `app-${template}`);
    run(process.execPath, [createAppBin(), path.basename(app), '--template', template], work);
    npm(['ci', ...QUIET], path.join(app, 'admin'));
    expect(installed(app, 'router')).toBe('3.2.0');
    expect(await check(app)).toMatchObject({ exit: 0, data: { ok: true, total: 1, diagnostics: [{ code: 'CHECK-105', severity: 'note', file: 'admin/package.json' }] } });
    expect((await call(await connect(app), 'check')).structuredContent).toMatchObject({ ok: true, total: 1, diagnostics: [{ code: 'CHECK-105' }] });
    expect(routerLines(app)).toHaveLength(1);

    // As in an app that has the CLI: npm's first own install lays the starter's lockfile out its way.
    npm(['i', '-D', '-E', '@getforma/cli@3.2.7', ...QUIET], path.join(app, 'admin'));
    const before = lock(app);
    const command = /^Run `npm ([^`]+)`/.exec((await check(app)).data.diagnostics[0].fix)?.[1];
    expect(command).toBe('--prefix admin i @getforma/router@3.2.1');
    npm([...command!.split(' '), ...QUIET], app);
    expect(installed(app, 'router')).toBe('3.2.1');
    expect(others(lock(app))).toEqual(others(before));
    expect(await check(app)).toMatchObject({ exit: 0, data: { ok: true, total: 0 } });
    expect(routerLines(app)).toEqual([]);
  }, 600_000);
});

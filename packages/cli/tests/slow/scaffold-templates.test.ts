// Slow suite (npm run test:slow): `forma add page --write` and `forma add
// island --write` on copies of the published 3.2.0 templates, then `forma check` and `forma verify full`
// (FORMA-379, plan step 6.1, P6's "verified when"). Scaffolded with
// @getforma/create-app@3.2.0 and installed with `npm ci --ignore-scripts` in a
// temp directory, never inside the repository; needs the npm registry and
// cargo. FORMA_CLI_SLOW_WORK=<dir> keeps and reuses the apps and the cargo
// target between runs (under <dir>/scaffold). Each test adds its page to a
// fresh copy of the template and removes the copy afterwards.

import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { addCommand } from '../../src/commands/scaffold.js';
import { verifyCommand } from '../../src/commands/verify.js';
import { ownVersion } from '../../src/core/versions.js';

const TEMPLATES = ['minimal', 'native-router'] as const;
type Template = (typeof TEMPLATES)[number];
/** What check finds in a starter as it comes: create-app 3.2.0 makes native-router with router 3.2.0 (FORMA-680). */
const OWN = { minimal: [], 'native-router': [{ code: 'CHECK-105', severity: 'note' }] };

const keep = process.env.FORMA_CLI_SLOW_WORK;
const work = keep ? path.join(path.resolve(keep), 'scaffold') : mkdtempSync(path.join(tmpdir(), 'forma-cli-scaffold-'));
const targetDir = path.join(work, 'cargo-target');
const base = {} as Record<Template, string>;
const copies: string[] = [];

const env: NodeJS.ProcessEnv = { ...process.env, CARGO_TARGET_DIR: targetDir, CARGO_BUILD_JOBS: process.env.CARGO_BUILD_JOBS ?? '4' };

function npm(args: string[], cwd: string): void {
  const e = {
    ...process.env,
    GIT_AUTHOR_NAME: 'forma-cli-test',
    GIT_AUTHOR_EMAIL: 'forma-cli-test@example.invalid',
    GIT_COMMITTER_NAME: 'forma-cli-test',
    GIT_COMMITTER_EMAIL: 'forma-cli-test@example.invalid',
  };
  const cli = process.env.npm_execpath;
  const r =
    cli && /\.[cm]?js$/.test(cli)
      ? spawnSync(process.execPath, [cli, ...args], { cwd, env: e, encoding: 'utf8', timeout: 300_000 })
      : spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, { cwd, env: e, encoding: 'utf8', timeout: 300_000, shell: process.platform === 'win32' });
  if (r.status !== 0) throw new Error(`npm ${args.join(' ')} failed in ${cwd}: ${r.error ?? ''}\n${r.stdout}\n${r.stderr}`);
}

function scaffold(template: Template): string {
  const root = path.join(work, `app-${template}`);
  const admin = path.join(root, 'admin');
  if (!existsSync(path.join(admin, 'node_modules', '@getforma', 'core', 'package.json'))) {
    rmSync(root, { recursive: true, force: true });
    npm(['exec', '--yes', '--', '@getforma/create-app@3.2.0', `app-${template}`, '--template', template], work);
    npm(['ci', '--ignore-scripts', '--no-audit', '--no-fund'], admin);
  }
  return realpathSync.native(root);
}

/** A fresh copy of a scaffolded app (node_modules included), removed after the suite. */
function copy(template: Template): string {
  const dest = path.join(work, `copy-${template}-${copies.length}`);
  rmSync(dest, { recursive: true, force: true });
  cpSync(base[template], dest, { recursive: true, verbatimSymlinks: true, filter: (src) => !src.includes(`${path.sep}admin${path.sep}dist`) });
  copies.push(dest);
  return realpathSync.native(dest);
}

beforeAll(() => {
  mkdirSync(work, { recursive: true });
  for (const t of TEMPLATES) base[t] = scaffold(t);
}, 900_000);

// Windows holds a program that has just ended for a moment longer.
afterAll(() => {
  for (const dir of copies) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  if (!keep) rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

describe('forma add --write, then check and verify full, on the 3.2.0 templates', () => {
  for (const template of TEMPLATES) {
    it(`${template}: P6's settings page with props and an island; check clean, verify full exit 0`, async () => {
      const app = copy(template);
      const added = await addCommand.run(
        { kind: 'page', name: 'settings', route: '/settings', props: 'theme:String,count:u32', island: 'Toggle', write: true },
        { cwd: app, cliVersion: ownVersion() },
      );
      // With the app's own toolchain, the check in the answer has its three layers.
      expect(added).toMatchObject({ exit: 0, data: { written: true, check: { diagnostics: OWN[template], layers: { compiler: 'ran', lint: 'ran', types: 'ran' } } } });
      const island = await addCommand.run({ kind: 'island', name: 'Clock', page: 'settings', write: true }, { cwd: app, cliVersion: ownVersion() });
      expect(island).toMatchObject({ exit: 0, data: { written: true, check: { diagnostics: OWN[template] } } });
      const checked = await checkCommand.run({}, { cwd: path.join(app, 'admin'), cliVersion: ownVersion() });
      expect(checked.data.diagnostics).toMatchObject(OWN[template]);
      expect(checked.exit).toBe(0);
      const verified = await verifyCommand.run({ level: 'full' }, { cwd: path.join(app, 'admin'), cliVersion: ownVersion(), env });
      expect(verified.data.diagnostics).toEqual([]);
      expect(verified.exit).toBe(0);
      expect(verified.data.steps).toEqual({ build: 'ok', dist: 'ok', cargo: 'ok', bind: 'ok', pages: 'ok' });
    }, 900_000);
  }

  for (const [template, page] of [['minimal', 'about'], ['minimal', 'home'], ['native-router', 'about'], ['native-router', 'home']] as const) {
    it(`${template}: an island in its page ${page}; check clean, verify full exit 0`, async () => {
      const app = copy(template);
      const added = await addCommand.run({ kind: 'island', name: 'Clock', page, write: true }, { cwd: app, cliVersion: ownVersion() });
      expect(added).toMatchObject({ exit: 0, data: { written: true, check: { diagnostics: OWN[template] } } });
      const verified = await verifyCommand.run({ level: 'full' }, { cwd: app, cliVersion: ownVersion(), env });
      expect(verified.data.diagnostics).toEqual([]);
      expect(verified.exit).toBe(0);
    }, 900_000);
  }

  it('minimal: every props type, a keyword field, a nested route and no island; check clean, verify full exit 0', async () => {
    const app = copy('minimal');
    const added = await addCommand.run(
      { kind: 'page', name: 'user_settings', route: '/user/settings', props: 'userName:string,type:String,ratio:number,on:boolean,big:i64,small:u8', write: true },
      { cwd: app, cliVersion: ownVersion() },
    );
    expect(added.exit).toBe(0);
    const checked = await checkCommand.run({}, { cwd: app, cliVersion: ownVersion() });
    expect(checked.data.diagnostics).toEqual([]);
    const verified = await verifyCommand.run({ level: 'full' }, { cwd: app, cliVersion: ownVersion(), env });
    expect(verified.data.diagnostics).toEqual([]);
    expect(verified.exit).toBe(0);
    expect(verified.data.done).toBe(true);
    expect(verified.data.info).toContain('server: started in the app root and listened on loopback; 3 GETs');
  }, 900_000);

  it('minimal: a name beside the imported ones (a use-path module, D60) still passes cargo check after --write', async () => {
    const app = copy('minimal');
    const added = await addCommand.run({ kind: 'page', name: 'routing', route: '/routing', write: true }, { cwd: app, cliVersion: ownVersion() });
    expect(added.exit).toBe(0);
    // The copy has no admin/dist; RustEmbed only needs the folder to exist for cargo check.
    mkdirSync(path.join(app, 'admin', 'dist'), { recursive: true });
    const cargo = spawnSync('cargo', ['check', '--quiet'], { cwd: app, env, encoding: 'utf8', timeout: 900_000 });
    expect(cargo.status, cargo.stderr).toBe(0);
  }, 900_000);
});

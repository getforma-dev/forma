// Slow suite (npm run test:slow; the cli CI job runs it): `forma verify` on
// copies of the published 3.2.0 templates, scaffolded in a temp directory with
// @getforma/create-app@3.2.0 and installed with `npm ci --ignore-scripts`, never
// inside the repository. Needs the npm registry and cargo (crates.io on the
// first run). The three apps share one CARGO_TARGET_DIR, so the dependencies
// compile once.
//
// Faults are planted with spike 0.2's edits (packages/cli/spikes/verify.mjs) and
// restored after each test. FORMA_CLI_SLOW_WORK=<dir> keeps and reuses the
// scaffolded apps and the target dir between runs (under <dir>/verify).

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { run } from '../../src/cli.js';
import { VERIFY_NEXT, pidfileFor, verifyCommand } from '../../src/commands/verify.js';
import { groupAlive, lockFor, readPidfile } from '../../src/core/exec.js';
import { toJson, UNTRUSTED_BANNER, type VerifyData } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';

const TEMPLATES = ['minimal', 'native-router', 'dashboard'] as const;
type Template = (typeof TEMPLATES)[number];

const keep = process.env.FORMA_CLI_SLOW_WORK;
// Its own folder under a kept work dir: the check suite seeds the same templates in parallel.
const work = keep ? path.join(path.resolve(keep), 'verify') : mkdtempSync(path.join(tmpdir(), 'forma-cli-verify-'));
const targetDir = path.join(work, 'cargo-target');
const apps = {} as Record<Template, string>;
const restore = new Map<string, string>();
const BIN = fileURLToPath(new URL('../../bin/forma.js', import.meta.url));

const env = (extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({
  ...process.env,
  CARGO_TARGET_DIR: targetDir,
  CARGO_BUILD_JOBS: process.env.CARGO_BUILD_JOBS ?? '4',
  ...extra,
});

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

/** Replaces `from` with `to` in an app file, remembering what to put back. */
function plant(app: string, rel: string, from: string, to: string): void {
  const file = path.join(app, rel);
  const text = readFileSync(file, 'utf8');
  if (!restore.has(file)) restore.set(file, text);
  if (!text.includes(from)) throw new Error(`anchor not found in ${rel}: ${from}`);
  writeFileSync(file, text.replace(from, to));
}

// Spike 0.2's drift edits (spikes/verify.mjs): the page gets its own props type,
// so the drift reaches the binary instead of the island's BUILD-610.
const HOME = 'admin/src/home/app.tsx';
const MAIN = 'src/main.rs';
const pageOnly = (app: string, fields: string) => {
  plant(app, HOME, 'type HomeProps = { count: number };', `type HomeProps = { count: number };\ntype HomePageProps = { ${fields} };`);
  plant(app, HOME, 'function Home(props: HomeProps)', 'function Home(props: HomePageProps)');
};
const rustField = (app: string, decl: string, init: string) => {
  plant(app, MAIN, 'struct HomeProps {\n    count: u32,\n}', `struct HomeProps {\n    count: u32,\n    ${decl},\n}`);
  plant(app, MAIN, 'HomeProps { count: 7 }', `HomeProps { count: 7, ${init} }`);
};

async function verify(app: string, level: 'build' | 'full', extra: NodeJS.ProcessEnv = {}): Promise<{ exit: number; data: VerifyData }> {
  return verifyCommand.run({ level }, { cwd: app, cliVersion: ownVersion(), env: env(extra) });
}

const codes = (data: VerifyData) => data.diagnostics.map((d) => `${d.severity} ${d.code}`);

beforeAll(() => {
  mkdirSync(work, { recursive: true });
  for (const t of TEMPLATES) apps[t] = scaffold(t);
}, 900_000);

afterEach(() => {
  for (const [file, text] of restore) writeFileSync(file, text);
  restore.clear();
});

afterAll(() => {
  if (!keep) rmSync(work, { recursive: true, force: true });
});

describe('forma verify full on the published 3.2.0 templates', () => {
  it('clean minimal: exit 0, done, every GET 200, dist ssr', async () => {
    const r = await verify(apps.minimal, 'full');
    expect(codes(r.data)).toEqual([]);
    expect(r.exit).toBe(0);
    expect(r.data).toMatchObject({ done: true, ok: true, stale: false, dist_mode: 'ssr', schema: 'forma-verify/1' });
    expect(r.data.steps).toEqual({ build: 'ok', dist: 'ok', cargo: 'ok', bind: 'ok', pages: 'ok' });
    expect(r.data.info).toContain('server: started in the app root and listened on loopback; 2 GETs');
    expect(Object.keys(r.data).slice(0, 2)).toEqual(['done', 'next']);
    expect(verifyCommand.text(r.data).split('\n')[0]).toBe(UNTRUSTED_BANNER);
    expect(existsSync(pidfileFor(apps.minimal))).toBe(false);
  }, 900_000);

  it('clean native-router: the layout owner gets no GET, the navigation Accept goes to its pages', async () => {
    const r = await verify(apps['native-router'], 'full');
    expect(codes(r.data)).toEqual([]);
    expect(r.exit).toBe(0);
    expect(r.data.done).toBe(true);
    // '/' and '/about', each with and without the navigation Accept; '/_layout' skipped.
    expect(r.data.info).toContain('server: started in the app root and listened on loopback; 4 GETs');
  }, 900_000);

  it("clean dashboard: its declared browser '/' is no CLI-007, and the dist is stated browser", async () => {
    const r = await verify(apps.dashboard, 'full');
    expect(codes(r.data)).toEqual([]);
    expect(r.exit).toBe(0);
    expect(r.data).toMatchObject({ done: true, dist_mode: 'browser' });
  }, 900_000);

  it('TS-extra drift gives BIND-101 with route, path and both locations', async () => {
    pageOnly(apps.minimal, 'count: number; label: string');
    const r = await verify(apps.minimal, 'full');
    expect(r.exit).toBe(2);
    expect(r.data.done).toBe(false);
    expect(codes(r.data)).toEqual(['error BIND-101']);
    expect(r.data.diagnostics[0]).toMatchObject({
      layer: 'bind',
      route: '/',
      prop_path: 'label',
      file: 'admin/src/home/app.tsx',
      ts: { file: 'admin/src/home/app.tsx', line: 4, col: 39 },
      rust: { file: 'src/main.rs', line: 20, col: 8 },
      title: 'TypeScript field missing from Rust',
    });
    expect(r.data.steps).toMatchObject({ bind: 'failed', pages: 'skipped' });
    expect(r.data.next).toContain(VERIFY_NEXT.onePage);
    expect(toJson(r.data)).not.toContain(apps.minimal);
  }, 900_000);

  it('snake_case in TS is the casing trap: BIND-101 naming the camelCased Rust field', async () => {
    pageOnly(apps.minimal, 'count: number; done_count: number');
    rustField(apps.minimal, 'done_count: u32', 'done_count: 1');
    const r = await verify(apps.minimal, 'full');
    expect(r.exit).toBe(2);
    expect(codes(r.data)).toEqual(['error BIND-101']);
    expect(r.data.diagnostics[0].prop_path).toBe('done_count');
    expect(r.data.diagnostics[0].message).toContain('"doneCount"');
  }, 900_000);

  it('Rust-extra gives a BIND-201 warning and still passes', async () => {
    rustField(apps.minimal, 'extra: u32', 'extra: 1');
    const r = await verify(apps.minimal, 'full');
    expect(codes(r.data)).toEqual(['warning BIND-201']);
    expect(r.data.diagnostics[0]).toMatchObject({ route: '/', prop_path: 'extra', ts: null, rust: { file: 'src/main.rs' } });
    expect(r.exit).toBe(0);
    expect(r.data).toMatchObject({ done: true, ok: true });
  }, 900_000);

  it('minimal with the dist npm run build makes gives CLI-007 and states the browser dist', async () => {
    // build:ssr made to run what `npm run build` runs: the browser-mode dist
    // reaches the dist level (verify itself always runs build:ssr).
    plant(apps.minimal, 'admin/package.json', '"build:ssr": "tsx build.ts --ssr --strict"', '"build:ssr": "tsx build.ts --strict"');
    const r = await verify(apps.minimal, 'full');
    expect(r.exit).toBe(2);
    expect(codes(r.data)).toEqual(['error CLI-007', 'error CLI-007']);
    expect(r.data.diagnostics.map((d) => d.route)).toEqual(['/', '/about']);
    expect(r.data).toMatchObject({ done: false, dist_mode: 'browser', steps: { build: 'ok', dist: 'failed' } });
    expect(r.data.next).toContain(VERIFY_NEXT.ssrBuild);
  }, 900_000);

  it('FORMA_CLI_NO_EXEC=1 refuses with CLI-005 and runs nothing', async () => {
    let out = '';
    const io = { stdout: { write: (s: string) => (out += s) }, stderr: { write: () => true } };
    const exit = await run(['verify', 'full', '--json'], { cwd: apps.minimal, env: env({ FORMA_CLI_NO_EXEC: '1' }), reexec: false, ...io });
    expect(exit).toBe(2);
    expect(JSON.parse(out)).toMatchObject({ code: 'CLI-005', ok: false });
  });
});

describe('forma verify build', () => {
  it('passes on a clean app, is never done, and points at verify full', async () => {
    const r = await verify(apps.minimal, 'build');
    expect(r.exit).toBe(0);
    expect(r.data).toMatchObject({ done: false, ok: true, level: 'build', steps: { build: 'ok' } });
    expect(r.data.next).toEqual([VERIFY_NEXT.full]);
  }, 300_000);

  it('parses a planted BUILD-8xx', async () => {
    plant(apps.minimal, 'admin/build.ts', "app: 'app-minimal'", "app: 'Bad_Name'");
    const r = await verify(apps.minimal, 'build');
    expect(r.exit).toBe(2);
    expect(codes(r.data)).toEqual(['error BUILD-815']);
    expect(r.data.diagnostics[0].layer).toBe('build');
  }, 300_000);

  it('reports a strict BUILD-610 once, at its place, and leaves the old dist', async () => {
    plant(apps.minimal, HOME, 'type HomeProps = { count: number };', 'type HomeProps = { count: number; label: string };');
    const r = await verify(apps.minimal, 'full');
    expect(r.exit).toBe(2);
    expect(r.data.diagnostics.map((d) => `${d.code} ${d.file}:${d.line}:${d.column} ${d.message}`)).toEqual([
      'BUILD-610 admin/src/home/app.tsx:28:8 missing declared island input label',
    ]);
    expect(r.data.steps).toEqual({ build: 'failed' });
    expect(r.data.info).toContain('a failed build leaves the previous admin/dist in place; nothing after the build ran');
  }, 300_000);
});

describe('one verify per app', () => {
  it('a second verify while the first is in cargo refuses with CLI-013 (exit 3), and the first finishes untouched', async () => {
    const app = apps.minimal;
    // Force cargo to compile the app crate, so the first run is in cargo for a while.
    plant(app, MAIN, 'struct HomeProps {', `// ${Date.now()}\nstruct HomeProps {`);
    const first = spawn(process.execPath, [BIN, 'verify', 'full', '--json'], { cwd: app, env: env(), stdio: ['ignore', 'pipe', 'pipe'] });
    let firstOut = '';
    first.stdout!.on('data', (d) => (firstOut += d));
    first.stderr!.resume();
    const firstExit = new Promise<number | null>((resolve) => first.on('exit', (code) => resolve(code)));
    const pidfile = pidfileFor(app);
    const until = Date.now() + 120_000;
    let sawCargo = false;
    while (!sawCargo && Date.now() < until) {
      sawCargo = (readPidfile(pidfile)?.groups ?? []).some((g) => g.command === 'cargo');
      if (!sawCargo) await new Promise((r) => setTimeout(r, 50));
    }
    expect(sawCargo).toBe(true);
    const cargoGroups = readPidfile(pidfile)!.groups.filter((g) => g.command === 'cargo');

    let out = '';
    const io = { stdout: { write: (s: string) => (out += s) }, stderr: { write: () => true } };
    const exit = await run(['verify', 'full', '--json'], { cwd: app, env: env(), reexec: false, ...io });
    expect(exit).toBe(3);
    const refusal = JSON.parse(out) as { code: string; next: string[]; pid: number };
    expect(refusal).toMatchObject({ code: 'CLI-013', ok: false, pid: first.pid });
    // The first run holds the start lock for its whole run: the way out for a reused pid is to delete the lock.
    expect(refusal.next).toEqual([VERIFY_NEXT.busy(first.pid!, 'target/forma-cli/verify.pid.lock')]);
    // The first run's cargo was not stopped, and its pidfile is still its own.
    for (const g of cargoGroups) expect(groupAlive(g.pgid) || readPidfile(pidfile)?.groups.every((x) => x.pgid !== g.pgid)).toBe(true);
    const still = readPidfile(pidfile);
    if (still) expect(still.owner).toBe(first.pid);

    expect(await firstExit).toBe(0);
    const data = JSON.parse(firstOut) as VerifyData;
    expect(codes(data)).toEqual([]);
    expect(data).toMatchObject({ done: true, ok: true, steps: { build: 'ok', dist: 'ok', cargo: 'ok', bind: 'ok', pages: 'ok' } });
    expect(existsSync(pidfile)).toBe(false);
    expect(existsSync(lockFor(pidfile))).toBe(false);
  }, 900_000);
});

// Windows has no process groups: groupAlive sees only a leader there, so the
// "no survivor" assertion below could not see cargo's rustc children.
describe.skipIf(process.platform === 'win32')('verify lifecycle on a real app (POSIX)', () => {
  it('kill -9 of the CLI mid-cargo leaves no process, and the next run passes', async () => {
    const app = apps.minimal;
    // Force cargo to compile the app crate so there is a cargo to kill.
    plant(app, MAIN, 'struct HomeProps {', `// ${Date.now()}\nstruct HomeProps {`);
    const cli = spawn(process.execPath, [BIN, 'verify', 'full'], { cwd: app, env: env(), stdio: 'ignore', detached: true });
    const pidfile = pidfileFor(app);
    const pgids = new Set<number>();
    const until = Date.now() + 120_000;
    let sawCargo = false;
    while (!sawCargo && Date.now() < until) {
      const data = readPidfile(pidfile);
      for (const g of data?.groups ?? []) pgids.add(g.pgid);
      sawCargo = (data?.groups ?? []).some((g) => g.command === 'cargo');
      if (!sawCargo) await new Promise((r) => setTimeout(r, 50));
    }
    expect(sawCargo).toBe(true);
    process.kill(cli.pid!, 'SIGKILL');
    const gone = Date.now() + 8_000;
    while ([...pgids].some((g) => groupAlive(g)) && Date.now() < gone) await new Promise((r) => setTimeout(r, 100));
    expect([...pgids].filter((g) => groupAlive(g))).toEqual([]);

    const next = await verify(app, 'full');
    expect(codes(next.data)).toEqual([]);
    expect(next.exit).toBe(0);
    expect(next.data.info.some((l) => l.includes('target lock'))).toBe(false);
  }, 900_000);
});

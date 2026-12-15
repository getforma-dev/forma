#!/usr/bin/env node
// Spike 0.2 (FORMA-373, plan step 0.2): `verify full` on unchanged published 3.2.0 apps.
// Throwaway. Measures what `forma verify full` (plan section 5) must rely on:
// build, cargo, FORMA_LISTENING, GETs, BIND drift text, browser-mode dist, and
// process cleanup. Results go to <work>/results/*.json; REPORT-0.2.md quotes them.
//
//   node packages/cli/spikes/verify.mjs all --work <dir>        scaffold (if absent) and run everything
//   node packages/cli/spikes/verify.mjs smoke <app> [--label L] frontend build, cargo build, serve, GET, kill
//   node packages/cli/spikes/verify.mjs ts-edit <minimal-app>   does a TS-only edit need cargo?
//   node packages/cli/spikes/verify.mjs drift <minimal-app>     planted props drift, exact stderr
//   node packages/cli/spikes/verify.mjs browser-mode <minimal-app>
//   node packages/cli/spikes/verify.mjs orphans <app> --work <dir>
//
// Never binds a fixed port (FORMA_PORT=0). Kills only process groups it created.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SELF = fileURLToPath(import.meta.url);
const TEMPLATES = ['minimal', 'native-router', 'dashboard'];
const CREATE_APP = '@getforma/create-app@3.2.0';
const NAV_ACCEPT = 'application/vnd.forma.navigation+json';
const now = () => performance.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cargoEnv = () => ({ ...process.env, CARGO_BUILD_JOBS: process.env.CARGO_BUILD_JOBS ?? '4', CARGO_TERM_COLOR: 'never' });

function arg(name, dflt) {
  const i = process.argv.indexOf(name);
  return i === -1 ? dflt : process.argv[i + 1];
}

function crateName(app) {
  const m = fs.readFileSync(path.join(app, 'Cargo.toml'), 'utf8').match(/^name\s*=\s*"([^"]+)"/m);
  return m[1];
}

// Run a command to completion with argv arrays (never a shell), in its own group,
// capturing output. Returns {code, signal, ms, stdout, stderr}.
function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const t0 = now();
    const child = spawn(cmd, args, { cwd: opts.cwd, env: opts.env ?? process.env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    let timer;
    if (opts.timeoutMs) timer = setTimeout(() => killGroup(child.pid, 'SIGKILL'), opts.timeoutMs);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, ms: Math.round(now() - t0), stdout, stderr });
    });
  });
}

function killGroup(pgid, sig = 'SIGTERM') {
  try {
    process.kill(-pgid, sig);
    return true;
  } catch (e) {
    if (e.code === 'ESRCH') return false;
    throw e;
  }
}
function groupAlive(pgid) {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (e) {
    return e.code !== 'ESRCH';
  }
}
function psGroup(pgid) {
  const out = spawnSync('ps', ['-axo', 'pid=,ppid=,pgid=,stat=,command='], { encoding: 'utf8' }).stdout;
  return out
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const [pid, ppid, g, stat, ...cmd] = l.split(/\s+/);
      return { pid: +pid, ppid: +ppid, pgid: +g, stat, command: cmd.join(' ').slice(0, 160) };
    })
    .filter((p) => p.pgid === pgid);
}

// ---- frontend build ----
async function frontendBuild(app, which) {
  const admin = path.join(app, 'admin');
  const pkg = JSON.parse(fs.readFileSync(path.join(admin, 'package.json'), 'utf8'));
  const script = which ?? (pkg.scripts['build:ssr'] ? 'build:ssr' : 'build');
  // npm through the running node, argv array (plan: exec.ts, never shell:true).
  const npmCli = path.join(path.dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js');
  const r = await run(process.execPath, [npmCli, 'run', script], { cwd: admin, timeoutMs: 300_000 });
  return { script, code: r.code, ms: r.ms, stderrTail: r.stderr.slice(-2000), stdoutTail: r.stdout.slice(-1200) };
}

// ---- cargo build ----
async function cargoBuild(app, extra = []) {
  const r = await run('cargo', ['build', '--locked', '--message-format=json', ...extra], { cwd: app, env: cargoEnv(), timeoutMs: 900_000 });
  const msgs = r.stdout.split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));
  const artifacts = msgs.filter((m) => m.reason === 'compiler-artifact');
  const name = crateName(app);
  const own = artifacts.find((a) => a.target?.name === name.replace(/-/g, '_') || a.target?.name === name);
  const errors = msgs.filter((m) => m.reason === 'compiler-message' && m.message.level === 'error').map((m) => m.message.rendered);
  return {
    code: r.code,
    ms: r.ms,
    artifacts: artifacts.length,
    recompiled: artifacts.filter((a) => !a.fresh).map((a) => a.target.name),
    ownFresh: own?.fresh ?? null,
    errors,
    stderrTail: r.stderr.slice(-1500),
  };
}

// ---- serve, GET, tree kill ----
function manifestRoutes(app) {
  const p = path.join(app, 'admin', 'dist', 'manifest.json');
  const m = JSON.parse(fs.readFileSync(p, 'utf8'));
  const routes = Object.entries(m.routes ?? {}).map(([pattern, r]) => ({ pattern, mode: r.mode ?? null, ir: r.ir ?? null }));
  return { manifest: m, routes };
}

async function serve(app, { gets = true, extraPaths = [], accept = null } = {}) {
  const bin = path.join(app, 'target', 'debug', crateName(app));
  const env = { ...process.env, FORMA_PORT: '0', FORMA_HOST: '127.0.0.1' };
  const t0 = now();
  const child = spawn(bin, [], { cwd: app, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  let exited = null;
  let listening = null;
  let stderrAtListen = null;
  child.stdout.on('data', (d) => (stdout += d));
  child.stderr.on('data', (d) => (stderr += d));
  const exitP = new Promise((res) => child.on('exit', (code, signal) => res((exited = { code, signal, ms: Math.round(now() - t0) }))));
  const deadline = Date.now() + 20_000;
  while (!exited && Date.now() < deadline) {
    const m = stdout.match(/^FORMA_LISTENING (http:\/\/(\S+))$/m);
    if (m) {
      listening = { line: m[0], url: m[1], addr: m[2], ms: Math.round(now() - t0) };
      stderrAtListen = stderr;
      break;
    }
    await sleep(10);
  }
  const result = { pid: child.pid, listening, exit: null, stdout: '', stderr: '', gets: [] };
  if (listening) {
    const host = listening.addr.replace(/:\d+$/, '');
    result.loopback = host === '127.0.0.1' || host === '[::1]';
    if (gets) {
      const { routes } = manifestRoutes(app);
      const paths = routes.filter((r) => !/[{}:*]/.test(r.pattern)).map((r) => r.pattern);
      for (const p of [...new Set([...paths, ...extraPaths])]) {
        for (const acc of accept ? [null, accept] : [null]) {
          const t = now();
          try {
            const res = await fetch(listening.url + p, { redirect: 'manual', headers: acc ? { accept: acc } : {}, signal: AbortSignal.timeout(5000) });
            const body = await res.text();
            result.gets.push({ path: p, accept: acc, status: res.status, type: res.headers.get('content-type'), bytes: body.length, ms: Math.round(now() - t), bodyHead: body.slice(0, 120) });
            result.gets.at(-1).body = body;
          } catch (e) {
            result.gets.push({ path: p, accept: acc, error: String(e) });
          }
        }
      }
    }
    killGroup(child.pid, 'SIGTERM');
    const t = setTimeout(() => killGroup(child.pid, 'SIGKILL'), 2000);
    await exitP;
    clearTimeout(t);
    result.groupGoneAfterKill = !groupAlive(child.pid);
  } else if (!exited) {
    killGroup(child.pid, 'SIGKILL');
    await exitP;
  } else {
    await exitP;
  }
  await sleep(50); // let pipes drain
  result.exit = exited;
  result.stdout = stdout;
  result.stderr = stderr;
  result.stderrBeforeListen = stderrAtListen;
  result.failedBeforeListening = !listening;
  return result;
}

const strip = (s) => s.replace(/\x1b\[[0-9;]*m/g, '');
function slimServe(s) {
  return { ...s, stdoutHasAnsi: /\x1b\[/.test(s.stdout), stderrHasAnsi: /\x1b\[/.test(s.stderr), gets: s.gets.map(({ body, ...g }) => g), stderr: strip(s.stderr).slice(0, 4000), stdout: strip(s.stdout).slice(0, 2000), stderrBeforeListen: s.stderrBeforeListen && strip(s.stderrBeforeListen).slice(0, 2000) };
}

// ---- smoke ----
async function smoke(app, label = 'run') {
  const fe = await frontendBuild(app);
  const cargo = await cargoBuild(app);
  const srv = cargo.code === 0 ? await serve(app, { accept: NAV_ACCEPT }) : null;
  const { manifest } = manifestRoutes(app);
  return { app: path.basename(app), label, frontend: fe, cargo, serve: srv && slimServe(srv), manifestRoutes: manifest.routes && Object.fromEntries(Object.entries(manifest.routes).map(([k, v]) => [k, { mode: v.mode, ir: v.ir ?? null, js: v.js }])), manifestTopKeys: Object.keys(manifest) };
}

// ---- edit helpers ----
function withEdits(edits, fn) {
  const saved = edits.map((e) => [e.file, fs.readFileSync(e.file, 'utf8')]);
  for (const e of edits) {
    const src = fs.readFileSync(e.file, 'utf8');
    if (!src.includes(e.from)) throw new Error(`anchor not found in ${e.file}: ${e.from}`);
    fs.writeFileSync(e.file, src.replace(e.from, e.to));
  }
  return fn().finally(() => {
    for (const [f, s] of saved) fs.writeFileSync(f, s);
  });
}

// ---- TS-only edit: does dist change need cargo? ----
async function tsEdit(app) {
  const file = path.join(app, 'admin/src/home/app.tsx');
  const marker = `TS-ONLY-MARKER-${Date.now()}`;
  const before = await cargoBuild(app);
  const out = await withEdits([{ file, from: 'Rust server, TypeScript frontend', to: `${marker} Rust server, TypeScript frontend` }], async () => {
    const fe = await frontendBuild(app);
    const s1 = await serve(app, { gets: true });
    const servedWithoutCargo = s1.gets.find((g) => g.path === '/')?.body?.includes(marker) ?? false;
    const cargo = await cargoBuild(app);
    const s2 = await serve(app, { gets: true });
    const servedAfterCargo = s2.gets.find((g) => g.path === '/')?.body?.includes(marker) ?? false;
    return { frontend: { code: fe.code, ms: fe.ms }, servedWithoutCargo, firstGets: slimServe(s1).gets, cargoAfterEdit: { code: cargo.code, ms: cargo.ms, recompiled: cargo.recompiled, ownFresh: cargo.ownFresh }, servedAfterCargo };
  });
  await frontendBuild(app); // restore dist
  return { preCargo: { ms: before.ms, recompiled: before.recompiled }, ...out };
}

// ---- drift ----
const HOME = (app) => path.join(app, 'admin/src/home/app.tsx');
const MAIN = (app) => path.join(app, 'src/main.rs');
// The template's HomeProps type is shared by the page and the Counter island, so a
// field added to it is first refused by the build (BUILD-610, island input). The
// page-only cases give Home its own type so the drift reaches the binary.
const pageOnly = (app, fields) => [
  { file: HOME(app), from: 'type HomeProps = { count: number };', to: `type HomeProps = { count: number };\ntype HomePageProps = { ${fields} };` },
  { file: HOME(app), from: 'function Home(props: HomeProps)', to: 'function Home(props: HomePageProps)' },
];
const rustField = (app, decl, init) => [
  { file: MAIN(app), from: 'struct HomeProps {\n    count: u32,\n}', to: `struct HomeProps {\n    count: u32,\n    ${decl},\n}` },
  { file: MAIN(app), from: 'HomeProps { count: 7 }', to: `HomeProps { count: 7, ${init} }` },
];
const DRIFT = [
  {
    id: 'ts-field-shared-with-island',
    note: 'TS HomeProps (shared by page and Counter island) gains `label: string`; Rust unchanged',
    edits: (app) => [{ file: HOME(app), from: 'type HomeProps = { count: number };', to: 'type HomeProps = { count: number; label: string };' }],
  },
  {
    id: 'ts-field-missing-in-rust',
    note: 'Page-only TS props gain `label: string`; Rust HomeProps unchanged',
    edits: (app) => pageOnly(app, 'count: number; label: string'),
  },
  {
    id: 'rust-field-missing-in-ts',
    note: 'Rust HomeProps gains `extra: u32` (and the handler sets it); TS unchanged',
    edits: (app) => rustField(app, 'extra: u32', 'extra: 1'),
  },
  {
    id: 'camel-vs-snake',
    note: 'Page-only TS `doneCount: number`, Rust `done_count: u32`, no rename (expected to match: the derive camelCases)',
    edits: (app) => [...pageOnly(app, 'count: number; doneCount: number'), ...rustField(app, 'done_count: u32', 'done_count: 1')],
  },
  {
    id: 'snake-in-ts',
    note: 'Page-only TS `done_count: number`, Rust `done_count: u32` (derive camelCases it to doneCount), no rename',
    edits: (app) => [...pageOnly(app, 'count: number; done_count: number'), ...rustField(app, 'done_count: u32', 'done_count: 1')],
  },
  {
    id: 'type-mismatch',
    note: 'TS `count: string`, Rust `count: u32` (extra case)',
    edits: (app) => [{ file: HOME(app), from: 'type HomeProps = { count: number };', to: 'type HomeProps = { count: string };' }],
  },
];

async function drift(app) {
  const results = [];
  const only = arg('--case', null);
  for (const c of DRIFT.filter((c) => !only || only.split(',').includes(c.id))) {
    const r = await withEdits(c.edits(app), async () => {
      const distBefore = manifestRoutes(app).manifest.build;
      const fe = await frontendBuild(app);
      const distAfter = fs.existsSync(path.join(app, 'admin/dist/manifest.json')) ? manifestRoutes(app).manifest.build : null;
      const cargo = await cargoBuild(app);
      // Serve even after a failed frontend build: shows what a verify that ignored the build exit would see.
      const srv = cargo.code === 0 ? await serve(app, { gets: true }) : null;
      return { id: c.id, note: c.note, distBefore, distAfter, distUnchangedAfterFailedBuild: fe.code !== 0 ? distBefore === distAfter : undefined, frontend: { code: fe.code, ms: fe.ms, stderrTail: fe.code ? strip(fe.stderrTail) : undefined }, cargo: { code: cargo.code, ms: cargo.ms, recompiled: cargo.recompiled, errors: cargo.errors }, serve: srv && slimServe(srv) };
    });
    results.push(r);
  }
  // restore: dist and binary back to clean
  await frontendBuild(app);
  await cargoBuild(app);
  return results;
}

// ---- browser-mode dist on minimal ----
async function browserMode(app) {
  const fe = await frontendBuild(app, 'build');
  const { manifest } = manifestRoutes(app);
  const srv = await serve(app, { gets: true });
  const s = slimServe(srv);
  const restore = await frontendBuild(app); // back to build:ssr
  const after = manifestRoutes(app).manifest;
  return {
    frontend: { script: fe.script, code: fe.code, ms: fe.ms },
    manifestRoutes: manifest.routes,
    serve: { listening: s.listening, exit: s.exit, stderr: s.stderr, stdout: s.stdout, gets: s.gets },
    homeHasSsrMarkup: srv.gets.find((g) => g.path === '/')?.body?.includes('Rust server, TypeScript frontend') ?? null,
    restored: { script: restore.script, modes: Object.fromEntries(Object.entries(after.routes).map(([k, v]) => [k, v.mode])) },
  };
}

// ---- orphans ----
// Hidden helpers run as separate node processes so the parent can be kill -9'd.
//   __parent naive <cwd> <cmd> [args...]     spawn child in the parent's own group, print its pid, idle
//   __parent group <cwd> <pidfile> <cmd>...  spawn child detached (own group), write pidfile, idle
//   __parent watchdog <cwd> <cmd>...         spawn a watchdog that owns the child group and kills it on stdin EOF
//   __watchdog <cwd> <cmd>...                spawn child detached; when stdin (pipe from parent) closes, kill its group
async function hiddenParent() {
  const [, , , mode, cwd, ...rest] = process.argv;
  const env = { ...cargoEnv(), FORMA_PORT: '0', FORMA_HOST: '127.0.0.1' };
  if (mode === 'naive') {
    const [cmd, ...args] = rest;
    const c = spawn(cmd, args, { cwd, env, stdio: 'ignore' });
    console.log(JSON.stringify({ child: c.pid }));
  } else if (mode === 'group') {
    const [pidfile, cmd, ...args] = rest;
    const c = spawn(cmd, args, { cwd, env, stdio: 'ignore', detached: true });
    fs.mkdirSync(path.dirname(pidfile), { recursive: true });
    fs.writeFileSync(pidfile, JSON.stringify({ pgid: c.pid, parent: process.pid, cmd, startedAt: Date.now() }));
    console.log(JSON.stringify({ child: c.pid }));
  } else if (mode === 'watchdog') {
    const c = spawn(process.execPath, [SELF, '__watchdog', cwd, ...rest], { cwd, env, stdio: ['pipe', 'pipe', 'ignore'] });
    c.stdout.once('data', (d) => process.stdout.write(d));
  }
  setInterval(() => {}, 1000);
}
async function hiddenWatchdog() {
  const [, , , cwd, cmd, ...args] = process.argv;
  const c = spawn(cmd, args, { cwd, env: process.env, stdio: 'ignore', detached: true });
  console.log(JSON.stringify({ watchdog: process.pid, child: c.pid }));
  const reap = () => {
    killGroup(c.pid, 'SIGTERM');
    setTimeout(() => {
      killGroup(c.pid, 'SIGKILL');
      process.exit(0);
    }, 1500);
  };
  process.stdin.on('end', reap);
  process.stdin.on('close', reap);
  process.stdin.resume();
  c.on('exit', () => process.exit(0));
}

async function startParent(mode, cwd, args) {
  const p = spawn(process.execPath, [SELF, '__parent', mode, cwd, ...args], { detached: true, stdio: ['ignore', 'pipe', 'inherit'] });
  const line = await new Promise((res) => p.stdout.once('data', (d) => res(String(d))));
  return { parent: p.pid, parentPgid: p.pid, ...JSON.parse(line.split('\n')[0]) };
}

function descendantsOf(rootPids) {
  const all = spawnSync('ps', ['-axo', 'pid=,ppid=,pgid=,command='], { encoding: 'utf8' })
    .stdout.split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const [pid, ppid, pgid, ...cmd] = l.split(/\s+/);
      return { pid: +pid, ppid: +ppid, pgid: +pgid, command: cmd.join(' ').slice(0, 140) };
    });
  const keep = new Set(rootPids);
  let grew = true;
  while (grew) {
    grew = false;
    for (const p of all) if (!keep.has(p.pid) && keep.has(p.ppid)) (keep.add(p.pid), (grew = true));
  }
  return all.filter((p) => keep.has(p.pid));
}

async function orphanCase(mode, app, work, kind) {
  const targetDir = path.join(work, 'orphan-target');
  const bin = path.join(app, 'target', 'debug', crateName(app));
  const pidfile = path.join(app, 'target', 'forma-cli', 'verify.pid');
  const cmdArgs = kind === 'cargo' ? ['cargo', 'build', '--locked', '--target-dir', targetDir] : [bin];
  const args = mode === 'group' ? [pidfile, ...cmdArgs] : cmdArgs;
  if (kind === 'cargo') fs.rmSync(targetDir, { recursive: true, force: true });
  const ids = await startParent(mode, app, args);
  await sleep(kind === 'cargo' ? 6000 : 1500);
  const beforeKill = descendantsOf([ids.parent]);
  process.kill(ids.parent, 'SIGKILL');
  await sleep(2500);
  const roots = [ids.child, ids.watchdog].filter(Boolean);
  const survivors = descendantsOf(roots).concat(psGroup(ids.parent)).filter((p, i, a) => a.findIndex((q) => q.pid === p.pid) === i);
  const res = { mode, kind, ids, beforeKill: beforeKill.length, beforeKillSample: beforeKill.slice(0, 6), survivors };
  // "Next run" cleanup per approach.
  if (mode === 'group') {
    const t = now();
    const pf = JSON.parse(fs.readFileSync(pidfile, 'utf8'));
    const alive = groupAlive(pf.pgid);
    const members = psGroup(pf.pgid);
    // Identity check before killing: the group leader's command must still be ours (PID reuse guard).
    const leader = members.find((p) => p.pid === pf.pgid);
    const ours = !!leader && leader.command.includes(pf.cmd === 'cargo' ? 'cargo' : path.basename(pf.cmd));
    if (alive) killGroup(pf.pgid, 'SIGTERM');
    let waited = 0;
    while (groupAlive(pf.pgid) && waited < 3000) (await sleep(50), (waited += 50));
    if (groupAlive(pf.pgid)) killGroup(pf.pgid, 'SIGKILL');
    await sleep(200);
    fs.rmSync(pidfile, { force: true });
    res.nextRunCleanup = { pidfileGroupAlive: alive, membersBefore: members.length, leaderMatched: ours, termSufficed: waited < 3000, ms: Math.round(now() - t), left: psGroup(pf.pgid) };
  }
  // Lock contention: does a fresh cargo build in the same target dir block on an orphan?
  if (kind === 'cargo') {
    // After the next-run cleanup (group mode) this should not block; in naive mode the orphan still holds the lock.
    const r = await run('cargo', ['build', '--locked', '--target-dir', targetDir], { cwd: app, env: cargoEnv(), timeoutMs: 20000 });
    res.nextCargo = { code: r.code, signal: r.signal, ms: r.ms, stderrHead: strip(r.stderr).split('\n').slice(0, 4) };
  }
  // Clean up anything of ours still alive (we started all of these).
  for (const p of descendantsOf(roots)) {
    try {
      process.kill(p.pid, 'SIGKILL');
    } catch {}
  }
  killGroup(ids.parent, 'SIGKILL');
  if (ids.child) killGroup(ids.child, 'SIGKILL');
  await sleep(300);
  res.leftAfterSpikeCleanup = descendantsOf(roots).length;
  return res;
}

async function orphans(app, work) {
  const out = [];
  for (const mode of ['naive', 'group', 'watchdog']) for (const kind of ['cargo', 'server']) out.push(await orphanCase(mode, app, work, kind));
  fs.rmSync(path.join(work, 'orphan-target'), { recursive: true, force: true });
  return out;
}

// ---- all ----
async function all(work) {
  const apps = path.join(work, 'apps');
  const resDir = path.join(work, 'results');
  fs.mkdirSync(apps, { recursive: true });
  fs.mkdirSync(resDir, { recursive: true });
  const save = (name, v) => fs.writeFileSync(path.join(resDir, name + '.json'), JSON.stringify(v, null, 2));
  const appDir = (t) => path.join(apps, `s02-${t}`);
  for (const t of TEMPLATES) {
    if (!fs.existsSync(appDir(t))) {
      spawnSync('npx', ['-y', CREATE_APP, `s02-${t}`, '--template', t], { cwd: apps, stdio: 'inherit' });
    }
    if (!fs.existsSync(path.join(appDir(t), 'admin/node_modules'))) {
      spawnSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: path.join(appDir(t), 'admin'), stdio: 'inherit' });
    }
  }
  const only = arg('--only', 'smoke,ts-edit,drift,browser-mode,orphans').split(',');
  if (only.includes('smoke')) {
    for (const t of TEMPLATES) {
      const cold = !fs.existsSync(path.join(appDir(t), 'target'));
      const a = await smoke(appDir(t), cold ? 'cold' : 'first-seen-warm');
      save(`smoke-${t}-1`, a);
      log(a);
      const b = await smoke(appDir(t), 'warm');
      save(`smoke-${t}-2`, b);
      log(b);
    }
  }
  if (only.includes('ts-edit')) for (const t of TEMPLATES.slice(0, 1)) save(`ts-edit-${t}`, await tsEdit(appDir(t)));
  if (only.includes('drift')) save(arg('--case', null) ? `drift-minimal-${arg('--case')}` : 'drift-minimal', await drift(appDir('minimal')));
  if (only.includes('browser-mode')) save('browser-mode-minimal', await browserMode(appDir('minimal')));
  if (only.includes('orphans')) save('orphans-minimal', await orphans(appDir('minimal'), work));
  console.log(`results in ${resDir}`);
}

function log(a) {
  const s = a.serve;
  console.log(`${a.app} ${a.label}: fe ${a.frontend.script} ${a.frontend.code} ${a.frontend.ms}ms; cargo ${a.cargo.code} ${a.cargo.ms}ms (${a.cargo.recompiled.length} recompiled); listen ${s?.listening?.addr ?? 'NO'} ${s?.listening?.ms ?? ''}ms; GET ${s?.gets.map((g) => `${g.path}${g.accept ? '[nav]' : ''}=${g.status ?? g.error}`).join(' ')}`);
}

const cmd = process.argv[2];
const work = arg('--work', path.resolve('spikes-work/0.2'));
const target = process.argv[3] && path.resolve(process.argv[3]);
const main = {
  all: () => all(work),
  smoke: async () => console.log(JSON.stringify(await smoke(target, arg('--label', 'run')), null, 2)),
  'ts-edit': async () => console.log(JSON.stringify(await tsEdit(target), null, 2)),
  drift: async () => console.log(JSON.stringify(await drift(target), null, 2)),
  'browser-mode': async () => console.log(JSON.stringify(await browserMode(target), null, 2)),
  orphans: async () => console.log(JSON.stringify(await orphans(target, work), null, 2)),
  __parent: hiddenParent,
  __watchdog: hiddenWatchdog,
}[cmd];
if (!main) {
  console.error('usage: verify.mjs all --work <dir> | smoke|ts-edit|drift|browser-mode <app> | orphans <app> --work <dir>');
  process.exit(2);
}
await main();

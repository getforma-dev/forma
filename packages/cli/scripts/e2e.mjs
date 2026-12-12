#!/usr/bin/env node
// The bug bash harness (FORMA-395; plan D35): a scripted end-to-end run of every
// CLI command (and, from step 5.1, every MCP tool) on the packed @getforma/cli
// tarball, installed as a user would into fresh apps made from the PUBLISHED
// 3.2.0 packages: create-app@3.2.0's minimal, native-router and dashboard, and
// a TypeScript-only package. The scenarios are data (scripts/e2e-table.mjs).
//
//   node scripts/e2e.mjs [--apps a,b] [--only <command>] [--keep] [--report <path>] [--guard-only]
//
// It builds and packs packages/cli (its devDependencies must be installed),
// scaffolds the apps in a temp directory, installs the tarball with
// `npm install --save-dev --no-audit --no-fund <tgz>`, runs every row through
// the plan §7 launch lines, and writes e2e-report.json plus a markdown summary
// beside it. Exit 1 on any failure, including the coverage guard: every
// command in the built CLI needs a scenario.
//
// FORMA_CLI_E2E_WORK=<dir> keeps and reuses the scaffolded apps between runs
// (as FORMA_CLI_SLOW_WORK does for the slow suite). Node built-ins only.
//
// `forma verify full` compiles each Stack app's Rust. The apps share one
// CARGO_TARGET_DIR under the work directory (as in the slow suite), unless the
// environment names one, so the dependencies compile once per run.
//
// The mcp door is a minimal JSON-RPC client over the server's stdio: it spawns
// the plan §7 node line with `mcp` from the app root, then sends initialize,
// notifications/initialized, tools/list and one tools/call.

import { spawn, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { judge } from './e2e-match.mjs';
import { APPS, coverageProblems, PLANTS, ROWS } from './e2e-table.mjs';

const CLI_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN_REL = path.join('node_modules', '@getforma', 'cli', 'bin', 'forma.js');
const CLI_TIMEOUT_MS = 120_000;
const MCP_PROTOCOL_VERSION = '2025-06-18';
const NPM_TIMEOUT_MS = 600_000;

// ---------------------------------------------------------------------------
// Flags
// ---------------------------------------------------------------------------

function parseFlags(argv) {
  const flags = { apps: null, only: null, keep: false, report: path.join(CLI_DIR, 'e2e-report.json'), guardOnly: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) usage(`${arg} needs a value`);
      return v;
    };
    if (arg === '--apps') flags.apps = value().split(',').map((s) => s.trim()).filter(Boolean);
    else if (arg === '--only') flags.only = value();
    else if (arg === '--keep') flags.keep = true;
    else if (arg === '--report') flags.report = path.resolve(value());
    else if (arg === '--guard-only') flags.guardOnly = true;
    else if (arg === '--help' || arg === '-h') usage(null);
    else usage(`unknown flag ${arg}`);
  }
  for (const app of flags.apps ?? []) if (!APPS[app]) usage(`unknown app ${app}; apps: ${Object.keys(APPS).join(', ')}`);
  return flags;
}

function usage(problem) {
  const text = 'Usage: node scripts/e2e.mjs [--apps a,b] [--only <command>] [--keep] [--report <path>] [--guard-only]';
  if (problem) {
    process.stderr.write(`e2e: ${problem}\n${text}\n`);
    process.exit(1);
  }
  process.stdout.write(`${text}\n`);
  process.exit(0);
}

// ---------------------------------------------------------------------------
// npm and npx through process.execPath with argv arrays, never a shell: on
// Windows the .cmd shims need one, which would turn arguments into shell source.
// ---------------------------------------------------------------------------

function npmCli(name) {
  const dir = path.dirname(process.execPath);
  const candidates = [];
  const execpath = process.env.npm_execpath;
  if (execpath && /(?:npm|npx)-cli\.js$/.test(execpath)) candidates.push(path.join(path.dirname(execpath), `${name}-cli.js`));
  candidates.push(
    path.join(dir, '..', 'lib', 'node_modules', 'npm', 'bin', `${name}-cli.js`), // Unix
    path.join(dir, 'node_modules', 'npm', 'bin', `${name}-cli.js`), // Windows
  );
  const hit = candidates.find((c) => existsSync(c));
  if (!hit) throw new Error(`cannot find ${name}-cli.js beside ${process.execPath}`);
  return hit;
}

const NPM = npmCli('npm');
const NPX = npmCli('npx');

/** The shared cargo target directory of this run, set once the work directory is known. */
let cargoTargetDir = null;

/** create-app makes the app's first git commit (scaffolding, forma new); CI runners have no identity. */
const GIT_IDENTITY = {
  GIT_AUTHOR_NAME: 'forma-cli-e2e',
  GIT_AUTHOR_EMAIL: 'forma-cli-e2e@example.invalid',
  GIT_COMMITTER_NAME: 'forma-cli-e2e',
  GIT_COMMITTER_EMAIL: 'forma-cli-e2e@example.invalid',
};

function baseEnv() {
  const env = { ...process.env, npm_config_update_notifier: 'false', npm_config_fund: 'false', npm_config_audit: 'false', ...GIT_IDENTITY };
  if (cargoTargetDir && !env.CARGO_TARGET_DIR) env.CARGO_TARGET_DIR = cargoTargetDir;
  // A re-executed child never re-executes; the harness starts fresh.
  delete env.FORMA_CLI_REEXEC;
  return env;
}

function npm(args, cwd, extraEnv = {}) {
  const env = { ...baseEnv(), ...extraEnv };
  const r = spawnSync(process.execPath, [NPM, ...args], { cwd, env, encoding: 'utf8', timeout: NPM_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`npm ${args.join(' ')} failed in ${cwd} (${r.error ?? `exit ${r.status}`})\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
}

// ---------------------------------------------------------------------------
// The tarball and the apps
// ---------------------------------------------------------------------------

function buildAndPack(work) {
  npm(['run', 'build'], CLI_DIR);
  const packDir = path.join(work, 'pack');
  rmSync(packDir, { recursive: true, force: true });
  mkdirSync(packDir, { recursive: true });
  const out = JSON.parse(npm(['pack', '--json', '--pack-destination', packDir], CLI_DIR));
  return path.join(packDir, out[0].filename);
}

/** Each refusal code's exit status in the build (codes.ts), for the mcp door. */
let codeExits = {};

async function builtCommands() {
  const mod = await import(pathToFileURL(path.join(CLI_DIR, 'dist', 'cli.js')).href);
  if (!Array.isArray(mod.COMMANDS)) throw new Error('dist/cli.js does not export COMMANDS');
  if (!mod.CODES || typeof mod.CODES !== 'object') throw new Error('dist/cli.js does not export CODES');
  codeExits = Object.fromEntries(Object.entries(mod.CODES).map(([code, info]) => [code, info.exit]));
  return mod.COMMANDS.map((c) => ({ name: c.name, mcpTool: c.mcpTool }));
}

/** The exit status the CLI door gives an MCP refusal: its code's (codes.ts), 2 for a usage refusal, 1 for a failure. */
function refusalExit(sc) {
  if (sc?.kind === 'failure') return 1;
  if (typeof sc?.code === 'string') return codeExits[sc.code] ?? 1;
  return 2;
}

/** The npm name of a TypeScript-only e2e package. */
function tsOnlyPackageName(app) {
  return `forma-e2e-${app.name.replace(/[^a-z0-9-]/g, '-')}`;
}

/** Where an app lives and where its npm packages are. */
function layout(work, name) {
  const spec = APPS[name];
  const root = path.join(work, 'apps', name);
  if (spec.kind === 'stack') return { name, spec, root, npmDir: path.join(root, 'admin'), binRel: path.join('admin', BIN_REL) };
  // A TS-only package, or the cli-host (only the tarball installed).
  return { name, spec, root, npmDir: root, binRel: BIN_REL };
}

const TS_ONLY_MAIN = [
  "import { createSignal, h, mount } from '@getforma/core';",
  '',
  'const [count, setCount] = createSignal(0);',
  '',
  "mount(() => h('button', { onClick: () => setCount(count() + 1) }, () => `Clicked ${count()}`), '#app');",
  '',
].join('\n');

function tsOnlyBuild(name) {
  return [
    "import { build } from '@getforma/build';",
    '',
    'await build({',
    `  app: '${name}',`,
    "  entryPoints: [{ entry: 'src/main.ts', outfile: 'app.js', ssr: false }],",
    // @getforma/build 3.2.0 refuses a route without css; verify full runs this build.
    "  routes: { '/': { js: ['app'], css: [] } },",
    "  outputDir: 'dist',",
    '});',
    '',
  ].join('\n');
}

function scaffoldStack(work, app) {
  const apps = path.join(work, 'apps');
  mkdirSync(apps, { recursive: true });
  rmSync(app.root, { recursive: true, force: true });
  npm(['exec', '--yes', '--', '@getforma/create-app@3.2.0', app.name, '--template', app.spec.template], apps);
  npm(['ci', '--ignore-scripts', '--no-audit', '--no-fund'], app.npmDir);
}

function scaffoldTsOnly(app) {
  rmSync(app.root, { recursive: true, force: true });
  mkdirSync(path.join(app.root, 'src'), { recursive: true });
  const pkg = {
    name: tsOnlyPackageName(app),
    private: true,
    type: 'module',
    scripts: { build: 'node --experimental-strip-types build.ts' },
    dependencies: { '@getforma/core': app.spec.core },
    devDependencies: { '@getforma/build': app.spec.build },
  };
  writeFileSync(path.join(app.root, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
  writeFileSync(path.join(app.root, '.npmrc'), 'ignore-scripts=true\n');
  writeFileSync(path.join(app.root, 'build.ts'), tsOnlyBuild(pkg.name));
  writeFileSync(path.join(app.root, 'src', 'main.ts'), TS_ONLY_MAIN);
  npm(['install', '--ignore-scripts', '--no-audit', '--no-fund'], app.root);
}

/** A hand-pinned version that does not exist: the pin and the installed package both say it. */
function fakeCoreVersion(app, version) {
  const pkgFile = path.join(app.root, 'package.json');
  const pkg = JSON.parse(readFileSync(pkgFile, 'utf8'));
  pkg.dependencies['@getforma/core'] = version;
  writeFileSync(pkgFile, `${JSON.stringify(pkg, null, 2)}\n`);
  const installed = path.join(app.npmDir, 'node_modules', '@getforma', 'core', 'package.json');
  const core = JSON.parse(readFileSync(installed, 'utf8'));
  core.version = version;
  writeFileSync(installed, `${JSON.stringify(core, null, 2)}\n`);
}

function prepareApp(work, name, tgz, log) {
  const app = layout(work, name);
  if (app.spec.kind === 'none') {
    mkdirSync(app.root, { recursive: true });
    return app;
  }
  const t0 = performance.now();
  if (app.spec.kind === 'cli-host') {
    // An empty folder each run, then only the tarball: where forma new makes an
    // app. Its own package.json keeps npm from installing into an enclosing
    // folder's (npm walks up to the nearest package.json or node_modules).
    rmSync(app.root, { recursive: true, force: true });
    mkdirSync(app.root, { recursive: true });
    writeFileSync(path.join(app.root, 'package.json'), `${JSON.stringify({ name: 'forma-e2e-cli-host', private: true }, null, 2)}\n`);
    npm(['install', '--no-audit', '--no-fund', tgz], app.root);
    app.root = realpathSync.native(app.root);
    app.npmDir = app.root;
    log(`  ${name}: empty folder, tarball installed (${Math.round(performance.now() - t0)} ms)`);
    return app;
  }
  const ready = existsSync(path.join(app.npmDir, 'node_modules', '@getforma', 'core', 'package.json'));
  if (!ready || app.spec.fakeCore) {
    if (app.spec.kind === 'stack') scaffoldStack(work, app);
    else scaffoldTsOnly(app);
  } else if (app.spec.kind === 'ts-only') {
    // A reused TS-only package gets the current build.ts (verify full runs it).
    writeFileSync(path.join(app.root, 'build.ts'), tsOnlyBuild(tsOnlyPackageName(app)));
  }
  // The tarball goes in as a user would put it in. This install deliberately
  // runs without --ignore-scripts, unlike every other install here: it mirrors
  // a user's `npm install --save-dev <tgz>`, so the package's own install-time
  // behaviour (it has no scripts today) is part of what the run tests.
  npm(['install', '--save-dev', '--no-audit', '--no-fund', tgz], app.npmDir);
  if (app.spec.fakeCore) fakeCoreVersion(app, app.spec.fakeCore);
  app.root = realpathSync.native(app.root);
  app.npmDir = realpathSync.native(app.npmDir);
  log(`  ${name}: ${ready && !app.spec.fakeCore ? 'reused' : 'scaffolded'}, tarball installed (${Math.round(performance.now() - t0)} ms)`);
  return app;
}

// ---------------------------------------------------------------------------
// Plants: applied before a row, undone after it (also on failure).
// ---------------------------------------------------------------------------

function plantFixture(app, work) {
  const undo = [];
  const abs = (rel) => path.join(app.root, ...rel.split('/'));
  const remember = (file) => {
    const had = existsSync(file);
    const text = had ? readFileSync(file) : null;
    undo.push(() => (had ? writeFileSync(file, text) : rmSync(file, { force: true })));
  };
  const fx = {
    write(rel, text) {
      const file = abs(rel);
      let dir = path.dirname(file);
      const created = [];
      while (!existsSync(dir)) {
        created.unshift(dir);
        dir = path.dirname(dir);
      }
      for (const d of created) {
        mkdirSync(d);
        undo.push(() => rmSync(d, { recursive: true, force: true }));
      }
      remember(file);
      writeFileSync(file, text);
    },
    replace(rel, from, to) {
      const file = abs(rel);
      const text = readFileSync(file, 'utf8');
      const hit = typeof from === 'string' ? text.includes(from) : from.test(text);
      if (!hit) throw new Error(`plant: ${rel} does not contain ${typeof from === 'string' ? JSON.stringify(from) : from}`);
      remember(file);
      writeFileSync(file, text.replace(from, to));
    },
    remove(rel) {
      const file = abs(rel);
      if (!existsSync(file)) throw new Error(`plant: ${rel} does not exist`);
      remember(file);
      rmSync(file);
    },
    editJson(rel, edit) {
      const file = abs(rel);
      remember(file);
      writeFileSync(file, `${JSON.stringify(edit(JSON.parse(readFileSync(file, 'utf8'))), null, 2)}\n`);
    },
    linkFile(rel, text) {
      const file = abs(rel);
      const outside = path.join(work, 'outside', `${app.name}-${path.basename(file)}`);
      mkdirSync(path.dirname(outside), { recursive: true });
      writeFileSync(outside, text);
      if (existsSync(file) || lstatSync(file, { throwIfNoEntry: false })) throw new Error(`plant: ${rel} exists; linkFile plants only a new link`);
      symlinkSync(outside, file, 'file');
      undo.push(() => {
        if (lstatSync(file, { throwIfNoEntry: false })) unlinkSync(file);
        rmSync(outside, { force: true });
      });
    },
    // A FIFO at `rel` (POSIX only), in place of any file there. The undo
    // unlinks it before it writes the file back: a write to a FIFO would block.
    fifo(rel) {
      const file = abs(rel);
      const had = existsSync(file);
      const text = had ? readFileSync(file) : null;
      if (had) unlinkSync(file);
      undo.push(() => {
        rmSync(file, { force: true });
        if (had) writeFileSync(file, text);
      });
      const made = spawnSync('mkfifo', [file], { encoding: 'utf8' });
      if (made.status !== 0) throw new Error(`plant: mkfifo ${rel} failed: ${made.stderr ?? made.error}`);
    },
    // Takes every permission from the file `rel` for the row (POSIX, not root).
    unreadable(rel) {
      const file = abs(rel);
      const mode = statSync(file).mode & 0o7777;
      chmodSync(file, 0o000);
      undo.push(() => chmodSync(file, mode));
    },
    // Takes write permission from the directory `rel` ('' is the app root) for the row.
    readOnly(rel) {
      const dir = rel === '' ? app.root : abs(rel);
      const mode = statSync(dir).mode & 0o7777;
      chmodSync(dir, 0o555);
      undo.push(() => chmodSync(dir, mode));
    },
    linkOutside(relDir, files) {
      const dir = abs(relDir);
      const outside = path.join(work, 'outside', path.basename(dir));
      rmSync(outside, { recursive: true, force: true });
      mkdirSync(outside, { recursive: true });
      for (const [name, text] of Object.entries(files)) writeFileSync(path.join(outside, name), text);
      const saved = `${dir}.e2e-saved`;
      renameSync(dir, saved);
      undo.push(() => renameSync(saved, dir));
      // A junction on Windows needs no privilege; elsewhere the type is ignored.
      symlinkSync(outside, dir, 'junction');
      undo.push(() => {
        if (existsSync(dir) || lstatSync(dir, { throwIfNoEntry: false })) unlinkSync(dir);
        rmSync(outside, { recursive: true, force: true });
      });
    },
  };
  return {
    fx,
    restore() {
      const errors = [];
      for (const step of undo.reverse()) {
        try {
          step();
        } catch (err) {
          errors.push(err);
        }
      }
      if (errors.length) throw errors[0];
    },
  };
}

// ---------------------------------------------------------------------------
// One row
// ---------------------------------------------------------------------------

function launchFor(row, app, apps) {
  // The mcp door: the plan §7 node line with `mcp`, from the app root.
  if (row.door === 'mcp') {
    const extra = row.mcpArgs ?? [];
    return { argv: [app.binRel, 'mcp', ...extra], cwd: app.root, line: `node ${app.binRel.split(path.sep).join('/')} ${['mcp', ...extra].join(' ')}` };
  }
  const args = [row.command, ...row.args, ...(row.door === 'cli-json' ? ['--json'] : [])];
  if (row.launch === 'npx') return { argv: [NPX, '--offline', '--no-install', '@getforma/cli', ...args], cwd: app.npmDir, line: 'npx --offline --no-install @getforma/cli' };
  if (row.launch === 'node') return { argv: [app.binRel, ...args], cwd: app.root, line: `node ${app.binRel.split(path.sep).join('/')}` };
  if (row.launch === 'node-abs') {
    const host = apps.get(app.spec.uses);
    return { argv: [path.join(host.root, host.binRel), ...args], cwd: app.root, line: `node <${app.spec.uses}>/${host.binRel.split(path.sep).join('/')}` };
  }
  throw new Error(`${row.id}: the ${row.door} door is not built yet`);
}

/**
 * One tools/call through the MCP server over stdio, as a client would make it.
 * Returns the run in the CLI doors' shape: stdout is the call's
 * structuredContent as JSON, stderr its text content and the server's stderr,
 * and exit is 0 for an answer, 2 for ok:false, an isError refusal's code's
 * exit status from codes.ts (3 for CLI-001, CLI-003 and the like; 2 for a
 * usage refusal), and 1 for an internal failure or a protocol fault. A spawn
 * error settles at once: no exit event follows it.
 */
function runMcp(row, launch, timeoutMs) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, launch.argv, { cwd: launch.cwd, env: baseEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
    child.stdin.on('error', () => {});
    const pending = new Map();
    let nextId = 1;
    let buf = '';
    let stderr = '';
    let settled = false;
    const finish = (r, spawnFailed = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      for (const { reject } of pending.values()) reject(new Error('the server closed'));
      if (spawnFailed) {
        resolve({ ...r, stderr: `${r.stderr ?? ''}\n${stderr}` });
        return;
      }
      child.stdin.end();
      // The server ends when its stdin closes; a hang past 5 s is killed.
      const kill = setTimeout(() => child.kill('SIGKILL'), 5_000);
      child.once('exit', () => {
        clearTimeout(kill);
        resolve({ ...r, stderr: `${r.stderr ?? ''}\n${stderr}` });
      });
      if (child.exitCode !== null || child.signalCode !== null) child.emit('exit');
    };
    const timer = setTimeout(() => finish({ exit: null, error: 'ETIMEDOUT', stdout: '', stderr: '' }), timeoutMs);
    child.on('error', (err) => finish({ exit: null, error: err.code ?? err.message, stdout: '', stderr: '' }, child.pid === undefined));
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (d) => (stderr += d));
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          finish({ exit: 1, stdout: '', stderr: `the server wrote a line that is not JSON-RPC: ${line.slice(0, 200)}` });
          return;
        }
        const waiter = pending.get(msg.id);
        if (!waiter) continue;
        pending.delete(msg.id);
        if (msg.error) waiter.reject(new Error(`JSON-RPC error ${msg.error.code}: ${msg.error.message}`));
        else waiter.resolve(msg.result);
      }
    });
    child.on('exit', (code, signal) => {
      if (!settled) finish({ exit: code, signal, stdout: '', stderr: 'the server exited before answering' });
    });
    const send = (method, params, notify = false) => {
      const msg = { jsonrpc: '2.0', method, ...(params === undefined ? {} : { params }) };
      if (notify) {
        child.stdin.write(`${JSON.stringify(msg)}\n`);
        return Promise.resolve();
      }
      const id = nextId++;
      child.stdin.write(`${JSON.stringify({ ...msg, id })}\n`);
      return new Promise((res, rej) => pending.set(id, { resolve: res, reject: rej }));
    };
    const tool = row.tool ?? row.command;
    (async () => {
      const init = await send('initialize', { protocolVersion: MCP_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'forma-cli-e2e', version: '0.0.0' } });
      if (init?.serverInfo?.name !== 'forma-stack') throw new Error(`server name ${JSON.stringify(init?.serverInfo?.name)}, expected forma-stack`);
      await send('notifications/initialized', undefined, true);
      const list = await send('tools/list', {});
      const listed = (list?.tools ?? []).find((t) => t.name === tool);
      if (!listed) throw new Error(`tools/list has no ${tool} (tools: ${(list?.tools ?? []).map((t) => t.name).join(', ')})`);
      if (listed.annotations?.readOnlyHint !== true) throw new Error(`tool ${tool} is not readOnlyHint:true`);
      const result = await send('tools/call', { name: tool, arguments: row.arguments ?? {} });
      const sc = result?.structuredContent ?? null;
      const text = (result?.content ?? []).map((c) => (c.type === 'text' ? c.text : '')).join('\n');
      const exit = result?.isError ? refusalExit(sc) : sc?.ok === false ? 2 : 0;
      finish({ exit, stdout: JSON.stringify(sc), stderr: text });
    })().catch((err) => finish({ exit: 1, stdout: '', stderr: `mcp door: ${err.message}` }));
  });
}

/** Removes a row's cleanup paths (root-relative): what agents and new write. */
function cleanup(row, app) {
  for (const rel of row.cleanup ?? []) rmSync(path.join(app.root, ...rel.split('/')), { recursive: true, force: true });
}

/** Runs a row's setup commands through the node line from the app root; each must exit 0. */
function setup(row, app) {
  for (const args of row.setup ?? []) {
    const p = spawnSync(process.execPath, [app.binRel, ...args], { cwd: app.root, env: baseEnv(), encoding: 'utf8', timeout: CLI_TIMEOUT_MS });
    if (p.status !== 0) throw new Error(`${row.id}: setup \`forma ${args.join(' ')}\` exited ${p.status ?? p.signal}: ${(p.stderr ?? '').slice(-400)}`);
  }
}

async function runRow(row, app, apps, work) {
  const launch = launchFor(row, app, apps);
  const timeoutMs = row.timeoutMs ?? CLI_TIMEOUT_MS;
  cleanup(row, app);
  let planted = null;
  let r;
  let judged;
  try {
    try {
      setup(row, app);
    } catch (err) {
      // A failed setup fails this row, not the run.
      r = { exit: null, signal: null, error: 'setup', stdout: '', stderr: err.message, ms: 0 };
      judged = { failures: [err.message], codes: [], findings: [] };
    }
    if (judged) return rowResult(row, launch, r, judged);
    planted = row.plant ? plantFixture(app, work) : null;
    if (planted) PLANTS[row.plant](planted.fx);
    const t0 = performance.now();
    if (row.door === 'mcp') {
      r = await runMcp(row, launch, timeoutMs);
    } else {
      const p = spawnSync(process.execPath, launch.argv, {
        cwd: launch.cwd,
        env: baseEnv(),
        encoding: 'utf8',
        timeout: timeoutMs,
        maxBuffer: 16 * 1024 * 1024,
        // A row's stdin (check --log -).
        ...(row.stdin !== undefined ? { input: row.stdin } : {}),
      });
      r = { exit: p.status, signal: p.signal, error: p.error?.code ?? p.error?.message, stdout: p.stdout ?? '', stderr: p.stderr ?? '' };
    }
    r.ms = Math.round(performance.now() - t0);
    // Judged before the plant is undone and the cleanup runs: `expect.files` reads what the run left.
    judged = judge(row, r, launch.cwd, [work, realpathSync.native(work)], app.root);
  } finally {
    try {
      planted?.restore();
    } finally {
      cleanup(row, app);
    }
  }
  return rowResult(row, launch, r, judged);
}

/** One row's report entry. */
function rowResult(row, launch, r, { failures, codes, findings }) {
  return {
    id: row.id,
    group: row.group,
    app: row.app,
    door: row.door,
    launch: launch.line,
    command: row.command,
    args:
      row.door === 'mcp'
        ? [...(row.mcpArgs ?? []), JSON.stringify({ tool: row.tool ?? row.command, arguments: row.arguments ?? {} })]
        : row.args.map((a) => (a.length > 120 ? `<${a.length} chars>` : a)),
    plant: row.plant ?? null,
    exit: r.exit,
    expected_exit: row.expect.exit,
    codes,
    findings,
    note: row.note ?? null,
    duration_ms: r.ms,
    timing: row.timing ?? null,
    pass: failures.length === 0,
    failures,
    stderr_tail: r.stderr.slice(-600),
    stdout_head: r.stdout.slice(0, 800),
  };
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

function median(values) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

function summary(report) {
  const { results } = report;
  const passed = results.filter((r) => r.pass).length;
  const timing = (kind, launchPrefix) => {
    const ms = results.filter((r) => r.timing === kind && r.pass && r.launch.startsWith(launchPrefix)).map((r) => r.duration_ms);
    return ms.length ? `${median(ms)} ms (median of ${ms.length})` : 'n/a';
  };
  const lines = [
    `## forma CLI e2e: ${report.ok ? 'PASS' : 'FAIL'} on ${report.platform} ${report.arch}, Node ${report.node}`,
    '',
    `CLI ${report.cli_version} from ${report.tarball}; commands in the build: ${report.commands.join(', ')}.`,
    `${passed}/${results.length} scenarios passed${report.skipped.length ? `; ${report.skipped.length} skipped` : ''}; setup ${report.setup_ms} ms, scenarios ${report.run_ms} ms.`,
    '',
    '| Timing (wall, per process) | npx line | node line |',
    '|---|---|---|',
    `| fast check (clean apps) | ${timing('check', 'npx')} | ${timing('check', 'node')} |`,
    `| explain | ${timing('explain', 'npx')} | ${timing('explain', 'node')} |`,
    '',
  ];
  // verify full per app, clean, in run order: the first Stack app compiles the
  // shared cargo dependencies (cold), the later ones reuse them.
  const verifyRows = results.filter((r) => r.timing === 'verify');
  if (verifyRows.length) {
    lines.push('| verify full (clean) | wall | result |', '|---|---|---|');
    for (const r of verifyRows) lines.push(`| ${r.app} | ${(r.duration_ms / 1000).toFixed(1)} s | ${r.pass ? 'pass' : 'FAIL'} |`);
    lines.push('');
  }
  if (report.guard.length) lines.push('### Coverage guard', '', ...report.guard.map((p) => `- ${p}`), '');
  const failed = results.filter((r) => !r.pass);
  if (failed.length) {
    lines.push('### Failures', '');
    for (const f of failed) lines.push(`- \`${f.id}\` (${f.door}, ${f.launch}): ${f.failures.join('; ')}`);
    lines.push('');
  }
  lines.push('| Scenario | Exit | ms | Result |', '|---|---|---|---|');
  for (const r of results) lines.push(`| \`${r.id}\` | ${r.exit} | ${r.duration_ms} | ${r.pass ? 'pass' : 'FAIL'}${r.note ? ` (${r.note})` : ''} |`);
  for (const s of report.skipped) lines.push(`| \`${s.id}\` | | | skipped: ${s.reason} |`);
  return `${lines.join('\n')}\n`;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  const log = (line) => process.stdout.write(`${line}\n`);
  const keepWork = process.env.FORMA_CLI_E2E_WORK;
  const work = keepWork ? path.resolve(keepWork) : mkdtempSync(path.join(tmpdir(), 'forma-cli-e2e-'));
  mkdirSync(work, { recursive: true });
  cargoTargetDir = path.join(realpathSync.native(work), 'cargo-target');
  const t0 = performance.now();
  let report;
  try {
    log(`e2e: building and packing ${CLI_DIR}`);
    const tgz = buildAndPack(realpathSync.native(work));
    const commands = await builtCommands();
    const guard = coverageProblems(commands);
    log(`e2e: commands in the build: ${commands.map((c) => c.name).join(', ')}; coverage guard: ${guard.length ? `${guard.length} problem(s)` : 'ok'}`);
    for (const p of guard) log(`  guard: ${p}`);
    if (flags.guardOnly) {
      process.exitCode = guard.length ? 1 : 0;
      return;
    }
    const built = new Set(commands.map((c) => c.name));
    const skipped = [];
    const rows = ROWS.filter((row) => {
      if (flags.only && row.command !== flags.only) return false;
      if (flags.apps && !flags.apps.includes(row.app)) return false;
      if (!built.has(row.command)) {
        skipped.push({ id: row.id, reason: `${row.command} is not in this build` });
        return false;
      }
      return true;
    });
    if (flags.only && !built.has(flags.only)) throw new Error(`--only ${flags.only}: not a command in this build (${[...built].join(', ')})`);
    const needed = new Set(rows.map((r) => r.app));
    for (const name of [...needed]) if (APPS[name].uses) needed.add(APPS[name].uses);
    log(`e2e: preparing ${[...needed].join(', ')} in ${work}`);
    const apps = new Map();
    for (const name of Object.keys(APPS)) if (needed.has(name) && APPS[name].kind !== 'none') apps.set(name, prepareApp(work, name, tgz, log));
    for (const name of Object.keys(APPS)) if (needed.has(name) && APPS[name].kind === 'none') apps.set(name, prepareApp(work, name, tgz, log));
    const setupMs = Math.round(performance.now() - t0);
    log(`e2e: running ${rows.length} scenarios`);
    const t1 = performance.now();
    const results = [];
    for (const row of rows) {
      const result = await runRow(row, apps.get(row.app), apps, work);
      results.push(result);
      log(`  ${result.pass ? 'pass' : 'FAIL'} ${row.id} (exit ${result.exit}, ${result.duration_ms} ms)${result.pass ? '' : `\n       ${result.failures.join('\n       ')}`}`);
    }
    const cliVersion = JSON.parse(readFileSync(path.join(CLI_DIR, 'package.json'), 'utf8')).version;
    report = {
      schema: 'forma-cli-e2e/1',
      ok: guard.length === 0 && results.every((r) => r.pass) && results.length > 0,
      platform: process.platform,
      arch: process.arch,
      node: process.versions.node,
      cli_version: cliVersion,
      tarball: path.basename(tgz),
      commands: commands.map((c) => c.name),
      guard,
      filters: { apps: flags.apps, only: flags.only },
      setup_ms: setupMs,
      run_ms: Math.round(performance.now() - t1),
      cargo_target_dir: process.env.CARGO_TARGET_DIR ? 'from the environment' : 'shared, under the work directory',
      verify_full_ms: Object.fromEntries(results.filter((r) => r.timing === 'verify').map((r) => [r.app, r.duration_ms])),
      skipped,
      results,
    };
  } finally {
    if (!flags.keep && !keepWork) rmSync(work, { recursive: true, force: true });
    else if (!flags.guardOnly) log(`e2e: apps kept in ${work}`);
  }
  if (!report) return;
  mkdirSync(path.dirname(flags.report), { recursive: true });
  writeFileSync(flags.report, `${JSON.stringify(report, null, 2)}\n`);
  const md = summary(report);
  const mdFile = flags.report.replace(/\.json$/, '') + '.md';
  writeFileSync(mdFile, md);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
  const passed = report.results.filter((r) => r.pass).length;
  log(`e2e: ${report.ok ? 'PASS' : 'FAIL'}: ${passed}/${report.results.length} scenarios; report ${flags.report}, summary ${mdFile}`);
  process.exitCode = report.ok ? 0 : 1;
}

main().catch((err) => {
  process.stderr.write(`e2e: ${err instanceof Error ? err.stack : String(err)}\n`);
  process.exitCode = 1;
});

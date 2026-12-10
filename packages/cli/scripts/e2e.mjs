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

import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { APPS, coverageProblems, PLANTS, ROWS, WORK_TOKEN } from './e2e-table.mjs';

const CLI_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN_REL = path.join('node_modules', '@getforma', 'cli', 'bin', 'forma.js');
const CLI_TIMEOUT_MS = 120_000;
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

function baseEnv() {
  const env = { ...process.env, npm_config_update_notifier: 'false', npm_config_fund: 'false', npm_config_audit: 'false' };
  // A re-executed child never re-executes; the harness starts fresh.
  delete env.FORMA_CLI_REEXEC;
  return env;
}

function npm(args, cwd, extraEnv = {}) {
  const env = {
    ...baseEnv(),
    // create-app makes the app's first git commit; CI runners have no identity.
    GIT_AUTHOR_NAME: 'forma-cli-e2e',
    GIT_AUTHOR_EMAIL: 'forma-cli-e2e@example.invalid',
    GIT_COMMITTER_NAME: 'forma-cli-e2e',
    GIT_COMMITTER_EMAIL: 'forma-cli-e2e@example.invalid',
    ...extraEnv,
  };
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

async function builtCommands() {
  const mod = await import(pathToFileURL(path.join(CLI_DIR, 'dist', 'cli.js')).href);
  if (!Array.isArray(mod.COMMANDS)) throw new Error('dist/cli.js does not export COMMANDS');
  return mod.COMMANDS.map((c) => ({ name: c.name, mcpTool: c.mcpTool }));
}

/** Where an app lives and where its npm packages are. */
function layout(work, name) {
  const spec = APPS[name];
  const root = path.join(work, 'apps', name);
  if (spec.kind === 'stack') return { name, spec, root, npmDir: path.join(root, 'admin'), binRel: path.join('admin', BIN_REL) };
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
    "  routes: { '/': { js: ['app'] } },",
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
    name: `forma-e2e-${app.name.replace(/[^a-z0-9-]/g, '-')}`,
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
  const ready = existsSync(path.join(app.npmDir, 'node_modules', '@getforma', 'core', 'package.json'));
  if (!ready || app.spec.fakeCore) {
    if (app.spec.kind === 'stack') scaffoldStack(work, app);
    else scaffoldTsOnly(app);
  }
  // The tarball goes in as a user would put it in.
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
      if (!text.includes(from)) throw new Error(`plant: ${rel} does not contain ${JSON.stringify(from)}`);
      remember(file);
      writeFileSync(file, text.replace(from, to));
    },
    editJson(rel, edit) {
      const file = abs(rel);
      remember(file);
      writeFileSync(file, `${JSON.stringify(edit(JSON.parse(readFileSync(file, 'utf8'))), null, 2)}\n`);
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
  const args = [row.command, ...row.args, ...(row.door === 'cli-json' ? ['--json'] : [])];
  if (row.launch === 'npx') return { argv: [NPX, '--offline', '--no-install', '@getforma/cli', ...args], cwd: app.npmDir, line: 'npx --offline --no-install @getforma/cli' };
  if (row.launch === 'node') return { argv: [app.binRel, ...args], cwd: app.root, line: `node ${app.binRel.split(path.sep).join('/')}` };
  if (row.launch === 'node-abs') {
    const host = apps.get(app.spec.uses);
    return { argv: [path.join(host.root, host.binRel), ...args], cwd: app.root, line: `node <${app.spec.uses}>/${host.binRel.split(path.sep).join('/')}` };
  }
  throw new Error(`${row.id}: the ${row.door} door is not built yet`);
}

const CODE_IN_TEXT = /\b(?:[A-Z]{2,8}-\d{3}|FORMA_E_[A-Z0-9_]+|TS\d{4})\b/g;
const STACK_TRACE = /^\s+at\s.+(?::\d+:\d+\)?|\(native\)|\(<anonymous>\))\s*$/m;
// eslint-disable-next-line no-control-regex
const RAW_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]|[\u{e0000}-\u{e007f}]/u;

function getPath(value, dotted) {
  return dotted.split('.').reduce((v, key) => (v === null || v === undefined ? undefined : v[key]), value);
}

function codesOf(json, text) {
  const out = new Set();
  if (json && typeof json === 'object') {
    if (typeof json.code === 'string') out.add(json.code);
    for (const d of Array.isArray(json.diagnostics) ? json.diagnostics : []) if (typeof d?.code === 'string') out.add(d.code);
  }
  for (const m of text.matchAll(CODE_IN_TEXT)) out.add(m[0]);
  return [...out];
}

/** True when every occurrence of `needle` on a line sits inside a double-quoted string. */
function insideQuotes(text, needle) {
  for (const line of text.split(/\r?\n/)) {
    let from = 0;
    for (;;) {
      const at = line.indexOf(needle, from);
      if (at === -1) break;
      let open = false;
      for (let i = 0; i < at; i++) {
        if (line[i] === '\\') i++;
        else if (line[i] === '"') open = !open;
      }
      if (!open) return false;
      from = at + needle.length;
    }
  }
  return true;
}

function judge(row, r, cwd, workDirs) {
  const failures = [];
  const { expect } = row;
  const all = `${r.stdout}\n${r.stderr}`;
  // The crash checks hold on every row.
  if (r.signal || r.error) failures.push(`did not finish: ${r.signal ?? r.error}`);
  if (![0, 2, 3].includes(r.exit)) failures.push(`crash: exit ${r.exit} is not 0, 2 or 3`);
  if (STACK_TRACE.test(all)) failures.push('crash: a stack trace in the output');
  if (/internal error|"kind":"failure"/.test(all)) failures.push('crash: an internal error');
  if (RAW_CONTROL.test(all)) failures.push('a raw control, bidi, zero-width or tag character in the output');
  let json = null;
  if (row.door === 'cli-json') {
    try {
      json = JSON.parse(r.stdout);
    } catch {
      failures.push('stdout is not one JSON value');
    }
  }
  if (r.exit !== expect.exit) failures.push(`exit ${r.exit}, expected ${expect.exit}`);
  const codes = codesOf(json, all);
  for (const code of expect.codes ?? []) if (!codes.includes(code)) failures.push(`code ${code} missing (found: ${codes.join(' ') || 'none'})`);
  if (expect.json && row.door === 'cli-json' && json !== null) {
    if (json.schema !== expect.json.schema) failures.push(`schema ${json.schema}, expected ${expect.json.schema}`);
    for (const key of expect.json.required ?? []) if (!Object.hasOwn(json, key)) failures.push(`JSON field ${key} missing`);
    for (const [key, want] of Object.entries(expect.json.equal ?? {})) {
      const got = getPath(json, key);
      if (got !== want) failures.push(`JSON ${key} is ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`);
    }
  }
  for (const s of expect.text ?? []) if (!all.includes(s)) failures.push(`output lacks ${JSON.stringify(s)}`);
  for (const s of expect.forbid ?? []) {
    // <work>: the work directory, as written and as a JSON string would escape it.
    const forms = s === WORK_TOKEN ? [...new Set(workDirs.flatMap((d) => [d, JSON.stringify(d).slice(1, -1)]))] : [s];
    if (forms.some((f) => all.includes(f))) failures.push(`output contains ${s === WORK_TOKEN ? 'the work directory (an absolute path)' : JSON.stringify(s)}`);
  }
  if (expect.quotedOnly && !insideQuotes(all, expect.quotedOnly)) failures.push(`${JSON.stringify(expect.quotedOnly)} appears outside a quoted string`);
  for (const rel of expect.absent ?? []) if (existsSync(path.join(cwd, rel))) failures.push(`${rel} was created: an argument ran as shell source`);
  if (expect.maxChars && r.stdout.trim().length > expect.maxChars) failures.push(`answer is ${r.stdout.trim().length} chars, over ${expect.maxChars}`);
  return { failures, codes };
}

function runRow(row, app, apps, work) {
  const launch = launchFor(row, app, apps);
  const planted = row.plant ? plantFixture(app, work) : null;
  let r;
  try {
    if (planted) PLANTS[row.plant](planted.fx);
    const t0 = performance.now();
    const p = spawnSync(process.execPath, launch.argv, { cwd: launch.cwd, env: baseEnv(), encoding: 'utf8', timeout: CLI_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 });
    r = { exit: p.status, signal: p.signal, error: p.error?.code ?? p.error?.message, stdout: p.stdout ?? '', stderr: p.stderr ?? '', ms: Math.round(performance.now() - t0) };
  } finally {
    planted?.restore();
  }
  const { failures, codes } = judge(row, r, launch.cwd, [work, realpathSync.native(work)]);
  return {
    id: row.id,
    group: row.group,
    app: row.app,
    door: row.door,
    launch: launch.line,
    command: row.command,
    args: row.args.map((a) => (a.length > 120 ? `<${a.length} chars>` : a)),
    plant: row.plant ?? null,
    exit: r.exit,
    expected_exit: row.expect.exit,
    codes,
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
  if (report.guard.length) lines.push('### Coverage guard', '', ...report.guard.map((p) => `- ${p}`), '');
  const failed = results.filter((r) => !r.pass);
  if (failed.length) {
    lines.push('### Failures', '');
    for (const f of failed) lines.push(`- \`${f.id}\` (${f.door}, ${f.launch}): ${f.failures.join('; ')}`);
    lines.push('');
  }
  lines.push('| Scenario | Exit | ms | Result |', '|---|---|---|---|');
  for (const r of results) lines.push(`| \`${r.id}\` | ${r.exit} | ${r.duration_ms} | ${r.pass ? 'pass' : 'FAIL'} |`);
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
      const result = runRow(row, apps.get(row.app), apps, work);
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

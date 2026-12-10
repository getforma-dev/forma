#!/usr/bin/env node
// Spike 0.1 (FORMA-373, plan step 0.1): fast-check fidelity.
//
// Throwaway. Compares, per page, the codes of
//   (a) fast:  the app's own @getforma/compiler, loaded through its package
//       `exports['.'].import` after a realpath check (plan D14), running
//       generateRealIr inside collectDiagnostics with the catch INSIDE the
//       callback (plan section 4, load-bearing note), and
//   (b) build: the app's own @getforma/build build() with `diagnosticsJson`,
//       from a scratch build script,
// over the 52 BUILD-* conformance `fail/` fixtures of a tag and the three
// published templates. It also runs the app's own `typescript` (noEmit) over
// each template's tsconfig, and times fast check and types, cold and warm.
//
// Usage:
//   node packages/cli/spikes/fast-vs-build.mjs --tag v3.2.0 [--work DIR] [--only BUILD-610,...] [--jobs 4]
// Work dir default: $FORMA_SPIKE_WORK or ../../../../spikes-work/0.1 next to the worktree.
// Writes <work>/results.json and prints a summary. macOS-measured; Ubuntu and
// Windows numbers come from CI later.

import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, relative, resolve, sep, isAbsolute } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '../../..');
const args = process.argv.slice(2);
const flag = (name, dflt) => {
  const i = args.indexOf(name);
  return i === -1 ? dflt : args[i + 1];
};

const TEMPLATES = ['minimal', 'native-router', 'dashboard'];
// The SSR entries each template's build.ts declares in its SSR mode
// (`build:ssr`). Step 1.2's entries.ts reads these from build.ts with
// @babel/parser; the spike states them.
const TEMPLATE_ENTRIES = {
  minimal: { home: 'src/home/app.tsx', about: 'src/about/app.tsx' },
  'native-router': { shell: 'src/shell/app.tsx', home: 'src/home/app.tsx', about: 'src/about/app.tsx' },
  dashboard: {}, // entry declares ssr:false; no compiler installed
};

// Step 4: an earlier finding plus a BUILD-610 that is THROWN (PropsSchemaError).
// BUILD-501 (a module-level signal read) is reported in module analysis,
// before the props schema and the walk; the Map prop then throws BUILD-610.
const KEEP_610 = {
  'KEEP-610-a': {
    'app.tsx': `import { h, mount, createSignal } from '@getforma/core';
function loadRows() { return 'r'; }
const [rows] = createSignal(loadRows());
void rows;
type Props = { value: Map<string, string> };
function Page(props: Props) {
  return <main><p>static</p></main>;
}
mount(() => Page({ value: new Map() }), '#app');
`,
  },
  // Earlier module finding (BUILD-501), then a walk refusal that throws BUILD-610 (BUILD-101).
  'KEEP-610-b': {
    'app.tsx': `import { h, mount, createSignal } from '@getforma/core';
function loadRows() { return 'r'; }
const [rows] = createSignal(loadRows());
void rows;
const helpers = { extra: () => <em>extra</em> };
mount(() => (
  <main>
    <div>{helpers.extra()}</div>
  </main>
), '#app');
`,
  },
  // Page in its own file: earlier module finding in app.tsx, thrown BUILD-610 in page.tsx.
  'KEEP-610-c': {
    'app.tsx': `import { h, mount, createSignal } from '@getforma/core';
import { Page } from './page';
function loadRows() { return 'r'; }
const [rows] = createSignal(loadRows());
void rows;
mount(() => Page({ value: new Map() }), '#app');
`,
    'page.tsx': `import { h } from '@getforma/core';
type Props = { value: Map<string, string> };
export function Page(props: Props) { return <p>Declared page</p>; }
`,
  },
};

// BUILD-105 and BUILD-401 import packages that do not exist (the corpus test
// bundles with packages:'external'). A real build must resolve them, so these
// variants rename the import to a stub package installed in the scratch app.
const STUBS = {
  'fixture-rows-package-stub': "export const ROWS = [{ name: 'a' }];\n",
  'fixture-fancy-ui-stub': "export function Fancy() { return null; }\n",
};
const STUB_VARIANTS = { 'BUILD-105': 'fixture-rows-package', 'BUILD-401': 'fixture-fancy-ui' };

// Seeded faults in copies of the templates.
const PROBES = [
  {
    name: 'nr-dup-outlet', template: 'native-router', file: 'src/shell/app.tsx',
    what: 'native-router shell with a second data-forma-outlet div (owner-only rule)',
    edit: (s) => s.replace('<div data-forma-outlet="main"></div>', '<div data-forma-outlet="main"></div><div data-forma-outlet="side"></div>'),
  },
  {
    name: 'nr-outlet-in-island', template: 'native-router', file: 'src/shell/app.tsx',
    what: 'native-router shell outlet moved inside the LayoutCounter island (owner-only rule)',
    edit: (s) => s.replace('<div data-forma-outlet="main"></div>', '').replace('<output id="layout-count">', '<div data-forma-outlet="main"></div><output id="layout-count">'),
  },
  {
    name: 'nr-no-outlet', template: 'native-router', file: 'src/shell/app.tsx',
    what: 'native-router shell with its outlet removed',
    edit: (s) => s.replace('<div data-forma-outlet="main"></div>', ''),
  },
  {
    name: 'min-map', template: 'minimal', file: 'src/home/app.tsx',
    what: 'minimal home with an items.map() child (BUILD-701 seeded)',
    edit: (s) => s.replace('<h1>app-minimal</h1>', "<h1>app-minimal</h1><ul>{['a', 'b'].map((i) => <li>{i}</li>)}</ul>"),
  },
  {
    name: 'min-unregistered-island', template: 'minimal', file: 'src/home/app.tsx',
    what: 'minimal home with Counter dropped from activateIslands (island registry)',
    edit: (s) => s.replace('await activateIslands({ Counter });', 'await activateIslands({});'),
  },
  {
    name: 'min-getter-child', template: 'minimal', file: 'src/home/app.tsx',
    what: 'minimal Counter with {count()} as a child (the CHECK-101 lint target)',
    edit: (s) => s.replace('<span>{() => count()}</span>', '<span>{count()}</span>'),
  },
];

// ---------------------------------------------------------------------------
// Worker modes (child processes, so "cold" is a real cold process)
// ---------------------------------------------------------------------------

/** Load the app's compiler the way plan D14 says: exports import + realpath check. */
async function loadCompiler(admin) {
  const pkgDir = join(admin, 'node_modules', '@getforma', 'compiler');
  if (!existsSync(join(pkgDir, 'package.json'))) return { compiler: null, note: 'not installed' };
  const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
  const exp = pkg.exports?.['.'];
  const target = typeof exp === 'string' ? exp : exp?.import;
  if (!target) throw new Error('compiler has no exports["."].import');
  const file = realpathSync.native(join(pkgDir, target));
  const nm = realpathSync.native(join(admin, 'node_modules'));
  const rel = relative(nm, file);
  if (rel.startsWith('..') || isAbsolute(rel)) throw new Error(`compiler realpath ${file} is outside ${nm}`);
  // Evidence for D14: createRequire cannot resolve the package.
  let createRequireResult;
  try {
    createRequireResult = 'resolved: ' + createRequire(join(admin, 'package.json')).resolve('@getforma/compiler');
  } catch (err) {
    createRequireResult = `${err.code ?? err.name}: ${String(err.message).split('\n')[0]}`;
  }
  const compiler = await import(pathToFileURL(file).href);
  return { compiler, file, version: pkg.version, exportsImport: target, createRequireResult };
}

/** One page through the fast path. Catch inside the callback; match on err.code. */
function fastPage(compiler, entry, { readmeRecipe = false } = {}) {
  const lines = [];
  const warn = console.warn;
  const log = console.log;
  console.warn = (...a) => lines.push(a.map(String).join(' '));
  console.log = () => {};
  let thrown = null;
  let diagnostics = [];
  try {
    if (readmeRecipe) {
      // The README recipe: the catch is OUTSIDE collectDiagnostics.
      try {
        diagnostics = compiler.collectDiagnostics(() => compiler.generateRealIr(entry)).diagnostics;
      } catch (err) {
        thrown = { code: err?.code ?? null, name: err?.constructor?.name ?? null, message: String(err?.message).slice(0, 200) };
      }
    } else {
      ({ diagnostics } = compiler.collectDiagnostics(() => {
        try {
          return compiler.generateRealIr(entry);
        } catch (err) {
          // PropsSchemaError / EntryPolicyError are not exported: match the code.
          const code = typeof err?.code === 'string' && /^BUILD-\d{3}$/.test(err.code) ? err.code : null;
          thrown = { code, name: err?.constructor?.name ?? null, message: String(err?.message).slice(0, 200), coded: !!code };
          return null;
        }
      }));
    }
  } finally {
    console.warn = warn;
    console.log = log;
  }
  // The plugin dedupes on [code,file,line,column,message]; do the same.
  const seen = new Set();
  const kept = diagnostics.filter((d) => {
    const key = JSON.stringify([d.code, d.file, d.line, d.column, d.message]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return {
    thrown,
    diagnostics: kept.map((d) => ({ code: d.code, file: d.file, line: d.line, column: d.column, strict: d.strict, message: String(d.message).slice(0, 240) })),
    irLines: lines.filter((l) => l.includes('IR:')).length,
  };
}

function hr(t0) {
  return Math.round((performance.now() - t0) * 10) / 10;
}

/** TypeScript over the app's tsconfig, noEmit; cold, warm fresh, warm with oldProgram. */
async function typesCheck(admin) {
  const t0 = performance.now();
  const tsPkg = join(admin, 'node_modules', 'typescript');
  const tsFile = realpathSync.native(join(tsPkg, JSON.parse(readFileSync(join(tsPkg, 'package.json'), 'utf8')).main));
  const tsmod = await import(pathToFileURL(tsFile).href);
  const ts = tsmod.default ?? tsmod;
  const loadMs = hr(t0);
  const configPath = join(admin, 'tsconfig.json');
  const run = (oldProgram) => {
    const t = performance.now();
    const cfg = ts.readConfigFile(configPath, ts.sys.readFile);
    const parsed = ts.parseJsonConfigFileContent(cfg.config, ts.sys, admin);
    const program = ts.createProgram({ rootNames: parsed.fileNames, options: { ...parsed.options, noEmit: true }, oldProgram });
    const diags = [...parsed.errors, ...ts.getPreEmitDiagnostics(program)];
    const errors = diags.map((d) => {
      const where = d.file && d.start !== undefined ? (() => {
        const p = d.file.getLineAndCharacterOfPosition(d.start);
        return `${relative(admin, d.file.fileName)}:${p.line + 1}:${p.character + 1}`;
      })() : '(config)';
      return `${where} TS${d.code} ${ts.flattenDiagnosticMessageText(d.messageText, ' ').slice(0, 160)}`;
    });
    return { ms: hr(t), errors, files: parsed.fileNames.length, program };
  };
  const cold = run(undefined);
  const warmFresh = run(undefined);
  const warmReuse = run(cold.program);
  // What an MCP process would keep: a host whose SourceFile cache survives
  // between checks (keyed by path and mtime), plus the old program.
  const cache = new Map();
  const cfg0 = ts.parseJsonConfigFileContent(ts.readConfigFile(configPath, ts.sys.readFile).config, ts.sys, admin);
  const opts = { ...cfg0.options, noEmit: true };
  const host = ts.createCompilerHost(opts);
  const getSourceFile = host.getSourceFile.bind(host);
  host.getSourceFile = (fileName, lang, onError, shouldCreate) => {
    let mtime = 0;
    try { mtime = ts.sys.getModifiedTime?.(fileName)?.getTime() ?? 0; } catch {}
    const hit = cache.get(fileName);
    if (hit && hit.mtime === mtime) return hit.sf;
    const sf = getSourceFile(fileName, lang, onError, shouldCreate);
    if (sf) { sf.version = String(mtime); cache.set(fileName, { mtime, sf }); }
    return sf;
  };
  let prev;
  const cachedRun = () => {
    const t = performance.now();
    const program = ts.createProgram({ rootNames: cfg0.fileNames, options: opts, host, oldProgram: prev });
    const n = ts.getPreEmitDiagnostics(program).length;
    prev = program;
    return { ms: hr(t), n };
  };
  const cachedFirst = cachedRun();
  const cachedWarm = [cachedRun(), cachedRun(), cachedRun()];
  // A semantic-diagnostics builder over the same cached host: unchanged
  // re-check, then a one-file edit (an appended comment, in memory only).
  let builder;
  const builderRun = (editFile, n) => {
    if (editFile) {
      const text = ts.sys.readFile(editFile) + `\n// spike edit ${n}\n`;
      const sf = ts.createSourceFile(editFile, text, opts.target ?? ts.ScriptTarget.ES2022, true);
      sf.version = `edit-${n}`;
      cache.set(editFile, { mtime: ts.sys.getModifiedTime?.(editFile)?.getTime() ?? 0, sf });
    }
    const t = performance.now();
    builder = ts.createSemanticDiagnosticsBuilderProgram(cfg0.fileNames, opts, host, builder);
    const n2 = [...builder.getConfigFileParsingDiagnostics(), ...builder.getSyntacticDiagnostics(), ...builder.getGlobalDiagnostics(), ...builder.getSemanticDiagnostics()].length;
    return { ms: hr(t), n: n2 };
  };
  const builderFirst = builderRun();
  const builderUnchanged = [builderRun(), builderRun()];
  const editTarget = cfg0.fileNames.find((f) => /app\.tsx$/.test(f)) ?? cfg0.fileNames[0];
  const builderEdited = [builderRun(editTarget, 1), builderRun(editTarget, 2)];
  return {
    version: ts.version,
    loadMs,
    coldMs: cold.ms,
    coldTotalMs: Math.round((loadMs + cold.ms) * 10) / 10,
    warmFreshMs: warmFresh.ms,
    warmReuseMs: warmReuse.ms,
    cachedHostFirstMs: cachedFirst.ms,
    cachedHostWarmMs: cachedWarm.map((r) => r.ms),
    cachedHostErrors: cachedWarm.map((r) => r.n),
    builderFirstMs: builderFirst.ms,
    builderUnchangedMs: builderUnchanged.map((r) => r.ms),
    builderOneFileEditMs: builderEdited.map((r) => r.ms),
    builderErrors: [builderFirst, ...builderUnchanged, ...builderEdited].map((r) => r.n),
    builderEditFile: relative(admin, editTarget),
    rootFiles: cold.files,
    errors: cold.errors,
  };
}

async function workerFast(admin, entriesJson, out, passes) {
  const entries = JSON.parse(entriesJson);
  const t0 = performance.now();
  const loaded = await loadCompiler(admin);
  const importMs = hr(t0);
  const result = { admin, importMs, version: loaded.version, exportsImport: loaded.exportsImport, file: loaded.file, createRequire: loaded.createRequireResult, passes: [], pages: {} };
  if (!loaded.compiler) {
    result.note = 'compiler not installed: compiler layer n/a';
    writeFileSync(out, JSON.stringify(result, null, 2));
    return;
  }
  for (let p = 0; p < passes; p++) {
    const tp = performance.now();
    const perPage = {};
    for (const [page, rel] of Object.entries(entries)) {
      const tq = performance.now();
      const r = fastPage(loaded.compiler, resolve(admin, rel));
      r.ms = hr(tq);
      perPage[page] = r;
      if (p === 0) {
        result.pages[page] = r;
        result.pages[page].readme = fastPage(loaded.compiler, resolve(admin, rel), { readmeRecipe: true });
      }
    }
    result.passes.push({ ms: hr(tp), perPageMs: Object.fromEntries(Object.entries(perPage).map(([k, v]) => [k, v.ms])) });
  }
  result.coldMs = Math.round((importMs + result.passes[0].ms) * 10) / 10;
  writeFileSync(out, JSON.stringify(result, null, 2));
}

async function workerTypes(admin, out) {
  writeFileSync(out, JSON.stringify(await typesCheck(admin), null, 2));
}

// ---------------------------------------------------------------------------
// Coordinator
// ---------------------------------------------------------------------------

function sh(cmd, argv, opts = {}) {
  const r = spawnSync(cmd, argv, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '', error: r.error };
}

function runAsync(cmd, argv, opts = {}) {
  return new Promise((res) => {
    const t = performance.now();
    const child = spawn(cmd, argv, { ...opts, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    const timer = setTimeout(() => child.kill('SIGKILL'), opts.timeout ?? 180_000);
    child.on('close', (status) => {
      clearTimeout(timer);
      res({ status, stdout, stderr, ms: hr(t) });
    });
  });
}

async function pool(items, jobs, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: jobs }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  }));
  return out;
}

function ensureApps(work) {
  for (const t of TEMPLATES) {
    const app = join(work, `app-${t}`);
    if (!existsSync(app)) {
      const r = sh('npx', ['-y', '@getforma/create-app@3.2.0', `app-${t}`, '--template', t], { cwd: work });
      if (r.status !== 0) throw new Error(`scaffold ${t} failed: ${r.stderr}`);
    }
    if (!existsSync(join(app, 'admin', 'node_modules'))) {
      const r = sh('npm', ['ci', '--no-audit', '--no-fund'], { cwd: join(app, 'admin') });
      if (r.status !== 0) throw new Error(`npm ci ${t} failed: ${r.stderr}`);
    }
  }
}

function ensureFixtures(work, tag) {
  const root = join(work, 'fixtures');
  const corpus = join(root, 'packages/compiler/tests/fixtures/conformance');
  if (!existsSync(corpus)) {
    mkdirSync(root, { recursive: true });
    const tar = execFileSync('git', ['-C', REPO, 'archive', tag, 'packages/compiler/tests/fixtures/conformance'], { maxBuffer: 64 * 1024 * 1024 });
    execFileSync('tar', ['-x', '-C', root], { input: tar });
  }
  return corpus;
}

function markers(dir) {
  const found = [];
  for (const name of readdirSync(dir)) {
    readFileSync(join(dir, name), 'utf8').split('\n').forEach((text, i) => {
      for (const m of text.matchAll(/expect: (BUILD-\d{3})/g)) found.push({ code: m[1], file: name, line: i + 1 });
    });
  }
  return found;
}

/** A scratch copy of the minimal app, with its own real node_modules (realpath check). */
function ensureFixtureApp(work) {
  const fxApp = join(work, 'fx-app');
  if (!existsSync(join(fxApp, 'admin', 'node_modules'))) {
    rmSync(fxApp, { recursive: true, force: true });
    cpSync(join(work, 'app-minimal'), fxApp, { recursive: true, filter: (s) => basename(s) !== '.git' });
  }
  return join(fxApp, 'admin');
}

const uniq = (xs) => [...new Set(xs)].sort();
const locKey = (d) => `${d.code} ${basename(d.file || '?')}:${d.line}`;

async function buildFixture(admin, name, entryRel, outRoot) {
  const outDir = `spike-out/${name}`;
  rmSync(join(admin, outDir), { recursive: true, force: true });
  mkdirSync(join(admin, outDir), { recursive: true });
  const script = join(admin, outDir, 'build.mjs');
  writeFileSync(script, `import { build } from '@getforma/build';
try {
  await build({
    app: 'fx',
    ssr: true,
    strict: true,
    entryPoints: [{ entry: ${JSON.stringify(entryRel)}, outfile: 'page.js' }],
    ssrEntryPoints: { page: ${JSON.stringify(entryRel)} },
    routes: { '/': { js: ['page'], css: [] } },
    outputDir: ${JSON.stringify(outDir + '/dist')},
    diagnosticsJson: ${JSON.stringify(outDir + '/diagnostics.json')},
  });
  console.log('SPIKE_BUILD_OK');
} catch (err) {
  console.log('SPIKE_BUILD_THREW ' + JSON.stringify(String(err && err.message).slice(0, 1500)));
}
`);
  // The script must resolve @getforma/build from the app: place it under admin/.
  const r = await runAsync(process.execPath, [script], { cwd: admin, timeout: 180_000 });
  return readBuildOutcome(admin, outDir, r);
}

function readBuildOutcome(admin, outDir, r) {
  const jsonPath = join(admin, outDir, 'diagnostics.json');
  let json = null;
  if (existsSync(jsonPath)) json = JSON.parse(readFileSync(jsonPath, 'utf8'));
  const threw = /SPIKE_BUILD_THREW (.*)/.exec(r.stdout)?.[1] ?? (r.status !== 0 ? JSON.stringify((r.stderr || r.stdout).slice(-1500)) : null);
  const diagnostics = (json?.diagnostics ?? []).map((d) => ({ code: d.code, severity: d.severity, page: d.page, file: d.file, line: d.line, column: d.column }));
  const threwCodes = threw ? uniq([...JSON.parse(threw).matchAll(/(?<=^|\s)BUILD-\d{3}(?=\s|:|$)/gm)].map((m) => m[0])) : [];
  return { ms: r.ms, ok: /SPIKE_BUILD_OK/.test(r.stdout), threw: threw ? JSON.parse(threw) : null, threwCodes, jsonWritten: !!json, diagnostics, status: r.status };
}

function compare(fastDiags, buildDiags) {
  const f = uniq(fastDiags.map((d) => d.code));
  const b = uniq(buildDiags.map((d) => d.code));
  const fl = uniq(fastDiags.map(locKey));
  const bl = uniq(buildDiags.map(locKey));
  return {
    fastCodes: f,
    buildCodes: b,
    fastLocs: fl,
    buildLocs: bl,
    codesEqual: JSON.stringify(f) === JSON.stringify(b),
    onlyFast: f.filter((c) => !b.includes(c)),
    onlyBuild: b.filter((c) => !f.includes(c)),
    locsEqual: JSON.stringify(fl) === JSON.stringify(bl),
    onlyFastLocs: fl.filter((c) => !bl.includes(c)),
    onlyBuildLocs: bl.filter((c) => !fl.includes(c)),
  };
}

async function main() {
  if (args[0] === '--worker-fast') return workerFast(args[1], args[2], args[3], Number(args[4] ?? 4));
  if (args[0] === '--worker-types') return workerTypes(args[1], args[2]);

  const tag = flag('--tag', 'v3.2.0');
  const work = resolve(flag('--work', process.env.FORMA_SPIKE_WORK ?? resolve(REPO, '../spikes-work/0.1')));
  const only = flag('--only', '') ? flag('--only', '').split(',') : null;
  const jobs = Number(flag('--jobs', '4'));
  mkdirSync(work, { recursive: true });
  const self = fileURLToPath(import.meta.url);
  const results = { tag, work, stubs: {}, node: process.version, platform: `${process.platform}-${process.arch}`, when: new Date().toISOString(), templates: {}, fixtures: {}, keep610: {} };

  ensureApps(work);
  const corpus = ensureFixtures(work, tag);

  // One template app: fast (cold process, 4 passes), types, and its own build.ts
  // with diagnosticsJson added, in SSR mode (`--ssr --strict`, as build:ssr).
  const templateCase = async (key, admin, entries, withTypes) => {
    const tmp = join(work, `tmp-${key}`);
    mkdirSync(tmp, { recursive: true });
    const fastOut = join(tmp, 'fast.json');
    const tFast = performance.now();
    sh(process.execPath, [self, '--worker-fast', admin, JSON.stringify(entries), fastOut, '4']);
    const fastProcessMs = hr(tFast);
    const fast = JSON.parse(readFileSync(fastOut, 'utf8'));
    fast.processMs = fastProcessMs;
    let types = null;
    if (withTypes) {
      const typesOut = join(tmp, 'types.json');
      const tTypes = performance.now();
      const tr = sh(process.execPath, [self, '--worker-types', admin, typesOut]);
      types = existsSync(typesOut) ? JSON.parse(readFileSync(typesOut, 'utf8')) : { failed: tr.stderr.slice(-800) };
      types.processMs = hr(tTypes);
    }
    const src = readFileSync(join(admin, 'build.ts'), 'utf8');
    if (!src.includes('await build({')) throw new Error(`${key}: build.ts shape changed`);
    writeFileSync(join(admin, 'build-spike.ts'), src.replace('await build({', "await build({\n  diagnosticsJson: 'spike-out/template/diagnostics.json',"));
    rmSync(join(admin, 'spike-out/template'), { recursive: true, force: true });
    const br = await runAsync(join(admin, 'node_modules/.bin/tsx'), ['build-spike.ts', '--ssr', '--strict'], { cwd: admin, timeout: 300_000 });
    const build = readBuildOutcome(admin, 'spike-out/template', { ...br, stdout: br.status === 0 ? br.stdout + '\nSPIKE_BUILD_OK' : br.stdout + `\nSPIKE_BUILD_THREW ${JSON.stringify((br.stderr || br.stdout).slice(-1500))}` });
    const fastDiags = Object.values(fast.pages).flatMap((p) => p.diagnostics);
    const thrown = Object.fromEntries(Object.entries(fast.pages).filter(([, p]) => p.thrown).map(([k, p]) => [k, p.thrown]));
    return { fast, types, build, thrown, cmp: compare(fastDiags, build.diagnostics) };
  };

  // --- Templates ---------------------------------------------------------
  if (!only) {
    for (const t of TEMPLATES) {
      results.templates[t] = await templateCase(t, join(work, `app-${t}`, 'admin'), TEMPLATE_ENTRIES[t], true);
      console.error(`template ${t}: fast ${JSON.stringify(results.templates[t].cmp.fastCodes)} build ${JSON.stringify(results.templates[t].cmp.buildCodes)} ts errors ${results.templates[t].types.errors?.length}`);
    }
    // Seeded faults in template copies: where the build's extra context
    // (navigation owner, island registry) could make the two paths differ.
    results.probes = {};
    for (const probe of PROBES) {
      const app = join(work, `probe-${probe.name}`);
      rmSync(app, { recursive: true, force: true });
      cpSync(join(work, `app-${probe.template}`), app, { recursive: true, filter: (s) => basename(s) !== '.git' && !s.includes(`${sep}spike-out`) });
      const file = join(app, 'admin', probe.file);
      const before = readFileSync(file, 'utf8');
      const after = probe.edit(before);
      if (after === before) throw new Error(`probe ${probe.name}: edit did not apply`);
      writeFileSync(file, after);
      const r = await templateCase(`probe-${probe.name}`, join(app, 'admin'), TEMPLATE_ENTRIES[probe.template], false);
      results.probes[probe.name] = { what: probe.what, ...r };
      console.error(`probe ${probe.name}: fast ${JSON.stringify(r.cmp.fastLocs)} build ${JSON.stringify(r.cmp.buildLocs)}`);
    }
  }

  // --- Fixtures ----------------------------------------------------------
  const admin = ensureFixtureApp(work);
  const fxRoot = join(admin, 'src', 'fx');
  const codes = readdirSync(corpus).filter((c) => /^BUILD-\d{3}$/.test(c)).filter((c) => !only || only.includes(c)).sort();
  const cases = [];
  for (const code of codes) {
    const dest = join(fxRoot, code);
    rmSync(dest, { recursive: true, force: true });
    cpSync(join(corpus, code, 'fail'), dest, { recursive: true });
    const entry = ['app.tsx', 'app.ts'].find((f) => existsSync(join(dest, f)));
    cases.push({ name: code, entryRel: `src/fx/${code}/${entry}`, expected: markers(join(corpus, code, 'fail')) });
  }
  for (const [pkg, text] of Object.entries(STUBS)) {
    const dir = join(admin, 'node_modules', pkg);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: pkg, version: '0.0.0', type: 'module', exports: { '.': './index.js' } }));
    writeFileSync(join(dir, 'index.js'), text);
  }
  for (const [code, pkg] of Object.entries(STUB_VARIANTS)) {
    const name = `${code}+stub`;
    if (only && !only.includes(code) && !only.includes(name)) continue;
    const dest = join(fxRoot, name);
    rmSync(dest, { recursive: true, force: true });
    cpSync(join(corpus, code, 'fail'), dest, { recursive: true });
    for (const f of readdirSync(dest)) writeFileSync(join(dest, f), readFileSync(join(dest, f), 'utf8').replaceAll(`'${pkg}'`, `'${pkg}-stub'`));
    cases.push({ name, entryRel: `src/fx/${name}/app.tsx`, expected: markers(join(corpus, code, 'fail')), stub: true });
  }
  for (const [name, files] of Object.entries(KEEP_610)) {
    if (only && !only.includes(name)) continue;
    const dest = join(fxRoot, name);
    rmSync(dest, { recursive: true, force: true });
    mkdirSync(dest, { recursive: true });
    for (const [f, text] of Object.entries(files)) writeFileSync(join(dest, f), text);
    cases.push({ name, entryRel: `src/fx/${name}/app.tsx`, expected: [], keep: true });
  }

  // Fast: one cold process over all cases, so later cases are warm.
  const fastOut = join(work, 'fast-fixtures.json');
  sh(process.execPath, [self, '--worker-fast', admin, JSON.stringify(Object.fromEntries(cases.map((c) => [c.name, c.entryRel]))), fastOut, '2']);
  const fast = JSON.parse(readFileSync(fastOut, 'utf8'));
  results.fixtureFastRun = { importMs: fast.importMs, coldMs: fast.coldMs, passes: fast.passes.map((p) => p.ms), createRequire: fast.createRequire, exportsImport: fast.exportsImport, file: fast.file };

  const builds = await pool(cases, jobs, (c) => buildFixture(admin, c.name, c.entryRel));
  cases.forEach((c, i) => {
    const f = fast.pages[c.name];
    const b = builds[i];
    const entry = {
      expected: uniq(c.expected.map((m) => m.code)),
      expectedLocs: uniq(c.expected.map((m) => `${m.code} ${m.file}:${m.line}`)),
      fast: { codes: uniq(f.diagnostics.map((d) => d.code)), locs: uniq(f.diagnostics.map(locKey)), thrown: f.thrown, ms: f.ms, warmMs: fast.passes[1]?.perPageMs?.[c.name], readme: { kept: f.readme.diagnostics.length, codes: uniq(f.readme.diagnostics.map((d) => d.code)), thrown: f.readme.thrown } },
      build: { codes: uniq(b.diagnostics.map((d) => d.code)), locs: uniq(b.diagnostics.map(locKey)), ok: b.ok, threwCodes: b.threwCodes, threw: b.threw ? b.threw.slice(0, 600) : null, jsonWritten: b.jsonWritten, ms: b.ms },
      cmp: compare(f.diagnostics, b.diagnostics),
    };
    entry.fastMatchesExpected = JSON.stringify(entry.fast.codes) === JSON.stringify(entry.expected);
    entry.fastLocsMatchExpected = JSON.stringify(entry.fast.locs) === JSON.stringify(entry.expectedLocs);
    if (c.keep) results.keep610[c.name] = entry;
    else if (c.stub) results.stubs[c.name] = entry;
    else results.fixtures[c.name] = entry;
  });

  writeFileSync(join(work, 'results.json'), JSON.stringify(results, null, 2));

  // --- Summary -----------------------------------------------------------
  const fx = Object.entries(results.fixtures);
  const equal = fx.filter(([, e]) => e.cmp.codesEqual).length;
  console.log(`\nfixtures: ${fx.length}; fast codes == build codes: ${equal}; differ: ${fx.length - equal}`);
  console.log(`fast == markers: ${fx.filter(([, e]) => e.fastMatchesExpected).length}; fast locs == markers: ${fx.filter(([, e]) => e.fastLocsMatchExpected).length}`);
  for (const [name, e] of fx) {
    const tag2 = e.cmp.codesEqual ? (e.cmp.locsEqual ? 'same' : 'same-codes/locs-differ') : 'DIFF';
    console.log(`${name.padEnd(10)} ${tag2.padEnd(22)} fast=${e.fast.codes.join(',') || '-'} build=${e.build.codes.join(',') || '-'}${e.build.ok ? '' : ` (build threw${e.build.jsonWritten ? '' : ', no JSON'}: ${e.build.threwCodes.join(',')})`} thrown=${e.fast.thrown?.code ?? '-'} readmeKept=${e.fast.readme.kept} fast=${e.fast.ms}ms/${e.fast.warmMs}ms build=${e.build.ms}ms`);
  }
  for (const [name, e] of Object.entries(results.stubs)) {
    console.log(`${name}: codesEqual=${e.cmp.codesEqual} fast=${e.fast.codes.join(',')} build=${e.build.codes.join(',')} buildOk=${e.build.ok} json=${e.build.jsonWritten} threw=${(e.build.threw || '').slice(0, 160)}`);
  }
  for (const [name, e] of Object.entries(results.keep610)) {
    console.log(`${name}: fast=${e.fast.locs.join(' | ')} thrown=${JSON.stringify(e.fast.thrown?.code)} readmeKept=${e.fast.readme.kept} build=${e.build.locs.join(' | ')}`);
  }
  for (const [name, e] of Object.entries(results.probes ?? {})) {
    console.log(`probe ${name}: codesEqual=${e.cmp.codesEqual} fast=${e.cmp.fastLocs.join(' | ') || '-'} thrown=${JSON.stringify(Object.values(e.thrown).map((x) => x.code))} build=${e.cmp.buildLocs.join(' | ') || '-'} buildOk=${e.build.ok} json=${e.build.jsonWritten}${e.build.ok ? '' : ` threw=${(e.build.threw || '').replace(/\s+/g, ' ').slice(0, 220)}`}`);
  }
  for (const [t, e] of Object.entries(results.templates)) {
    console.log(`template ${t}: codesEqual=${e.cmp.codesEqual} fast=${e.cmp.fastCodes.join(',') || '-'} build=${e.cmp.buildCodes.join(',') || '-'} buildOk=${e.build.ok} fast cold=${e.fast.coldMs ?? 'n/a'}ms warm=${e.fast.passes?.slice(1).map((p) => p.ms).join('/') ?? 'n/a'}ms ts errors=${e.types.errors?.length} ts cold=${e.types.coldTotalMs}ms warmFresh=${e.types.warmFreshMs}ms warmReuse=${e.types.warmReuseMs}ms cachedHost=${e.types.cachedHostWarmMs?.join('/')}ms builder first=${e.types.builderFirstMs} unchanged=${e.types.builderUnchangedMs?.join('/')} 1-file-edit=${e.types.builderOneFileEditMs?.join('/')}ms errs=${e.types.builderErrors?.join(',')}`);
  }
}

await main();

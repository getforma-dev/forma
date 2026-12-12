// `forma check`'s compiler layer on fake app packages (step 1.2): the D14
// loader, the D36 engine with catch-inside, navigation owners, dedupe, the
// n/a layer (D15), exit statuses and the forma-check/1 answer. The real
// 3.2.0 templates run in tests/slow/check-templates.test.ts.

import { mkdirSync, symlinkSync, renameSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkCommand } from '../src/commands/check.js';
import { CliRefusal } from '../src/core/codes.js';
import { commandTableProblems, COMMANDS } from '../src/core/commands.js';
import { BUNDLE_FAILURE, loadCompiler } from '../src/core/compiler.js';
import { ANSWER_CAP, CHECK_NEXT, PAGE_SIZE, toJson, UNTRUSTED_BANNER } from '../src/core/render.js';
import { ownVersion } from '../src/core/versions.js';
import { BUILD_TS, makeCheckApp } from './check-fixtures.js';
import { makeStack, makeTsOnly, tempDir, write } from './fixtures.js';

const CLI = ownVersion();
type Global = { __formaFakeCalls?: Array<{ page: string; navigationOwner: boolean }>; __formaFakeStops?: number };
const g = globalThis as Global;

beforeEach(() => {
  g.__formaFakeCalls = [];
  g.__formaFakeStops = 0;
});
afterEach(() => vi.restoreAllMocks());

async function check(cwd: string, cursor?: number) {
  const result = await checkCommand.run(cursor === undefined ? {} : { cursor }, { cwd, cliVersion: CLI });
  return { ...result, json: toJson(result.data), text: checkText(result.data) };
}
const checkText = checkCommand.text;

describe('check-fast: the command', () => {
  it('is read-only, served by MCP as check, and passes the capability guard with the table', () => {
    expect(checkCommand.caps).toEqual({ writes: false, execs: false });
    expect(checkCommand.mcpTool).toBe('check');
    expect(commandTableProblems(COMMANDS)).toEqual([]);
    expect(COMMANDS).toContain(checkCommand);
  });

  it('refuses an unknown input field (no flag reaches the engine unchecked)', () => {
    expect(checkCommand.input.safeParse({ root: '/' }).success).toBe(false);
    expect(checkCommand.input.safeParse({ cursor: -1 }).success).toBe(false);
    expect(checkCommand.input.safeParse({ cursor: 3 }).success).toBe(true);
  });
});

describe('check-fast: loading the app compiler (D14)', () => {
  it('imports the compiler through exports[.].import, which createRequire cannot resolve', async () => {
    const root = makeCheckApp(tempDir());
    const admin = path.join(root, 'admin');
    expect(() => createRequire(path.join(admin, 'package.json')).resolve('@getforma/compiler')).toThrow();
    const { compiler } = await loadCompiler(admin);
    expect(compiler?.file).toBe(path.join(admin, 'node_modules', '@getforma', 'compiler', 'dist', 'index.js'));
    expect(compiler?.version).toBe('3.2.0');
  });

  it('refuses a compiler whose real path is outside the app node_modules (CLI-002)', async () => {
    const root = makeCheckApp(tempDir());
    const admin = path.join(root, 'admin');
    const outside = path.join(tempDir(), 'compiler');
    mkdirSync(path.dirname(outside), { recursive: true });
    renameSync(path.join(admin, 'node_modules', '@getforma', 'compiler'), outside);
    symlinkSync(outside, path.join(admin, 'node_modules', '@getforma', 'compiler'), 'junction');
    await expect(loadCompiler(admin)).rejects.toMatchObject({ code: 'CLI-002' });
    await expect(check(root)).rejects.toBeInstanceOf(CliRefusal);
  });
});

describe('check-fast: the compiler layer', () => {
  it('reports compiler findings with root-relative file:line, catalogue fix and why, exit 2', async () => {
    const root = makeCheckApp(tempDir(), { home: "// report: BUILD-501 3 29 signal 'rows' cannot be evaluated\n" });
    const r = await check(root);
    expect(r.exit).toBe(2);
    expect(r.data.ok).toBe(false);
    expect(r.data.layers).toEqual({ compiler: 'ran', lint: 'ran', types: 'n/a' });
    expect(r.data.diagnostics).toEqual([
      {
        layer: 'compiler',
        code: 'BUILD-501',
        severity: 'error',
        page: 'home',
        file: 'admin/src/home/app.tsx',
        line: 3,
        column: 29,
        title: 'Fake signal init',
        message: "signal 'rows' cannot be evaluated",
        why: 'why-501',
        fix: 'fix-501',
        doc: { path: 'knowledge/3.2.0/docs/native-subset.md', lines: [390, 399] },
      },
    ]);
    expect(r.text).toContain('  doc: knowledge/3.2.0/docs/native-subset.md:390-399');
    expect(r.text).toContain("admin/src/home/app.tsx:3:29 BUILD-501 Fake signal init");
    expect(r.text).toContain('  fix: fix-501');
    expect(g.__formaFakeStops).toBe(1);
  });

  it('keeps the earlier diagnostics when the walk throws BUILD-610 (catch-inside), each once', async () => {
    const home = [
      '// note: BUILD-205 2 1 earlier note, carried only by onDiagnostics',
      '// report: BUILD-501 3 29 earlier module finding',
      '// throw: BUILD-610 8 11 helpers.extra(...) cannot be represented',
      '// report: BUILD-501 9 1 never reached after the throw',
    ].join('\n');
    const root = makeCheckApp(tempDir(), { home });
    const r = await check(root);
    expect(r.data.diagnostics.map((d) => `${d.code} ${d.file}:${d.line}`)).toEqual([
      'BUILD-205 admin/src/home/app.tsx:2',
      'BUILD-501 admin/src/home/app.tsx:3',
      'BUILD-610 admin/src/home/app.tsx:8',
    ]);
    // The thrown message embeds the absolute path and esbuild repeats the code: both cleaned.
    expect(r.data.diagnostics[2].message).toBe('BUILD-610 admin/src/home/app.tsx:8:11: helpers.extra(...) cannot be represented');
    expect(r.json).not.toContain(root);
  });

  it('keeps a page-level BUILD-610 (sources changed) beside a BUILD-610 at a line, and drops only the located copy', async () => {
    const home = [
      '// report: BUILD-610 8 11 props cannot be represented',
      '// pageerror: BUILD-610 sources changed while compiling home; retry to publish a coherent browser/IR pair',
    ].join('\n');
    const root = makeCheckApp(tempDir(), { home });
    const r = await check(root);
    expect(r.data.diagnostics.map((d) => `${d.code} ${d.file}:${d.line} ${d.message}`)).toEqual([
      'BUILD-610 admin/src/home/app.tsx:8 props cannot be represented',
      'BUILD-610 :0 sources changed while compiling home; retry to publish a coherent browser/IR pair',
    ]);
  });

  it('runs navigation owners with navigationOwner:true and other pages without it', async () => {
    const buildTs = BUILD_TS.replace("outputDir: 'dist',", "navigationGroups: [{ id: 'main', owners: ['home'], client: 'src/navigation.ts' }],\n  outputDir: 'dist',");
    const root = makeCheckApp(tempDir(), {}, buildTs);
    const r = await check(root);
    expect(r.exit).toBe(0);
    expect(g.__formaFakeCalls?.map((c) => [c.page, c.navigationOwner])).toEqual([
      ['home', true],
      ['about', false],
    ]);
  });

  it('dedupes a finding two pages share (a common component reports once)', async () => {
    const shared = '// report: BUILD-501 2 5 shared finding\n';
    const root = makeCheckApp(tempDir(), { home: shared, about: shared });
    const buildTs = BUILD_TS.replace("{ entry: 'src/about/app.tsx', outfile: 'about.js' },", "{ entry: 'src/home/app.tsx', outfile: 'about.js' },");
    write(path.join(root, 'admin', 'build.ts'), buildTs);
    const r = await check(root);
    expect(r.data.diagnostics.map((d) => `${d.code} ${d.page}`)).toEqual(['BUILD-501 home']);
  });

  it('reports an uncoded esbuild error as CHECK-001 at its place, from the CLI catalogue', async () => {
    const root = makeCheckApp(tempDir(), { about: '// esbuild: 4 7 Could not resolve "./missing"\n\n\nimport "./missing";\n' });
    const r = await check(root);
    expect(r.exit).toBe(2);
    const [d] = r.data.diagnostics;
    expect(`${d.code} ${d.file}:${d.line}:${d.column}`).toBe(`${BUNDLE_FAILURE} admin/src/about/app.tsx:4:8`);
    expect(d.message).toBe('Could not resolve "./missing"');
    expect(d.fix).toMatch(/forma verify build/);
  });

  it('marks a non-strict diagnostic as a note', async () => {
    const root = makeCheckApp(tempDir(), { home: '// note: BUILD-205 2 1 advisory only\n' });
    const r = await check(root);
    expect(r.data.diagnostics[0].severity).toBe('note');
    expect(r.text).toContain('BUILD-205 Fake note (note)');
  });

  it('exits 0 with ok:true on a note alone, listing it (D45)', async () => {
    const root = makeCheckApp(tempDir(), { home: '// note: BUILD-205 2 1 advisory only\n' });
    const r = await check(root);
    expect(r.exit).toBe(0);
    expect(r.data).toMatchObject({ ok: true, done: false, total: 1 });
    expect(r.data.diagnostics.map((d) => `${d.code} ${d.severity}`)).toEqual(['BUILD-205 note']);
    expect(r.data.next).toContain(CHECK_NEXT.verifyFull);
  });

  it('exits 2 with ok:false on a note plus an error (D45)', async () => {
    const root = makeCheckApp(tempDir(), { home: "// note: BUILD-205 2 1 advisory only\n// report: BUILD-501 3 29 signal 'rows' cannot be evaluated\n" });
    const r = await check(root);
    expect(r.exit).toBe(2);
    expect(r.data).toMatchObject({ ok: false, done: false, total: 2 });
    expect(r.data.diagnostics.map((d) => `${d.code} ${d.severity}`)).toEqual(['BUILD-205 note', 'BUILD-501 error']);
    expect(r.data.next).toContain(CHECK_NEXT.fixThenRecheck);
  });

  it('prints none of the compiler console output (IR lines) through the console', async () => {
    const warn = vi.spyOn(console, 'warn');
    const log = vi.spyOn(console, 'log');
    const root = makeCheckApp(tempDir(), { home: '// report: BUILD-501 3 29 x\n' });
    await check(root);
    expect(warn).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it('a clean app exits 0 with done:false first and next naming verify full and one-at-a-time findings', async () => {
    const root = makeCheckApp(tempDir());
    const r = await check(root);
    expect(r.exit).toBe(0);
    expect(Object.keys(r.data).slice(0, 2)).toEqual(['done', 'next']);
    expect(r.json.startsWith('{"done":false,"next":[')).toBe(true);
    expect(r.data).toMatchObject({ schema: 'forma-check/1', ok: true, level: 'fast', total: 0, diagnostics: [], truncated: false });
    expect(r.data.versions).toMatchObject({ cli: CLI, core: '3.2.0', compiler: '3.2.0' });
    expect(r.data.next).toEqual([CHECK_NEXT.verifyFull, CHECK_NEXT.oneAtATime]);
    expect(r.data.next[0]).toMatch(/^forma verify full/);
    expect(r.data.next[1]).toMatch(/one at a time/);
    expect(r.text.split('\n')[0]).toBe(UNTRUSTED_BANNER);
  });

  it('pages with a cursor', async () => {
    // The margin is under one finding: 39 of these findings make 11,697 chars of
    // JSON, and a 40th (about 300 chars with its doc pointer) passes ANSWER_CAP
    // (12,000), so the renderer cuts the page at 39. A small change to a
    // finding's fields, its doc pointer lines or the info lines can move this
    // pin; the next test pins PAGE_SIZE (40) on its own.
    const lines = Array.from({ length: 45 }, (_, i) => `// report: BUILD-501 ${i + 1} 1 finding ${i + 1}`);
    const root = makeCheckApp(tempDir(), { home: lines.join('\n') });
    const first = await check(root);
    expect(first.data.total).toBe(45);
    expect(first.data.truncated).toBe(true);
    expect(first.data.diagnostics).toHaveLength(39);
    expect(first.data.cursor).toBe(39);
    expect(first.data.next[0]).toBe('forma check --cursor 39');
    const second = await check(root, 39);
    expect(second.data.diagnostics.map((d) => d.line)).toEqual([40, 41, 42, 43, 44, 45]);
    expect(second.data.truncated).toBe(false);
    expect(second.data.cursor).toBeUndefined();
  });

  it('pages at PAGE_SIZE (40) when the findings are short enough to fit the cap', async () => {
    // BUILD-101 findings with a one-letter message: 40 make about 10,400 chars of
    // JSON, about 1,500 under ANSWER_CAP, so only PAGE_SIZE cuts this page.
    const lines = Array.from({ length: 45 }, (_, i) => `// report: BUILD-101 ${i + 1} 1 f`);
    const root = makeCheckApp(tempDir(), { home: lines.join('\n') });
    const first = await check(root);
    expect(PAGE_SIZE).toBe(40);
    expect(first.data.total).toBe(45);
    expect(first.data.truncated).toBe(true);
    expect(first.data.diagnostics).toHaveLength(PAGE_SIZE);
    expect(first.json.length).toBeLessThan(ANSWER_CAP - 1000);
    expect(first.data.cursor).toBe(40);
    expect(first.data.next[0]).toBe('forma check --cursor 40');
    const second = await check(root, 40);
    expect(second.data.diagnostics.map((d) => d.line)).toEqual([41, 42, 43, 44, 45]);
    expect(second.data.truncated).toBe(false);
  });
});

describe('check-fast: the layer is n/a (D15)', () => {
  it('without a compiler installed (the dashboard): one info line, never an install suggestion, exit 0', async () => {
    const root = makeStack(tempDir(), { core: '3.2.0', build: '3.2.0', router: '3.2.0' });
    write(path.join(root, 'admin', 'build.ts'), BUILD_TS);
    const r = await check(root);
    expect(r.exit).toBe(0);
    expect(r.data.layers).toEqual({ compiler: 'n/a', lint: 'ran', types: 'n/a' });
    expect(r.data.info).toHaveLength(2);
    expect(r.data.info[0]).toMatch(/^compiler layer n\/a: @getforma\/compiler is not installed/);
    expect(r.data.info[1]).toBe('types layer n/a: typescript is not installed in admin/');
    expect(`${r.json}\n${r.text}`).not.toMatch(/npm (i|install)|install @getforma\/compiler/);
    expect(r.text).toContain('info: compiler layer n/a');
  });

  it('in a TS-only project without a build.ts', async () => {
    const root = makeTsOnly(tempDir(), { core: '3.2.0', build: '3.2.0', compiler: '3.2.0' });
    const r = await check(root);
    expect(r.exit).toBe(0);
    expect(r.data.layers.compiler).toBe('n/a');
    expect(r.data.info).toEqual([
      'compiler layer n/a: no build.ts in the app root',
      'lint layer n/a: no build.ts in the app root',
      'types layer n/a: typescript is not installed in the app root',
    ]);
  });

  it('when build.ts declares no server-rendered entry', async () => {
    const root = makeCheckApp(tempDir(), {}, BUILD_TS.replace('  ssr: true,\n', ''));
    const r = await check(root);
    expect(r.data.layers.compiler).toBe('n/a');
    expect(r.data.info).toEqual(['compiler layer n/a: build.ts declares no server-rendered entry', 'types layer n/a: typescript is not installed in admin/']);
    expect(g.__formaFakeCalls).toEqual([]);
  });

  it('skips an entry outside the app root, naming it by basename only', async () => {
    const elsewhere = tempDir();
    write(path.join(elsewhere, 'evil.tsx'), '// report: BUILD-501 1 1 x\n');
    const buildTs = BUILD_TS.replace("'src/about/app.tsx'", JSON.stringify(path.join(elsewhere, 'evil.tsx')));
    const root = makeCheckApp(tempDir(), {}, buildTs);
    const r = await check(root);
    expect(r.data.info).toEqual(['page about skipped: its entry "<outside-root>/evil.tsx" is outside the app root', 'types layer n/a: typescript is not installed in admin/']);
    expect(g.__formaFakeCalls?.map((c) => c.page)).toEqual(['home']);
    expect(r.json).not.toContain(elsewhere);
  });
});

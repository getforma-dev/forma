// The types layer (step 1.5) on a TS-only fake app with a real TypeScript:
// a copy of this package's own typescript devDependency inside the app's
// node_modules (the layer loads only the app's). The 3.2.0 templates run in
// tests/slow/check-templates.test.ts.

import { cpSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { checkCommand } from '../src/commands/check.js';
import { CliRefusal } from '../src/core/codes.js';
import { renderCheck } from '../src/core/render.js';
import { loadTypeScript, resetTypesSessions, typesLayer } from '../src/core/types.js';
import { findProject } from '../src/core/project.js';
import { ownVersion } from '../src/core/versions.js';
import { makeCheckApp } from './check-fixtures.js';
import { makeTsOnly, tempDir, write } from './fixtures.js';

const OWN_TS = path.dirname(createRequire(import.meta.url).resolve('typescript/package.json'));
const TSCONFIG = JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'ESNext', moduleResolution: 'bundler', strict: true, lib: ['ES2022'], types: [] }, include: ['src'] });
const ROWS_OK = 'type Row = { id: number; name: string };\n\nexport function rows(): Row[] {\n  return [{ id: 1, name: "a" }];\n}\n';
const ROWS_BAD = 'type Row = { id: number; name: string };\n\nexport function rows(): Row[] {\n  return [{ id: 1, name: 2 }];\n}\n';

let shared: string;
let app: string;

beforeAll(() => {
  shared = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'forma-cli-types-')));
  app = makeTsOnly(path.join(shared, 'app'));
  cpSync(OWN_TS, path.join(app, 'node_modules', 'typescript'), { recursive: true });
  write(path.join(app, 'tsconfig.json'), TSCONFIG);
}, 60_000);

afterAll(() => rmSync(shared, { recursive: true, force: true }));

beforeEach(() => {
  resetTypesSessions();
  write(path.join(app, 'src', 'rows.ts'), ROWS_OK);
});

async function check(cwd: string, args: Record<string, unknown> = {}) {
  return checkCommand.run(args, { cwd, cliVersion: ownVersion() });
}

describe('types: the layer in forma check', () => {
  it('reports a planted row-return error as TS2322 at file:line:col, after compiler and lint', async () => {
    write(path.join(app, 'src', 'rows.ts'), ROWS_BAD);
    const r = await check(app);
    expect(r.exit).toBe(2);
    expect(r.data.layers).toEqual({ compiler: 'n/a', lint: 'n/a', types: 'ran' });
    expect(r.data.diagnostics.map((d) => `${d.code} ${d.file}:${d.line}:${d.column}`)).toEqual(['TS2322 src/rows.ts:4:20']);
    expect(r.data.diagnostics[0]).toMatchObject({ layer: 'types', severity: 'error', title: 'TypeScript error', page: '' });
    expect(r.data.diagnostics[0].message).toBe("Type 'number' is not assignable to type 'string'.");
    expect(checkCommand.text(r.data)).toContain('src/rows.ts:4:20 TS2322 TypeScript error');
    expect(JSON.stringify(r.data)).not.toContain(app);
  });

  it('reports 0 on a clean app and exits 0', async () => {
    const r = await check(app);
    expect(r.exit).toBe(0);
    expect(r.data.layers.types).toBe('ran');
    expect(r.data.total).toBe(0);
  });

  it('--no-types skips the layer with one info line', async () => {
    write(path.join(app, 'src', 'rows.ts'), ROWS_BAD);
    const r = await check(app, { noTypes: true });
    expect(r.data.layers.types).toBe('skipped');
    expect(r.data.info).toContain('types layer skipped (--no-types)');
    expect(r.data.total).toBe(0);
    expect(checkCommand.input.safeParse({ noTypes: true }).success).toBe(true);
  });

  it('stays warm across calls in one process and sees an edit', () => {
    const project = findProject(app);
    const cold = typesLayer(project);
    const warm = typesLayer(project);
    expect(cold.warm).toBe(false);
    expect(warm.warm).toBe(true);
    expect(warm.diagnostics).toEqual([]);
    write(path.join(app, 'src', 'rows.ts'), ROWS_BAD);
    const edited = typesLayer(project);
    expect(edited.warm).toBe(true);
    expect(edited.diagnostics.map((d) => `TS ${d.code} ${d.line}`)).toEqual(['TS TS2322 4']);
    // Recorded, not asserted (timings vary by machine): see the PR body.
    console.info(`types layer: cold ${cold.ms} ms, warm ${warm.ms} ms, after a one-file edit ${edited.ms} ms (TypeScript ${cold.version})`);
  });

  it('is n/a without typescript, and without a tsconfig.json', async () => {
    const bare = makeTsOnly(tempDir());
    let r = await check(bare);
    expect(r.data.layers.types).toBe('n/a');
    expect(r.data.info).toContain('types layer n/a: typescript is not installed in the app root');
    rmSync(path.join(app, 'tsconfig.json'));
    try {
      r = await check(app);
    } finally {
      writeFileSync(path.join(app, 'tsconfig.json'), TSCONFIG);
    }
    expect(r.data.layers.types).toBe('n/a');
    expect(r.data.info).toContain('types layer n/a: no tsconfig.json in the app root');
  });

  it('refuses a typescript whose real path is outside the app node_modules (CLI-002)', () => {
    const linked = makeTsOnly(tempDir());
    symlinkSync(path.join(app, 'node_modules', 'typescript'), path.join(linked, 'node_modules', 'typescript'));
    try {
      loadTypeScript(linked);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(CliRefusal);
      expect((err as CliRefusal).code).toBe('CLI-002');
    }
  });

  it('locates a diagnostic with no file (a global TS2318) at the tsconfig.json, never at page ""', async () => {
    const noLib = JSON.stringify({ compilerOptions: { noLib: true, types: [] }, include: ['src'] });
    write(path.join(app, 'tsconfig.json'), noLib);
    let r;
    try {
      r = await check(app);
    } finally {
      writeFileSync(path.join(app, 'tsconfig.json'), TSCONFIG);
    }
    const global = r.data.diagnostics.filter((d) => d.code === 'TS2318');
    expect(global.length).toBeGreaterThan(0);
    for (const d of global) expect(d).toMatchObject({ file: 'tsconfig.json', line: 0, column: 0 });
    const text = checkCommand.text(r.data);
    expect(text).not.toContain('page ""');
    expect(text).toMatch(/^tsconfig\.json TS2318 TypeScript error$/m);
  });

  it('prints (project) for a finding with neither a file nor a page', () => {
    const data = renderCheck({
      versions: {} as never,
      layers: { types: 'ran' },
      info: [],
      diagnostics: [{ layer: 'types', code: 'TS2318', strict: true, page: '', file: '', line: 0, column: 0, message: "Cannot find global type 'Array'." }],
      cursor: 0,
      ctx: { root: app },
      catalogue: () => null,
    });
    const text = checkCommand.text(data);
    expect(text).toContain('\n(project) TS2318');
    expect(text).not.toContain('page ""');
  });
});

/** A fake app typescript in admin/node_modules: `throws` makes readConfigFile throw; `noApi` drops the builder API. */
function fakeTypeScript(admin: string, kind: 'throws' | 'noApi'): void {
  const dir = path.join(admin, 'node_modules', 'typescript');
  write(path.join(dir, 'package.json'), JSON.stringify({ name: 'typescript', version: '9.9.9', main: 'index.js' }));
  write(
    path.join(dir, 'index.js'),
    kind === 'noApi'
      ? "module.exports = { version: '9.9.9' };\n"
      : [
          "module.exports = {",
          "  version: '9.9.9',",
          "  sys: { readFile: () => undefined },",
          "  createSemanticDiagnosticsBuilderProgram() { throw new RangeError('boom ' + __filename); },",
          "  readConfigFile() { throw new RangeError('boom ' + __filename); },",
          "};",
          "",
        ].join('\n'),
  );
  write(path.join(admin, 'tsconfig.json'), '{}');
}

describe('types: a failing types layer keeps the other layers', () => {
  // A compiler finding (the fake compiler's report line) and a CHECK-101 lint finding on one page.
  const PAGE = [
    "import { h, mount, createSignal } from '@getforma/core';",
    'const [n, setN] = createSignal(1);',
    "mount(() => <main>{n()}</main>, '#app');",
    "// report: BUILD-501 3 1 signal 'rows' cannot be evaluated",
    '',
  ].join('\n');

  it.each([
    ['throws', "types layer n/a: the app's typescript threw an error (RangeError)"],
    ['noApi', 'types layer n/a: TypeScript 9.9.9 has no JavaScript API for forma; TypeScript 5 or 6 has one'],
  ] as const)('a typescript that %s: types n/a with one info line, compiler and lint findings kept', async (kind, info) => {
    const root = makeCheckApp(tempDir(), { home: PAGE });
    fakeTypeScript(path.join(root, 'admin'), kind);
    const r = await check(root);
    expect(r.data.layers).toEqual({ compiler: 'ran', lint: 'ran', types: 'n/a' });
    expect(r.data.info.filter((l) => l.startsWith('types layer'))).toEqual([info]);
    expect(r.data.diagnostics.map((d) => `${d.layer} ${d.code}`)).toEqual(['compiler BUILD-501', 'lint CHECK-101']);
    expect(r.exit).toBe(2);
    expect(JSON.stringify(r.data)).not.toContain(root);
  });

  it('a throw drops the warm session, so the next call starts cold', () => {
    const root = makeCheckApp(tempDir());
    fakeTypeScript(path.join(root, 'admin'), 'throws');
    const project = findProject(root);
    expect(typesLayer(project).state).toBe('n/a');
    expect(typesLayer(project).state).toBe('n/a');
  });
});

describe('types: links out of the app root (plan §10 A1, D58.2)', () => {
  // admin/src holds a linked directory and a linked file whose real paths are
  // outside the app root; both outside files carry a type error. The layer
  // neither type-checks nor reports them: one info line names each as
  // <outside-root>/<basename>, as the compiler layer names a skipped entry.
  it('skips a file whose real path is outside the root, with one info line each (sorted), and still checks the rest', async () => {
    const root = makeCheckApp(tempDir());
    const admin = path.join(root, 'admin');
    cpSync(OWN_TS, path.join(admin, 'node_modules', 'typescript'), { recursive: true });
    write(path.join(admin, 'tsconfig.json'), JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'ESNext', moduleResolution: 'bundler', strict: true, lib: ['ES2022'], types: [] }, include: ['src/**/*.ts'] }));
    write(path.join(admin, 'src', 'rows.ts'), ROWS_BAD);
    const outside = tempDir();
    write(path.join(outside, 'dir', 'outside-rows.ts'), ROWS_BAD);
    write(path.join(outside, 'outside-file.ts'), ROWS_BAD);
    symlinkSync(path.join(outside, 'dir'), path.join(admin, 'src', 'linked'));
    symlinkSync(path.join(outside, 'outside-file.ts'), path.join(admin, 'src', 'linked-file.ts'));
    const r = await check(root);
    const types = r.data.diagnostics.filter((d) => d.layer === 'types');
    expect(types.map((d) => `${d.code} ${d.file}:${d.line}:${d.column}`)).toEqual(['TS2322 admin/src/rows.ts:4:20']);
    expect(r.data.info.filter((l) => l.startsWith('types layer'))).toEqual([
      'types layer skipped "<outside-root>/outside-file.ts": its real path is outside the app root',
      'types layer skipped "<outside-root>/outside-rows.ts": its real path is outside the app root',
    ]);
    expect(JSON.stringify(r.data)).not.toContain(outside);
  });

  // A hoisted package (real path under an outside node_modules) and a linked
  // package (admin/node_modules/<pkg> is a link out of the root, npm link) both
  // ship .ts sources with a type error. They are skipped like any outside file.
  // The hoisted one is a third party's: no line. The linked one is the team's own
  // code: one line for the package (BB-242), so that it cannot flood the answer.
  it('skips outside packages under node_modules, and names the linked one alone', async () => {
    const root = makeCheckApp(tempDir());
    const admin = path.join(root, 'admin');
    cpSync(OWN_TS, path.join(admin, 'node_modules', 'typescript'), { recursive: true });
    write(path.join(admin, 'tsconfig.json'), JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'ESNext', moduleResolution: 'bundler', strict: true, lib: ['ES2022'], types: [] }, include: ['src/**/*.ts'] }));
    const outside = tempDir();
    const pkg = (dir: string, name: string) => {
      write(path.join(dir, 'package.json'), JSON.stringify({ name, version: '1.0.0', types: './index.ts' }));
      write(path.join(dir, 'index.ts'), ROWS_BAD);
    };
    pkg(path.join(outside, 'node_modules', 'hoisted-pkg'), 'hoisted-pkg');
    pkg(path.join(outside, 'linked-src'), 'linked-pkg');
    symlinkSync(path.join(outside, 'node_modules', 'hoisted-pkg'), path.join(admin, 'node_modules', 'hoisted-pkg'));
    symlinkSync(path.join(outside, 'linked-src'), path.join(admin, 'node_modules', 'linked-pkg'));
    write(path.join(admin, 'src', 'rows.ts'), `import { rows as a } from 'hoisted-pkg';\nimport { rows as b } from 'linked-pkg';\n\nexport const all = [...a(), ...b()];\nexport const bad: number = 'x';\n`);
    const r = await check(root);
    const types = r.data.diagnostics.filter((d) => d.layer === 'types');
    expect(types.map((d) => `${d.code} ${d.file}:${d.line}:${d.column}`)).toEqual(['TS2322 admin/src/rows.ts:5:14']);
    expect(r.data.info.filter((l) => /types layer|hoisted-pkg|linked-pkg/.test(l))).toEqual(['package linked-pkg was not checked: its real path is outside the app root']);
    expect(JSON.stringify(r.data)).not.toContain(outside);
  });
});

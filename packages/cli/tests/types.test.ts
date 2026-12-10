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
import { loadTypeScript, resetTypesSessions, typesLayer } from '../src/core/types.js';
import { findProject } from '../src/core/project.js';
import { ownVersion } from '../src/core/versions.js';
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
});

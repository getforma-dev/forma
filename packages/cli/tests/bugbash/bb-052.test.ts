// BB-052 (bug bash stage 1 round 2, T2.7): with a tsconfig.json it could not
// read (mode 000), the types layer went on with TypeScript's default options
// and reported about 22 errors on healthy files (TS17004, TS2580, TS1378)
// beside the one true TS5083, where `tsc --noEmit` prints that one line and
// stops. A config the layer did not read makes the layer n/a with one info
// line (core/types.ts: "one info line naming the reason"), as a missing
// tsconfig.json or a FIFO there already does. The same for a config in the
// `extends` chain that the CLI itself withheld (a FIFO, a file over the cap):
// the options are then not the app's.
//
// Round 2 review (same ID): on Windows the "does not parse" case was n/a too
// (CI run 48550352830). TypeScript's JSON parser names the source file as it
// was given and its parse diagnostics by the normalized name, then asserts
// that the two are equal: with a backslash path and a syntax error
// ts.readConfigFile throws a Debug Failure, which the layer reported as "the
// app's typescript threw an error (Error)". The last test runs the layer
// with node:path = path.win32 over a C:\ drive mapped onto a folder, so the
// Windows path forms are exercised on every host.

import { spawnSync } from 'node:child_process';
import fs, { chmodSync, cpSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { findProject } from '../../src/core/project.js';
import { loadTypeScript, resetTypesSessions, typesLayer, type LoadedTypeScript } from '../../src/core/types.js';
import { makeTsOnly, write } from '../fixtures.js';

const POSIX = process.platform !== 'win32';
const ROOT_USER = POSIX && process.getuid?.() === 0;
const OWN_TS = path.dirname(createRequire(import.meta.url).resolve('typescript/package.json'));
// Options a healthy page needs: under the defaults, top-level await and Promise are errors.
const OPTIONS = { target: 'ES2022', module: 'ESNext', moduleResolution: 'bundler', strict: true, lib: ['ES2022'], types: [] };
const TSCONFIG = JSON.stringify({ compilerOptions: OPTIONS, include: ['src'] });
const PAGE = 'const ready = await Promise.resolve(1);\nexport const page: number = ready;\n';

let shared: string;
let app: string;

beforeAll(() => {
  shared = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'forma-cli-bb052-')));
  app = makeTsOnly(path.join(shared, 'app'));
  cpSync(OWN_TS, path.join(app, 'node_modules', 'typescript'), { recursive: true });
  write(path.join(app, 'src', 'page.ts'), PAGE);
}, 60_000);

afterAll(() => rmSync(shared, { recursive: true, force: true }));

beforeEach(() => {
  resetTypesSessions();
  for (const name of ['tsconfig.json', 'tsconfig.base.json']) rmSync(path.join(app, name), { force: true });
});

const layer = () => typesLayer(findProject(app));
const codes = (l: ReturnType<typeof layer>) => l.diagnostics.map((d) => d.code);
// Shown when a state assertion fails: the layer's own reason (its info lines), so a CI log names it.
const why = (l: ReturnType<typeof layer>) => `info: ${JSON.stringify(l.info)}`;

describe('BB-052: a tsconfig.json the types layer did not read makes the layer n/a', () => {
  it('control: the healthy page has no finding under its own tsconfig.json', () => {
    write(path.join(app, 'tsconfig.json'), TSCONFIG);
    const l = layer();
    expect(l.state, why(l)).toBe('ran');
    expect(codes(l)).toEqual([]);
  });

  it.skipIf(!POSIX || ROOT_USER)('tsconfig.json at mode 000: n/a with one info line, and no TS finding on the healthy page', () => {
    const file = path.join(app, 'tsconfig.json');
    write(file, TSCONFIG);
    chmodSync(file, 0o000);
    try {
      const l = layer();
      expect(codes(l)).toEqual([]);
      expect(l.state, why(l)).toBe('n/a');
      expect(l.info).toEqual(['types layer n/a: tsconfig.json was not read: it could not be read']);
    } finally {
      chmodSync(file, 0o644);
    }
  });

  it.skipIf(!POSIX)('a FIFO at a config tsconfig.json extends: n/a, the file is named, and no TS finding on the healthy page', () => {
    write(path.join(app, 'tsconfig.json'), JSON.stringify({ extends: './tsconfig.base.json', include: ['src'] }));
    expect(spawnSync('mkfifo', [path.join(app, 'tsconfig.base.json')]).status).toBe(0);
    const l = layer();
    expect(codes(l)).toEqual([]);
    expect(l.state, why(l)).toBe('n/a');
    expect(l.info).toEqual([
      "types layer n/a: tsconfig.json extends a config that was not read, so the options are not the app's",
      'types layer skipped tsconfig.base.json: it is not a regular file',
    ]);
  });

  it('a config tsconfig.json extends that is over the cap: the same n/a', () => {
    write(path.join(app, 'tsconfig.json'), JSON.stringify({ extends: './tsconfig.base.json', include: ['src'] }));
    write(path.join(app, 'tsconfig.base.json'), `{ "compilerOptions": ${JSON.stringify(OPTIONS)} }\n${' '.repeat(16 * 1024 * 1024)}`);
    const l = layer();
    expect(codes(l)).toEqual([]);
    expect(l.state, why(l)).toBe('n/a');
    expect(l.info.join('\n')).toContain('types layer skipped tsconfig.base.json: it is larger than the CLI reads');
  });

  it('by design, as tsc reports them: a tsconfig.json that does not parse still runs and is the first finding', () => {
    write(path.join(app, 'tsconfig.json'), TSCONFIG.slice(0, 40));
    const l = layer();
    expect(l.state, why(l)).toBe('ran');
    expect(l.diagnostics[0]).toMatchObject({ file: path.join(app, 'tsconfig.json') });
    expect(l.diagnostics[0].code).toMatch(/^TS1\d{3}$/);
  });

  it.skipIf(!POSIX || ROOT_USER)('by design, as tsc reports it: an extended config at mode 000 still runs, with its TS5083', () => {
    write(path.join(app, 'tsconfig.json'), JSON.stringify({ extends: './tsconfig.base.json', include: ['src'] }));
    const base = path.join(app, 'tsconfig.base.json');
    write(base, `{ "compilerOptions": ${JSON.stringify(OPTIONS)} }`);
    chmodSync(base, 0o000);
    try {
      const l = layer();
      expect(l.state, why(l)).toBe('ran');
      expect(codes(l)).toContain('TS5083');
    } finally {
      chmodSync(base, 0o644);
    }
  });
});

/**
 * Runs `fn` as on Windows: node:path is path.win32, and every path on drive
 * C: is the same path under `drive` (a real folder), so the code under test
 * sees `C:\app\tsconfig.json` and backslash separators. `fn` must be
 * synchronous: both modules are restored before anything else runs.
 */
function asOnWindows<T>(drive: string, fn: () => T): T {
  const toReal = (p: unknown) => (typeof p === 'string' && /^C:([\\/]|$)/.test(p) ? drive + p.slice(2).replace(/\\/g, '/') : p);
  const toWin = (p: string) => (p === drive || p.startsWith(`${drive}/`) ? `C:${p.slice(drive.length).replace(/\//g, '\\') || '\\'}` : p);
  const real = fs as unknown as Record<string, (...args: unknown[]) => unknown>;
  const savedPath = { ...path };
  const savedFs: Record<string, unknown> = { realpathSync: fs.realpathSync };
  const realpath = fs.realpathSync;
  try {
    for (const name of ['statSync', 'lstatSync', 'existsSync', 'openSync', 'readFileSync', 'readdirSync']) {
      const original = real[name];
      savedFs[name] = original;
      real[name] = (p, ...rest) => original(toReal(p), ...rest);
    }
    const mapped = (p: unknown) => toWin(realpath.native(toReal(p) as string));
    real.realpathSync = Object.assign(mapped, { native: mapped });
    Object.assign(path, path.win32);
    syncBuiltinESMExports();
    return fn();
  } finally {
    Object.assign(path, savedPath);
    Object.assign(fs, savedFs);
    syncBuiltinESMExports();
  }
}

describe('BB-052 on Windows: a tsconfig.json that does not parse still runs', () => {
  // On Windows itself the "by design" test above is the real thing.
  it.skipIf(!POSIX)('with backslash paths (path.win32 over a mapped C: drive), the syntax error is the first finding, as on macOS', () => {
    write(path.join(app, 'tsconfig.json'), TSCONFIG.slice(0, 40));
    // Loaded before the switch: Node's module loader must see real paths.
    const own = loadTypeScript(app) as LoadedTypeScript;
    const l = asOnWindows(shared, () => {
      expect(path.sep).toBe('\\');
      const project = findProject('C:\\app');
      expect(project.npmDir).toBe('C:\\app');
      return typesLayer(project, () => ({ ts: own.ts, file: 'C:\\app\\node_modules\\typescript\\lib\\typescript.js' }));
    });
    expect(path.sep).toBe('/');
    expect(l.state, why(l)).toBe('ran');
    expect(l.diagnostics[0]).toMatchObject({ code: 'TS1002', file: 'C:\\app\\tsconfig.json', line: 1 });
    // The healthy page is still checked under what the config does say.
    expect(l.diagnostics.map((d) => d.file)).toContain('C:\\app\\src\\page.ts');
  });

  it.skipIf(!POSIX)('control, the same way: the healthy tsconfig.json runs with no finding', () => {
    write(path.join(app, 'tsconfig.json'), TSCONFIG);
    const own = loadTypeScript(app) as LoadedTypeScript;
    const l = asOnWindows(shared, () => typesLayer(findProject('C:\\app'), () => ({ ts: own.ts, file: 'C:\\app\\node_modules\\typescript\\lib\\typescript.js' })));
    expect(l.state, why(l)).toBe('ran');
    expect(codes(l)).toEqual([]);
  });
});

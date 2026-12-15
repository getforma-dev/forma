// BB-059 (bug bash stage 1 round 2, RS.6): with a broken admin/package.json
// (`null`, a truncated file, mode 000) check said "types layer n/a: typescript
// in the app's node_modules cannot be resolved", although typescript was
// installed: Node's resolver read the package scope of the requiring path,
// admin/package.json, threw ERR_INVALID_PACKAGE_CONFIG, and a bare catch
// replaced the cause with a fixed reason. The types layer finds typescript
// through typescript's own package.json, so it runs as tsc would, and check
// and info name admin/package.json when it is not a readable JSON object.

import { chmodSync, cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { infoCommand, type InfoData } from '../../src/commands/info.js';
import { CliRefusal } from '../../src/core/codes.js';
import { resolveInstalled } from '../../src/core/compiler.js';
import { findProject } from '../../src/core/project.js';
import { loadTypeScript, resetTypesSessions, TypesUnavailable, typesLayer } from '../../src/core/types.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir, write } from '../fixtures.js';
import { MINIMAL_MAIN_RS } from '../rust-fixtures.js';

const POSIX = process.platform !== 'win32';
const ROOT_USER = POSIX && process.getuid?.() === 0;
const CLI = ownVersion();
const OWN_TS = path.dirname(createRequire(import.meta.url).resolve('typescript/package.json'));
const TSCONFIG = JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'ESNext', moduleResolution: 'bundler', strict: true, lib: ['ES2022'], types: [] }, include: ['src'] });
const BIN = fileURLToPath(new URL('../../bin/forma.js', import.meta.url));
const FALSE_REASON = "typescript in the app's node_modules cannot be resolved";

let shared: string;
let root: string;
let packageJson: string;
let healthy: string;

beforeAll(() => {
  shared = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'forma-cli-bb059-')));
  root = makeCheckApp(path.join(shared, 'app'), { home: 'export const a: number = 1;\n', about: 'export const b: number = 2;\n' });
  cpSync(OWN_TS, path.join(root, 'admin', 'node_modules', 'typescript'), { recursive: true });
  write(path.join(root, 'admin', 'tsconfig.json'), TSCONFIG);
  write(path.join(root, 'src', 'main.rs'), MINIMAL_MAIN_RS);
  packageJson = path.join(root, 'admin', 'package.json');
  healthy = JSON.stringify({ name: 'admin', private: true, dependencies: { '@getforma/core': '=3.2.0' } });
}, 60_000);

afterAll(() => {
  chmodSync(packageJson, 0o644);
  rmSync(shared, { recursive: true, force: true });
});

beforeEach(() => {
  resetTypesSessions();
  chmodSync(packageJson, 0o644);
  writeFileSync(packageJson, healthy);
});

const check = async () => (await checkCommand.run({}, { cwd: root, cliVersion: CLI })).data;
const info = () => (infoCommand.run({}, { cwd: root, cliVersion: CLI }) as { data: InfoData }).data;

const BROKEN: ReadonlyArray<[string, string, string]> = [
  ['`null`', 'null', 'admin/package.json was not read: it is not a JSON object'],
  ['a truncated file', '{"name": tru', 'admin/package.json was not read: it is not valid JSON'],
  ['an array', '[]', 'admin/package.json was not read: it is not a JSON object'],
];

describe('BB-059: a broken admin/package.json is named, and typescript is still found', () => {
  it('control: a healthy app runs the types layer and has no line about admin/package.json', async () => {
    const data = await check();
    expect(data.layers.types).toBe('ran');
    expect(data.info.join('\n')).not.toContain('admin/package.json');
    expect(info().info ?? []).toEqual([]);
  });

  for (const [name, text, line] of BROKEN) {
    it(`admin/package.json = ${name}: the types layer runs, and check and info name the file and the reason`, async () => {
      writeFileSync(packageJson, text);
      const data = await check();
      expect(data.info.join('\n')).not.toContain(FALSE_REASON);
      expect(data.layers.types).toBe('ran');
      expect(data.diagnostics.filter((d) => d.layer === 'types')).toEqual([]);
      expect(data.info).toContain(line);
      expect(info().info).toContain(line);
    });
  }

  it.skipIf(!POSIX || ROOT_USER)('admin/package.json at mode 000: the same, with "it could not be read"', async () => {
    chmodSync(packageJson, 0o000);
    const data = await check();
    expect(data.info.join('\n')).not.toContain(FALSE_REASON);
    expect(data.layers.types).toBe('ran');
    expect(data.info).toContain('admin/package.json was not read: it could not be read');
    expect(info().info).toContain('admin/package.json was not read: it could not be read');
  });

  // Node's resolver reads the requiring package's scope only in a real
  // process (the test runner's module loader does not), so the door runs as
  // the built bin, as a user runs it.
  for (const [name, text, line] of BROKEN) {
    it(`through the built bin, admin/package.json = ${name}: types ran, the false reason is gone, the file is named`, () => {
      writeFileSync(packageJson, text);
      const env = { ...process.env, FORMA_CLI_REEXEC: '1' };
      const r = spawnSync(process.execPath, [BIN, '--json', 'check'], { cwd: root, env, encoding: 'utf8', timeout: 60_000 });
      const body = JSON.parse(r.stdout) as { layers: Record<string, string>; info: string[] };
      expect(body.info.join('\n')).not.toContain(FALSE_REASON);
      expect(body.layers.types).toBe('ran');
      expect(body.info).toContain(line);
    }, 90_000);
  }

  it('the layer itself never gives the false reason', () => {
    writeFileSync(packageJson, 'null');
    const layer = typesLayer(findProject(root));
    expect(layer.state).toBe('ran');
    expect(layer.info.join('\n')).not.toContain(FALSE_REASON);
  });
});

describe('BB-059 class: a resolution that fails names its real cause', () => {
  function fakeTs(pkg: string | null, entry: boolean): string {
    const npmDir = tempDir();
    const dir = path.join(npmDir, 'node_modules', 'typescript');
    mkdirSync(path.join(dir, 'lib'), { recursive: true });
    if (pkg !== null) writeFileSync(path.join(dir, 'package.json'), pkg);
    if (entry) writeFileSync(path.join(dir, 'lib', 'typescript.js'), 'module.exports = {};\n');
    return npmDir;
  }
  const reason = (npmDir: string): string => {
    try {
      loadTypeScript(npmDir);
    } catch (err) {
      if (err instanceof TypesUnavailable) return err.message;
      throw err;
    }
    throw new Error('expected TypesUnavailable');
  };

  it('typescript whose own package.json is not valid JSON: that file is named', () => {
    expect(reason(fakeTs('{"name": tru', true))).toBe('node_modules/typescript/package.json was not read: it is not valid JSON');
  });

  it('typescript whose package.json names no entry: said so', () => {
    expect(reason(fakeTs('{"name":"typescript","version":"5.9.3"}', true))).toBe('node_modules/typescript/package.json names no main entry');
  });

  it('typescript whose entry file is missing: the entry is named as missing', () => {
    expect(reason(fakeTs('{"name":"typescript","version":"5.9.3","main":"./lib/typescript.js"}', false))).toBe("typescript's entry ./lib/typescript.js is missing from node_modules");
  });

  it.skipIf(!POSIX || ROOT_USER)('the compiler\'s entry behind a folder without permission: not "missing", the errno is named', () => {
    const npmDir = tempDir();
    const dir = path.join(npmDir, 'node_modules', '@getforma', 'compiler');
    mkdirSync(path.join(dir, 'dist'), { recursive: true });
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: '@getforma/compiler', version: '3.2.0', exports: { '.': { import: './dist/index.js' } } }));
    writeFileSync(path.join(dir, 'dist', 'index.js'), 'export {};\n');
    chmodSync(path.join(dir, 'dist'), 0o000);
    try {
      let err: unknown;
      try {
        resolveInstalled(npmDir, '@getforma/compiler', false);
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(CliRefusal);
      expect((err as CliRefusal).code).toBe('CLI-003');
      expect((err as CliRefusal).message).not.toContain('is missing from node_modules');
      expect((err as CliRefusal).message).toContain('EACCES');
    } finally {
      chmodSync(path.join(dir, 'dist'), 0o755);
    }
  });
});

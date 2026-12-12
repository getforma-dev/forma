// BB-026 (the round 2 fix review of #256): check, check --no-types and info
// hung on a FIFO at admin/node_modules/@getforma/core/package.json. #256 gave
// the layers a bounded read (readRegular: regular files only, with a cap), but
// the CLI's own readJson, and its other reads of JSON files under
// node_modules and the app, still used readFileSync, which blocks for good on
// a FIFO nobody writes to. A2: a read-only command must answer.
//
// Each case runs the built bin in a child with the bound the brief sets (5 s):
// a blocking read in this worker could not be interrupted. Windows has no FIFOs.

import { spawnSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readManifest } from '../../src/core/build-report.js';
import { CONFIG_FILE_CAP, findProject, readJsonFile } from '../../src/core/project.js';
import { CliRefusal } from '../../src/core/codes.js';
import { ownVersion, readVersions } from '../../src/core/versions.js';
import { BUILD_TS, installFakeToolchain } from '../check-fixtures.js';
import { makeStack, tempDir, write } from '../fixtures.js';

const BIN = fileURLToPath(new URL('../../bin/forma.js', import.meta.url));
const POSIX = process.platform !== 'win32';
/** The bound: every command answers within 5 s. */
const ANSWER_MS = 5_000;
/** Room for the runs of one test when the bound is missed and each is killed at ANSWER_MS. */
const TEST_MS = 30_000;

interface Answer {
  ok?: boolean;
  code?: string | null;
  message?: string;
  info?: string[];
  layers?: Record<string, string>;
}

/** A stack app with the fake compiler and esbuild, a build.ts and its two entries. */
function app(): string {
  const root = makeStack(tempDir(), { core: '3.2.0', build: '3.2.0', compiler: '3.2.0' });
  const admin = path.join(root, 'admin');
  installFakeToolchain(admin);
  write(path.join(admin, 'build.ts'), BUILD_TS);
  for (const page of ['home', 'about']) write(path.join(admin, 'src', page, 'app.tsx'), "import { mount } from '@getforma/core';\n");
  return root;
}

/** Puts a FIFO at `rel` (root-relative), in place of whatever is there. */
function fifoAt(root: string, rel: string): void {
  const file = path.join(root, ...rel.split('/'));
  rmSync(file, { force: true });
  write(path.join(path.dirname(file), '.keep'), '');
  const r = spawnSync('mkfifo', [file]);
  if (r.status !== 0) throw new Error(`mkfifo failed: ${r.stderr}`);
}

function forma(cwd: string, argv: string[], opts: { reexec?: boolean } = {}) {
  const env = { ...process.env };
  // Set: the CLI does not look for the app's own CLI to hand over to.
  if (opts.reexec) delete env.FORMA_CLI_REEXEC;
  else env.FORMA_CLI_REEXEC = '1';
  const r = spawnSync(process.execPath, [BIN, ...argv, '--json'], { cwd, env, encoding: 'utf8', timeout: ANSWER_MS });
  let body: Answer | null = null;
  try {
    body = r.stdout ? (JSON.parse(r.stdout) as Answer) : null;
  } catch {
    body = null;
  }
  return { exit: r.status, signal: r.signal, body, err: r.stderr };
}

/** The command answered: it was not killed at the bound, and it exited 0, 2 or 3 with one JSON answer. */
function expectAnswered(r: ReturnType<typeof forma>, what: string): Answer {
  expect(r.signal, `${what}: killed at ${ANSWER_MS} ms (a hang)`).toBeNull();
  expect([0, 2, 3], `${what}: exit ${r.exit}, stderr ${r.err}`).toContain(r.exit);
  expect(r.body, `${what}: no JSON answer`).not.toBeNull();
  return r.body!;
}

const CORE = 'admin/node_modules/@getforma/core/package.json';

describe('BB-026: a FIFO where the CLI reads a JSON file of its own accord', () => {
  it.skipIf(!POSIX)('at @getforma/core/package.json: check, check --no-types and info answer within 5 s, with an info line or a coded refusal', () => {
    for (const argv of [['check'], ['check', '--no-types'], ['info']]) {
      const root = app();
      fifoAt(root, CORE);
      const what = `forma ${argv.join(' ')}`;
      const body = expectAnswered(forma(root, argv), what);
      const refusal = body.ok === false && typeof body.code === 'string' && /^CLI-\d{3}$/.test(body.code);
      const infoLine = Array.isArray(body.info) && body.info.some((l) => l.includes('@getforma/core') && l.includes('not a regular file'));
      expect(refusal || infoLine, `${what}: ${JSON.stringify(body)}`).toBe(true);
      // Whichever it is, it says why: the file is named and is not a regular file.
      const said = refusal ? (body.message ?? '') : (body.info ?? []).join('\n');
      expect(said, what).toContain('node_modules/@getforma/core/package.json');
      expect(said, what).toContain('not a regular file');
    }
  }, TEST_MS);

  // The same unbounded read at the CLI's other JSON files under node_modules
  // and the app: each hung the same way.
  const OTHERS: Array<{ rel: string; argv: string[]; reexec?: boolean; setup?: (root: string) => void }> = [
    { rel: 'admin/node_modules/@getforma/build/package.json', argv: ['info'] },
    { rel: 'admin/node_modules/@getforma/compiler/package.json', argv: ['check', '--no-types'] },
    { rel: 'admin/node_modules/@getforma/compiler/package.json', argv: ['info'] },
    { rel: 'admin/node_modules/esbuild/package.json', argv: ['check', '--no-types'] },
    // The app's own CLI, which the shell door reads to decide on a hand-over.
    { rel: 'admin/node_modules/@getforma/cli/package.json', argv: ['info'], reexec: true },
    // The built manifest, which check --log reads for the route of a finding.
    {
      rel: 'admin/dist/manifest.json',
      argv: ['check', '--no-types', '--log', 'server.log'],
      setup: (root) => write(path.join(root, 'server.log'), 'ERROR forma_server: [BIND-101] route "/" page "home": prop "userName" is missing\n'),
    },
  ];
  for (const c of OTHERS) {
    it.skipIf(!POSIX)(`at ${c.rel}: forma ${c.argv.join(' ')} answers within 5 s`, () => {
      const root = app();
      c.setup?.(root);
      fifoAt(root, c.rel);
      expectAnswered(forma(root, c.argv, { reexec: c.reexec }), `forma ${c.argv.join(' ')}`);
    }, TEST_MS);
  }

  // Node's own resolver reads typescript/package.json when the types layer
  // loads the app's TypeScript: the layer is n/a with an info line instead.
  it.skipIf(!POSIX)('at typescript/package.json: forma check answers within 5 s, the types layer n/a with an info line', () => {
    const root = app();
    write(path.join(root, 'admin', 'tsconfig.json'), '{}');
    fifoAt(root, 'admin/node_modules/typescript/package.json');
    const body = expectAnswered(forma(root, ['check']), 'forma check');
    expect(body.layers?.types).toBe('n/a');
    expect((body.info ?? []).some((l) => l.startsWith('types layer n/a') && l.includes('typescript/package.json') && l.includes('not a regular file'))).toBe(true);
  }, TEST_MS);

  it('a regular @getforma/core/package.json is read as before', () => {
    const root = app();
    for (const argv of [['check', '--no-types'], ['info']]) {
      const r = forma(root, argv);
      expect(r.exit, r.err).toBe(0);
      expect((r.body!.info ?? []).filter((l) => l.includes('was not read'))).toEqual([]);
    }
  }, TEST_MS);
});

describe('readJsonFile: the bounded read behind every JSON file the CLI reads (BB-026)', () => {
  it('parses a regular file, with or without a BOM', () => {
    const file = path.join(tempDir(), 'package.json');
    write(file, '{"version":"3.2.0"}');
    expect(readJsonFile(file)).toEqual({ ok: true, value: { version: '3.2.0' } });
    write(file, '\uFEFF{"version":"3.2.0"}');
    expect(readJsonFile(file)).toEqual({ ok: true, value: { version: '3.2.0' } });
  });

  it('names a missing file, a directory, text that is not JSON and a file over the cap', () => {
    const dir = tempDir();
    expect(readJsonFile(path.join(dir, 'none.json'))).toEqual({ ok: false, why: 'missing' });
    expect(readJsonFile(dir)).toEqual({ ok: false, why: 'not-file' });
    const file = path.join(dir, 'package.json');
    write(file, '{ "version": ');
    expect(readJsonFile(file)).toMatchObject({ ok: false, why: 'not-json' });
    write(file, '{"version":"3.2.0"}');
    expect(readJsonFile(file, 8)).toEqual({ ok: false, why: 'too-large' });
    writeFileSync(file, Buffer.alloc(CONFIG_FILE_CAP + 1, 0x20));
    expect(readJsonFile(file)).toEqual({ ok: false, why: 'too-large' });
  });

  it.skipIf(!POSIX)('a FIFO is not a file, at once: readJsonFile and readManifest', () => {
    const root = app();
    fifoAt(root, 'admin/dist/manifest.json');
    const t0 = performance.now();
    expect(readJsonFile(path.join(root, 'admin', 'dist', 'manifest.json'))).toEqual({ ok: false, why: 'not-file' });
    expect(readManifest(path.join(root, 'admin', 'dist', 'manifest.json'))).toBeNull();
    expect(performance.now() - t0).toBeLessThan(ANSWER_MS);
  });

  it.skipIf(!POSIX)('readVersions refuses CLI-003 naming a required package.json that is a FIFO, and notes an optional one', () => {
    const root = app();
    fifoAt(root, CORE);
    let err: unknown;
    try {
      readVersions(findProject(root), ownVersion());
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(CliRefusal);
    expect((err as CliRefusal).code).toBe('CLI-003');
    expect((err as CliRefusal).message).toBe(
      'Forma is not installed in admin/: admin/node_modules/@getforma/core/package.json was not read: it is not a regular file; run npm install in admin/',
    );
    const other = app();
    fifoAt(other, 'admin/node_modules/@getforma/compiler/package.json');
    const report = readVersions(findProject(other), ownVersion());
    expect(report.match).toBe(true);
    expect(report.versions.compiler).toBeUndefined();
    expect(report.info).toEqual(['admin/node_modules/@getforma/compiler/package.json was not read: it is not a regular file; its version is unread']);
  });

  it('a missing required package keeps its message', () => {
    const root = makeStack(tempDir(), { build: '3.2.0' });
    expect(() => readVersions(findProject(root), ownVersion())).toThrow('Forma is not installed in admin/: missing @getforma/core; run npm install in admin/');
  });
});

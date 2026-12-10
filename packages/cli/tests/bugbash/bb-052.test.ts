// BB-052 (bug bash stage 1 round 2, T2.7): with a tsconfig.json it could not
// read (mode 000), the types layer went on with TypeScript's default options
// and reported about 22 errors on healthy files (TS17004, TS2580, TS1378)
// beside the one true TS5083, where `tsc --noEmit` prints that one line and
// stops. A config the layer did not read makes the layer n/a with one info
// line (core/types.ts: "one info line naming the reason"), as a missing
// tsconfig.json or a FIFO there already does. The same for a config in the
// `extends` chain that the CLI itself withheld (a FIFO, a file over the cap):
// the options are then not the app's.

import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { findProject } from '../../src/core/project.js';
import { resetTypesSessions, typesLayer } from '../../src/core/types.js';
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

describe('BB-052: a tsconfig.json the types layer did not read makes the layer n/a', () => {
  it('control: the healthy page has no finding under its own tsconfig.json', () => {
    write(path.join(app, 'tsconfig.json'), TSCONFIG);
    const l = layer();
    expect(l.state).toBe('ran');
    expect(codes(l)).toEqual([]);
  });

  it.skipIf(!POSIX || ROOT_USER)('tsconfig.json at mode 000: n/a with one info line, and no TS finding on the healthy page', () => {
    const file = path.join(app, 'tsconfig.json');
    write(file, TSCONFIG);
    chmodSync(file, 0o000);
    try {
      const l = layer();
      expect(codes(l)).toEqual([]);
      expect(l.state).toBe('n/a');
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
    expect(l.state).toBe('n/a');
    expect(l.info).toEqual([
      "types layer n/a: tsconfig.json extends a config that was not read, so the options are not the app's",
      'types layer skipped "tsconfig.base.json": it is not a regular file',
    ]);
  });

  it('a config tsconfig.json extends that is over the cap: the same n/a', () => {
    write(path.join(app, 'tsconfig.json'), JSON.stringify({ extends: './tsconfig.base.json', include: ['src'] }));
    write(path.join(app, 'tsconfig.base.json'), `{ "compilerOptions": ${JSON.stringify(OPTIONS)} }\n${' '.repeat(16 * 1024 * 1024)}`);
    const l = layer();
    expect(codes(l)).toEqual([]);
    expect(l.state).toBe('n/a');
    expect(l.info.join('\n')).toContain('types layer skipped "tsconfig.base.json": it is larger than the CLI reads');
  });

  it('by design, as tsc reports them: a tsconfig.json that does not parse still runs and is the first finding', () => {
    write(path.join(app, 'tsconfig.json'), TSCONFIG.slice(0, 40));
    const l = layer();
    expect(l.state).toBe('ran');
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
      expect(l.state).toBe('ran');
      expect(codes(l)).toContain('TS5083');
    } finally {
      chmodSync(base, 0o644);
    }
  });
});

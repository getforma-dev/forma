// BB-041 (bug bash round 2, T1.10): a relative path that climbs out of the
// app root is shown as <outside-root>/<basename> (plan §10 A1), as an
// absolute path outside the root is. A log's TypeScript location was kept as
// written (`../../../../../etc/passwd`), and a 30-digit line number printed
// as 1.2345678901234568e+29.

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { displayPath, renderDiagnostic, renderVerifyDiagnostic, toJson, type RawDiagnostic, type RawVerifyDiagnostic } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir } from '../fixtures.js';

async function check(log: string) {
  const root = makeCheckApp(tempDir());
  writeFileSync(path.join(root, 'server.log'), log);
  const result = await checkCommand.run({ log: 'server.log', noTypes: true }, { cwd: root, cliVersion: ownVersion() });
  return { data: result.data, json: toJson(result.data), text: checkCommand.text(result.data) };
}

describe('paths that climb out of the root, and line numbers past 2^53 (BB-041)', () => {
  const ctx = { root: path.resolve('/srv/app') };

  it('displayPath shows a relative path that leaves the root as <outside-root>/<basename>', () => {
    expect(displayPath('../../etc/passwd', ctx)).toBe('<outside-root>/passwd');
    expect(displayPath('sub/../../x.tsx', ctx)).toBe('<outside-root>/x.tsx');
    expect(displayPath('sub/../a.tsx', ctx)).toBe('a.tsx');
  });

  it('a log\'s TypeScript path that climbs out is <outside-root>/<basename> in file and ts.file, as its Rust path is', async () => {
    const r = await check('BIND-101 route / props label: msg; TypeScript ../../../../../etc/passwd:4:39; Rust ../../../../../etc/shadow:20:8\n');
    const [d] = r.data.diagnostics;
    expect(d.file).toBe('<outside-root>/passwd');
    expect(d.ts).toEqual({ file: '<outside-root>/passwd', line: 4, col: 39 });
    expect(d.rust).toEqual({ file: '<outside-root>/shadow', line: 20, col: 8 });
    for (const s of [r.json, r.text]) expect(s).not.toContain('../');
  });

  it('a 30-digit line number is no number forma prints', async () => {
    const r = await check(`BIND-101 route / props label: msg; TypeScript app.tsx:${'1234567890'.repeat(3)}:39\n`);
    const [d] = r.data.diagnostics;
    expect(Number.isSafeInteger(d.line)).toBe(true);
    expect(Number.isSafeInteger(d.ts?.line)).toBe(true);
    for (const s of [r.json, r.text]) expect(s).not.toMatch(/e\+\d/);
  });
});

// The class (the triage's audit): every relative path the renderer shows goes
// through displayPath, and every line, column and position through one int().
describe('relative paths and numbers in every finding: the rest of the class (BB-041)', () => {
  const ctx = { root: path.resolve('/srv/app') };

  it('a relative path is normalised only when it has a .. segment, and named outside only when it climbs out', () => {
    const table: Array<[string, string]> = [
      ['..', '<outside-root>/..'],
      ['../x.rs', '<outside-root>/x.rs'],
      ['./../x.rs', '<outside-root>/x.rs'],
      ['a/b/../../../x.rs', '<outside-root>/x.rs'],
      ['..\\..\\etc\\passwd', '<outside-root>/passwd'],
      // An invisible character does not hide the climb.
      ['.\u200b./\u202e../etc/passwd', '<outside-root>/passwd'],
      // Inside the root after normalising.
      ['a/b/../c.tsx', 'a/c.tsx'],
      ['a/..', '.'],
      // No .. segment: as written.
      ['src/home/app.tsx', 'src/home/app.tsx'],
      ['./src/app.tsx', './src/app.tsx'],
      ['..foo/x.tsx', '..foo/x.tsx'],
      ['a/.../x.tsx', 'a/.../x.tsx'],
      ['app.tsx', 'app.tsx'],
    ];
    for (const [file, want] of table) expect(displayPath(file, ctx), JSON.stringify(file)).toBe(want);
    expect(displayPath('', ctx)).toBe('');
  });

  it('a verify finding with relative paths out of the root (a path dependency\'s rustc span) is named outside in file, ts and rust', () => {
    const raw: RawVerifyDiagnostic = {
      layer: 'rust',
      code: 'VERIFY-002',
      severity: 'error',
      file: '../shared/src/lib.rs',
      line: 3,
      column: 1,
      message: 'mismatched types',
      ts: { file: '../../other/app.tsx', line: 1, col: 1 },
      rust: { file: '../shared/src/lib.rs', line: 3, col: 1 },
    };
    const d = renderVerifyDiagnostic(raw, ctx, () => null);
    expect([d.file, d.ts?.file, d.rust?.file]).toEqual(['<outside-root>/lib.rs', '<outside-root>/app.tsx', '<outside-root>/lib.rs']);
  });

  it('a check finding\'s file and chain files take the same rule', () => {
    const raw: RawDiagnostic = {
      layer: 'compiler',
      code: 'BUILD-403',
      strict: true,
      page: 'home',
      file: '../outside/page.tsx',
      line: 2,
      column: 1,
      message: 'm',
      chain: [
        { component: 'A', file: '../../a.tsx', line: 1, column: 1 },
        { component: 'B', file: 'src/b/../b.tsx', line: 1, column: 1 },
      ],
    };
    const d = renderDiagnostic(raw, ctx, () => null);
    expect(d.file).toBe('<outside-root>/page.tsx');
    expect(d.chain?.map((link) => link.file)).toEqual(['<outside-root>/a.tsx', 'src/b.tsx']);
  });

  it('every line, column and position is a whole number of at most 2^53 - 1, else 0', () => {
    const at = (n: number) => {
      const raw: RawVerifyDiagnostic = {
        layer: 'bind',
        code: 'BIND-101',
        severity: 'error',
        file: 'a.tsx',
        line: n,
        column: n,
        message: 'm',
        ts: { file: 'a.tsx', line: n, col: n },
        rust: { file: 'a.rs', line: n, col: n },
      };
      const v = renderVerifyDiagnostic(raw, ctx, () => null);
      const c = renderDiagnostic({ layer: 'log', code: 'BIND-101', strict: true, page: '', file: 'a.tsx', line: n, column: n, message: 'm', chain: [{ component: 'A', file: 'a.tsx', line: n, column: n }] }, ctx, () => null);
      const all = [v.line, v.column, v.ts?.line, v.ts?.col, v.rust?.line, v.rust?.col, c.line, c.column, c.chain?.[0].line, c.chain?.[0].column];
      expect(new Set(all).size, String(n)).toBe(1);
      return all[0];
    };
    expect(at(4)).toBe(4);
    expect(at(4.7)).toBe(4);
    expect(at(Number.MAX_SAFE_INTEGER)).toBe(Number.MAX_SAFE_INTEGER);
    expect(at(2 ** 53)).toBe(0);
    expect(at(1.2345678901234568e29)).toBe(0);
    expect(at(Number.POSITIVE_INFINITY)).toBe(0);
    expect(at(Number.NaN)).toBe(0);
    expect(at(-1)).toBe(0);
  });

  it('a 30-digit column and Rust line are held to the same rule, in the text form too', async () => {
    const big = '9'.repeat(30);
    const r = await check(`BIND-101 route / props label: msg; TypeScript app.tsx:4:${big}; Rust src/main.rs:${big}:8\n`);
    const [d] = r.data.diagnostics;
    expect([d.line, d.column, d.rust?.line, d.rust?.col]).toEqual([4, 0, 0, 8]);
    expect(r.text).not.toMatch(/e\+\d/);
  });
});

// The review's nits (PR #259): a path that is `..` alone was shown with an
// empty basename (`<outside-root>/`), and a drive-relative path
// (`C:..\\..\\z.tsx`: relative to drive C's working folder, which is not the
// root) lost its climb and was shown as a bare name (`z.tsx`).
describe('a path of .. alone, and a drive-relative path (BB-041)', () => {
  const ctx = { root: path.resolve('/srv/app') };

  it('a path that is only .. segments is <outside-root>/.., never an empty basename', () => {
    for (const file of ['..', '../', '..\\', '../..', '..\\..', 'a/../..', './..', '../.', 'a/b/../../../..']) {
      expect(displayPath(file, ctx), JSON.stringify(file)).toBe('<outside-root>/..');
    }
    expect(displayPath('../x/', ctx)).toBe('<outside-root>/x');
  });

  it('a drive-relative path with a .. segment is <outside-root>/<basename>, never a bare name', () => {
    const table: Array<[string, string]> = [
      ['C:..\\..\\z.tsx', '<outside-root>/z.tsx'],
      ['C:../../z.tsx', '<outside-root>/z.tsx'],
      ['c:..\\z.tsx', '<outside-root>/z.tsx'],
      ['C:..', '<outside-root>/..'],
      ['C:..\\..', '<outside-root>/..'],
      // Normalised it names a file under drive C's working folder: still not the root.
      ['C:a\\..\\b.tsx', '<outside-root>/b.tsx'],
      ['C:a\\..', '<outside-root>/.'],
      // An invisible character does not hide the drive or the climb.
      ['C\u200b:.\u200b.\\z.tsx', '<outside-root>/z.tsx'],
      // No .. segment: as written, as any relative path is.
      ['C:z.tsx', 'C:z.tsx'],
      ['C:src/app.tsx', 'C:src/app.tsx'],
      // Not a drive (two letters): the rule every relative path takes, and `ab:..` is a name.
      ['ab:../x.tsx', 'ab:../x.tsx'],
      ['ab:c/../x.tsx', 'x.tsx'],
      ['ab:c/../../x.tsx', '<outside-root>/x.tsx'],
    ];
    for (const [file, want] of table) expect(displayPath(file, ctx), JSON.stringify(file)).toBe(want);
  });

  it('no relative path is shown with an empty basename or, when it climbs out, as a bare name', () => {
    const climbs = ['..', '../', '../..', 'C:..', 'C:..\\..\\z.tsx', 'C:../', '../x/', '..//', 'a/../../', 'C:a/../../'];
    for (const file of climbs) {
      const shown = displayPath(file, ctx);
      expect(shown, JSON.stringify(file)).toMatch(/^<outside-root>\/[^/]+$/);
    }
  });

  it('forma check --log shows both in file and ts.file', async () => {
    const dots = await check('BIND-101 route / props label: msg; TypeScript ..:4:39\n');
    expect(dots.data.diagnostics[0].file).toBe('<outside-root>/..');
    expect(dots.data.diagnostics[0].ts).toEqual({ file: '<outside-root>/..', line: 4, col: 39 });
    const drive = await check('BIND-101 route / props label: msg; TypeScript C:..\\..\\z.tsx:4:39\n');
    const [d] = drive.data.diagnostics;
    expect(d.file).toBe('<outside-root>/z.tsx');
    expect(d.ts).toEqual({ file: '<outside-root>/z.tsx', line: 4, col: 39 });
    for (const s of [drive.json, drive.text]) expect(s).not.toContain('C:');
  });
});

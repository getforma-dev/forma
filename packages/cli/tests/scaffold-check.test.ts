// The fast check in the answer of forma add --write (plan §5, step 6.2), and
// the bounds of that answer (§10). The toolchain is the fake one of the check
// tests, whose findings come from comments in a page.

import { appendFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { addCommand, addText, type AddData } from '../src/commands/scaffold.js';
import { ANSWER_CAP, CHECK_NEXT, toJson, UNTRUSTED_BANNER, type CheckData } from '../src/core/render.js';
import { ownVersion } from '../src/core/versions.js';
import { installFakeToolchain } from './check-fixtures.js';
import { forma, read, scaffold } from './scaffold-app.js';

const HOME = 'admin/src/home/app.tsx';

/** minimal with the fake toolchain; `home` is put at the end of the home page. */
function app(home = ''): string {
  const root = scaffold('minimal');
  installFakeToolchain(path.join(root, 'admin'));
  appendFileSync(path.join(root, HOME), home);
  return root;
}

const addPage = async (root: string, write = true): Promise<{ exit: number; data: AddData }> =>
  addCommand.run({ kind: 'page', name: 'settings', route: '/settings', write }, { cwd: root, cliVersion: ownVersion() });
const addIsland = async (root: string): Promise<{ exit: number; data: AddData }> =>
  addCommand.run({ kind: 'island', name: 'Clock', page: 'about', write: true }, { cwd: root, cliVersion: ownVersion() });

describe('forma add --write: the fast check is in the answer', () => {
  it('a clean one: exit 0, and the next line is verify full', async () => {
    for (const add of [addPage, addIsland]) {
      const { exit, data } = await add(app());
      expect(exit).toBe(0);
      expect(data).toMatchObject({ ok: true, written: true, check: { schema: 'forma-check/1', ok: true, done: false, total: 0, layers: { compiler: 'ran', lint: 'ran' } } });
      expect(data.next[0]).toBe(CHECK_NEXT.verifyFull);
      expect(data.untrusted_fields).toEqual(expect.arrayContaining(['diff', 'files[].path', 'check.diagnostics[].message']));
    }
    const text = await forma(app(), ['add', 'island', 'Clock', '--page', 'about', '--write']);
    expect(text.exit, text.err).toBe(0);
    const lines = text.out.split('\n');
    expect(lines.slice(0, 4)).toEqual([UNTRUSTED_BANNER, 'forma add island: added Clock to the page about', 'edited admin/src/about/app.tsx', 'check: no findings (layers run: compiler, lint)']);
    expect(lines).toContain('done: no (a static check; it does not build, bind or serve)');
    expect(lines.filter((l) => l.startsWith('next: '))[0]).toBe(`next: ${CHECK_NEXT.verifyFull}`);
  });

  it("findings: how many, the first few, the check's own next line, and exit 2; the files are written", async () => {
    const root = app(Array.from({ length: 5 }, (_, i) => `// report: BUILD-501 ${i + 1} 3 finding ${i + 1}\n`).join(''));
    const { exit, data } = await addPage(root);
    expect(exit).toBe(2);
    expect(data).toMatchObject({ ok: false, written: true, check: { ok: false, total: 5 }, next: [CHECK_NEXT.fixThenRecheck, CHECK_NEXT.oneAtATime] });
    expect(read(root, 'admin/src/settings/app.tsx')).toContain('function Settings() {');
    const text = addText(data);
    expect(text).toContain('\nforma add page: added /settings (settings)\n');
    expect(text).toContain('\ncheck: 5 findings (layers run: compiler, lint)\n');
    expect(text).toContain(`\n${HOME}:1:3 BUILD-501 Fake signal init\n  message: "finding 1"\n`);
    expect(text).toContain(`${HOME}:3:3 BUILD-501`);
    expect(text).not.toContain(`${HOME}:4:3`);
    expect(text).toContain('\n(showing 3 of 5; forma check shows the rest)\n');
    expect(text).toContain(`\nnext: ${CHECK_NEXT.fixThenRecheck}`);
  });

  it("a check that refuses is the answer's too, with its exit status, and the files are written", async () => {
    const root = app();
    rmSync(path.join(root, 'admin/node_modules/esbuild'), { recursive: true });
    const { exit, data } = await addPage(root);
    expect(exit).toBe(3);
    expect(data).toMatchObject({ ok: false, written: true, check: { schema: 'forma-refusal/1', code: 'CLI-003' }, next: ['cd admin && npm ci'] });
    expect(addText(data)).toMatch(/\ncheck: CLI-003 No app, or no install: [^\n]+\nnext: cd admin && npm ci$/);
    expect(read(root, 'src/main.rs')).toContain('async fn settings(');
  });

  it('without --write there is no check', async () => {
    const { exit, data } = await addPage(app('// report: BUILD-501 1 3 finding\n'), false);
    expect([exit, data.check, data.written]).toEqual([0, undefined, false]);
  });

  it('the types layer is not skipped', async () => {
    const { data } = await addPage(app());
    // The fake toolchain has no typescript, and the layer says so.
    expect((data.check as CheckData).layers.types).toBe('n/a');
  });
});

describe('forma add: the bounds of the answer', () => {
  it('many findings: fewer are shown, within 12,000 characters, with the line that shows the rest', async () => {
    const root = app(Array.from({ length: 40 }, (_, i) => `// report: BUILD-501 ${i + 1} 3 ${'a long message '.repeat(20)}\n`).join(''));
    const { data } = await addPage(root);
    const check = data.check as CheckData;
    expect(toJson(data).length).toBeLessThanOrEqual(ANSWER_CAP);
    expect(check.total).toBe(40);
    expect(check.diagnostics.length).toBeGreaterThan(0);
    expect(check).toMatchObject({ truncated: true, cursor: check.diagnostics.length });
    expect(data.next[0]).toBe(`forma check --cursor ${check.diagnostics.length}`);
    expect(data.diff).toContain('+++ b/src/main.rs');
  });

  it('a long diff is cut, and says so', async () => {
    const root = app();
    writeFileSync(path.join(root, 'src/main.rs'), read(root, 'src/main.rs').replace('struct AppState {', `// ${'x'.repeat(20_000)}\nstruct AppState {`));
    const { exit, data } = await addPage(root, false);
    expect(exit).toBe(0);
    expect(toJson(data).length).toBeLessThanOrEqual(ANSWER_CAP);
    expect(data.info).toEqual([expect.stringMatching(/^the diff is cut to \d+ of its \d+ lines, so it cannot be applied; forma add --write writes all of it$/)]);
  });
});

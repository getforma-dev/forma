// BB-048 (bug bash stage 1 round 2, RS.2): BB-010's class in another field.
// The CLI-003 "not installed" refusal carried the app path raw in its JSON
// `dir` field. Every string a refusal's detail carries is rendered where the
// JSON is built (refusal.ts), and a refusal with a path names it in
// untrusted_fields; no JSON answer of a read-only command holds a raw escape,
// bidi or zero-width character from the folder the app sits in.

import { existsSync, renameSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.js';
import { infoText } from '../../src/commands/info.js';
import { CliRefusal } from '../../src/core/codes.js';
import { loadEsbuild } from '../../src/core/compiler.js';
import { refusalJson } from '../../src/core/refusal.js';
import { checkText, displayPath, renderCheck, renderDiagnostic, renderVerifyDiagnostic } from '../../src/core/render.js';
import { BUILD_TS, makeCheckApp } from '../check-fixtures.js';
import { tempDir, write } from '../fixtures.js';
import { call, connect } from '../mcp-client.js';

const POSIX = process.platform !== 'win32';
/** ESC, BEL, the C1 CSI, bidi overrides and isolates, zero-width and tag characters. */
const RAW = /[\x1b\x07\x9b​-‏‪-‮⁦-⁩\u{e0000}-\u{e007f}]/u;
/** BB-010's folder name: a terminal escape, an OSC title with BEL, a bidi override and a zero-width space. */
const HOSTILE = 'r\u001b[2J\u001b]0;pwn\u0007‮evil​';

async function json(cwd: string, argv: string[]): Promise<{ exit: number; out: string; data: Record<string, unknown> }> {
  let out = '';
  const io = { stdout: { write: (s: string) => ((out += s), true) }, stderr: { write: () => true } };
  const exit = await run([...argv, '--json'], { cwd, env: {}, reexec: false, ...io });
  return { exit, out, data: JSON.parse(out) as Record<string, unknown> };
}

/** A check app under BB-010's folder name; with `installed` false, @getforma/core is moved away. */
function hostileApp(installed: boolean): string {
  const root = makeCheckApp(path.join(tempDir(), HOSTILE, 'app'));
  if (!installed) {
    const core = path.join(root, 'admin', 'node_modules', '@getforma', 'core');
    renameSync(core, `${core}.away`);
  }
  return root;
}

describe('BB-048: a refusal renders every string its detail carries', () => {
  it('refusalJson strips and caps a detail string, at any depth, and keeps other values', () => {
    const refusal = new CliRefusal('CLI-003', 'm', [], {
      dir: 'a‮b\u001b[2J',
      versions: { core: '3.2.0​', list: ['x\u0007y'] },
      pid: 42,
      long: 'x'.repeat(5000),
    });
    const data = refusalJson(refusal) as { dir: string; versions: { core: string; list: string[] }; pid: number; long: string };
    expect(data.dir).toBe('ab');
    expect(data.versions).toEqual({ core: '3.2.0', list: ['xy'] });
    expect(data.pid).toBe(42);
    expect(Array.from(data.long).length).toBe(300);
  });

  it('a detail cannot replace the fields of the refusal itself', () => {
    const data = refusalJson(new CliRefusal('CLI-003', 'the message', ['npm ci'], { ok: true, code: 'CLI-000', schema: 'x', message: 'forged', next: ['rm -rf ~'], meaning: 'forged' }));
    expect(data).toMatchObject({ schema: 'forma-refusal/1', ok: false, code: 'CLI-003', message: 'the message', next: ['npm ci'] });
    expect(data.meaning).not.toBe('forged');
  });
});

describe.runIf(POSIX)('BB-048: the not-installed refusal under a hostile folder name', () => {
  for (const argv of [['info'], ['check'], ['docs'], ['verify', 'build']]) {
    it(`forma ${argv.join(' ')} --json: CLI-003 with a rendered dir, named in untrusted_fields`, async () => {
      const r = await json(hostileApp(false), argv);
      expect(r.exit).toBe(3);
      expect(r.data.code).toBe('CLI-003');
      expect(r.out).not.toMatch(RAW);
      expect(String(r.data.dir)).not.toMatch(RAW);
      expect(String(r.data.dir).endsWith('/revil/app/admin')).toBe(true);
      expect(r.data.untrusted_fields).toContain('dir');
    });
  }

  it('the MCP door gives the same rendered dir', async () => {
    const client = await connect(hostileApp(false));
    const result = await call(client, 'info', {});
    const data = result.structuredContent as { code: string; dir: string; untrusted_fields: string[] };
    expect(data.code).toBe('CLI-003');
    expect(JSON.stringify(data)).not.toMatch(RAW);
    expect(data.untrusted_fields).toContain('dir');
  });

  it("esbuild missing beside the compiler: the same field, rendered and named", async () => {
    const admin = path.join(hostileApp(true), 'admin');
    renameSync(path.join(admin, 'node_modules', 'esbuild'), path.join(admin, 'node_modules', 'esbuild.away'));
    const refusal = await loadEsbuild(admin).then(
      () => null,
      (err: unknown) => err,
    );
    expect(refusal).toBeInstanceOf(CliRefusal);
    const data = refusalJson(refusal as CliRefusal);
    expect(String(data.dir)).not.toMatch(RAW);
    expect(data.untrusted_fields).toContain('dir');
  });
});

describe.runIf(POSIX)('BB-048: the class, every JSON answer of a read-only command under a hostile folder name', () => {
  const commands = [['info'], ['check'], ['check', '--no-types'], ['docs'], ['docs', 'routing'], ['explain', 'BUILD-610'], ['explain', 'CLI-003'], ['agents', '--check']];
  for (const argv of commands) {
    it(`forma ${argv.join(' ')} --json holds no raw escape, bidi or zero-width character`, async () => {
      const r = await json(hostileApp(true), argv);
      expect(r.out).not.toMatch(RAW);
      expect(r.data.schema).toMatch(/^forma-/);
    });
  }
});

// The review of #260 (FX-R2-B2): the rendered `dir` was folded as well as
// stripped, so for an app under `my  app` it named a folder that does not exist.
describe('BB-048 (review): a detail string is stripped but never folded', () => {
  it('refusalJson keeps every space of a detail string and strips what cannot be seen', () => {
    const refusal = new CliRefusal('CLI-003', 'm', [], {
      dir: '/t/my  app/admin',
      hidden: '/t/my ​ app\u001b[2J/admin ',
      lines: 'a\n\tb',
    });
    const data = refusalJson(refusal) as { dir: string; hidden: string; lines: string };
    expect(data.dir).toBe('/t/my  app/admin');
    expect(data.hidden).toBe('/t/my  app/admin ');
    expect(data.lines).toBe('a  b');
  });

  it.runIf(POSIX)('forma info --json under `my  app`: dir names the folder that exists', async () => {
    const root = makeCheckApp(path.join(tempDir(), 'my  app'));
    const core = path.join(root, 'admin', 'node_modules', '@getforma', 'core');
    renameSync(core, `${core}.away`);
    const r = await json(root, ['info']);
    expect(r.exit).toBe(3);
    expect(r.data.code).toBe('CLI-003');
    expect(String(r.data.dir).endsWith('/my  app/admin')).toBe(true);
    expect(existsSync(String(r.data.dir))).toBe(true);
  });
});

// The second review of #260 (FX-R2-B2b): info's `root` was rendered with the
// fold, the flaw the first review found in `dir`. For an app under `my  app`
// the JSON and the text named `my app`, another folder (one that may exist).
describe("BB-048 (review 2): info's root is stripped but never folded", () => {
  it.runIf(POSIX)('forma info under `my  app`: root names the folder that exists, in the JSON and in the text', async () => {
    const root = makeCheckApp(path.join(tempDir(), 'my  app'));
    const r = await json(root, ['info']);
    expect(r.data.schema).toBe('forma-info/1');
    expect(String(r.data.root).endsWith('/my  app')).toBe(true);
    expect(existsSync(String(r.data.root))).toBe(true);
    let out = '';
    const io = { stdout: { write: (s: string) => ((out += s), true) }, stderr: { write: () => true } };
    await run(['info'], { cwd: root, env: {}, reexec: false, ...io });
    const line = out.split('\n').find((l) => / app at /.test(l)) ?? '';
    expect(line.endsWith('/my  app"'), line).toBe(true);
    expect(line).toContain(JSON.stringify(String(r.data.root)));
  });

  it('the text line keeps every space of the root and strips what cannot be seen', async () => {
    const r = await json(makeCheckApp(tempDir()), ['info']);
    const data = { ...r.data, root: '/t/my  ​app\u001b[2J/in\there ' } as unknown as Parameters<typeof infoText>[0];
    const line = infoText(data).split('\n').find((l) => / app at /.test(l)) ?? '';
    expect(line.endsWith(' app at "/t/my  app/in here "'), line).toBe(true);
  });
});

// The third review of #260 (FX-R2-B2c): the same flaw one layer down.
// displayPath folded, so a finding's `file` under `src/my  page/a.tsx` read
// `src/my page/a.tsx`, another path (one that may exist).
describe.runIf(POSIX)("BB-048 (review 3): a finding's file is stripped but never folded", () => {
  const ctx = { root: '/t/app' };
  const none = () => null;

  it('displayPath keeps every space of a path, inside the root, relative, and outside it', () => {
    expect(displayPath('/t/app/src/my  page/a.tsx', ctx)).toBe('src/my  page/a.tsx');
    expect(displayPath('/t/app/src/my   own   page/a  b.tsx', ctx)).toBe('src/my   own   page/a  b.tsx');
    expect(displayPath('src/my  page/a.tsx', ctx)).toBe('src/my  page/a.tsx');
    expect(displayPath('/else/where/my  file.ts', ctx)).toBe('<outside-root>/my  file.ts');
    // A name that starts or ends in a space is that name.
    expect(displayPath('/t/app/src/ page /a.tsx ', ctx)).toBe('src/ page /a.tsx ');
    // What cannot be seen still goes, and a tab or line break is one space.
    expect(displayPath('/t/app/src/my\u200b  pa\u001b[2Jge/a\tb.tsx', ctx)).toBe('src/my  page/a b.tsx');
  });

  it('a check finding: file, chain[].file, ts.file and rust.file, in the JSON and in the text', () => {
    const file = '/t/app/admin/src/my  page/a.tsx';
    const raw = {
      layer: 'log' as const,
      code: 'BIND-102',
      strict: true,
      page: 'home',
      file,
      line: 3,
      column: 1,
      message: 'x',
      chain: [{ component: 'A', file, line: 1, column: 1 }],
      ts: { file, line: 3, col: 1 },
      rust: { file: '/t/app/src/my  mod/main.rs', line: 9, col: 2 },
    };
    const d = renderDiagnostic(raw, ctx, none);
    expect(d.file).toBe('admin/src/my  page/a.tsx');
    expect(d.chain?.[0].file).toBe('admin/src/my  page/a.tsx');
    expect(d.ts?.file).toBe('admin/src/my  page/a.tsx');
    expect(d.rust?.file).toBe('src/my  mod/main.rs');
    const data = renderCheck({ versions: { cli: '3.2.1', core: '3.2.0', build: '3.2.0' }, layers: { log: 'ran' }, info: [], diagnostics: [raw], cursor: 0, ctx, catalogue: none });
    const text = checkText(data);
    expect(text).toContain('"admin/src/my  page/a.tsx":3:1 BIND-102');
    expect(text).toContain('  ts: "admin/src/my  page/a.tsx":3:1');
    expect(text).toContain('  rust: "src/my  mod/main.rs":9:2');
    expect(text).not.toContain('my page');
  });

  it('a verify finding keeps them too', () => {
    const d = renderVerifyDiagnostic({ layer: 'build', code: 'BUILD-610', severity: 'error', file: '/t/app/admin/src/my  page/a.tsx', line: 2, column: 1, message: 'x' }, ctx, none);
    expect(d.file).toBe('admin/src/my  page/a.tsx');
  });

  it('forma check on a page under `my  page`: the finding names the file that exists, on the shell door', async () => {
    const root = makeCheckApp(tempDir(), {}, BUILD_TS.replace('src/about/app.tsx', 'src/my  page/app.tsx'));
    write(path.join(root, 'admin', 'src', 'my  page', 'app.tsx'), "import { mount } from '@getforma/core';\n// throw: BUILD-610 2 1 bad props\n");
    const r = await json(root, ['check', '--no-types']);
    const found = (r.data.diagnostics as Array<{ code: string; file: string }>).find((d) => d.code === 'BUILD-610');
    expect(found?.file).toBe('admin/src/my  page/app.tsx');
    expect(existsSync(path.join(root, String(found?.file)))).toBe(true);
    let out = '';
    const io = { stdout: { write: (s: string) => ((out += s), true) }, stderr: { write: () => true } };
    await run(['check', '--no-types'], { cwd: root, env: {}, reexec: false, ...io });
    expect(out).toContain('"admin/src/my  page/app.tsx":2:1 BUILD-610');
  });
});

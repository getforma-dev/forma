// forma add page (plan §5, step 6.1; FORMA-379). Named scaffold-page so
// `npm test -- scaffold-page` selects it. Apps come from the pinned
// create-app@3.2.0 (offline), so the anchors are the published templates'.
// Golden diffs: tests/goldens/add-page/<template>.diff. The slow suite
// (tests/slow/scaffold-templates.test.ts) writes the page and runs check and
// verify full.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { addCommand, type AddData } from '../src/commands/scaffold.js';
import { createAppBin } from '../src/commands/new.js';
import { CliRefusal, UsageError } from '../src/core/codes.js';
import { COMMANDS } from '../src/core/commands.js';
import { ownVersion } from '../src/core/versions.js';
import { planProps } from '../src/gen/props-map.js';
import { makeTsOnly, tempDir } from './fixtures.js';

const CLI = ownVersion();
const work = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'forma-cli-add-')));
afterAll(() => rmSync(work, { recursive: true, force: true }));
const GOLDENS = fileURLToPath(new URL('./goldens/add-page/', import.meta.url));
const COMPILER = fileURLToPath(new URL('../../compiler/src/', import.meta.url));
const GEN = fileURLToPath(new URL('../src/gen/', import.meta.url));

let count = 0;
function scaffold(template: 'minimal' | 'native-router' | 'dashboard'): string {
  const parent = path.join(work, String(count++));
  mkdirSync(parent);
  const r = spawnSync(process.execPath, [createAppBin(), 'app', '--template', template], {
    cwd: parent,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'forma-cli-test',
      GIT_AUTHOR_EMAIL: 'forma-cli-test@example.invalid',
      GIT_COMMITTER_NAME: 'forma-cli-test',
      GIT_COMMITTER_EMAIL: 'forma-cli-test@example.invalid',
    },
    encoding: 'utf8',
    timeout: 60_000,
  });
  if (r.status !== 0) throw new Error(`create-app failed: ${r.stderr}`);
  return path.join(parent, 'app');
}

const SETTINGS = ['add', 'page', 'settings', '--route', '/settings', '--props', 'theme:String,count:u32', '--island', 'Toggle'];

async function forma(cwd: string, argv: string[]): Promise<{ exit: number; out: string; err: string }> {
  let out = '';
  let err = '';
  const exit = await run(argv, { cwd, reexec: false, stdout: { write: (c: string) => (out += c) }, stderr: { write: (c: string) => (err += c) } });
  return { exit, out, err };
}

const read = (root: string, rel: string) => readFileSync(path.join(root, rel), 'utf8');
const snapshot = (root: string) => ['src/main.rs', 'admin/build.ts'].map((f) => read(root, f));

function refusal(fn: () => unknown): CliRefusal | UsageError {
  try {
    fn();
  } catch (err) {
    if (err instanceof CliRefusal || err instanceof UsageError) return err;
    throw err;
  }
  throw new Error('expected a refusal');
}

const add = (root: string, args: Partial<Parameters<typeof addCommand.run>[0]> = {}) =>
  addCommand.run({ kind: 'page', name: 'settings', route: '/settings', ...args }, { cwd: root, cliVersion: CLI }) as { exit: number; data: AddData };

describe('forma add page: golden diffs, byte-stable, nothing written without --write', () => {
  for (const template of ['minimal', 'native-router'] as const) {
    it(`${template}: the diff matches its golden on two runs and leaves the app as it was`, async () => {
      const root = scaffold(template);
      const before = snapshot(root);
      const first = await forma(root, SETTINGS);
      const second = await forma(path.join(root, 'admin'), SETTINGS);
      expect(first.exit, first.err).toBe(0);
      expect(second.out).toBe(first.out);
      expect(first.out).toBe(readFileSync(path.join(GOLDENS, `${template}.diff`), 'utf8'));
      expect(snapshot(root)).toEqual(before);
      expect(existsSync(path.join(root, 'admin/src/settings'))).toBe(false);
      // The diff applies as printed.
      const apply = spawnSync('git', ['apply', '--check', '-'], { cwd: root, input: first.out, encoding: 'utf8' });
      expect(apply.status, apply.stderr).toBe(0);
      const json = JSON.parse((await forma(root, [...SETTINGS, '--json'])).out) as AddData;
      expect(json).toMatchObject({ schema: 'forma-add/1', ok: true, written: false, shape: template === 'minimal' ? 'route-mode' : 'bound' });
      expect(`${json.diff.replace(/\n$/, '')}\n`).toBe(first.out);
      expect(json.files).toEqual([
        { path: 'admin/src/settings/app.tsx', action: 'create' },
        { path: 'admin/build.ts', action: 'edit' },
        { path: 'src/main.rs', action: 'edit' },
      ]);
      expect(json.next).toEqual(['forma add page settings --route /settings --props "theme:String,count:u32" --island Toggle --write']);
    });
  }

  it('--write writes exactly what the printed diff gives, through the safe write', async () => {
    const root = scaffold('minimal');
    const twin = scaffold('minimal');
    const dry = await forma(twin, ['add', 'page', 'settings', '--route', '/settings']);
    const apply = spawnSync('git', ['apply', '-'], { cwd: twin, input: dry.out, encoding: 'utf8' });
    expect(apply.status, apply.stderr).toBe(0);
    const wet = add(root, { write: true });
    expect(wet.exit).toBe(0);
    expect(wet.data.written).toBe(true);
    expect(wet.data.next).toEqual(['forma check', 'forma verify full']);
    for (const rel of ['admin/src/settings/app.tsx', 'admin/build.ts', 'src/main.rs']) expect(read(root, rel), rel).toBe(read(twin, rel));
    expect(read(root, 'admin/src/settings/app.tsx')).toContain("function Settings() {");
    expect(read(root, 'admin/src/settings/app.tsx')).toContain("mount(() => Settings(), '#app');");
    expect(read(root, 'src/main.rs')).toContain('page.render(&SettingsProps {}, &ctx)');
    // A second run finds the page folder: CLI-018, nothing written.
    const again = refusal(() => add(root, { write: true }));
    expect((again as CliRefusal).code).toBe('CLI-018');
  });
});

describe('forma add page: refusals', () => {
  it('CLI-004 with the snippet on a hand-edited main.rs, and writes nothing', async () => {
    const root = scaffold('minimal');
    const main = read(root, 'src/main.rs').replace('        .route("/favicon.ico", get(favicon))\n', '');
    writeFileSync(path.join(root, 'src/main.rs'), main);
    const before = snapshot(root);
    const text = await forma(root, [...SETTINGS, '--write']);
    expect(text.exit).toBe(2);
    expect(text.err).toContain('forma: CLI-004 Anchor not unique: src/main.rs: the anchor ".route("/favicon.ico", get(favicon))" matches no line; the generator wrote nothing');
    expect(text.err).toContain('next: Place the printed snippet by hand, then run forma check and forma verify full');
    expect(text.err).toContain('snippet:\n// src/main.rs, in the Router, beside the other .route lines:\n        .route("/settings", get(settings))');
    const json = JSON.parse((await forma(root, [...SETTINGS, '--json'])).out) as Record<string, unknown>;
    expect(json).toMatchObject({ code: 'CLI-004', sites: [{ file: 'src/main.rs', anchor: '.route("/favicon.ico", get(favicon))', found: 0 }] });
    expect(snapshot(root)).toEqual(before);
    expect(existsSync(path.join(root, 'admin/src/settings'))).toBe(false);
  });

  it('CLI-004 when an anchor matches twice', () => {
    const root = scaffold('native-router');
    writeFileSync(path.join(root, 'src/main.rs'), `${read(root, 'src/main.rs')}\nstruct AppState {\n}\n`);
    const err = refusal(() => add(root)) as CliRefusal;
    expect(err.code).toBe('CLI-004');
    expect(err.message).toBe('src/main.rs: the anchor "struct AppState {" matches 2 lines; the generator wrote nothing');
    expect(String(err.detail?.snippet)).toContain('pub struct SettingsProps {}');
  });

  it('CLI-012 for a page inside a router layout: native-router --layout, and the dashboard', async () => {
    const router = scaffold('native-router');
    const text = await forma(router, [...SETTINGS, '--layout']);
    expect(text.exit).toBe(2);
    expect(text.err).toMatch(/^forma: CLI-012 Shape the generator does not cover \(router layouts\): a page inside a router layout/);
    expect(text.err).toContain('next: forma docs recipes/add-layout');
    const dashboard = scaffold('dashboard');
    const before = snapshot(dashboard);
    const dash = refusal(() => add(dashboard, { write: true })) as CliRefusal;
    expect([dash.code, dash.next]).toEqual(['CLI-012', ['forma docs recipes/browser-page']]);
    expect(snapshot(dashboard)).toEqual(before);
  });

  const linkOk = (() => {
    try {
      const d = mkdtempSync(path.join(tmpdir(), 'forma-cli-link-'));
      symlinkSync(path.join(d, 'x'), path.join(d, 'y'));
      rmSync(d, { recursive: true, force: true });
      return true;
    } catch {
      return false;
    }
  })();

  it.skipIf(!linkOk)('CLI-017 on a linked target, before anything is written', () => {
    const root = scaffold('minimal');
    const real = path.join(root, 'admin/build.real.ts');
    writeFileSync(real, read(root, 'admin/build.ts'));
    rmSync(path.join(root, 'admin/build.ts'));
    symlinkSync(real, path.join(root, 'admin/build.ts'));
    const err = refusal(() => add(root, { write: true })) as CliRefusal;
    expect(err.code).toBe('CLI-017');
    expect(existsSync(path.join(root, 'admin/src/settings'))).toBe(false);
  });

  it('a name or route the app already uses is a usage error; a TS-only package is CLI-003', () => {
    const root = scaffold('minimal');
    expect(refusal(() => add(root, { route: '/about' })).message).toBe('src/main.rs already routes /about; pick another page name or --route');
    expect((refusal(() => add(root, { name: 'about', route: '/x' })) as CliRefusal).code).toBe('CLI-018');
    expect(refusal(() => add(scaffold('native-router'), { name: 'count', route: '/count' })).message).toBe(
      'src/main.rs already declares struct CountProps; pick another page name or --route',
    );
    expect(refusal(() => add(root, { name: 'Settings' })).message).toMatch(/^the page name must be lowercase/);
    expect(refusal(() => add(root, { name: 'main' })).message).toMatch(/is a Rust keyword or a name src\/main.rs already uses/);
    expect(refusal(() => add(root, { route: '/a/{id}' })).message).toMatch(/^--route must be a path/);
    expect(refusal(() => add(root, { island: 'toggle' })).message).toBe('--island must be a PascalCase component name such as Toggle');
    const ts = makeTsOnly(tempDir());
    expect((refusal(() => add(ts)) as CliRefusal).code).toBe('CLI-003');
  });

  it('parses two positionals: kind and name', async () => {
    const root = scaffold('minimal');
    expect((await forma(root, ['add', 'page'])).err).toContain('forma add needs a NAME argument');
    expect((await forma(root, ['add', 'page', 'a', 'b', '--route', '/a'])).err).toContain('forma add takes <kind> <name>, not also b');
    expect((await forma(root, ['add', 'island', 'a', '--route', '/a'])).err).toContain('invalid kind');
    expect((await forma(root, ['add', '--help'])).out).toMatch(/^Usage: forma add <kind> <name> \[flags\] \[--json\]/);
  });
});

describe('forma add page: props mapping (D31, F9 emitter)', () => {
  const struct = (spec: string) => planProps(spec, 'SettingsProps', 'admin/src/settings/app.tsx SettingsProps').rustStruct;

  it('maps a TS number to f64 by default, and a named numeric type to a validated override', () => {
    expect(struct('ratio:number,count:u32,big:i64,exact:f64')).toBe(
      [
        '/// TypeScript: admin/src/settings/app.tsx SettingsProps',
        '#[derive(Debug, Clone, PartialEq, PageProps)]',
        'pub struct SettingsProps {',
        '    pub ratio: f64,',
        '    pub count: u32,',
        '    pub big: i64,',
        '    pub exact: f64,',
        '}',
      ].join('\n'),
    );
    const plan = planProps('theme:String,on:bool,ok:boolean,name:string,count:u8', 'P', 's');
    expect(plan.fields.map((f) => `${f.name}:${f.ts}:${f.rust}`)).toEqual(['theme:string:String', 'on:boolean:bool', 'ok:boolean:bool', 'name:string:String', 'count:number:u8']);
  });

  it('keeps the derive wire names: camelCase to snake_case, keywords raw, rename only where needed', () => {
    expect(struct('userName:String,type:String,HTMLTitle:String')).toContain(
      '    pub user_name: String,\n    pub r#type: String,\n    #[props(rename = "HTMLTitle")]\n    pub html_title: String,',
    );
    expect(planProps('', 'P', 's').rustStruct).toContain('pub struct P {}');
  });

  it('refuses what it cannot map: an unknown type, a repeat, a collision, a bad name', () => {
    expect(refusal(() => planProps('n:int', 'P', 's')).message).toMatch(/^--props: n has type "int"; use one of String, string, bool/);
    expect(refusal(() => planProps('a:String,a:u32', 'P', 's')).message).toBe('--props: a is given twice');
    expect(refusal(() => planProps('userName:String,user_name:u32', 'P', 's')).message).toBe(
      '--props: user_name: fields "userName" and "user_name" both become Rust field user_name',
    );
    expect(refusal(() => planProps('1a:String', 'P', 's')).message).toMatch(/is not a TypeScript field name/);
    expect(refusal(() => planProps('theme', 'P', 's')).message).toMatch(/is not name:Type/);
  });

  it('the vendored emitter and schema types are the compiler’s own (F9), byte for byte', () => {
    const compiler = readFileSync(path.join(COMPILER, 'props-rust.ts'), 'utf8');
    const vendored = readFileSync(path.join(GEN, 'props-rust.ts'), 'utf8');
    expect(vendored).toBe(compiler.replace("import type { PropsSchema, SchemaType } from './fmir-payload';", "import type { PropsSchema, SchemaType } from './schema.js';"));
    const payload = readFileSync(path.join(COMPILER, 'fmir-payload.ts'), 'utf8');
    const types = /export type SchemaType =[\s\S]*?export type PropsSchema = [^\n]*\n/.exec(payload)![0];
    expect(readFileSync(path.join(GEN, 'schema.ts'), 'utf8')).toContain(types);
  });
});

describe('forma add in the command table', () => {
  it('writes only with --write, executes nothing, and is no MCP tool yet (6.3)', () => {
    const spec = COMMANDS.find((c) => c.name === 'add')!;
    expect(spec.caps).toEqual({ writes: true, execs: false });
    expect(spec.mcpTool).toBeUndefined();
    expect(spec.positionals).toEqual(['kind', 'name']);
  });
});

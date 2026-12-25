// forma add page (plan §5, step 6.1; FORMA-379). Named scaffold-page so
// `npm test -- scaffold-page` selects it. Apps come from the pinned
// create-app@3.2.0 (offline), so the anchors are the published templates'.
// Golden diffs: tests/goldens/add-page/<template>.diff. The slow suite
// (tests/slow/scaffold-templates.test.ts) writes the page and runs check and
// verify full.

import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { addCommand, type AddData } from '../src/commands/scaffold.js';
import type { CliRefusal } from '../src/core/codes.js';
import { COMMANDS } from '../src/core/commands.js';
import { parseBuildConfig } from '../src/core/entries.js';
import { ANSWER_CAP, CHECK_NEXT, UNTRUSTED_BANNER } from '../src/core/render.js';
import { ownVersion } from '../src/core/versions.js';
import { planProps } from '../src/gen/props-map.js';
import { usedAsValue, useNames } from '../src/gen/rust-names.js';
import { makeTsOnly, tempDir, write } from './fixtures.js';
import { forma, read, refusal, scaffold } from './scaffold-app.js';

const CLI = ownVersion();
const GOLDENS = fileURLToPath(new URL('./goldens/add-page/', import.meta.url));
const COMPILER = fileURLToPath(new URL('../../compiler/src/', import.meta.url));
const GEN = fileURLToPath(new URL('../src/gen/', import.meta.url));

const COMMAND = 'forma add page settings --route /settings --props "theme:String,count:u32" --island Toggle --write';
const SETTINGS = ['add', 'page', 'settings', '--route', '/settings', '--props', 'theme:String,count:u32', '--island', 'Toggle'];

const snapshot = (root: string) => ['src/main.rs', 'admin/build.ts'].map((f) => read(root, f));

const add = async (root: string, args: Partial<Parameters<typeof addCommand.run>[0]> = {}) =>
  addCommand.run({ kind: 'page', name: 'settings', route: '/settings', ...args }, { cwd: root, cliVersion: CLI });

describe('forma add page: golden diffs, byte-stable, nothing written without --write', () => {
  for (const template of ['minimal', 'native-router'] as const) {
    it(`${template}: the diff matches its golden on two runs and leaves the app as it was`, async () => {
      const root = scaffold(template);
      const before = snapshot(root);
      const first = await forma(root, SETTINGS);
      const second = await forma(path.join(root, 'admin'), SETTINGS);
      expect(first.exit, first.err).toBe(0);
      expect(second.out).toBe(first.out);
      const golden = readFileSync(path.join(GOLDENS, `${template}.diff`), 'utf8');
      expect(first.out).toBe(`${UNTRUSTED_BANNER}\n${golden}next: ${COMMAND}\n`);
      expect(snapshot(root)).toEqual(before);
      expect(existsSync(path.join(root, 'admin/src/settings'))).toBe(false);
      // The diff applies as printed.
      const apply = spawnSync('git', ['apply', '--check', '-'], { cwd: root, input: first.out, encoding: 'utf8' });
      expect(apply.status, apply.stderr).toBe(0);
      const json = JSON.parse((await forma(root, [...SETTINGS, '--json'])).out) as AddData;
      expect(json).toMatchObject({ schema: 'forma-add/1', ok: true, written: false, shape: template === 'minimal' ? 'route-mode' : 'bound' });
      expect(json.diff).toBe(golden);
      expect(json.untrusted_fields).toEqual(['diff', 'files[].path']);
      expect(json.files).toEqual([
        { path: 'admin/src/settings/app.tsx', action: 'create' },
        { path: 'admin/build.ts', action: 'edit' },
        { path: 'src/main.rs', action: 'edit' },
      ]);
      expect(json.next).toEqual([COMMAND]);
    });
  }

  it('--write writes exactly what the printed diff gives, through the safe write', async () => {
    const root = scaffold('minimal');
    const twin = scaffold('minimal');
    const dry = await forma(twin, ['add', 'page', 'settings', '--route', '/settings']);
    // autocrlf off: git on a Windows runner would write the new file with CRLF; the CLI writes LF.
    const apply = spawnSync('git', ['-c', 'core.autocrlf=false', 'apply', '-'], { cwd: twin, input: dry.out, encoding: 'utf8' });
    expect(apply.status, apply.stderr).toBe(0);
    const wet = await add(root, { write: true });
    expect(wet.exit).toBe(0);
    expect(wet.data.written).toBe(true);
    expect(wet.data.next[0]).toBe(CHECK_NEXT.verifyFull);
    for (const rel of ['admin/src/settings/app.tsx', 'admin/build.ts', 'src/main.rs']) expect(read(root, rel), rel).toBe(read(twin, rel));
    expect(read(root, 'admin/src/settings/app.tsx')).toContain("function Settings() {");
    expect(read(root, 'admin/src/settings/app.tsx')).toContain("mount(() => Settings(), '#app');");
    expect(read(root, 'src/main.rs')).toContain('page.render(&SettingsProps {}, &ctx)');
    // A second run finds the page folder: CLI-018, nothing written.
    const again = await refusal(() => add(root, { write: true }));
    expect((again as CliRefusal).code).toBe('CLI-018');
  });
});

describe('forma add page: refusals', () => {
  it('CLI-004 with the whole page as its snippet on a hand-edited main.rs, and writes nothing', async () => {
    const root = scaffold('minimal');
    const main = read(root, 'src/main.rs').replace('        .route("/favicon.ico", get(favicon))\n', '');
    writeFileSync(path.join(root, 'src/main.rs'), main);
    const before = snapshot(root);
    const text = await forma(root, [...SETTINGS, '--write']);
    expect(text.exit).toBe(2);
    expect(text.err).toContain('forma: CLI-004 Cannot place the edit for certain: src/main.rs: the anchor ".route("/favicon.ico", get(favicon))" matches no line; the generator wrote nothing');
    expect(text.err).toContain('next: Place the printed snippet by hand, then run forma check and forma verify full');
    expect(text.err).toContain("\nsnippet:\n// admin/src/settings/app.tsx, a new file:\nimport { h, mount, activateIslands, createSignal } from '@getforma/core';\n\ntype SettingsProps = ");
    expect(text.err.split('\n').filter((l) => /^\/\/ (src|admin)\//.test(l))).toEqual([
      '// admin/src/settings/app.tsx, a new file:',
      '// admin/build.ts, inside entryPoints: [ ... ]:',
      '// admin/build.ts, inside routes: { ... }:',
      '// admin/build.ts, inside ssrEntryPoints: { ... }:',
      '// src/main.rs, above struct AppState:',
      '// src/main.rs, inside struct AppState { ... }:',
      '// src/main.rs, before pages.finalize():',
      '// src/main.rs, inside the Arc::new(AppState { ... }) literal:',
      '// src/main.rs, in the Router, beside the other .route lines:',
      '// src/main.rs, a new handler function, beside the others:',
    ]);
    expect(text.err).toContain('// src/main.rs, in the Router, beside the other .route lines:\n        .route("/settings", get(settings))\n');
    const json = JSON.parse((await forma(root, [...SETTINGS, '--json'])).out) as Record<string, unknown>;
    expect(json).toMatchObject({ code: 'CLI-004', sites: [{ file: 'src/main.rs', anchor: '.route("/favicon.ico", get(favicon))', found: 0 }] });
    expect(snapshot(root)).toEqual(before);
    expect(existsSync(path.join(root, 'admin/src/settings'))).toBe(false);
  });

  it('whatever line is missing, the snippet holds every line that the diff of the app as it came adds', async () => {
    const edits: [string, string, string][] = [
      ['src/main.rs', 'struct AppState {', 'pub struct AppState {'],
      ['src/main.rs', 'use forma_ir::PageProps;', ''],
      ['src/main.rs', '    pages.finalize()', '    let _ = pages.finalize()'],
      ['src/main.rs', 'Arc::new(AppState {', 'Arc::new(AppState { // shared'],
      ['src/main.rs', '        .route("/favicon.ico", get(favicon))\n', ''],
      ['src/main.rs', 'async fn favicon(', 'pub async fn favicon('],
      ['admin/build.ts', 'entryPoints: [', 'entryPoints: [ // the pages'],
      ['admin/build.ts', 'routes: {', 'routes: { // their addresses'],
      ['admin/build.ts', 'ssrEntryPoints: {', 'ssrEntryPoints: { // the pages Rust renders'],
    ];
    for (const template of ['minimal', 'native-router'] as const) {
      const root = scaffold(template);
      const lines = (await forma(root, SETTINGS)).out.split('\n').flatMap((l) => (/^\+(?!\+\+ )/.test(l) ? [l.slice(1).trim()] : []));
      expect(lines.length).toBeGreaterThan(60);
      for (const [rel, from, to] of edits) {
        const text = read(root, rel);
        expect(text, from).toContain(from);
        writeFileSync(path.join(root, rel), text.replace(from, to));
        const err = (await refusal(() => add(root, { props: 'theme:String,count:u32', island: 'Toggle' }))) as CliRefusal;
        expect([err.code, (err.detail?.sites as unknown[])?.length], from).toEqual(['CLI-004', 1]);
        const snippet = String(err.detail?.snippet).split('\n').map((l) => l.trim());
        expect(lines.filter((l) => !snippet.includes(l)), from).toEqual([]);
        expect(snippet.includes('use forma_ir::PageProps;'), from).toBe(from.startsWith('use '));
        writeFileSync(path.join(root, rel), text);
      }
    }
  });

  it('a snippet too long for one answer is cut there, says where all of it is, and the text form prints all of it', async () => {
    const root = scaffold('minimal');
    writeFileSync(path.join(root, 'src/main.rs'), read(root, 'src/main.rs').replace('async fn favicon(', 'pub async fn favicon('));
    const props = Array.from({ length: 64 }, (_, i) => `field${'x'.repeat(50)}${i}:String`).join(',');
    const argv = ['add', 'page', 'settings', '--route', '/settings', '--props', props];
    const json = await forma(root, [...argv, '--json']);
    expect(json.out.length).toBeLessThanOrEqual(ANSWER_CAP);
    const cut = JSON.parse(json.out) as { snippet: string; next: string[] };
    expect(cut.snippet.split('\n').at(-1)).toMatch(/^\(the snippet is cut to \d+ of its \d+ lines\)$/);
    expect(cut.next).toEqual([`Run forma add page settings --route /settings --props "${props}" without --json: it prints the whole snippet, to place by hand`]);
    const text = (await forma(root, argv)).err;
    expect(text).toContain('next: Place the printed snippet by hand, then run forma check and forma verify full\n');
    expect(text).not.toContain('the snippet is cut');
    for (const part of ["    settings: 'src/settings/app.tsx',\n", `xx63: String::new()`, 'async fn settings(State(state): State<Arc<AppState>>) -> Response {']) expect(text).toContain(part);
    expect(text.trimEnd().endsWith('}')).toBe(true);
  });

  it('PageProps imported in another form is imported', async () => {
    const root = scaffold('minimal');
    writeFileSync(path.join(root, 'src/main.rs'), read(root, 'src/main.rs').replace('use forma_ir::PageProps;', 'use forma_ir::{parser, PageProps};'));
    expect((await add(root)).exit).toBe(0);
  });

  it('CLI-004 where src/main.rs does not import a name that the code of the page stands on', async () => {
    const common = ['axum::extract::State', 'axum::http::header', 'axum::http::StatusCode', 'axum::response::IntoResponse', 'axum::response::Response', 'axum::routing::get', 'forma_server::PageHandle', 'forma_server::RenderCtx', 'std::sync::Arc', 'forma_ir::PageProps'];
    const shell = ['forma_server::PageConfig', 'forma_server::RouteMode', 'forma_server::render_browser_shell'];
    for (const [template, paths] of [['minimal', [...common, ...shell]], ['native-router', common]] as const) {
      const root = scaffold(template);
      const main = read(root, 'src/main.rs');
      const end = main.indexOf('#[derive(Embed)]');
      for (const full of paths) {
        const name = full.split('::').at(-1)!;
        const uses = main.slice(0, end).replace(new RegExp(`\\b${name}\\b`), `${name} as Other`);
        expect(uses, name).toContain(`${name} as Other`);
        // Inside a function it is no import of the file's.
        writeFileSync(path.join(root, 'src/main.rs'), `${uses}${main.slice(end)}\nfn other() {\n    use ${full};\n}\n`);
        const err = (await refusal(() => add(root))) as CliRefusal;
        expect([err.code, err.message], full).toEqual(['CLI-004', `src/main.rs does not import ${full}, which the code of the page stands on; the generator wrote nothing`]);
        expect(err.detail?.sites).toEqual([{ file: 'src/main.rs', anchor: `use ${full};`, found: 0, where: 'at the top, with the other use lines' }]);
        expect(String(err.detail?.snippet), full).toContain(`// src/main.rs, at the top, with the other use lines:\nuse ${full};\n`);
      }
      // All the ways to import them.
      const forms = `use axum::extract::*;\nuse ::axum::{http::{self, header::{self}}, response::{Response, IntoResponse}, routing::{get}, Router};\nuse http::StatusCode;\nuse std::sync::{self, Arc};\nuse forma_server::{pages::{PageHandle}, *};\n`;
      const rest = main.slice(0, end).replace(/use axum::\{[^;]*;\n/, '').replace(/use std::sync::Arc;\n/, '').replace('PageHandle, RenderCtx, ', '');
      expect(rest).not.toMatch(/axum|RenderCtx|Arc/);
      writeFileSync(path.join(root, 'src/main.rs'), `${forms}${rest}${main.slice(end)}`);
      expect((await add(root)).exit, template).toBe(0);
    }
  });

  it('what the app already has is refused before a line that has no place', async () => {
    const root = scaffold('minimal');
    writeFileSync(path.join(root, 'src/main.rs'), read(root, 'src/main.rs').replace('async fn favicon(', 'pub async fn favicon('));
    expect((await refusal(() => add(root, { route: '/about' }))).message).toBe('src/main.rs already routes /about; set --route to an unused path');
    expect(await refusal(() => add(root, { name: 'about', route: '/x' }))).toMatchObject({ code: 'CLI-018' });
  });

  it('a pages list it cannot place is CLI-004, not an app of browser pages (CLI-012)', async () => {
    const one = /ssrEntryPoints: \{([^}]*)\}/;
    for (const template of ['minimal', 'native-router'] as const) {
      for (const edit of [(t: string) => t.replace('ssrEntryPoints: {', 'ssrEntryPoints: { // the pages Rust renders'), (t: string) => t.replace(one, (_, inner: string) => `ssrEntryPoints: { ${inner.trim().replace(/\s+/g, ' ')} }`)]) {
        const root = scaffold(template);
        const build = edit(read(root, 'admin/build.ts'));
        expect(build).not.toMatch(/ssrEntryPoints: \{$/m);
        writeFileSync(path.join(root, 'admin/build.ts'), build);
        const err = (await refusal(() => add(root))) as CliRefusal;
        expect([err.code, err.message]).toEqual(['CLI-004', 'admin/build.ts: the anchor "ssrEntryPoints: {" matches no line; the generator wrote nothing']);
        expect(String(err.detail?.snippet)).toContain("// admin/build.ts, inside ssrEntryPoints: { ... }:\n    settings: 'src/settings/app.tsx',");
      }
    }
  });

  it('CLI-012 for an app whose build.ts turns no ssr on, with a router or without one', async () => {
    const root = scaffold('minimal');
    writeFileSync(path.join(root, 'admin/build.ts'), read(root, 'admin/build.ts').replace('  ssr: isSsr,\n', ''));
    expect(await refusal(() => add(root))).toMatchObject({
      code: 'CLI-012',
      message: 'this app renders its pages in the browser (admin/build.ts turns no ssr on); forma add page makes one that Rust renders',
      next: ['forma docs recipes/browser-page'],
    });
    // What ssr is in a build() call that cannot be read is not known.
    const unread = scaffold('native-router');
    writeFileSync(path.join(unread, 'admin/build.ts'), read(unread, 'admin/build.ts').replace('await build({', 'await build(wrapped({').replace(/\}\);\s*$/, '}));\n'));
    expect(await refusal(() => add(unread))).toMatchObject({ code: 'CLI-004' });
  });

  it('CLI-004 when an anchor matches twice', async () => {
    const root = scaffold('native-router');
    writeFileSync(path.join(root, 'src/main.rs'), `${read(root, 'src/main.rs')}\nstruct AppState {\n}\n`);
    const err = await refusal(() => add(root)) as CliRefusal;
    expect(err.code).toBe('CLI-004');
    expect(err.message).toBe('src/main.rs: the anchor "struct AppState {" matches 2 lines; the generator wrote nothing');
    expect(String(err.detail?.snippet)).toContain('pub struct SettingsProps {}');
  });

  it('CLI-012 for a page inside a router layout: native-router --layout, and the dashboard', async () => {
    const router = scaffold('native-router');
    const text = await forma(router, [...SETTINGS, '--layout']);
    expect(text.exit).toBe(2);
    expect(text.err).toMatch(/^forma: CLI-012 Shape the generator does not cover \(a browser page or a router layout\): a page inside a router layout/);
    expect(text.err).toContain('next: forma docs recipes/add-layout');
    const dashboard = scaffold('dashboard');
    const before = snapshot(dashboard);
    const dash = await refusal(() => add(dashboard, { write: true })) as CliRefusal;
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

  it.skipIf(!linkOk)('CLI-017 on a linked target, before anything is written', async () => {
    const root = scaffold('minimal');
    const real = path.join(root, 'admin/build.real.ts');
    writeFileSync(real, read(root, 'admin/build.ts'));
    rmSync(path.join(root, 'admin/build.ts'));
    symlinkSync(real, path.join(root, 'admin/build.ts'));
    const err = await refusal(() => add(root, { write: true })) as CliRefusal;
    expect(err.code).toBe('CLI-017');
    expect(existsSync(path.join(root, 'admin/src/settings'))).toBe(false);
  });

  it('a name or route the app already uses is a usage error; a TS-only package is CLI-003', async () => {
    const root = scaffold('minimal');
    expect((await refusal(() => add(root, { route: '/about' }))).message).toBe('src/main.rs already routes /about; set --route to an unused path');
    expect((await refusal(() => add(root, { name: 'about', route: '/x' })) as CliRefusal).code).toBe('CLI-018');
    expect((await refusal(() => add(scaffold('native-router'), { name: 'count', route: '/count' }))).message).toBe(
      'src/main.rs already declares struct CountProps; pick another page name and check that --route is unused',
    );
    expect((await refusal(() => add(root, { name: 'Settings' }))).message).toMatch(/^the page name must be lowercase/);
    expect((await refusal(() => add(root, { name: 'main' }))).message).toMatch(/is a Rust keyword or a name src\/main.rs already uses/);
    expect((await refusal(() => add(root, { route: '/a/{id}' }))).message).toMatch(/^--route must be a path/);
    expect((await refusal(() => add(root, { island: 'toggle' }))).message).toBe('--island must be a PascalCase component name such as Toggle');
    const ts = makeTsOnly(tempDir());
    expect((await refusal(() => add(ts)) as CliRefusal).code).toBe('CLI-003');
  });

  it('parses two positionals: kind and name', async () => {
    const root = scaffold('minimal');
    expect((await forma(root, ['add', 'page'])).err).toContain('forma add needs a NAME argument');
    expect((await forma(root, ['add', 'page', 'a', 'b', '--route', '/a'])).err).toContain('forma add takes <kind> <name>, not also b');
    expect((await forma(root, ['add', 'widget', 'a', '--route', '/a'])).err).toContain('invalid kind');
    expect((await forma(root, ['add', 'page', 'a'])).err).toBe('forma: forma add page needs --route, the path of the page, such as --route /settings\nnext: forma add --help\n');
    expect((await forma(root, ['add', '--help'])).out).toMatch(/^Usage: forma add <page\|island> <name> \[flags\] \[--json\]\n/);
  });
});

describe('forma add page: props mapping (D31, F9 emitter)', () => {
  const struct = (spec: string) => planProps(spec, 'SettingsProps', 'admin/src/settings/app.tsx SettingsProps').rustStruct;

  it('maps a TS number to f64 by default, and a named numeric type to a validated override', async () => {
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

  it('keeps the derive wire names: camelCase to snake_case, keywords raw, rename only where needed', async () => {
    expect(struct('userName:String,type:String,HTMLTitle:String')).toContain(
      '    pub user_name: String,\n    pub r#type: String,\n    #[props(rename = "HTMLTitle")]\n    pub html_title: String,',
    );
    expect(planProps('', 'P', 's').rustStruct).toContain('pub struct P {}');
  });

  it('refuses what it cannot map: an unknown type, a repeat, a collision, a bad name', async () => {
    expect((await refusal(() => planProps('n:int', 'P', 's'))).message).toMatch(/^--props: n has type int; use one of String, string, bool/);
    expect((await refusal(() => planProps('a:String,a:u32', 'P', 's'))).message).toBe('--props: a is given twice');
    expect((await refusal(() => planProps('userName:String,user_name:u32', 'P', 's'))).message).toBe(
      '--props: user_name: fields "userName" and "user_name" both become Rust field user_name',
    );
    expect((await refusal(() => planProps('1a:String', 'P', 's'))).message).toMatch(/is not a TypeScript field name/);
    expect((await refusal(() => planProps('theme', 'P', 's'))).message).toMatch(/is not name:Type/);
  });

  it('the vendored emitter and schema types are the compiler\'s own (F9), byte for byte', async () => {
    // A Windows checkout may give either file CRLF; the bytes compared are the LF text.
    const compiler = readFileSync(path.join(COMPILER, 'props-rust.ts'), 'utf8').replace(/\r\n/g, '\n');
    const vendored = readFileSync(path.join(GEN, 'props-rust.ts'), 'utf8').replace(/\r\n/g, '\n');
    expect(vendored).toBe(compiler.replace("import type { PropsSchema, SchemaType } from './fmir-payload';", "import type { PropsSchema, SchemaType } from './schema.js';"));
    const payload = readFileSync(path.join(COMPILER, 'fmir-payload.ts'), 'utf8').replace(/\r\n/g, '\n');
    const types = /export type SchemaType =[\s\S]*?export type PropsSchema = [^\n]*\n/.exec(payload)![0];
    expect(readFileSync(path.join(GEN, 'schema.ts'), 'utf8').replace(/\r\n/g, '\n')).toContain(types);
  });
});

describe('forma add page: reserved names (D60)', () => {
  it('refuses a name main.rs imports, a Rust keyword, or an item main.rs declares, naming the clash', async () => {
    const minimal = scaffold('minimal');
    const before = snapshot(minimal);
    expect((await refusal(() => add(minimal, { name: 'get', route: '/get', write: true }))).message).toBe(
      'the page name get clashes with get, which src/main.rs imports ("use axum::{ extract::State, http::{header, StatusCode}, response::{IntoResponse, Response}, routing::get, Router, };"); pick another page name and check that --route is unused',
    );
    for (const name of ['load_ir_modules', 'render_browser_shell']) {
      expect((await refusal(() => add(minimal, { name, route: '/x' }))).message).toMatch(new RegExp(`^the page name ${name} clashes with ${name}, which src/main.rs imports \\("use forma_server::`));
    }
    expect((await refusal(() => add(scaffold('native-router'), { name: 'load_ir_modules', route: '/x' }))).message).toMatch(/clashes with load_ir_modules, which src\/main.rs imports/);
    for (const name of ['match', 'loop', 'union']) expect((await refusal(() => add(minimal, { name, route: '/x' }))).message).toMatch(/is a Rust keyword/);
    expect(snapshot(minimal)).toEqual(before);
    expect(existsSync(path.join(minimal, 'admin/src/get'))).toBe(false);
    // An item main.rs declares, at any depth.
    writeFileSync(path.join(minimal, 'src/main.rs'), `${read(minimal, 'src/main.rs')}\nconst limits: u32 = 1;\nmod helpers {}\n`);
    expect((await refusal(() => add(minimal, { name: 'limits', route: '/limits' }))).message).toBe(
      'the page name limits clashes with the item const limits in src/main.rs; pick another page name and check that --route is unused',
    );
    expect((await refusal(() => add(minimal, { name: 'helpers', route: '/helpers' }))).message).toMatch(/clashes with the item mod helpers/);
    // A module on a use path is not imported: routing and forma_server stay free.
    expect((await add(minimal, { name: 'routing', route: '/routing' })).exit).toBe(0);
  });

  it('refuses a name that a pattern of src/main.rs binds, or that stands there for a value: the route would serve it', async () => {
    // The templates' own locals.
    for (const template of ['minimal', 'native-router'] as const) {
      const root = scaffold(template);
      for (const name of ['home_page', 'about_page']) {
        expect(await refusal(() => add(root, { name, route: '/hp' }))).toMatchObject({ name: 'UsageError', message: `src/main.rs already uses the name ${name}; pick another page name and check that --route is unused` });
      }
    }
    const root = scaffold('minimal');
    const main = read(root, 'src/main.rs');
    const before = '    let state = Arc::new(AppState {';
    for (const line of [
      'let status = std::env::var("APP_STATUS").unwrap_or_else(|_| "starting".to_string());\n    println!("status: {status}");',
      'let mut status: String = String::new();',
      'let (status, _other) = (1, 2);',
      'let Some(status) = std::env::args().next() else { return };',
      'let Limits { status, .. } = limits();',
      'let Limits { most: ref status } = limits();',
      'let Env { a:status } = env();',
      'for status in 0..3 {}',
      'match 1 { 0 => {} status if status > 0 => {} _ => {} }',
      'let f = |status: u8| ();',
      'fn f(status: u8) {}',
      'let r#status = 1;',
      'tokio::select! { status = ready() => {} }',
    ]) {
      writeFileSync(path.join(root, 'src/main.rs'), main.replace(before, `    ${line}\n${before}`));
      expect((await refusal(() => add(root, { name: 'status', route: '/status', write: true }))).message, line).toBe('src/main.rs already uses the name status; pick another page name and check that --route is unused');
    }
    expect(existsSync(path.join(root, 'admin/src/status'))).toBe(false);
    // The struct of the page, under a name that is imported.
    writeFileSync(path.join(root, 'src/main.rs'), `use crate::props::SettingsProps;\n${main}`);
    expect((await refusal(() => add(root))).message).toBe('src/main.rs already imports SettingsProps; pick another page name and check that --route is unused');
    // A field, a path, a macro, an attribute, a label, an argument by name, a comment or a string is no such name.
    writeFileSync(
      path.join(root, 'src/main.rs'),
      main.replace(before, `    // let status = 1;\n    #[status(status, a = [status])]\n    let _s = S { status: a.status, b: status::new(), c: x::status() };\n    status!("status {}", 1, status = 2);\n    'status: loop { break 'status; }\n${before}`),
    );
    expect((await add(root, { name: 'status', route: '/status' })).exit).toBe(0);
  });

  it('keeps the shell JSON within the cap when escaping the write command alone would exceed it', async () => {
    const props = Array.from({ length: 64 }, (_, i) => `f${'$'.repeat(54)}b${i}:String`).join(',');
    const result = await forma(scaffold('minimal'), ['add', 'page', 'probe', '--route', '/probe', '--props', props, '--json']);
    expect(result.exit).toBe(0);
    expect(result.out.length).toBeLessThanOrEqual(ANSWER_CAP);
    expect(JSON.parse(result.out).next).toEqual(['Run the same forma add command again with --write']);
  });

  it('allows an import and its calls in another function but refuses imports visible to the new route or bind', async () => {
    const root = scaffold('minimal');
    const main = read(root, 'src/main.rs');
    const file = path.join(root, 'src/main.rs');
    const helper = 'fn unrelated() { use std::env::current_dir as settings; let _ = settings(); }';
    writeFileSync(file, `${main}\n${helper}\n`);
    expect((await add(root)).exit).toBe(0);
    for (const code of [
      `use std::env::current_dir as settings;\n${main}`,
      main.replace('async fn main() {', 'async fn main() {\n    use std::env::current_dir as settings;'),
      main.replace('async fn main() {', 'async fn main() {\n    use std::path::PathBuf as SettingsProps;'),
    ]) {
      writeFileSync(file, code);
      expect((await refusal(() => add(root, { write: true }))).message).toMatch(/imports/);
      expect(existsSync(path.join(root, 'admin/src/settings'))).toBe(false);
      expect(read(root, 'src/main.rs')).toBe(code);
    }
  });

  it('looks for a name in one pass, whatever stands there', () => {
    const text = `${'('.repeat(200_000)}${'a: '.repeat(200_000)}`;
    const start = performance.now();
    expect(usedAsValue(`${'{ a: 1 '.repeat(100_000)}`, 'a')).toBe(false);
    expect(usedAsValue(text, 'a')).toBe(true);
    expect(performance.now() - start).toBeLessThan(5000);
  });

  it('reads use trees: nested braces, aliases, self, globs and pub use', async () => {
    const names = useNames(
      ['use a::{b::{c, d as e}, f::{self, g}, h::*};', 'pub use x::y as _;', 'pub(crate) use std::io;', 'use r#try::r#match;', '// use not::this;', 'let used = 1;'].join('\n'),
    );
    expect([...names.keys()].sort()).toEqual(['c', 'e', 'f', 'g', 'io', 'match']);
  });
});

describe('forma add page: --write order, shown diff, line endings and read caps (D60, A3)', () => {
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('a file it may not write leaves every file as it was (CLI-019)', async () => {
    const root = scaffold('minimal');
    const before = snapshot(root);
    // The page file, which is staged last: its folder cannot be made.
    chmodSync(path.join(root, 'admin', 'src'), 0o555);
    try {
      const text = await forma(root, ['add', 'page', 'settings', '--route', '/settings', '--write']);
      expect(text.exit).toBe(3);
      expect(text.err).toMatch(/^forma: CLI-019 [^\n]*forma cannot write admin\/src\/settings\/app\.tsx or its folder\n/);
    } finally {
      chmodSync(path.join(root, 'admin', 'src'), 0o755);
    }
    expect(snapshot(root)).toEqual(before);
    expect(existsSync(path.join(root, 'admin/src/settings'))).toBe(false);
  });

  it('shows bidi, C1, tag and bare CR characters from project lines as placeholders with one info line; --write keeps the true bytes', async () => {
    const root = scaffold('minimal');
    const odd = '// note \u202e\u2066 \u0085 \u{e0041} a\rb \x1b[31m';
    const main = read(root, 'src/main.rs').replace('struct AppState {\n', `${odd}\nstruct AppState {\n`);
    writeFileSync(path.join(root, 'src/main.rs'), main);
    const text = await forma(root, ['add', 'page', 'settings', '--route', '/settings']);
    expect(text.exit, text.err).toBe(0);
    expect(text.out).toContain(' // note <U+202E><U+2066> <U+0085> <U+E0041> a<U+000D>b <U+001B>[31m\n');
    expect(text.out).not.toMatch(/[\u202e\u2066\u0085\u{e0041}\x1b]|\r/u);
    const info = text.out.split('\n').filter((l) => l.startsWith('info: '));
    expect(info).toEqual(["info: the diff shows 6 characters of the project's lines by name, as <U+XXXX>; --write keeps the true bytes"]);
    const json = JSON.parse((await forma(root, ['add', 'page', 'settings', '--route', '/settings', '--json'])).out) as AddData;
    expect(json.diff).toContain(' // note <U+202E><U+2066> <U+0085> <U+E0041> a<U+000D>b <U+001B>[31m\n');
    expect(json.info).toEqual([info[0]!.slice('info: '.length)]);
    const wet = await add(root, { write: true });
    expect(wet.data.written).toBe(true);
    expect(read(root, 'src/main.rs')).toContain(`pub struct SettingsProps {}\n\n${odd}\nstruct AppState {`);
  });

  it('a clean diff has no info line', async () => {
    const { data } = await add(scaffold('native-router'));
    expect(data.info).toEqual([]);
  });

  it('keeps CRLF line endings in a CRLF main.rs and build.ts, and the diff applies', async () => {
    const root = scaffold('minimal');
    for (const rel of ['src/main.rs', 'admin/build.ts']) writeFileSync(path.join(root, rel), read(root, rel).replace(/\n/g, '\r\n'));
    const dry = await forma(root, ['add', 'page', 'settings', '--route', '/settings']);
    expect(dry.exit, dry.err).toBe(0);
    expect(dry.out).not.toContain('<U+');
    const apply = spawnSync('git', ['-c', 'core.autocrlf=false', 'apply', '--check', '-'], { cwd: root, input: dry.out, encoding: 'utf8' });
    expect(apply.status, apply.stderr).toBe(0);
    expect((await add(root, { write: true })).exit).toBe(0);
    for (const rel of ['src/main.rs', 'admin/build.ts']) {
      const after = read(root, rel);
      expect(after, rel).toContain('settings');
      expect(after.replace(/\r\n/g, ''), rel).not.toContain('\n');
    }
    expect(read(root, 'admin/src/settings/app.tsx')).not.toContain('\r');
  });

  it('refuses a file over 1 MiB, or one that is not UTF-8 text, with CLI-021, and writes nothing', async () => {
    for (const rel of ['src/main.rs', 'admin/build.ts']) {
      for (const [fault, bytes] of [
        ['larger than 1 MiB', (text: string) => `${text}\n//${'x'.repeat(1024 * 1024)}\n`],
        ['not UTF-8 text', (text: string) => Buffer.concat([Buffer.from(text), Buffer.from([0x2f, 0x2f, 0xe9, 0x0a])])],
        ['not UTF-8 text', (text: string) => Buffer.from(text, 'utf16le')],
      ] as const) {
        const root = scaffold('minimal');
        writeFileSync(path.join(root, rel), bytes(read(root, rel)));
        const err = (await refusal(() => add(root, { write: true }))) as CliRefusal;
        expect([err.code, err.message]).toEqual(['CLI-021', `${rel} is ${fault}, so forma adds nothing to it and wrote nothing`]);
        expect(err.next).toEqual([`Save ${rel} as UTF-8 text under 1 MiB, then re-run`]);
        expect(existsSync(path.join(root, 'admin/src/settings'))).toBe(false);
      }
    }
  });
});

describe('forma add page: the app it finds, and what that app already has', () => {
  it('the nearest app, its versions and its install are checked first', async () => {
    const root = scaffold('minimal');
    write(path.join(root, 'admin/node_modules/@getforma/core/package.json'), JSON.stringify({ name: '@getforma/core', version: '3.1.0' }));
    expect(await refusal(() => add(root))).toMatchObject({ code: 'CLI-001' });
    rmSync(path.join(root, 'admin/node_modules'), { recursive: true });
    const before = snapshot(root);
    expect(await refusal(() => add(root, { write: true }))).toMatchObject({ code: 'CLI-003', next: ['cd admin && npm ci'] });
    expect(snapshot(root)).toEqual(before);
    const ts = (await refusal(() => add(makeTsOnly(tempDir())))) as CliRefusal;
    expect(ts.message).toBe('forma add needs a Forma Stack app: no Cargo.toml beside admin/package.json above this folder');
    expect(ts.next[0]).toMatch(/^cd to a Forma Stack app root /);
  });

  it('compares routes as forma info does: another spelling of one, in another file too (BB-142, BB-164)', async () => {
    const root = scaffold('minimal');
    const main = read(root, 'src/main.rs');
    writeFileSync(path.join(root, 'src/main.rs'), main.replace('.route("/about", get(about))', '.route("/about", get(about))\n        .route("/%73ettings", get(about))'));
    expect((await refusal(() => add(root))).message).toBe('src/main.rs already routes /settings; set --route to an unused path');
    writeFileSync(path.join(root, 'src/main.rs'), `mod more;\n${main}`);
    writeFileSync(path.join(root, 'src/more.rs'), 'fn more(r: Router) -> Router { r.route("/settings", get(x)) }\n');
    expect((await refusal(() => add(root))).message).toBe('src/more.rs already routes /settings; set --route to an unused path');
    // One in a comment is none.
    writeFileSync(path.join(root, 'src/more.rs'), '// r.route("/settings", get(x))\n');
    expect((await add(root)).exit).toBe(0);
  });

  it('a route that stands only in a comment of build.ts is free, and one in a list that is not read is taken', async () => {
    const root = scaffold('minimal');
    const build = read(root, 'admin/build.ts');
    writeFileSync(path.join(root, 'admin/build.ts'), build.replace('  routes: {', "  // '/settings': later, as '/settings' and \"/settings\"\n  routes: {"));
    expect((await add(root)).exit).toBe(0);
    writeFileSync(path.join(root, 'admin/build.ts'), build.replace('await build({', "const later = () => ({ '/settings': { js: [], css: [] } });\nawait build({").replace('  routes: {', '  routes: {\n    ...later(),'));
    expect((await refusal(() => add(root))).message).toBe('admin/build.ts already declares /settings; set --route to an unused path');
  });

  it('a name that build.ts only holds in another sense is free', async () => {
    const root = scaffold('minimal');
    expect((await add(root, { name: 'dist' })).exit).toBe(0);
  });

  it('a build.ts that does not parse is CLI-004 at its place', async () => {
    const root = scaffold('minimal');
    writeFileSync(path.join(root, 'admin/build.ts'), `${read(root, 'admin/build.ts')}\nconst x = ;\n`);
    const err = (await refusal(() => add(root))) as CliRefusal;
    expect(err.code).toBe('CLI-004');
    expect(err.message).toMatch(/^admin\/build\.ts does not parse at \d+:\d+; forma found no place for its lines and wrote nothing$/);
    expect(err.next).toEqual(['Fix admin/build.ts, then run the command again']);
  });
});

describe('forma add page: the lines it edits', () => {
  it('an anchor in a comment is none, and a list whose last line has no comma still reads', async () => {
    const root = scaffold('minimal');
    writeFileSync(path.join(root, 'src/main.rs'), read(root, 'src/main.rs').replace('struct AppState {', '/*\nstruct AppState {\n*/\nstruct AppState {').replace('        about: about_page,\n', '        about: about_page\n'));
    writeFileSync(
      path.join(root, 'admin/build.ts'),
      read(root, 'admin/build.ts').replace("outfile: 'about.js' },", "outfile: 'about.js' } // the last one,").replace('  routes: {', '  // routes: {\n  routes: {'),
    );
    await add(root, { write: true });
    expect(read(root, 'admin/build.ts')).toContain("entryPoints: [\n    { entry: 'src/settings/app.tsx', outfile: 'settings.js' },\n    { entry: 'src/home");
    expect(read(root, 'src/main.rs')).toContain('Arc::new(AppState {\n        settings: settings_page,\n        manifest,');
    const config = parseBuildConfig(read(root, 'admin/build.ts'), path.join(root, 'admin/build.ts'));
    expect(config.unread).toEqual([]);
    expect(config.entryPoints.map((e) => e.page)).toEqual(['settings', 'home', 'about']);
  });

  it('what it adds before an item goes before its attributes and comments too, and a name in a comment is free', async () => {
    const root = scaffold('minimal');
    const main = read(root, 'src/main.rs')
      .replace('struct AppState {', '/// What the handlers share;\n#[derive(Clone)]\n// type settings\nstruct AppState {')
      .replace('async fn favicon()', '/// No icon.\n#[allow(\n    dead_code,\n)]\nasync fn favicon()');
    writeFileSync(path.join(root, 'src/main.rs'), main);
    await add(root, { write: true });
    const after = read(root, 'src/main.rs');
    expect(after).toContain('pub struct SettingsProps {}\n\n/// What the handlers share;\n#[derive(Clone)]\n// type settings\nstruct AppState {');
    expect(after).toMatch(/\n}\n\n\/\/\/ No icon\.\n#\[allow\(\n    dead_code,\n\)\]\nasync fn favicon\(\)/);
  });

  it('what it adds before an item goes above a comment of it that has blank lines', async () => {
    const two = '/* two\n\nlines */\n';
    for (const [above, put] of [
      [two, two],
      [`/// Notes.\n${two}#[rustfmt::skip]\n`, `/// Notes.\n${two}#[rustfmt::skip]\n`],
      // One that starts after the code of a line: below it.
      [`const NONE: &str = "a\n\nb"; ${two}`, ''],
    ] as const) {
      const root = scaffold('minimal');
      writeFileSync(path.join(root, 'src/main.rs'), read(root, 'src/main.rs').replace('struct AppState {', `${above}struct AppState {`).replace('async fn favicon()', `${above.replace('NONE', 'MORE')}async fn favicon()`));
      await add(root, { write: true });
      const after = read(root, 'src/main.rs');
      expect(after).toContain(`pub struct SettingsProps {}\n${put === '' ? '' : `\n${put}`}struct AppState {`);
      expect(after).toContain(`\n}\n\n${put}async fn favicon()`);
      expect(after).toMatch(/\n\nasync fn settings\(|\*\/\nasync fn settings\(/);
      expect(after.replace(/\/\*[^]*?\*\//g, '')).toContain('pub struct SettingsProps {}');
      expect(after.replace(/\/\*[^]*?\*\//g, '')).toContain('async fn settings(');
    }
  });

  it('a file with no line feed at its end keeps it so, and the diff says it', async () => {
    const root = scaffold('minimal');
    const build = read(root, 'admin/build.ts').replace(/\n$/, '');
    writeFileSync(path.join(root, 'admin/build.ts'), build);
    const dry = await forma(root, ['add', 'page', 'settings', '--route', '/settings']);
    const apply = spawnSync('git', ['apply', '--check', '-'], { cwd: root, input: dry.out, encoding: 'utf8' });
    expect(apply.status, apply.stderr).toBe(0);
    await add(root, { write: true });
    expect(read(root, 'admin/build.ts').endsWith('});')).toBe(true);
  });

  it("the code of main.rs, not its comments, says whether a page's mode is the manifest's, and one Option handle does not", async () => {
    for (const [from, to] of [
      ['struct AppState {', '// Not Option<PageHandle<T>>: every owner is bound.\nstruct AppState {'],
      ['tracing_subscriber::fmt::init();', 'tracing_subscriber::fmt::init();\n    let _note = "Option<PageHandle<T>>";'],
      ['    about: PageHandle<AboutProps>,', '    about: Option<PageHandle<AboutProps>>,'],
    ] as const) {
      const root = scaffold('native-router');
      const main = read(root, 'src/main.rs');
      expect(main).toContain(from);
      writeFileSync(path.join(root, 'src/main.rs'), main.replace(from, to));
      const { data } = await add(root);
      expect(data, to).toMatchObject({ shape: 'bound' });
      expect(data.diff).not.toContain('RouteMode');
    }
  });

  it('a route gets css: [] where the last one names none: the build takes no route without it', async () => {
    const root = scaffold('minimal');
    writeFileSync(path.join(root, 'admin/build.ts'), read(root, 'admin/build.ts').replace("'/about': { js: ['about'], css: ['app'] },", "'/about': aboutRoute,"));
    expect((await add(root)).data.diff).toContain("+    '/settings': { js: ['settings'], css: [] },");
  });

  it("a route gets the last one's css as build.ts writes it, and the snippet only a list of plain names", async () => {
    const root = scaffold('minimal');
    const build = read(root, 'admin/build.ts').replace("'/about': { js: ['about'], css: ['app'] },", "'/about': { js: ['about'], css: [STYLES] },");
    writeFileSync(path.join(root, 'admin/build.ts'), build);
    expect((await add(root)).data.diff).toContain("+    '/settings': { js: ['settings'], css: [STYLES] },");
    writeFileSync(path.join(root, 'src/main.rs'), read(root, 'src/main.rs').replace('async fn favicon(', 'pub async fn favicon('));
    expect(String(((await refusal(() => add(root))) as CliRefusal).detail?.snippet)).toContain("    '/settings': { js: ['settings'], css: ['app'] },");
  });

  it("a route gets its neighbour's css from an entry of many lines, and the answer says when it got none", async () => {
    const root = scaffold('minimal');
    const build = read(root, 'admin/build.ts');
    const about = "    '/about': { js: ['about'], css: ['app'] },\n";
    const none = "admin/build.ts's last route does not say its css in a form forma reads, so /settings has css: [], which is no stylesheet: put its css there";
    for (const [entry, css, info] of [
      ["    '/about': {\n      js: ['about'],\n      css: ['app'],\n    },\n", "css: ['app']", []],
      ["    '/about': {\n      'css': [\n        'app', // all\n        STYLES,\n      ],\n      js: ['about'],\n    }\n", "css: ['app', STYLES]", []],
      ["    '/about': {js:['about'],css:styles('app')},\n", "css: styles('app')", []],
      ["    '/about': { js: ['about'], css: [] },\n", 'css: []', []],
      ["    '/about': aboutRoute,\n", 'css: []', [none]],
      ["    '/about': {\n      ...shared,\n    },\n", 'css: []', [none]],
      ['    ...more,\n', 'css: []', [none]],
    ] as const) {
      expect(build).toContain(about);
      writeFileSync(path.join(root, 'admin/build.ts'), build.replace(about, entry));
      const { data } = await add(root);
      expect(data.diff, entry).toMatch(new RegExp(`^\\+    '/settings': \\{ js: \\['settings'\\], ${css.replace(/[[\]()]/g, '\\$&')} \\},$`, 'm'));
      expect(data.info, entry).toEqual(info);
    }
  });

  it('a page whose component would be Promise is refused: the build does not take it for one', async () => {
    expect(await refusal(() => add(scaffold('minimal'), { name: 'promise', route: '/promise' }))).toMatchObject({
      name: 'UsageError',
      message: "the page name promise gives a component named Promise, which is JavaScript's own name and no component to the build; pick another",
    });
    expect((await refusal(() => add(scaffold('minimal'), { island: 'Promise' }))).message).toBe("--island Promise is JavaScript's own name, and no component to the build; pick another");
  });

  it('its next line keeps a $ of a field name from the shell', async () => {
    expect((await add(scaffold('minimal'), { props: 'a$(id):String' }).catch((e: Error) => e.message))).toMatch(/is not a TypeScript field name/);
    const { data } = await add(scaffold('minimal'), { props: ' a$b : String ,\n n:u32' });
    expect(data.next).toEqual(["forma add page settings --route /settings --props 'a$b:String,n:u32' --write"]);
  });
});

describe('forma add page: which shape src/main.rs has (B-1)', () => {
  /** minimal's src/main.rs with one change; each `from` must be there. */
  const edit = (root: string, ...pairs: [string | RegExp, string][]) => {
    let main = read(root, 'src/main.rs');
    for (const [from, to] of pairs) {
      expect(main).toMatch(from);
      main = main.replace(typeof from === 'string' ? new RegExp(from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g') : from, to);
    }
    writeFileSync(path.join(root, 'src/main.rs'), main);
  };
  const ARC = 'use std::sync::Arc;';
  const WHY = 'src/main.rs decides for each route whether Rust or the browser renders it, in a form forma does not know';

  it('CLI-004, never bound, where src/main.rs lacks any one of the marks of a route mode, and writes nothing', async () => {
    for (const [mark, pairs] of [
      ['Option<PageHandle<', [['Option<PageHandle<', 'Slot<PageHandle<'], [ARC, `${ARC}\ntype Slot<T> = Option<T>;`]]],
      ['manifest.route(', [['let manifest =', 'let asset_manifest ='], ['(&manifest)', '(&asset_manifest)'], ['manifest.route(', 'asset_manifest.route('], ['        manifest,\n', '        manifest: asset_manifest,\n']]],
      ['RouteMode::', [['RouteMode,\n', '\n'], [ARC, `${ARC}\nuse forma_server::RouteMode as Mode;`], ['RouteMode::', 'Mode::']]],
      ['PageConfig {', [['PageConfig, ', ''], [ARC, `${ARC}\nuse forma_server::PageConfig as Shell;`], ['&PageConfig {', '&Shell {']]],
      ['render_browser_shell(', [['render_browser_shell, ', ''], [ARC, `${ARC}\nuse forma_server::render_browser_shell as shell;`], ['render_browser_shell(', 'shell(']]],
      ['state.manifest', [['    manifest: forma_server::AssetManifest,', '    files: forma_server::AssetManifest,'], ['        manifest,\n', '        files: manifest,\n'], ['&state.manifest', '&state.files']]],
    ] as [string, [string, string][]][]) {
      const root = scaffold('minimal');
      edit(root, ...pairs);
      const before = snapshot(root);
      const err = (await refusal(() => add(root, { write: true }))) as CliRefusal;
      const where = mark === 'manifest.route(' ? 'the fn that holds pages.finalize()' : 'its code';
      expect([err.code, err.message], mark).toEqual(['CLI-004', `${WHY} (${where} has no "${mark}"); the generator wrote nothing`]);
      expect(err.detail?.sites, mark).toContainEqual(expect.objectContaining({ file: 'src/main.rs', anchor: mark, found: 0 }));
      const snippet = String(err.detail?.snippet);
      for (const part of ['settings: Option<PageHandle<SettingsProps>>,', 'let settings_page = match manifest.route("/settings").map(|route| route.mode) {', 'Some(RouteMode::Browser) => None,', 'None => render_browser_shell(', 'manifest: &state.manifest,']) {
        expect(snippet, `${mark}: ${part}`).toContain(part);
      }
      expect(snapshot(root)).toEqual(before);
      expect(existsSync(path.join(root, 'admin/src/settings'))).toBe(false);
    }
  });

  it('manifest.route( counts only in the fn that holds pages.finalize(), where the bind goes: a helper\'s own manifest is CLI-004', async () => {
    const root = scaffold('minimal');
    edit(
      root,
      ['let manifest =', 'let asset_manifest ='],
      ['(&manifest)', '(&asset_manifest)'],
      ['manifest.route(', 'asset_manifest.route('],
      ['        manifest,\n', '        manifest: asset_manifest,\n'],
      ['    pages.finalize()', '    if !declared(&asset_manifest, "/") {\n        std::process::exit(1);\n    }\n    pages.finalize()'],
      ['async fn favicon(', 'fn declared(manifest: &forma_server::AssetManifest, route: &str) -> bool {\n    manifest.route(route).is_some()\n}\n\nasync fn favicon('],
    );
    const before = snapshot(root);
    const err = (await refusal(() => add(root, { write: true }))) as CliRefusal;
    expect([err.code, err.message]).toEqual(['CLI-004', `${WHY} (the fn that holds pages.finalize() has no "manifest.route("); the generator wrote nothing`]);
    expect(err.detail?.sites).toContainEqual(expect.objectContaining({ file: 'src/main.rs', anchor: 'manifest.route(', found: 0 }));
    expect(snapshot(root)).toEqual(before);
  });

  const LITERAL = 'let state = Arc::new(AppState {\n        manifest,\n        home: home_page,\n        about: about_page,\n    });\n';
  const HELPER = [
    'fn app_state(',
    '    manifest: forma_server::AssetManifest,',
    '    home: Option<PageHandle<HomeProps>>,',
    '    about: Option<PageHandle<AboutProps>>,',
    ') -> Arc<AppState> {',
    '    Arc::new(AppState {',
    '        manifest,',
    '        home,',
    '        about,',
    '    })',
    '}',
  ];
  const BELOW = 'src/main.rs: the anchor "Arc::new(AppState {" is not below pages.finalize() in the same block, where settings_page is in scope; the generator wrote nothing';

  it('the AppState literal must be below pages.finalize() in its block, where the bind declares the page (B-1 again)', async () => {
    for (const [name, pairs] of [
      // Repro 1: the literal in a helper fn; the app builds and starts as it is.
      ['a helper fn', [[LITERAL, 'let state = app_state(manifest, home_page, about_page);\n'], ['async fn favicon(', `${HELPER.join('\n')}\n\nasync fn favicon(`]]],
      // The same helper as an item inside main, below finalize: it cannot see main's locals.
      ['a fn inside main', [[LITERAL, `${HELPER.map((l) => `    ${l}`).join('\n')}\n    let state = app_state(manifest, home_page, about_page);\n`]]],
      // Repro 2: finalize moved below the literal, which the template's comment allows.
      ['above pages.finalize()', [[/    pages\.finalize\(\)\.unwrap_or_else\(\|errors\| \{\n[^]*?\n    \}\);\n/, ''], ['    let app = Router::new()', '    pages.finalize().unwrap_or_else(|errors| {\n        for error in errors {\n            eprintln!("{error}");\n        }\n        std::process::exit(1);\n    });\n\n    let app = Router::new()']]],
    ] as [string, [string | RegExp, string][]][]) {
      const root = scaffold('minimal');
      edit(root, ...pairs);
      expect(read(root, 'src/main.rs').match(/^\s*pages\.finalize\(\)/gm)?.length, name).toBe(1);
      const before = snapshot(root);
      const err = (await refusal(() => add(root, { write: true }))) as CliRefusal;
      expect([err.code, err.message], name).toEqual(['CLI-004', BELOW]);
      expect(err.detail?.sites, name).toContainEqual({ file: 'src/main.rs', anchor: 'Arc::new(AppState {', found: 1, where: 'inside the Arc::new(AppState { ... }) literal' });
      expect(String(err.detail?.snippet), name).toContain('        settings: settings_page,');
      expect(snapshot(root), name).toEqual(before);
      expect(existsSync(path.join(root, 'admin/src/settings')), name).toBe(false);
    }
    // native-router's bound shape: the same.
    const root = scaffold('native-router');
    const main = read(root, 'src/main.rs');
    const literal = /    let state = Arc::new\(AppState \{\n([^]*?)\n    \}\);\n/.exec(main)!;
    const fields = literal[1]!.split('\n').map((l) => l.trim().replace(/,$/, ''));
    expect(fields).toContain('home: home_page');
    const params = fields.map((f) => f.split(':')[0]!.trim());
    const types = /struct AppState \{\n([^]*?)\n\}/.exec(main)![1]!.split('\n').map((l) => l.trim().replace(/,$/, ''));
    const helper = `fn app_state(${types.join(', ')}) -> Arc<AppState> {\n    Arc::new(AppState {\n${params.map((p) => `        ${p},`).join('\n')}\n    })\n}\n\n`;
    const args = fields.map((f) => (f.includes(':') ? f.split(':')[1]!.trim() : f));
    writeFileSync(path.join(root, 'src/main.rs'), main.replace(literal[0], `    let state = app_state(${args.join(', ')});\n`).replace('async fn home(', `${helper}async fn home(`));
    const err = (await refusal(() => add(root, { write: true }))) as CliRefusal;
    expect([err.code, err.message]).toEqual(['CLI-004', BELOW]);
  });

  it('finds the fn that holds pages.finalize() where its attribute is on the same line', async () => {
    const root = scaffold('minimal');
    edit(root, ['#[tokio::main]\nasync fn main() {', '#[tokio::main] async fn main() {']);
    expect((await add(root)).exit).toBe(0);
    // No fn line that forma reads: CLI-004, never the whole file.
    const split = scaffold('minimal');
    edit(split, ['async fn main() {', 'async fn\nmain() {']);
    const none = (await refusal(() => add(split, { write: true }))) as CliRefusal;
    expect([none.code, none.message]).toEqual(['CLI-004', 'src/main.rs: forma finds no fn line above pages.finalize() whose block holds it; the generator wrote nothing']);
    expect(none.detail?.sites).toEqual([{ file: 'src/main.rs', anchor: 'fn that holds pages.finalize()', found: 0, where: 'before pages.finalize()' }]);
    // The helper's own manifest (as above) is still CLI-004.
    edit(
      root,
      ['let manifest =', 'let asset_manifest ='],
      ['(&manifest)', '(&asset_manifest)'],
      ['manifest.route(', 'asset_manifest.route('],
      ['        manifest,\n', '        manifest: asset_manifest,\n'],
      ['    pages.finalize()', '    if !declared(&asset_manifest, "/") {\n        std::process::exit(1);\n    }\n    pages.finalize()'],
      ['async fn favicon(', 'fn declared(manifest: &forma_server::AssetManifest, route: &str) -> bool {\n    manifest.route(route).is_some()\n}\n\nasync fn favicon('],
    );
    const err = (await refusal(() => add(root, { write: true }))) as CliRefusal;
    expect([err.code, err.message]).toEqual(['CLI-004', `${WHY} (the fn that holds pages.finalize() has no "manifest.route("); the generator wrote nothing`]);
  });

  it('a mark by its qualified path counts: CLI-004 for the import, as bugbash found it', async () => {
    for (const [name, pairs] of [
      ['PageConfig', [['PageConfig, ', ''], ['&PageConfig {', '&forma_server::PageConfig {']]],
      ['RouteMode', [['RouteMode,\n', '\n'], ['RouteMode::', 'forma_server::RouteMode::']]],
      ['render_browser_shell', [['render_browser_shell, ', ''], ['None => render_browser_shell(', 'None => forma_server::render_browser_shell(']]],
    ] as [string, [string, string][]][]) {
      const root = scaffold('minimal');
      edit(root, ...pairs);
      const err = (await refusal(() => add(root, { write: true }))) as CliRefusal;
      expect([err.code, err.message], name).toEqual(['CLI-004', `src/main.rs does not import forma_server::${name}, which the code of the page stands on; the generator wrote nothing`]);
      expect(String(err.detail?.snippet)).toContain('Some(RouteMode::Browser) => None,');
      expect(existsSync(path.join(root, 'admin/src/settings'))).toBe(false);
    }
  });

  it('a browser shell moved into a module of its own is CLI-004', async () => {
    const root = scaffold('minimal');
    const main = read(root, 'src/main.rs');
    const shell = /None => render_browser_shell\(\n {12}&PageConfig \{[^]*?\n {8}\),/;
    expect(main).toMatch(shell);
    writeFileSync(path.join(root, 'src/main.rs'), `mod shell;\n${main.replace(shell, 'None => shell::browser(route, &state, &ctx),').replace(shell, 'None => shell::browser(route, &state, &ctx),')}`);
    writeFileSync(path.join(root, 'src/shell.rs'), 'pub fn browser() {}\n');
    expect(read(root, 'src/main.rs')).not.toContain('PageConfig {');
    const err = (await refusal(() => add(root))) as CliRefusal;
    expect([err.code, err.message]).toEqual(['CLI-004', `${WHY} (its code has no "PageConfig {"); the generator wrote nothing`]);
  });

  it('bound where build.ts plainly turns ssr on, whatever src/main.rs holds', async () => {
    const root = scaffold('minimal');
    writeFileSync(path.join(root, 'admin/build.ts'), read(root, 'admin/build.ts').replace('  ssr: isSsr,', '  ssr: true,'));
    edit(root, ['&state.manifest', '&state.files'], ['    manifest: forma_server::AssetManifest,', '    files: forma_server::AssetManifest,'], ['        manifest,\n', '        files: manifest,\n']);
    const { data } = await add(root);
    expect(data).toMatchObject({ shape: 'bound' });
  });

  it('CLI-004 with the route-mode page where build.ts may build for the browser and src/main.rs has no mark of a route mode', async () => {
    for (const [why, to] of [
      ['its ssr is no plain true', (t: string) => t.replace('  ssr: true,', "  ssr: process.env.SSR !== '0',")],
      ['it is not read', (t: string) => t.replace('await build({', 'await build(wrapped({').replace(/\}\);\s*$/, '}));\n')],
    ] as const) {
      const root = scaffold('native-router');
      writeFileSync(path.join(root, 'admin/build.ts'), to(read(root, 'admin/build.ts')));
      const err = (await refusal(() => add(root))) as CliRefusal;
      expect(err.code, why).toBe('CLI-004');
      expect(err.message, why).toBe('admin/build.ts may leave a page to the browser (it does not plainly turn ssr on), and src/main.rs does not say per route whether Rust or the browser renders it in a form forma knows; the generator wrote nothing');
      expect(String(err.detail?.snippet)).toContain('Some(RouteMode::Browser) => None,');
    }
  });

  it('reads a use that is not the first thing on its line (B-4)', async () => {
    for (const [from, to] of [
      ['use rust_embed::Embed;\nuse std::sync::Arc;', 'use rust_embed::Embed; use std::sync::Arc;'],
      [ARC, '#[allow(unused_imports)] use std::sync::Arc;'],
      [ARC, '/* shared */ pub(crate) use std::sync::Arc;'],
    ]) {
      const root = scaffold('minimal');
      edit(root, [from, to]);
      expect((await add(root)).exit, to).toBe(0);
    }
    expect([...useNames('use a::B; use c::D;\n#[cfg(x)] use e::F;').keys()]).toEqual(['B', 'D', 'F']);
  });

  it("a refusal's snippet says when it has no css for the route, and takes the last route's where it can (B-5)", async () => {
    const root = scaffold('minimal');
    edit(root, ['async fn favicon(', 'pub async fn favicon(']);
    const build = read(root, 'admin/build.ts');
    const routes = (err: CliRefusal) => String(err.detail?.snippet).split('\n\n').find((p) => p.startsWith('// admin/build.ts, inside routes'))!;
    writeFileSync(path.join(root, 'admin/build.ts'), build.replace("'/': { js: ['home'], css: ['app'] }", "'/': { js: ['home'], css: ['base'] }"));
    expect(routes((await refusal(() => add(root))) as CliRefusal)).toBe("// admin/build.ts, inside routes: { ... }:\n    '/settings': { js: ['settings'], css: ['app'] },");
    // The last route's css is not plain names: the snippet takes the first plain list, and says so.
    const first = "// forma does not repeat the css of admin/build.ts's last route here, so /settings has css: ['base'], the first list of plain names in admin/build.ts: change it if this page needs another";
    for (const [to, note] of [
      ["'/about': { js: ['about'], css: [STYLES] }", first],
      ["'/about': aboutRoute", first],
    ]) {
      writeFileSync(path.join(root, 'admin/build.ts'), build.replace("'/': { js: ['home'], css: ['app'] }", "'/': { js: ['home'], css: ['base'] }").replace("'/about': { js: ['about'], css: ['app'] }", to));
      expect(routes((await refusal(() => add(root))) as CliRefusal), to).toBe(`// admin/build.ts, inside routes: { ... }:\n${note}\n    '/settings': { js: ['settings'], css: ['base'] },`);
    }
    writeFileSync(path.join(root, 'admin/build.ts'), build.replaceAll("css: ['app']", 'css: STYLES'));
    expect(routes((await refusal(() => add(root))) as CliRefusal)).toBe(
      "// admin/build.ts, inside routes: { ... }:\n// forma read no css in admin/build.ts that it can repeat, so /settings has css: [], which is no stylesheet: put its css there\n    '/settings': { js: ['settings'], css: [] },",
    );
  });
});

describe('forma add in the command table', () => {
  it('writes only with --write, executes nothing, and is no MCP tool yet (6.3)', async () => {
    const spec = COMMANDS.find((c) => c.name === 'add')!;
    expect(spec.caps).toEqual({ writes: true, execs: false });
    expect(spec.mcpTool).toBeUndefined();
    expect(spec.positionals).toEqual(['kind', 'name']);
  });
});

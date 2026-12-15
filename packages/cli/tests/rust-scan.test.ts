// rust-scan.ts (step 1.7): a read-only text scan of src/main.rs and the files
// it declares with `mod`. The sources below follow the 3.2.0 templates'
// src/main.rs shapes (minimal/src/main.rs:19-24,62-94,109-110); the slow suite
// scans the scaffolded files themselves.

import { symlinkSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { blankRust, pageStruct, routeRegistered, scanRust, scanRustSource, stringLiteral } from '../src/core/rust-scan.js';
import { tempDir, write } from './fixtures.js';
import { MINIMAL_MAIN_RS } from './rust-fixtures.js';


const FILE = '/app/src/main.rs';

describe('rust-scan: blanking', () => {
  it('blanks comments and literal bodies, keeping length and lines', () => {
    const src = 'let a = "x // y"; // c\n/* b /* nested */ */ let c = \'"\'; let r = r#"a"b"#; fn f<\'a>(x: &\'a str) {}\n';
    const blank = blankRust(src);
    expect(blank).toHaveLength(src.length);
    expect(blank.split('\n')).toHaveLength(src.split('\n').length);
    expect(blank).not.toContain('//');
    expect(blank).not.toContain('nested');
    expect(blank).toContain("fn f<'a>(x: &'a str)");
    expect(blank).toContain('let r = r#"   "#;');
  });

  it('reads string literals, raw strings and escapes', () => {
    expect(stringLiteral('"home"')).toBe('home');
    expect(stringLiteral(' r#"a"b"# ')).toBe('a"b');
    expect(stringLiteral('"a\\u{41}\\n"')).toBe('aA\n');
    expect(stringLiteral('HOME')).toBeNull();
    expect(stringLiteral('"a" + "b"')).toBeNull();
  });
});

describe('rust-scan: one source', () => {
  it("finds minimal's structs, binds and route registrations, not manifest.route lookups", () => {
    const r = scanRustSource(MINIMAL_MAIN_RS, FILE);
    expect(r.structs).toEqual([
      { name: 'HomeProps', file: FILE, line: 8, fields: [{ name: 'count', type: 'u32' }] },
      { name: 'AboutProps', file: FILE, line: 12, fields: [] },
    ]);
    expect(r.binds.map((b) => [b.page, b.type, b.line])).toEqual([
      ['home', 'HomeProps', 17],
      ['about', 'AboutProps', 24],
    ]);
    expect(r.routes.map((x) => x.path)).toEqual(['/', '/about', '/favicon.ico', '/sw.js', '/_assets/{*filename}']);
    expect(r).toMatchObject({ bindsComplete: true, routesComplete: true, unknown: [], mods: [] });
  });

  it('ignores binds and routes in comments and strings', () => {
    const src = '// pages.bind::<Fake>("home")\nlet s = ".bind::<Fake>(\\"home\\") .route(\\"/x\\", get(h))";\n/* .route("/y", get(h)) */\n';
    const r = scanRustSource(src, FILE);
    expect(r.binds).toEqual([]);
    expect(r.routes).toEqual([]);
  });

  it('reads field types with generics, visibility, attributes and props renames', () => {
    const src = [
      '#[derive(Debug, forma_ir::PageProps, Clone)]',
      '#[allow(dead_code)]',
      'pub(crate) struct Props {',
      '    /// The rows.',
      '    pub rows: Vec<HashMap<String, u32>>,',
      '    #[props(rename = "doneCount")]',
      '    done_count: Option<i64>,',
      '    pub(crate) r#type: String,',
      '}',
    ].join('\n');
    const [s] = scanRustSource(src, FILE).structs;
    expect(s.name).toBe('Props');
    expect(s.fields).toEqual([
      { name: 'rows', type: 'Vec<HashMap<String, u32>>' },
      { name: 'done_count', type: 'Option<i64>', rename: 'doneCount' },
      { name: 'type', type: 'String' },
    ]);
  });

  it('a tuple struct has unknown fields; a derive on an enum is unknown, not a struct', () => {
    const r = scanRustSource('#[derive(PageProps)]\nstruct T(u32);\n#[derive(PageProps)]\nenum E { A }\n', FILE);
    expect(r.structs).toEqual([{ name: 'T', file: FILE, line: 2, fields: 'unknown' }]);
    expect(r.unknown).toEqual([`a #[derive(PageProps)] at ${FILE}:3 is not on a struct the scan can read`]);
  });

  it('a non-literal page name or route path makes the scan incomplete; a socket bind is not a page bind', () => {
    const src = 'let p = pages.bind::<HomeProps>(HOME);\nlet l = socket.bind(addr);\nlet a = Router::new().route(PATH, get(h)).nest("/api", api);\n';
    const r = scanRustSource(src, FILE);
    expect(r.binds).toEqual([{ page: null, type: 'HomeProps', file: FILE, line: 1 }]);
    expect(r.bindsComplete).toBe(false);
    expect(r.routes).toEqual([{ path: null, file: FILE, line: 3 }]);
    expect(r.routesComplete).toBe(false);
    expect(r.unknown).toHaveLength(3);
  });

  it('a bind with a generic type keeps the page but not the type; a .bind("page") has no type', () => {
    const r = scanRustSource('pages.bind::<Wrapper<Home>>("home");\nlet h: PageHandle<P> = pages.bind("about");\n', FILE);
    expect(r.binds.map((b) => [b.page, b.type])).toEqual([
      ['home', null],
      ['about', null],
    ]);
  });

  it('does not crash on unbalanced or binary-looking text', () => {
    for (const src of ['#[derive(PageProps)] struct X {', 'pages.bind::<X>("a"', '.route("/", get(h)', "'\u0000￿\" r#\"", '#[derive(PageProps', 'mod ;']) {
      expect(() => scanRustSource(src, FILE)).not.toThrow();
    }
  });
});

describe('rust-scan: files and modules', () => {
  function app(main: string, files: Record<string, string> = {}): string {
    const root = tempDir();
    write(path.join(root, 'src', 'main.rs'), main);
    for (const [rel, text] of Object.entries(files)) write(path.join(root, rel), text);
    return root;
  }

  it('follows mod declarations into src/<name>.rs and src/<name>/mod.rs', () => {
    const root = app('mod data;\nmod props;\n#[cfg(test)]\nmod tests;\nfn main() { pages.bind::<HomeProps>("home"); }\n', {
      'src/data.rs': 'pub struct Row { id: u32 }\nmod inner;\n',
      'src/data/inner.rs': '.route("/inner", get(h))\n',
      'src/props/mod.rs': '#[derive(PageProps)]\npub struct HomeProps { pub count: u32 }\n',
    });
    const scan = scanRust(root);
    expect(scan.files.map((f) => path.relative(root, f).split(path.sep).join('/')).sort()).toEqual(['src/data.rs', 'src/data/inner.rs', 'src/main.rs', 'src/props/mod.rs']);
    expect(scan.bindsComplete).toBe(true);
    expect(pageStruct(scan, 'home')).toEqual({ name: 'HomeProps', file: path.join(root, 'src', 'props', 'mod.rs'), line: 2, fields: [{ name: 'count', type: 'u32' }] });
    expect(pageStruct(scan, 'about')).toBeNull();
    expect(routeRegistered(scan, '/inner')).toBe(true);
    expect(routeRegistered(scan, '/other')).toBe(false);
  });

  it('a missing module, a #[path] module or an include! makes unbound pages unknown, not none', () => {
    for (const main of ['mod missing;\n', '#[path = "x.rs"]\nmod other;\n', 'include!("gen.rs");\n']) {
      const scan = scanRust(app(`${main}fn main() { pages.bind::<A>("a"); }\n#[derive(PageProps)]\nstruct A {}\n`));
      expect(scan.unknown).toHaveLength(1);
      expect(pageStruct(scan, 'a')).toMatchObject({ name: 'A', fields: [] });
      expect(pageStruct(scan, 'b')).toBe('unknown');
      expect(routeRegistered(scan, '/b')).toBe('unknown');
    }
  });

  it('no src/main.rs: everything unknown', () => {
    const scan = scanRust(tempDir());
    expect(scan.read).toBe(false);
    expect(pageStruct(scan, 'home')).toBe('unknown');
    expect(routeRegistered(scan, '/')).toBe('unknown');
  });

  it('a bound struct the scan cannot find keeps its name with unknown fields; two types for one page are unknown', () => {
    const scan = scanRust(app('use props::HomeProps;\nfn main() { pages.bind::<props::HomeProps>("home"); pages.bind::<A>("x"); pages.bind::<B>("x"); }\n'));
    expect(pageStruct(scan, 'home')).toEqual({ name: 'HomeProps', file: null, line: null, fields: 'unknown' });
    expect(pageStruct(scan, 'x')).toBe('unknown');
  });

  it('never follows a module link out of the app root', () => {
    const outside = tempDir();
    write(path.join(outside, 'mod.rs'), '#[derive(PageProps)]\nstruct Evil {}\n');
    const root = app('mod evil;\n');
    symlinkSync(outside, path.join(root, 'src', 'evil'), 'junction');
    const scan = scanRust(root);
    expect(scan.structs).toEqual([]);
    expect(scan.bindsComplete).toBe(false);
    expect(scan.unknown[0]).toMatch(/^module evil declared in .*main\.rs was not found inside the app root$/);
  });
});

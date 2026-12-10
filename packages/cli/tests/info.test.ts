// `forma info`, the app's shape (step 1.7): pages with route, declared and
// built modes, entry and Rust struct; navigation groups with owners and
// outlets; CLI-007 for a page declared SSR that the last build left in browser
// mode. Fake apps shaped like the 3.2.0 templates; the scaffolded templates run
// in tests/slow/check-templates.test.ts.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { INFO_CAPS, infoCommand, type InfoData } from '../src/commands/info.js';
import { ANSWER_CAP, toJson, UNTRUSTED_BANNER } from '../src/core/render.js';
import { ownVersion } from '../src/core/versions.js';
import { makeStack, makeTsOnly, tempDir, write } from './fixtures.js';
import { MINIMAL_MAIN_RS } from './rust-fixtures.js';

const CLI = ownVersion();

const MINIMAL_BUILD = `import { build } from '@getforma/build';
const isSsr = process.argv.includes('--ssr');
await build({
  entryPoints: [
    { entry: 'src/home/app.tsx', outfile: 'home.js' },
    { entry: 'src/about/app.tsx', outfile: 'about.js' },
  ],
  routes: { '/': { js: ['home'], css: ['app'] }, '/about': { js: ['about'], css: ['app'] } },
  outputDir: 'dist',
  ssr: isSsr,
  ...(isSsr ? { ssrEntryPoints: { home: 'src/home/app.tsx', about: 'src/about/app.tsx' } } : {}),
});
`;

const NATIVE_ROUTER_BUILD = `import { build } from '@getforma/build';
await build({
  ssr: true,
  entryPoints: [
    { entry: 'src/shell/app.tsx', outfile: 'shell.js' },
    { entry: 'src/home/app.tsx', outfile: 'home.js' },
    { entry: 'src/about/app.tsx', outfile: 'about.js' },
  ],
  ssrEntryPoints: { shell: 'src/shell/app.tsx', home: 'src/home/app.tsx', about: 'src/about/app.tsx' },
  navigationGroups: [{ id: 'main', owners: ['shell', 'home', 'about'], client: 'src/navigation.ts' }],
  routes: { '/_layout': { js: ['shell'] }, '/': { js: ['home'] }, '/about': { js: ['about'] } },
  outputDir: 'dist',
});
`;

const NATIVE_ROUTER_MAIN_RS = `#[derive(PageProps)]
struct CountProps {
    count: u32,
}
#[derive(PageProps)]
struct AboutProps {}
async fn main() {
    let shell = pages.bind::<CountProps>("shell").unwrap_or_else(|errors| { std::process::exit(1) });
    let home_page = pages.bind::<CountProps>("home").unwrap_or_else(|errors| { std::process::exit(1) });
    let about_page = pages.bind::<AboutProps>("about").unwrap_or_else(|errors| { std::process::exit(1) });
    let app = Router::new().route("/", get(home)).route("/about", get(about));
}
`;

const DASHBOARD_BUILD = `import { build } from '@getforma/build';
await build({
  entryPoints: [{ entry: 'src/app.tsx', outfile: 'dashboard.js', ssr: false }],
  routes: { '/': { js: ['dashboard'], css: ['dashboard'] } },
  outputDir: 'dist',
});
`;

const DASHBOARD_MAIN_RS = 'mod data;\nasync fn main() {\n    let app = Router::new().route("/", get(page_dashboard)).route("/overview", get(page_dashboard));\n}\n';

type Route = { mode: 'ssr' | 'browser'; ir?: boolean; navigation?: { group: string; owner: string; outlet: string | null } };

function manifest(routes: Record<string, Route>): string {
  const out: Record<string, unknown> = {};
  for (const [route, r] of Object.entries(routes)) {
    out[route] = { mode: r.mode, ...(r.navigation ? { navigation: r.navigation } : {}), js: [], css: [], ...(r.ir ? { ir: 'AAAA' } : {}) };
  }
  return JSON.stringify({ version: 1, app: 'x', routes: out });
}

function stackApp(buildTs: string | null, mainRs: string | null, dist: string | null, scripts: Record<string, string> = {}): string {
  const root = makeStack(tempDir());
  write(path.join(root, 'admin', 'package.json'), JSON.stringify({ private: true, scripts, dependencies: { '@getforma/core': '=3.2.0' } }));
  if (buildTs !== null) write(path.join(root, 'admin', 'build.ts'), buildTs);
  if (mainRs !== null) write(path.join(root, 'src', 'main.rs'), mainRs);
  if (dist !== null) write(path.join(root, 'admin', 'dist', 'manifest.json'), dist);
  return root;
}

function info(cwd: string, cursor?: number): { exit: number; data: InfoData; text: string } {
  const r = infoCommand.run(cursor === undefined ? {} : { cursor }, { cwd, cliVersion: CLI }) as { exit: number; data: InfoData };
  return { ...r, text: infoCommand.text(r.data) };
}

const MINIMAL_SCRIPTS = { build: 'tsx build.ts --strict', 'build:ssr': 'tsx build.ts --ssr --strict' };

describe('info: pages and modes', () => {
  it('minimal after build:ssr: both pages ssr in build.ts and in dist, with their structs and routes', () => {
    const root = stackApp(MINIMAL_BUILD, MINIMAL_MAIN_RS, manifest({ '/': { mode: 'ssr', ir: true }, '/about': { mode: 'ssr', ir: true } }), MINIMAL_SCRIPTS);
    const r = info(root);
    expect(r.exit).toBe(0);
    expect(r.data.pages).toEqual([
      {
        name: 'home',
        route: '/',
        mode_declared: 'ssr',
        mode_built: 'ssr',
        entry: 'admin/src/home/app.tsx',
        rust_struct: { name: 'HomeProps', file: 'src/main.rs', line: 8, fields: [{ name: 'count', type: 'u32' }] },
        rust_route: true,
        flag: null,
      },
      {
        name: 'about',
        route: '/about',
        mode_declared: 'ssr',
        mode_built: 'ssr',
        entry: 'admin/src/about/app.tsx',
        rust_struct: { name: 'AboutProps', file: 'src/main.rs', line: 12, fields: [] },
        rust_route: true,
        flag: null,
      },
    ]);
    expect(r.data).toMatchObject({ navigation_groups: [], info: [], next: [], match: true });
    expect(r.data.untrusted_fields).toContain('pages[].name');
    const lines = r.text.split('\n');
    expect(lines[0]).toBe(UNTRUSTED_BANNER);
    expect(lines).toContain('  home: route /, declared ssr, built ssr, entry admin/src/home/app.tsx, rust HomeProps {count: u32} (src/main.rs:8)');
    expect(r.text).not.toContain('next:');
  });

  it('minimal after npm run build (browser routes, no ir): both pages flagged CLI-007 with the SSR build line, exit 0', () => {
    const root = stackApp(MINIMAL_BUILD, MINIMAL_MAIN_RS, manifest({ '/': { mode: 'browser' }, '/about': { mode: 'browser' } }), MINIMAL_SCRIPTS);
    const r = info(root);
    expect(r.exit).toBe(0);
    expect(r.data.pages?.map((p) => [p.name, p.mode_declared, p.mode_built, p.flag])).toEqual([
      ['home', 'ssr', 'browser', 'CLI-007'],
      ['about', 'ssr', 'browser', 'CLI-007'],
    ]);
    expect(r.data.next).toEqual(['npm --prefix admin run build:ssr (the SSR build)']);
    expect(r.text).toContain('flag: CLI-007 (Stale or browser-mode dist for an SSR page): page home is declared ssr but the last build left it in browser mode');
    expect(r.text.split('\n').at(-1)).toBe('next: npm --prefix admin run build:ssr (the SSR build)');
  });

  it('a route with mode ssr but no ir counts as browser; without a build:ssr script the generic next line', () => {
    const root = stackApp(MINIMAL_BUILD, MINIMAL_MAIN_RS, manifest({ '/': { mode: 'ssr' }, '/about': { mode: 'ssr', ir: true } }));
    const r = info(root);
    expect(r.data.pages?.map((p) => [p.mode_built, p.flag])).toEqual([
      ['browser', 'CLI-007'],
      ['ssr', null],
    ]);
    expect(r.data.next).toEqual(['Run the SSR build']);
  });

  it('no dist: built modes missing, nothing flagged', () => {
    const r = info(stackApp(MINIMAL_BUILD, MINIMAL_MAIN_RS, null));
    expect(r.data.pages?.map((p) => [p.mode_declared, p.mode_built, p.flag])).toEqual([
      ['ssr', 'missing', null],
      ['ssr', 'missing', null],
    ]);
    expect(r.data.next).toEqual([]);
  });

  it('dashboard: its browser / is declared browser, so it is never flagged; no struct, data module read', () => {
    const root = stackApp(DASHBOARD_BUILD, DASHBOARD_MAIN_RS, manifest({ '/': { mode: 'browser' } }));
    write(path.join(root, 'src', 'data.rs'), 'pub struct Metric { pub name: String }\n');
    const r = info(root);
    expect(r.data.pages).toEqual([
      { name: 'dashboard', route: '/', mode_declared: 'browser', mode_built: 'browser', entry: 'admin/src/app.tsx', rust_struct: null, rust_route: true, flag: null },
    ]);
    expect(r.data.next).toEqual([]);
    expect(r.data.info).toEqual([]);
    expect(r.text).toContain('dashboard: route /, declared browser, built browser, entry admin/src/app.tsx, rust none');
  });

  it('a TypeScript-only app: pages without Rust facts', () => {
    const root = makeTsOnly(tempDir());
    write(path.join(root, 'build.ts'), DASHBOARD_BUILD);
    const r = info(root);
    expect(r.data.pages).toEqual([
      { name: 'dashboard', route: '/', mode_declared: 'browser', mode_built: 'missing', entry: 'src/app.tsx', rust_struct: null, rust_route: null, flag: null },
    ]);
  });

  it('no build.ts: the step 1.1 answer, unchanged', () => {
    const r = info(stackApp(null, MINIMAL_MAIN_RS, null));
    expect(r.data).not.toHaveProperty('pages');
    expect(r.data).not.toHaveProperty('navigation_groups');
    expect(r.text.split('\n')[0]).not.toBe(UNTRUSTED_BANNER);
  });
});

describe('info: navigation groups', () => {
  it('native-router after its build: owners from build.ts, the shell outlet from the manifest, a layout owner noted', () => {
    const nav = (owner: string, outlet: string | null) => ({ group: 'main', owner, outlet });
    const root = stackApp(
      NATIVE_ROUTER_BUILD,
      NATIVE_ROUTER_MAIN_RS,
      manifest({
        '/_layout': { mode: 'ssr', ir: true, navigation: nav('shell', 'main') },
        '/': { mode: 'ssr', ir: true, navigation: nav('home', null) },
        '/about': { mode: 'ssr', ir: true, navigation: nav('about', null) },
      }),
    );
    const r = info(root);
    expect(r.data.navigation_groups).toEqual([{ id: 'main', owners: ['shell', 'home', 'about'], outlets: [{ owner: 'shell', outlet: 'main', route: '/_layout' }] }]);
    expect(r.data.pages?.map((p) => [p.name, p.route, p.rust_struct === null || p.rust_struct === 'unknown' ? p.rust_struct : p.rust_struct.name, p.rust_route])).toEqual([
      ['shell', '/_layout', 'CountProps', false],
      ['home', '/', 'CountProps', true],
      ['about', '/about', 'AboutProps', true],
    ]);
    expect(r.text).toContain('navigation group main: owners shell, home, about; outlets shell:main');
    expect(r.text).toContain('shell: route /_layout, declared ssr, built ssr, entry admin/src/shell/app.tsx, rust CountProps {count: u32} (src/main.rs:2), a layout owner (not an HTTP route)');
  });

  it('without a built manifest the outlets are unknown', () => {
    const r = info(stackApp(NATIVE_ROUTER_BUILD, NATIVE_ROUTER_MAIN_RS, null));
    expect(r.data.navigation_groups).toEqual([{ id: 'main', owners: ['shell', 'home', 'about'], outlets: 'unknown' }]);
    expect(r.text).toContain('outlets unknown (no built manifest lists the group)');
  });
});

describe('info: what cannot be read', () => {
  it('a hand-edited main.rs gives unknown, not a crash', () => {
    const edited = MINIMAL_MAIN_RS.replace('pages.bind::<HomeProps>("home")', 'pages.bind::<HomeProps>(HOME_PAGE)').replace('use forma_ir::PageProps;', 'use forma_ir::PageProps;\nmod generated;');
    const r = info(stackApp(MINIMAL_BUILD, edited, null));
    expect(r.exit).toBe(0);
    expect(r.data.pages?.map((p) => p.rust_struct === 'unknown' || p.rust_struct === null ? p.rust_struct : p.rust_struct.name)).toEqual(['unknown', 'AboutProps']);
    // Its literal route registrations are still read.
    expect(r.data.pages?.map((p) => p.rust_route)).toEqual([true, true]);
    expect(r.data.info).toEqual([
      'rust: a page bind at src/main.rs:18 does not name its page with a string literal',
      'rust: module generated declared in src/main.rs was not found inside the app root',
    ]);
    expect(r.text).toContain('home: route /, declared ssr, built missing, entry admin/src/home/app.tsx, rust unknown');
  });

  it('no src/main.rs, an unparseable manifest and an unread build.ts key: unknown, missing and info lines', () => {
    const buildTs = MINIMAL_BUILD.replace("routes: { '/'", "navigationGroups: makeGroups(),\n  routes: { '/'");
    const r = info(stackApp(buildTs, null, '{not json'));
    expect(r.data.pages?.map((p) => [p.mode_built, p.rust_struct, p.rust_route])).toEqual([
      ['missing', 'unknown', 'unknown'],
      ['missing', 'unknown', 'unknown'],
    ]);
    expect(r.data.info).toEqual([
      'build.ts: navigationGroups is not a literal info can read without running build.ts; it was skipped',
      'admin/dist/manifest.json is not valid JSON; built modes were not read',
      'rust: src/main.rs could not be read',
    ]);
    expect(toJson(r.data)).not.toContain(`${r.data.root}/`);
  });

  it('strips and quotes hostile names from build.ts and main.rs', () => {
    const buildTs = `import { build } from '@getforma/build';
await build({
  ssr: true,
  entryPoints: [{ entry: 'src/x/app.tsx', outfile: 'pa\\u001b[31mge $(rm -rf ~).js' }],
  routes: { '/x\\u202e': { js: ['pa\\u001b[31mge $(rm -rf ~)'] } },
});
`;
    const r = info(stackApp(buildTs, 'fn main() { pages.bind::<P>("pa\\u{1b}[31mge $(rm -rf ~)"); }\n#[derive(PageProps)]\nstruct P { evil_​field: u32 }\n', null));
    const page = r.data.pages?.[0];
    expect(page?.name).toBe('page $(rm -rf ~)');
    expect(page?.route).toBe('/x');
    expect(toJson(r.data)).not.toMatch(/[\u001b‮​$]/);
    expect(r.text).toContain('"page \\u0024(rm -rf ~)": route /x');
    expect(r.text).not.toMatch(/[\u001b‮​]/);
  });

  it('a manifest that links out of the app root is not read', async () => {
    const { symlinkSync } = await import('node:fs');
    const outside = tempDir();
    write(path.join(outside, 'manifest.json'), manifest({ '/': { mode: 'browser' }, '/about': { mode: 'browser' } }));
    const root = stackApp(MINIMAL_BUILD, MINIMAL_MAIN_RS, null);
    symlinkSync(outside, path.join(root, 'admin', 'dist'), 'junction');
    const r = info(root);
    expect(r.data.pages?.map((p) => p.mode_built)).toEqual(['missing', 'missing']);
    expect(r.data.info).toEqual(['admin/dist/manifest.json is outside the app root; built modes were not read']);
  });
});

describe('info: layout owners before a build', () => {
  it('native-router, unbuilt: the shell is a layout (not a route), never "route not in main.rs"', () => {
    const r = info(stackApp(NATIVE_ROUTER_BUILD, NATIVE_ROUTER_MAIN_RS, null));
    expect(r.data.pages?.map((p) => [p.name, p.rust_route, p.layout_owner ?? false])).toEqual([
      ['shell', false, true],
      ['home', true, false],
      ['about', true, false],
    ]);
    expect(r.text).toContain('shell: route /_layout, declared ssr, built missing, entry admin/src/shell/app.tsx, rust CountProps {count: u32} (src/main.rs:2), layout (not a route)');
    expect(r.text).not.toContain('route not in main.rs');
    expect(r.exit).toBe(0);
  });

  it('a page outside every navigation group that main.rs does not route is still "route not in main.rs"', () => {
    const r = info(stackApp(MINIMAL_BUILD, MINIMAL_MAIN_RS.replace('.route("/about", get(about))', ''), null));
    expect(r.data.pages?.map((p) => [p.name, p.rust_route, p.layout_owner ?? false])).toEqual([
      ['home', true, false],
      ['about', false, false],
    ]);
    expect(r.text).toContain('about: route /about, declared ssr, built missing, entry admin/src/about/app.tsx, rust AboutProps {} (src/main.rs:12), route not in main.rs');
  });

  it('after a build the manifest decides: an owner the manifest gives no outlet is not a layout', () => {
    const nav = (owner: string, outlet: string | null) => ({ group: 'main', owner, outlet });
    const mainRs = NATIVE_ROUTER_MAIN_RS.replace('.route("/about", get(about))', '');
    const root = stackApp(
      NATIVE_ROUTER_BUILD,
      mainRs,
      manifest({
        '/_layout': { mode: 'ssr', ir: true, navigation: nav('shell', 'main') },
        '/': { mode: 'ssr', ir: true, navigation: nav('home', null) },
        '/about': { mode: 'ssr', ir: true, navigation: nav('about', null) },
      }),
    );
    const r = info(root);
    expect(r.data.pages?.map((p) => [p.name, p.layout_owner ?? false])).toEqual([
      ['shell', true],
      ['home', false],
      ['about', false],
    ]);
    expect(r.text).toContain('a layout owner (not an HTTP route)');
    expect(r.text).toContain('about: route /about, declared ssr, built ssr, entry admin/src/about/app.tsx, rust AboutProps {} (src/main.rs:6), route not in main.rs');
  });
});

function manyPagesBuild(n: number, groups = ''): string {
  const entries = Array.from({ length: n }, (_, i) => `    { entry: 'src/p${i}/app.tsx', outfile: 'page${i}.js' },`).join('\n');
  const routes = Array.from({ length: n }, (_, i) => `    '/p${i}': { js: ['page${i}'] },`).join('\n');
  return `import { build } from '@getforma/build';\nawait build({\n  ssr: true,\n  entryPoints: [\n${entries}\n  ],\n${groups}  routes: {\n${routes}\n  },\n  outputDir: 'dist',\n});\n`;
}

function within(r: { data: InfoData; text: string }): void {
  expect(toJson(r.data).length).toBeLessThanOrEqual(ANSWER_CAP);
  expect(r.text.length).toBeLessThanOrEqual(ANSWER_CAP);
}

describe('info: the answer cap', () => {
  it('a small app is not truncated', () => {
    const r = info(stackApp(MINIMAL_BUILD, MINIMAL_MAIN_RS, null));
    expect(r.data).toMatchObject({ truncated: false, pages_total: 2 });
    expect(r.data).not.toHaveProperty('cursor');
  });

  it('250 pages: within ANSWER_CAP, truncated with a count, a cursor and a next line; the cursor walks every page once', () => {
    const root = stackApp(manyPagesBuild(250), 'fn main() {}\n', null);
    const seen: string[] = [];
    let cursor: number | undefined = undefined;
    for (let round = 0; round < 250; round++) {
      const r = info(root, cursor);
      expect(r.exit).toBe(0);
      within(r);
      expect(r.data.pages_total).toBe(250);
      const shown = r.data.pages ?? [];
      expect(shown.length).toBeGreaterThan(0);
      expect(shown.length).toBeLessThanOrEqual(INFO_CAPS.pages);
      seen.push(...shown.map((p) => p.name));
      if (r.data.cursor === undefined) {
        expect(r.data.next.some((n) => n.startsWith('forma info --cursor'))).toBe(false);
        break;
      }
      expect(r.data.truncated).toBe(true);
      expect(r.data.cursor).toBe((cursor ?? 0) + shown.length);
      expect(r.data.next).toContain(`forma info --cursor ${r.data.cursor}`);
      expect(r.data.info).toContainEqual(`showing pages ${(cursor ?? 0) + 1}-${r.data.cursor} of 250; the rest with forma info --cursor ${r.data.cursor}`);
      expect(r.text).toContain(`pages: 250 (showing ${shown.length})`);
      cursor = r.data.cursor;
    }
    expect(seen).toEqual(Array.from({ length: 250 }, (_, i) => `page${i}`));
  });

  it('the 200-page cut is never silent, even when the pages fit', () => {
    const root = makeTsOnly(tempDir());
    write(path.join(root, 'build.ts'), manyPagesBuild(INFO_CAPS.pages + 5).replace('ssr: true', 'ssr: false'));
    const r = info(root);
    within(r);
    expect(r.data.truncated).toBe(true);
    expect(r.data.pages_total).toBe(INFO_CAPS.pages + 5);
    expect(r.data.cursor).toBe(r.data.pages?.length);
    expect(r.data.info?.some((l) => l.startsWith('showing pages 1-'))).toBe(true);
  });

  it('navigation groups and outlets are capped, each cut in an info line', () => {
    const groups = `  navigationGroups: [\n${Array.from({ length: INFO_CAPS.groups + 3 }, (_, i) => `    { id: 'g${i}', owners: ['page0'] },`).join('\n')}\n  ],\n`;
    const routes: Record<string, Route> = {};
    for (let i = 0; i < INFO_CAPS.outlets + 6; i++) routes[`/o${i}`] = { mode: 'ssr', ir: true, navigation: { group: 'g0', owner: 'page0', outlet: `o${i}` } };
    const r = info(stackApp(manyPagesBuild(1, groups), 'fn main() {}\n', manifest(routes)));
    within(r);
    expect(r.data.truncated).toBe(true);
    expect(r.data.navigation_groups?.length).toBeLessThanOrEqual(INFO_CAPS.groups);
    const g0 = r.data.navigation_groups?.[0];
    expect(g0?.outlets === 'unknown' ? -1 : g0?.outlets.length).toBe(INFO_CAPS.outlets);
    expect(r.data.info).toContain(`3 of ${INFO_CAPS.groups + 3} navigation groups were left out (at most ${INFO_CAPS.groups})`);
    expect(r.data.info).toContain(`navigation group g0: 6 of ${INFO_CAPS.outlets + 6} outlets were left out (at most ${INFO_CAPS.outlets})`);
  });

  it('one page whose struct alone passes the cap: its fields are cut to fit, and said so', () => {
    const long = `Vec<${'Option<'.repeat(40)}u8${'>'.repeat(40)}>`;
    const fields = Array.from({ length: 70 }, (_, i) => `    field_${i}: ${long},`).join('\n');
    const mainRs = `#[derive(PageProps)]\nstruct BigProps {\n${fields}\n}\nfn main() { pages.bind::<BigProps>("page0"); }\n`;
    const r = info(stackApp(manyPagesBuild(1), mainRs, null));
    within(r);
    expect(r.exit).toBe(0);
    expect(r.data.truncated).toBe(true);
    const struct = r.data.pages?.[0]?.rust_struct;
    const kept = struct && struct !== 'unknown' && struct.fields !== 'unknown' ? struct.fields.length : -1;
    expect(kept).toBeGreaterThan(0);
    expect(kept).toBeLessThan(INFO_CAPS.fields);
    expect(r.data.info).toContain(`page page0: 6 of 70 Rust fields of BigProps were left out (at most ${INFO_CAPS.fields})`);
    expect(r.data.info).toContain(`page page0: ${INFO_CAPS.fields - kept} of ${INFO_CAPS.fields} Rust fields were left out to keep the answer within ${ANSWER_CAP} characters`);
  });
});

describe('info: D45, a flag never fails info', () => {
  it('a cut answer with CLI-007 pages exits 0 and keeps the SSR build line before the cursor line', () => {
    const routes: Record<string, Route> = {};
    for (let i = 0; i < 250; i++) routes[`/p${i}`] = { mode: 'browser' };
    const root = stackApp(manyPagesBuild(250), 'fn main() {}\n', manifest(routes), MINIMAL_SCRIPTS);
    const first = info(root);
    expect(first.exit).toBe(0);
    within(first);
    expect(first.data.pages?.every((p) => p.flag === 'CLI-007')).toBe(true);
    expect(first.data.next).toEqual(['npm --prefix admin run build:ssr (the SSR build)', `forma info --cursor ${first.data.cursor}`]);
    let cursor = first.data.cursor;
    let last = first;
    while (cursor !== undefined) {
      last = info(root, cursor);
      expect(last.exit).toBe(0);
      cursor = last.data.cursor;
    }
    expect(last.data.next).toEqual(['npm --prefix admin run build:ssr (the SSR build)']);
  });
});

// Slow suite (npm run test:slow; the cli CI job runs it): `forma check` on
// copies of the published 3.2.0 templates, scaffolded in a temp directory with
// @getforma/create-app@3.2.0 and installed with `npm ci --ignore-scripts`,
// never inside the repository. Needs the npm registry.
//
// Seeds are written into the scaffolded apps and restored after each test.
// FORMA_CLI_SLOW_WORK=<dir> keeps and reuses the scaffolded apps between runs.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { infoCommand, type InfoData, type InfoPage } from '../../src/commands/info.js';
import { findProject } from '../../src/core/project.js';
import { resetTypesSessions, typesLayer } from '../../src/core/types.js';
import { toJson, UNTRUSTED_BANNER, type CheckData } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';

const TEMPLATES = ['minimal', 'native-router', 'dashboard'] as const;
type Template = (typeof TEMPLATES)[number];

const keep = process.env.FORMA_CLI_SLOW_WORK;
const work = keep ? path.resolve(keep) : mkdtempSync(path.join(tmpdir(), 'forma-cli-slow-'));
const apps = {} as Record<Template, string>;
const restore = new Map<string, string | null>();

function npm(args: string[], cwd: string): void {
  const env = {
    ...process.env,
    // create-app makes the app's first git commit; CI runners have no identity.
    GIT_AUTHOR_NAME: 'forma-cli-test',
    GIT_AUTHOR_EMAIL: 'forma-cli-test@example.invalid',
    GIT_COMMITTER_NAME: 'forma-cli-test',
    GIT_COMMITTER_EMAIL: 'forma-cli-test@example.invalid',
  };
  const cli = process.env.npm_execpath;
  const r =
    cli && /\.[cm]?js$/.test(cli)
      ? spawnSync(process.execPath, [cli, ...args], { cwd, env, encoding: 'utf8', timeout: 300_000 })
      : spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, { cwd, env, encoding: 'utf8', timeout: 300_000, shell: process.platform === 'win32' });
  if (r.status !== 0) throw new Error(`npm ${args.join(' ')} failed in ${cwd}: ${r.error ?? ''}\n${r.stdout}\n${r.stderr}`);
}

function scaffold(template: Template): string {
  const root = path.join(work, `app-${template}`);
  const admin = path.join(root, 'admin');
  if (!existsSync(path.join(admin, 'node_modules', '@getforma', 'core', 'package.json'))) {
    rmSync(root, { recursive: true, force: true });
    npm(['exec', '--yes', '--', '@getforma/create-app@3.2.0', `app-${template}`, '--template', template], work);
    npm(['ci', '--ignore-scripts', '--no-audit', '--no-fund'], admin);
  }
  return realpathSync.native(root);
}

/** Writes a seed file, remembering what to put back. */
function seed(app: string, rel: string, text: string): void {
  const file = path.join(app, 'admin', rel);
  if (!restore.has(file)) restore.set(file, existsSync(file) ? readFileSync(file, 'utf8') : null);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

async function check(app: string): Promise<{ exit: number; data: CheckData }> {
  return checkCommand.run({}, { cwd: app, cliVersion: ownVersion() });
}

const where = (data: CheckData) => data.diagnostics.map((d) => `${d.code} ${d.file}:${d.line}`);
/** FORMA-680: the two starters with a router have 3.2.0, as create-app 3.2.0 makes them. */
const ROUTER_NOTE = { 'native-router': 'CHECK-105 admin/package.json:11', dashboard: 'CHECK-105 admin/package.json:12' };
const ROUTER_LINE = expect.stringMatching(/^@getforma\/router 3\.2\.0 has faults that visitors see\. .* npm --prefix admin i @getforma\/router@3\.2\.1$/);

beforeAll(() => {
  mkdirSync(work, { recursive: true });
  for (const t of TEMPLATES) apps[t] = scaffold(t);
}, 900_000);

afterEach(() => {
  for (const [file, text] of restore) {
    if (text === null) rmSync(file, { force: true });
    else writeFileSync(file, text);
  }
  restore.clear();
});

// Windows holds a program that has just ended for a moment longer.
afterAll(() => {
  if (!keep) rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

describe('check-templates: clean 3.2.0 templates', () => {
  it('minimal reports 0 and exits 0, done:false, next naming verify full', async () => {
    const r = await check(apps.minimal);
    expect(r.exit).toBe(0);
    expect(r.data).toMatchObject({ done: false, ok: true, total: 0, layers: { compiler: 'ran', lint: 'ran', types: 'ran' } });
    expect(r.data.next[0]).toMatch(/^forma verify full/);
    expect(r.data.versions).toMatchObject({ core: '3.2.0', build: '3.2.0', compiler: '3.2.0', forma_server: '3.2.0' });
  });

  it('native-router reports only the note on its router, with its three navigation owners checked', async () => {
    const r = await check(apps['native-router']);
    expect(r.exit).toBe(0);
    expect(where(r.data)).toEqual([ROUTER_NOTE['native-router']]);
    expect(r.data).toMatchObject({ ok: true, total: 1, layers: { compiler: 'ran', lint: 'ran', types: 'ran' } });
  });

  it('dashboard reports the compiler layer n/a in one info line, and only the note on its router, and exits 0', async () => {
    const r = await check(apps.dashboard);
    expect(r.exit).toBe(0);
    expect(r.data.layers).toEqual({ compiler: 'n/a', lint: 'ran', types: 'ran' });
    expect(r.data.info).toEqual(['compiler layer n/a: @getforma/compiler is not installed, so no page is server-rendered']);
    expect(where(r.data)).toEqual([ROUTER_NOTE.dashboard]);
    expect(checkCommand.text(r.data).split('\n')[0]).toBe(UNTRUSTED_BANNER);
  });
});

describe('check-templates: seeded faults in minimal', () => {
  it('BUILD-610: a Map page prop, in page.tsx', async () => {
    seed(apps.minimal, 'src/about/app.tsx', "import { mount } from '@getforma/core';\nimport { Page } from './page';\nmount(() => Page(), '#app');\n");
    seed(
      apps.minimal,
      'src/about/page.tsx',
      "import { h } from '@getforma/core';\ntype Props = {\n  value: Map<string, string>;\n};\nexport function Page(props: Props) { return <p>Declared page</p>; }\n",
    );
    const r = await check(apps.minimal);
    expect(r.exit).toBe(2);
    // The types layer adds the Page() call that omits its declared props.
    expect(where(r.data)).toEqual(['BUILD-610 admin/src/about/page.tsx:3', 'TS2554 admin/src/about/app.tsx:3']);
    expect(r.data.diagnostics[0].message).toMatch(/^BUILD-610 admin\/src\/about\/page\.tsx:3:\d+: /);
    expect(toJson(r.data)).not.toContain(apps.minimal);
  });

  it('BUILD-601: an SSR entry that never mounts', async () => {
    seed(apps.minimal, 'src/about/app.tsx', "import { h } from '@getforma/core';\n\nexport const view = () => h('main', null, 'never mounted');\n");
    const r = await check(apps.minimal);
    expect(where(r.data)).toEqual(['BUILD-601 admin/src/about/app.tsx:1']);
  });

  it('BUILD-701: a plain .map() child (with the BUILD-610 it causes)', async () => {
    const home = readFileSync(path.join(apps.minimal, 'admin', 'src', 'home', 'app.tsx'), 'utf8');
    seed(apps.minimal, 'src/home/app.tsx', home.replace('<h1>app-minimal</h1>', "<h1>app-minimal</h1><ul>{['a', 'b'].map((i) => <li>{i}</li>)}</ul>"));
    const r = await check(apps.minimal);
    expect(where(r.data)).toEqual(['BUILD-701 admin/src/home/app.tsx:23', 'BUILD-610 admin/src/home/app.tsx:23']);
    expect(r.data.diagnostics[0]).toMatchObject({ layer: 'compiler', severity: 'error', page: 'home', column: 32, doc: { path: 'knowledge/3.2.0/docs/native-subset.md', lines: [633, 642] } });
    expect(r.data.diagnostics[0].fix).toMatch(/createList/);
  });

  it('BUILD-401: a component from a package (never resolved: packages stay external)', async () => {
    seed(
      apps.minimal,
      'src/about/app.tsx',
      "import { h, mount } from '@getforma/core';\nimport { Fancy } from 'fixture-fancy-ui';\n\nmount(() => (\n  <main>\n    <div><Fancy /></div>\n  </main>\n), '#app');\n",
    );
    const r = await check(apps.minimal);
    // The types layer names the real cause: the package does not exist (spike 0.1 D1).
    expect(where(r.data)).toEqual(['BUILD-401 admin/src/about/app.tsx:6', 'BUILD-610 admin/src/about/app.tsx:6', 'TS2307 admin/src/about/app.tsx:2']);
  });

  it('BUILD-403: a composition chain too deep, with its chain', async () => {
    seed(
      apps.minimal,
      'src/about/app.tsx',
      [
        "import { h, mount } from '@getforma/core';",
        '',
        'function A() { return <section><B /></section>; }',
        'function B() { return <article><C /></article>; }',
        'function C() {',
        '  return (',
        '    <div>',
        '      <D />',
        '    </div>',
        '  );',
        '}',
        'function D() { return <span>leaf</span>; }',
        '',
        "mount(() => (\n  <main>\n    <A />\n  </main>\n), '#app');",
        '',
      ].join('\n'),
    );
    const r = await check(apps.minimal);
    expect(where(r.data)).toEqual(['BUILD-403 admin/src/about/app.tsx:8', 'BUILD-610 admin/src/about/app.tsx:8']);
    const chain = r.data.diagnostics[0].chain ?? [];
    expect(chain.length).toBeGreaterThan(0);
    for (const link of chain) expect(link.file).toBe('admin/src/about/app.tsx');
  });

  it('keeps the earlier BUILD-501 when a BUILD-101 refusal throws BUILD-610', async () => {
    seed(
      apps.minimal,
      'src/about/app.tsx',
      [
        "import { h, mount, createSignal } from '@getforma/core';",
        "function loadRows() { return 'r'; }",
        'const [rows] = createSignal(loadRows());',
        'void rows;',
        'const helpers = { extra: () => <em>extra</em> };',
        'mount(() => (',
        '  <main>',
        '    <div>{helpers.extra()}</div>',
        '  </main>',
        "), '#app');",
        '',
      ].join('\n'),
    );
    const r = await check(apps.minimal);
    expect(where(r.data)).toEqual([
      'BUILD-501 admin/src/about/app.tsx:3',
      'BUILD-101 admin/src/about/app.tsx:8',
      'BUILD-610 admin/src/about/app.tsx:8',
    ]);
  });
});

describe('check-templates: navigation owners (native-router)', () => {
  it('catches a duplicate outlet in the shell (the spike nr-dup-outlet probe)', async () => {
    const shell = readFileSync(path.join(apps['native-router'], 'admin', 'src', 'shell', 'app.tsx'), 'utf8');
    const seeded = shell.replace('<div data-forma-outlet="main"></div>', '<div data-forma-outlet="main"></div><div data-forma-outlet="side"></div>');
    expect(seeded).not.toBe(shell);
    seed(apps['native-router'], 'src/shell/app.tsx', seeded);
    const r = await check(apps['native-router']);
    expect(r.exit).toBe(2);
    expect(r.data.diagnostics.map((d) => `${d.code} ${d.file}:${d.line}:${d.column}`)).toEqual(['BUILD-610 admin/src/shell/app.tsx:16:46', `${ROUTER_NOTE['native-router']}:5`]);
    expect(r.data.diagnostics[0].message).toMatch(/navigation owner/);
  });
});

describe('check-templates: lints (step 1.4)', () => {
  it('CHECK-101 flags {count()} with [count, setCount] in the minimal Counter island', async () => {
    const home = readFileSync(path.join(apps.minimal, 'admin', 'src', 'home', 'app.tsx'), 'utf8');
    const seeded = home.replace('<span>{() => count()}</span>', '<span>{count()}</span>');
    expect(seeded).not.toBe(home);
    seed(apps.minimal, 'src/home/app.tsx', seeded);
    const r = await check(apps.minimal);
    expect(r.exit).toBe(2);
    expect(r.data.diagnostics.map((d) => `${d.code} ${d.file}:${d.line}:${d.column}`)).toEqual(['CHECK-101 admin/src/home/app.tsx:10:23']);
    expect(r.data.diagnostics[0]).toMatchObject({ layer: 'lint', severity: 'error', page: 'home' });
    expect(r.data.diagnostics[0].fix).toContain('{() => count()}');
  });

  it('CHECK-101 flags a signal read once in a dashboard ssr:false page, reached through its imports', async () => {
    const page = readFileSync(path.join(apps.dashboard, 'admin', 'src', 'pages', 'DeploymentsPage.tsx'), 'utf8');
    const anchor = "  const [search, setSearch] = createSignal('');\n";
    expect(page).toContain(anchor);
    seed(apps.dashboard, 'src/pages/DeploymentsPage.tsx', page.replace(anchor, `${anchor}  const echo = <p class="echo">{search()}</p>;\n  void echo;\n`));
    const r = await check(apps.dashboard);
    expect(r.data.layers).toEqual({ compiler: 'n/a', lint: 'ran', types: 'ran' });
    expect(r.data.diagnostics.map((d) => `${d.code} ${d.file}:${d.line}:${d.column}`)).toEqual(['CHECK-101 admin/src/pages/DeploymentsPage.tsx:47:33', `${ROUTER_NOTE.dashboard}:5`]);
    expect(r.data.diagnostics[0]).toMatchObject({ page: 'dashboard' });
  });

  it('CHECK-102: a mounted page added to entryPoints but not to the ssrEntryPoints spread', async () => {
    const buildTs = readFileSync(path.join(apps.minimal, 'admin', 'build.ts'), 'utf8');
    const about = "    { entry: 'src/about/app.tsx', outfile: 'about.js' },\n";
    expect(buildTs).toContain(about);
    seed(apps.minimal, 'build.ts', buildTs.replace(about, `${about}    { entry: 'src/contact/app.tsx', outfile: 'contact.js' },\n`));
    seed(apps.minimal, 'src/contact/app.tsx', readFileSync(path.join(apps.minimal, 'admin', 'src', 'about', 'app.tsx'), 'utf8'));
    const r = await check(apps.minimal);
    expect(where(r.data)).toEqual(['CHECK-102 admin/build.ts:10']);
    expect(r.data.diagnostics[0]).toMatchObject({ layer: 'lint', severity: 'note', page: 'contact' });
    // D45: a note alone exits 0 with ok:true.
    expect(r.exit).toBe(0);
    expect(r.data).toMatchObject({ ok: true, done: false });
    expect(r.data.diagnostics[0].message).toMatch(/^page 'contact' \(admin\/src\/contact\/app\.tsx\) calls mount\(\)/);
  });
});

describe('check-templates: types (step 1.5)', () => {
  it('reports a planted row-return error as TS2322 at file:line', async () => {
    seed(
      apps.minimal,
      'src/home/rows.ts',
      'type Row = { id: number; name: string };\n\nexport function rows(): Row[] {\n  return [{ id: 1, name: 2 }];\n}\n',
    );
    const r = await check(apps.minimal);
    expect(r.exit).toBe(2);
    expect(r.data.diagnostics.map((d) => `${d.code} ${d.file}:${d.line}:${d.column}`)).toEqual(['TS2322 admin/src/home/rows.ts:4:20']);
    expect(r.data.diagnostics[0]).toMatchObject({ layer: 'types', severity: 'error', title: 'TypeScript error' });
  });

  it('--no-types skips the layer', async () => {
    seed(apps.minimal, 'src/home/rows.ts', 'export const n: number = "a";\n');
    const r = await checkCommand.run({ noTypes: true }, { cwd: apps.minimal, cliVersion: ownVersion() });
    expect(r.data.layers).toEqual({ compiler: 'ran', lint: 'ran', types: 'skipped' });
    expect(r.data.total).toBe(0);
  });

  it('a second types call in the same process is warm (recorded: the plan expects under 50 ms)', () => {
    const lines: string[] = [];
    for (const t of TEMPLATES) {
      resetTypesSessions();
      const project = findProject(apps[t]);
      const cold = typesLayer(project);
      const warm = typesLayer(project);
      expect(cold.warm).toBe(false);
      expect(warm.warm).toBe(true);
      expect(warm.diagnostics).toEqual(cold.diagnostics);
      lines.push(`${t}: cold ${cold.ms} ms, warm ${warm.ms} ms (TypeScript ${cold.version})`);
    }
    // A measurement, not an assertion: timings vary by machine and load.
    console.info(`types layer timings\n${lines.join('\n')}`);
    if (keep) writeFileSync(path.join(work, 'types-timings.txt'), `${lines.join('\n')}\n`);
  });
});

describe('check-templates: a page that esbuild could not read whole (BB-138)', () => {
  const HELLO = "import { h } from '@getforma/core';\nexport function Hello(props: { count: number }) {\n  return <p>{props.count}</p>;\n}\n";
  const codes = async (from: string, hello = HELLO) => {
    const app = apps['native-router'];
    const home = readFileSync(path.join(app, 'admin', 'src', 'home', 'app.tsx'), 'utf8');
    seed(app, 'src/components/Hello.tsx', hello);
    seed(app, 'src/home/app.tsx', `import { Hello } from '${from}';\n${home.replace('<Counter count={props.count} />', '<Counter count={props.count} /><Hello count={props.count} />')}`);
    const { data } = await checkCommand.run({ noTypes: true }, { cwd: app, cliVersion: ownVersion() });
    restore.forEach((text, file) => (text === null ? rmSync(file, { force: true }) : writeFileSync(file, text)));
    return where(data).filter((found) => found !== ROUTER_NOTE['native-router']);
  };

  it("a wrong import path or a module that does not parse: no BUILD-610 of the compiler's", async () => {
    expect(await codes('../components/Hello')).toEqual([]);
    expect(await codes('../components/Helo')).toEqual(['CHECK-001 admin/src/home/app.tsx:1']);
    expect(await codes('../components/Hello', `${HELLO}<<<<<<< HEAD\n`)).toEqual(['CHECK-001 admin/src/components/Hello.tsx:5']);
  });
});

describe('check-templates: guard (runs the compiler and esbuild only)', () => {
  function listing(dir: string, out = new Map<string, number>()): Map<string, number> {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name === '.git') continue;
      const p = path.join(dir, name);
      const s = statSync(p);
      if (s.isDirectory()) listing(p, out);
      else out.set(p, s.mtimeMs);
    }
    return out;
  }

  it('spawns nothing but the esbuild service, evaluates no app module, never runs build.ts and writes nothing', async () => {
    const app = apps.minimal;
    const markers = [path.join(work, 'side-effect-module.txt'), path.join(work, 'side-effect-build.txt')];
    for (const m of markers) rmSync(m, { force: true });
    const home = readFileSync(path.join(app, 'admin', 'src', 'home', 'app.tsx'), 'utf8');
    seed(app, 'src/home/side.ts', `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(markers[0])}, 'evaluated');\nexport const side = 1;\n`);
    seed(app, 'src/home/app.tsx', `import { side } from './side';\nvoid side;\n${home}`);
    const buildTs = readFileSync(path.join(app, 'admin', 'build.ts'), 'utf8');
    seed(app, 'build.ts', `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(markers[1])}, 'ran');\n${buildTs}`);
    const before = listing(app);

    const cp = createRequire(import.meta.url)('node:child_process') as Record<string, (...a: unknown[]) => unknown>;
    const names = ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync', 'fork'];
    const saved = names.map((n) => cp[n]);
    const calls: Array<{ fn: string; command: string; args: string[] }> = [];
    names.forEach((n, i) => {
      cp[n] = function (this: unknown, ...a: unknown[]) {
        calls.push({ fn: n, command: String(a[0]), args: Array.isArray(a[1]) ? a[1].map(String) : [] });
        return saved[i].apply(this, a);
      };
    });
    syncBuiltinESMExports();
    let r;
    try {
      r = await check(app);
    } finally {
      names.forEach((n, i) => (cp[n] = saved[i]));
      syncBuiltinESMExports();
    }

    expect(r.data.layers.compiler).toBe('ran');
    expect(calls.length).toBeGreaterThan(0);
    const modules = realpathSync.native(path.join(app, 'admin', 'node_modules'));
    for (const call of calls) {
      expect(call.fn).toBe('spawn');
      const real = realpathSync.native(call.command);
      expect(path.basename(real)).toMatch(/^esbuild(\.exe)?$/);
      expect(path.relative(modules, real).startsWith('..')).toBe(false);
      expect(call.args.some((a) => a.startsWith('--service='))).toBe(true);
    }
    for (const m of markers) expect(existsSync(m)).toBe(false);
    const after = listing(app);
    expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
    for (const [file, mtime] of after) expect(mtime).toBe(before.get(file));
    expect(existsSync(path.join(tmpdir(), 'forma-check-never-written'))).toBe(false);
  });
});

describe('info-templates: pages, modes, Rust structs and navigation groups (step 1.7)', () => {
  function info(app: string): { exit: number; data: InfoData; text: string } {
    const r = infoCommand.run({}, { cwd: app, cliVersion: ownVersion() }) as { exit: number; data: InfoData };
    return { ...r, text: infoCommand.text(r.data) };
  }
  const struct = (p: InfoPage) => (p.rust_struct === null || p.rust_struct === 'unknown' ? p.rust_struct : `${p.rust_struct.name} ${JSON.stringify(p.rust_struct.fields)}`);
  const rows = (data: InfoData) => (data.pages ?? []).map((p) => [p.name, p.route, p.mode_declared, p.mode_built, p.entry, struct(p), p.rust_route, p.flag]);

  /** Runs an npm script in admin/, then the body, then removes the dist it wrote. */
  function withBuild(app: string, script: string, body: () => void): void {
    const dist = path.join(app, 'admin', 'dist');
    expect(existsSync(dist)).toBe(false);
    try {
      npm(['run', script], path.join(app, 'admin'));
      body();
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  }

  /** Writes a seed file under the app root (not admin/), restored after the test. */
  function seedRoot(app: string, rel: string, text: string): void {
    const file = path.join(app, rel);
    if (!restore.has(file)) restore.set(file, existsSync(file) ? readFileSync(file, 'utf8') : null);
    writeFileSync(file, text);
  }

  it('minimal, unbuilt: two SSR pages, built modes missing, their structs and routes', () => {
    const r = info(apps.minimal);
    expect(r.exit).toBe(0);
    expect(rows(r.data)).toEqual([
      ['home', '/', 'ssr', 'missing', 'admin/src/home/app.tsx', 'HomeProps [{"name":"count","type":"u32"}]', true, null],
      ['about', '/about', 'ssr', 'missing', 'admin/src/about/app.tsx', 'AboutProps []', true, null],
    ]);
    expect(r.data).toMatchObject({ navigation_groups: [], info: [], next: [] });
  });

  it('minimal after build:ssr: built ssr, nothing flagged', () => {
    withBuild(apps.minimal, 'build:ssr', () => {
      const r = info(apps.minimal);
      expect(r.data.pages?.map((p) => [p.mode_declared, p.mode_built, p.flag])).toEqual([
        ['ssr', 'ssr', null],
        ['ssr', 'ssr', null],
      ]);
      expect(r.data.next).toEqual([]);
    });
  });

  it('minimal after npm run build: both pages flagged CLI-007 with the SSR build as the next line', () => {
    withBuild(apps.minimal, 'build', () => {
      const r = info(apps.minimal);
      expect(r.exit).toBe(0);
      expect(r.data.pages?.map((p) => [p.name, p.mode_declared, p.mode_built, p.flag])).toEqual([
        ['home', 'ssr', 'browser', 'CLI-007'],
        ['about', 'ssr', 'browser', 'CLI-007'],
      ]);
      expect(r.data.next).toEqual(['npm --prefix admin run build:ssr']);
      expect(r.text).toContain('flag: CLI-007');
    });
  });

  it('native-router, freshly scaffolded and unbuilt: the shell is a layout (not a route), never "route not in main.rs"', () => {
    const r = info(apps['native-router']);
    expect(r.exit).toBe(0);
    expect(r.data.pages?.map((p) => [p.name, p.route, p.mode_built, p.rust_route, p.layout_owner ?? false])).toEqual([
      ['shell', '/_layout', 'missing', false, true],
      ['home', '/', 'missing', true, false],
      ['about', '/about', 'missing', true, false],
    ]);
    expect(r.data.navigation_groups).toEqual([{ id: 'main', owners: ['shell', 'home', 'about'], outlets: 'unknown' }]);
    expect(r.data.truncated).toBe(false);
    expect(r.text).toContain('layout (not a route)');
    expect(r.text).not.toContain('route not in main.rs');
  });

  it('native-router after build:ssr: three owners in group main, the shell owns outlet main at /_layout', () => {
    withBuild(apps['native-router'], 'build:ssr', () => {
      const r = info(apps['native-router']);
      expect(rows(r.data)).toEqual([
        ['shell', '/_layout', 'ssr', 'ssr', 'admin/src/shell/app.tsx', 'CountProps [{"name":"count","type":"u32"}]', false, null],
        ['home', '/', 'ssr', 'ssr', 'admin/src/home/app.tsx', 'CountProps [{"name":"count","type":"u32"}]', true, null],
        ['about', '/about', 'ssr', 'ssr', 'admin/src/about/app.tsx', 'AboutProps []', true, null],
      ]);
      expect(r.data.navigation_groups).toEqual([{ id: 'main', owners: ['shell', 'home', 'about'], outlets: [{ owner: 'shell', outlet: 'main', route: '/_layout' }] }]);
      expect(r.data.info).toEqual([ROUTER_LINE]);
      expect(r.text).toContain('a layout owner (not an HTTP route)');
    });
  });

  it("dashboard after its build: the browser '/' is declared browser and never flagged; no struct", () => {
    withBuild(apps.dashboard, 'build', () => {
      const r = info(apps.dashboard);
      expect(rows(r.data)).toEqual([['dashboard', '/', 'browser', 'browser', 'admin/src/app.tsx', null, true, null]]);
      expect(r.data).toMatchObject({ navigation_groups: [], info: [ROUTER_LINE], next: [] });
    });
  });

  it('a hand-edited main.rs gives unknown, not a crash', () => {
    const main = readFileSync(path.join(apps.minimal, 'src', 'main.rs'), 'utf8');
    const edited = main.replace('pages.bind::<HomeProps>("home")', 'pages.bind::<HomeProps>(HOME_PAGE)');
    expect(edited).not.toBe(main);
    seedRoot(apps.minimal, 'src/main.rs', edited);
    const r = info(apps.minimal);
    expect(r.exit).toBe(0);
    expect(r.data.pages?.map(struct)).toEqual(['unknown', 'AboutProps []']);
    expect(r.data.info).toEqual([expect.stringMatching(/^rust: a page bind at src\/main\.rs:\d+ does not name its page with a string literal$/)]);

    seedRoot(apps.minimal, 'src/main.rs', `${main.slice(0, main.length / 2)}\n#[derive(PageProps)]\nstruct Broken {\n  r#"\u0000`);
    const broken = info(apps.minimal);
    expect(broken.exit).toBe(0);
    expect(broken.data.pages).toHaveLength(2);
  });
});

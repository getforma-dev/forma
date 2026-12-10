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

afterAll(() => {
  if (!keep) rmSync(work, { recursive: true, force: true });
});

describe('check-templates: clean 3.2.0 templates', () => {
  it('minimal reports 0 and exits 0, done:false, next naming verify full', async () => {
    const r = await check(apps.minimal);
    expect(r.exit).toBe(0);
    expect(r.data).toMatchObject({ done: false, ok: true, total: 0, layers: { compiler: 'ran', lint: 'ran', types: 'ran' } });
    expect(r.data.next[0]).toMatch(/^forma verify full/);
    expect(r.data.versions).toMatchObject({ core: '3.2.0', build: '3.2.0', compiler: '3.2.0', forma_server: '3.2.0' });
  });

  it('native-router reports 0 with its three navigation owners checked', async () => {
    const r = await check(apps['native-router']);
    expect(r.exit).toBe(0);
    expect(r.data).toMatchObject({ ok: true, total: 0, layers: { compiler: 'ran', lint: 'ran', types: 'ran' } });
  });

  it('dashboard reports the compiler layer n/a in one info line and exits 0', async () => {
    const r = await check(apps.dashboard);
    expect(r.exit).toBe(0);
    expect(r.data.layers).toEqual({ compiler: 'n/a', lint: 'ran', types: 'ran' });
    expect(r.data.info).toEqual(['compiler layer n/a: @getforma/compiler is not installed, so no page is server-rendered']);
    expect(r.data.total).toBe(0);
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
    expect(r.data.diagnostics[0]).toMatchObject({ layer: 'compiler', severity: 'error', page: 'home', column: 32, doc: null });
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
    expect(r.data.diagnostics.map((d) => `${d.code} ${d.file}:${d.line}:${d.column}`)).toEqual(['BUILD-610 admin/src/shell/app.tsx:16:46']);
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
    expect(r.data.diagnostics.map((d) => `${d.code} ${d.file}:${d.line}:${d.column}`)).toEqual(['CHECK-101 admin/src/pages/DeploymentsPage.tsx:47:33']);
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

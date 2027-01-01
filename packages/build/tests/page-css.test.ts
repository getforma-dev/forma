/**
 * FORMA-650: a page brings its own style sheet. `import './widget.css'` in a page, or in anything it imports, is
 * linked to the routes of that page under a name of its own, before the sheets of `cssEntries`. Before, the sheet
 * was written over the application's own where the names met, and linked by no route elsewhere.
 *
 * Every case runs the real build. Server-rendered fixtures are `.ts` with `h()` calls, as in the other suites.
 */
import { afterEach, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';
import { build } from './helpers/named-build';
import { bundleBuildRunner } from './helpers/runner';
import { watching } from './helpers/watch';
import type { AssetManifest, BuildConfig } from '../src/types';

const roots: string[] = [];
afterEach(() => { vi.restoreAllMocks(); roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })); });

/** A stand-in for what the compiled pages of these fixtures import. */
const CORE = `export const h = () => {}; export const mount = () => {}; export const activateIslands = () => {};
export const __islandRegistration = (component, metadata) => { component.metadata = metadata; return component; };
export const __adoptionChild = () => {}; export const __adoptionConditional = () => {}; export const __adoptionSignal = () => {}; export const __adoptionWritable = () => {};`;

function application() {
  const root = mkdtempSync(join(tmpdir(), 'forma-page-css-')); roots.push(root);
  const at = (file: string): string => join(root, file);
  const write = (file: string, text: string): string => { mkdirSync(dirname(at(file)), { recursive: true }); writeFileSync(at(file), text); return at(file); };
  write('package.json', '{"type":"module"}');
  write('node_modules/@getforma/core/package.json', '{"name":"@getforma/core","version":"3.2.0","type":"module","exports":"./index.js"}');
  write('node_modules/@getforma/core/index.js', CORE);
  const dist = at('dist');
  const text = (file: string): string => readFileSync(join(dist, file), 'utf8');
  /** Every style sheet in the output. */
  const sheets = (): string[] => readdirSync(dist).filter(file => file.endsWith('.css')).sort();
  return { root, dist, at, write, text, sheets };
}
const sha384 = (bytes: Uint8Array): string => `sha384-${createHash('sha384').update(bytes).digest('base64')}`;
/** The bytes a route is charged for a file: its Brotli copy where the build wrote one. */
const charged = (dist: string, file: string): number => statSync(existsSync(join(dist, `${file}.br`)) ? join(dist, `${file}.br`) : join(dist, file)).size;
/** A fake @tailwindcss/cli, as in build.test.ts: it copies its one input behind a mark. */
function tailwind(app: ReturnType<typeof application>): void {
  app.write('node_modules/@tailwindcss/cli/package.json', '{"name":"@tailwindcss/cli","version":"0.0.0-test","bin":{"tailwindcss":"./cli.mjs"}}');
  app.write('node_modules/@tailwindcss/cli/cli.mjs', `import { readFileSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
writeFileSync(args[args.indexOf('-o') + 1], '/* tailwind */\\n' + readFileSync(args[args.indexOf('-i') + 1], 'utf8'));`);
}
/** Run from the application's folder, where the build looks for Tailwind. */
async function from<T>(root: string, run: () => Promise<T>): Promise<T> {
  const before = process.cwd();
  process.chdir(root);
  try { return await run(); } finally { process.chdir(before); }
}

// The ticket's case: the dashboard template, whose page is dashboard.js and whose own sheet is dashboard.css.
it("links the sheet a page imports to the routes of the page, before the application's own", async () => {
  const app = application();
  app.write('src/app.ts', "import './widget.css';\ndocument.title = 'dashboard';\n");
  app.write('src/widget.css', '.widget { color: teal; }\n');
  const own = `.page { color: navy; }\n/*${'x'.repeat(25_566 - 28)}*/\n`;
  const { manifest } = await build({
    entryPoints: [{ entry: app.at('src/app.ts'), outfile: 'dashboard.js', ssr: false }],
    routes: { '/': { js: ['dashboard'], css: ['dashboard'] } },
    cssEntries: [{ input: app.write('src/styles/dashboard.css', own), outfile: 'dashboard.css' }],
    outputDir: app.dist,
  });
  const route = manifest.routes['/'];
  expect(route.css).toHaveLength(2);
  const [page, application_] = route.css;
  expect(page).toMatch(/^dashboard\.page\.[0-9a-f]{8}\.css$/);
  expect(application_).toMatch(/^dashboard\.[0-9a-f]{8}\.css$/);
  expect(manifest.aliases).toMatchObject({ 'dashboard.page.css': page, 'dashboard.css': application_ });
  // The two sizes of the ticket: the widget's 20 bytes stood where the application's 25,566 were.
  expect(app.text(page)).toBe('.widget{color:teal}\n');
  expect(statSync(join(app.dist, page)).size).toBe(20);
  expect(app.text(application_)).toBe(own);
  expect(statSync(join(app.dist, application_)).size).toBe(25_566);
  expect(app.sheets()).toEqual([application_, page].sort());
  // Like any other sheet: immutable with its digest, in the worker's list, and in the size of the route.
  for (const file of route.css) expect(manifest.assets[file]).toEqual({ immutable: true, integrity: sha384(readFileSync(join(app.dist, file))) });
  const worker = app.text('sw.js');
  for (const file of route.css) expect(worker).toContain(`"/_assets/${file}"`);
  expect(existsSync(join(app.dist, `${application_}.br`))).toBe(true);
  expect(route.total_size_br).toBe([...route.js, ...route.css].reduce((total, file) => total + charged(app.dist, file), 0));
  expect(charged(app.dist, page)).toBe(20);
});

it('gives a page one sheet with all that its entry reaches: its imports, theirs, a shared chunk, a library, and what import() brings later', async () => {
  for (const codeSplitting of [false, true]) {
    const app = application();
    app.write('src/a.ts', `import './a.css';
import { shared } from './shared';
import { lib } from 'lib';
import 'lib/extra.css';
import '@getforma/a2ui/basic.css';
import '@getforma/a2ui-data/data.css';
export const open = () => import('./lazy');
console.log(shared, lib);
`);
    app.write('src/b.ts', "import { shared } from './shared';\nimport './b.css';\nconsole.log(shared);\n");
    app.write('src/shared.ts', "import './shared.css';\nexport const shared = 'shared';\n");
    app.write('src/lazy.ts', "import './lazy.css';\nexport const deeper = () => import('./deeper');\n");
    app.write('src/deeper.ts', "import './deeper.css';\nexport const deepest = 1;\n");
    for (const name of ['a', 'b', 'shared', 'lazy', 'deeper']) app.write(`src/${name}.css`, `.of-${name} { color: red; }\n`);
    // A library that says it has no side effects, whose module imports a sheet, and which has another for a page to import.
    app.write('node_modules/lib/package.json', '{"name":"lib","version":"1.0.0","type":"module","sideEffects":false,"exports":{".":"./index.js","./extra.css":"./extra.css"}}');
    app.write('node_modules/lib/index.js', "import './lib.css';\nexport const lib = 'lib';\n");
    app.write('node_modules/lib/lib.css', '.of-lib { color: red; }\n');
    app.write('node_modules/lib/extra.css', '.of-extra { color: red; }\n');
    // The two packages of this repository whose sheets a page imports, with their own package.json: its `sideEffects`
    // and `exports` are what decides whether the import arrives.
    for (const [name, file] of [['a2ui', 'basic'], ['a2ui-data', 'data']]) {
      cpSync(resolve(`../${name}/package.json`), app.write(`node_modules/@getforma/${name}/package.json`, ''));
      app.write(`node_modules/@getforma/${name}/dist/${file}.css`, `.of-${name} { color: red; }\n`);
    }
    const { manifest } = await build({
      entryPoints: [{ entry: app.at('src/a.ts'), outfile: 'a.js' }, { entry: app.at('src/b.ts'), outfile: 'b.js' }],
      routes: { '/a': { js: ['a'], css: [] }, '/a/again': { js: ['a'], css: [] }, '/b': { js: ['b'], css: [] } },
      outputDir: app.dist, codeSplitting,
    });
    const hash = codeSplitting ? '[0-9A-Z]{8}' : '[0-9a-f]{8}';
    const [a] = manifest.routes['/a'].css, [b] = manifest.routes['/b'].css;
    expect(manifest.routes['/a'].css, String(codeSplitting)).toEqual([expect.stringMatching(new RegExp(`^a\\.page\\.${hash}\\.css$`))]);
    expect(manifest.routes['/b'].css).toEqual([expect.stringMatching(new RegExp(`^b\\.page\\.${hash}\\.css$`))]);
    // Two routes of one entry have one sheet.
    expect(manifest.routes['/a/again'].css).toEqual([a]);
    const rules = (file: string): string[] => [...app.text(file).matchAll(/\.of-([\w-]+)\{color:red\}/g)].map(([, name]) => name).sort();
    expect(rules(a)).toEqual(['a', 'a2ui', 'a2ui-data', 'deeper', 'extra', 'lazy', 'lib', 'shared']);
    // Two pages that import one sheet each have it in their own.
    expect(rules(b)).toEqual(['b', 'shared']);
    // No sheet that nothing links: the bundler writes one beside each chunk that import() loads.
    expect(app.sheets()).toEqual([a, b].sort());
    expect(Object.keys(manifest.assets).filter(file => file.endsWith('.css')).sort()).toEqual([a, b].sort());
    expect(manifest.aliases).toMatchObject({ 'a.page.css': a, 'b.page.css': b });
  }
});

it('links the sheet of a page that has no browser script, and of a component that only the server draws, in the order of js', async () => {
  for (const codeSplitting of [false, true]) {
    const app = application();
    app.write('src/Note.ts', "import { h } from '@getforma/core';\nimport './note.css';\nexport function Note() { return h('p', { class: 'note' }, 'Only the server draws this.'); }\n");
    app.write('src/orders.ts', `import { h, mount } from '@getforma/core';
import './orders.css';
import { Note } from './Note';
function Orders() { return h('main', null, h('button', { class: 'go' }, 'Go'), Note()); }
mount(() => Orders(), '#app');
`);
    app.write('src/orders-form.ts', "import './form.css';\ndocument.title = 'orders';\n");
    for (const name of ['note', 'orders', 'form']) app.write(`src/${name}.css`, `.of-${name} { color: red; }\n`);
    const { manifest } = await build({
      ssr: true, outputDir: app.dist, codeSplitting,
      entryPoints: [{ entry: app.at('src/orders.ts'), outfile: 'orders.js' }, { entry: app.at('src/orders-form.ts'), outfile: 'orders-form.js', ssr: false }],
      cssEntries: [{ input: app.write('src/app.css', '.of-app { color: red; }\n'), outfile: 'app.css' }],
      routes: { '/orders': { js: ['orders', 'orders-form'], css: ['app'] }, '/plain': { js: ['orders'], css: ['app'] } },
    });
    const plain = manifest.routes['/plain'], orders = manifest.routes['/orders'];
    // The page has no island, so nothing of its entry is sent, and its sheet is.
    expect(plain).toMatchObject({ mode: 'ssr', js: [] });
    expect(manifest.aliases['orders.js']).toBeUndefined();
    expect(plain.css, String(codeSplitting)).toEqual([manifest.aliases['orders.page.css'], manifest.aliases['app.css']]);
    expect(plain.css[0]).toMatch(/^orders\.page\.\w{8}\.css$/);
    expect(app.text(plain.css[0])).toBe('.of-orders{color:red}.of-note{color:red}\n');
    // The page's sheets in the order of its js, then the application's.
    expect(orders.js).toEqual([manifest.aliases['orders-form.js']]);
    expect(orders.css).toEqual([manifest.aliases['orders.page.css'], manifest.aliases['orders-form.page.css'], manifest.aliases['app.css']]);
    expect(app.text(orders.css[1])).toBe('.of-form{color:red}\n');
    expect(app.sheets()).toEqual([...orders.css].sort());
  }
});

it("refuses a cssEntry that has the name of a page's own sheet, with the two names, before anything is written", async () => {
  // Compared without case, as the file systems of macOS and Windows compare names, and as the file it is: `./` is the same one.
  for (const outfile of ['dashboard.page.css', 'Dashboard.Page.CSS', './dashboard.page.css']) {
    const app = application();
    const config: BuildConfig = {
      entryPoints: [{ entry: app.write('src/app.ts', "import './widget.css';\n"), outfile: 'dashboard.js' }],
      routes: { '/': { js: ['dashboard'], css: [] } },
      cssEntries: [{ input: app.write('src/widget.css', '.widget { color: teal; }\n'), outfile }],
      outputDir: app.dist,
    };
    await expect(build(config)).rejects.toThrow(
      `@getforma/build: invalid config\n  - cssEntries: outfile '${outfile}' is the name of the style sheet that the entry 'dashboard.js' brings with what it imports: name the cssEntry something else`,
    );
    expect(readdirSync(app.root).sort()).toEqual(['node_modules', 'package.json', 'src']);
    // Another name is taken, and the page still has its own sheet beside it.
    const { manifest } = await build({ ...config, cssEntries: [{ ...config.cssEntries![0], outfile: 'theme.css' }], routes: { '/': { js: ['dashboard'], css: ['theme'] } } });
    expect(manifest.routes['/'].css).toEqual([manifest.aliases['dashboard.page.css'], manifest.aliases['theme.css']]);
  }
});

it('refuses tailwind with more than one input before anything is written, and says to @import the others', async () => {
  const app = application();
  tailwind(app);
  const inputs = [app.write('src/a.css', '.a { color: red; }\n'), app.write('src/b.css', '.b { color: red; }\n')];
  app.write('src/card.css', '.card { @apply font-bold; }\n');
  const config = (input: string | string[]): BuildConfig => ({
    entryPoints: [{ entry: app.write('src/app.ts', "import './card.css';\n"), outfile: 'app.js' }],
    routes: { '/': { js: ['app'], css: ['main'] } },
    cssEntries: [{ input, outfile: 'main.css', tailwind: true }],
    outputDir: app.dist,
  });
  await expect(from(app.root, () => build(config(inputs)))).rejects.toThrow(
    "@getforma/build: invalid config\n  - cssEntries: 'main.css' has tailwind: true and 2 inputs. Tailwind reads one file: name that one, and @import the others in it",
  );
  expect(existsSync(app.dist)).toBe(false);
  // One input is read, in a list too. A sheet that the page imports is not Tailwind's: its words stay as written.
  const { manifest } = await from(app.root, () => build(config([inputs[0]])));
  expect(manifest.routes['/'].css.map(app.text)).toEqual(['.card{@apply font-bold;}\n', '/* tailwind */\n.a { color: red; }\n']);
});

it('a CSS module has the same class names in the script and in the sheet of a page that the browser draws, and the build refuses one that the server draws', async () => {
  const app = application();
  app.write('src/card.module.css', '.title { color: crimson; }\n');
  app.write('src/app.ts', "import styles from './card.module.css';\ndocument.body.className = styles.title;\n");
  const { manifest } = await build({ entryPoints: [{ entry: app.at('src/app.ts'), outfile: 'app.js', ssr: false }], routes: { '/': { js: ['app'], css: [] } }, outputDir: app.dist });
  const [, name] = /^\.([\w-]+)\{color:#dc143c\}\n$/.exec(app.text(manifest.routes['/'].css[0])) ?? [];
  // As short as the README says, which is why no other sheet of the page should have a class that short.
  expect(name).toMatch(/^[\w-]{1,2}$/);
  const document = { body: { className: '' } };
  runInNewContext(app.text(manifest.routes['/'].js[0]), { document });
  expect(document.body.className).toBe(name);

  // On the server the compiler cannot read `styles.title`. It says so, and nothing is written.
  const served = application();
  served.write('src/card.module.css', '.title { color: crimson; }\n');
  served.write('src/page.ts', `import { h, mount } from '@getforma/core';
import styles from './card.module.css';
function Page() { return h('main', null, h('h1', { class: styles.title }, 'Title')); }
mount(() => Page(), '#app');
`);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  await expect(build({ ssr: true, entryPoints: [{ entry: served.at('src/page.ts'), outfile: 'page.js' }], routes: { '/': { js: ['page'], css: [] } }, outputDir: served.dist }))
    .rejects.toThrow(/BUILD-207 {2}attribute 'class' on <h1> is styles\.title, which the compiler cannot evaluate/);
  expect(existsSync(served.dist)).toBe(false);
  // Nor in an island, which the server draws first.
  served.write('src/page.ts', `import { h, mount, activateIslands } from '@getforma/core';
import styles from './card.module.css';
function Counter(props: { count: number }) { return h('button', { class: styles.title }, props.count); }
function Page(props: { count: number }) { return h('main', null, Counter({ count: props.count })); }
activateIslands({ Counter });
mount(() => Page({ count: 0 }), '#app');
`);
  await expect(build({ ssr: true, entryPoints: [{ entry: served.at('src/page.ts'), outfile: 'page.js' }], routes: { '/': { js: ['page'], css: [] } }, outputDir: served.dist }))
    .rejects.toThrow(/BUILD-610 {2}.*unsupported native value styles/);
  expect(existsSync(served.dist)).toBe(false);
});

it('refuses CSS modules of one route that are bundled apart, and takes them from one bundle', async () => {
  const app = application();
  // Two classes of one page, which two bundles give one short name.
  app.write('src/a.module.css', '.title { color: red; }\n');
  app.write('src/b.module.css', '.note { color: red; background: blue; }\n');
  app.write('src/a.ts', "import styles from './a.module.css';\ndocument.body.className = styles.title;\n");
  app.write('src/b.ts', "import styles from './b.module.css';\ndocument.body.id = styles.note;\n");
  const config: BuildConfig = {
    entryPoints: [{ entry: app.at('src/a.ts'), outfile: 'a.js' }, { entry: app.at('src/b.ts'), outfile: 'b.js' }],
    routes: { '/': { js: ['a', 'b'], css: [] } }, outputDir: app.dist,
  };
  const refusal = '@getforma/build: CSS modules whose class names can meet\n  - / has CSS modules in a.js and b.js, which are bundled apart, so two of their classes can get the same short name. '
    + 'Set codeSplitting: true and leave these entries in the shared graph (not isolated), which names the classes apart';
  await expect(build(config)).rejects.toThrow(refusal);
  expect(existsSync(app.dist)).toBe(false);
  // An isolated entry is a bundle of its own too.
  await expect(build({ ...config, codeSplitting: true, entryPoints: [config.entryPoints[0], { ...config.entryPoints[1], isolated: true }] })).rejects.toThrow(refusal);
  // Each on a route of its own, nothing can meet.
  await build({ ...config, routes: { '/a': { js: ['a'], css: [] }, '/b': { js: ['b'], css: [] } } });

  const { manifest } = await build({ ...config, codeSplitting: true });
  const names = manifest.routes['/'].css.map(file => /^\.([\w-]+)\{/.exec(app.text(file))?.[1]);
  expect(names).toHaveLength(2);
  expect(names[0]).toBeTruthy();
  expect(names[1]).toBeTruthy();
  expect(names[0]).not.toBe(names[1]);
  const document = { body: { className: '', id: '' } };
  for (const file of manifest.routes['/'].js) runInNewContext(app.text(file), { document });
  expect([document.body.className, document.body.id]).toEqual(names);

  // Watch mode keeps going, and says it.
  const warning = 'Warning: / has CSS modules in a.js and b.js, which are bundled apart';
  await watching(config, async watcher => {
    await watcher.ready();
    await vi.waitFor(() => expect(watcher.output()).toContain(warning), { timeout: 10_000 });
    expect(watcher.manifest().routes['/'].css).toHaveLength(2);
  });
  await watching({ ...config, codeSplitting: true }, async watcher => {
    await watcher.ready();
    expect(watcher.manifest().routes['/'].css).toHaveLength(2);
    expect(watcher.output()).not.toContain('CSS modules');
  });
}, 60_000);

it('refuses a sheet that only a separate server entry imports, naming both files, before anything is written', async () => {
  const app = application();
  app.write('src/Counter.ts', "import { h } from '@getforma/core';\nimport './counter.css';\nexport function Counter(props: { count: number }) { return h('button', null, props.count); }\n");
  const page = (sheet: string): string => `import { h, mount, activateIslands } from '@getforma/core';
${sheet}import { Counter } from './Counter';
function Page(props: { count: number }) { return h('main', null, Counter({ count: props.count })); }
activateIslands({ Counter });
mount(() => Page({ count: 0 }), '#app');
`;
  app.write('src/page.ts', page("import './page.css';\n"));
  app.write('src/client.ts', "import { activateIslands } from '@getforma/core';\nimport { Counter } from './Counter';\nactivateIslands({ Counter });\n");
  for (const name of ['counter', 'page']) app.write(`src/${name}.css`, `.of-${name} { color: red; }\n`);
  const config: BuildConfig = {
    ssr: true, outputDir: app.dist, entryPoints: [{ entry: app.at('src/client.ts'), outfile: 'page.js' }],
    ssrEntryPoints: { page: app.at('src/page.ts') }, routes: { '/': { js: ['page'], css: [] } },
  };
  const shown = (file: string): string => file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  await expect(build(config)).rejects.toThrow(new RegExp(
    `^@getforma/build: a style sheet that no page would link\\n  - ${shown(app.at('src/page.ts'))} imports \\S*page\\.css, which the page's entry ${shown(app.at('src/client.ts'))} does not reach\\. `
    + 'A page is linked the sheets that its entry reaches: import it there too$',
  ));
  expect(existsSync(app.dist)).toBe(false);
  // Without it the two entries reach the same sheets, and the page has them.
  app.write('src/page.ts', page(''));
  const { manifest } = await build(config);
  expect(manifest.routes['/'].css.map(app.text)).toEqual(['.of-counter{color:red}\n']);
});

it('watch mode links the sheet, and a change of it is a new file that the manifest names', async () => {
  for (const codeSplitting of [false, true]) {
    const app = application();
    app.write('src/app.ts', "import './widget.css';\ndocument.title = 'dashboard';\n");
    const sheet = app.write('src/widget.css', '.widget { color: teal; }\n');
    await watching({
      entryPoints: [{ entry: app.at('src/app.ts'), outfile: 'dashboard.js', ssr: false }],
      routes: { '/': { js: ['dashboard'], css: ['dashboard'] } },
      cssEntries: [{ input: app.write('src/dashboard.css', '.page { color: navy; }\n'), outfile: 'dashboard.css' }],
      outputDir: app.dist, codeSplitting,
    }, async watcher => {
      await watcher.ready();
      const first: AssetManifest = watcher.manifest();
      expect(first.routes['/'].css, String(codeSplitting)).toEqual([expect.stringMatching(/^dashboard\.page\.[0-9A-Z]{8}\.css$/), 'dashboard.css']);
      expect(first.aliases['dashboard.page.css']).toBe(first.routes['/'].css[0]);
      expect(app.text(first.routes['/'].css[0])).toContain('color: teal');
      expect(app.text('dashboard.css')).toBe('.page { color: navy; }\n');
      await watcher.change(() => writeFileSync(sheet, '.widget { color: olive; }\n'));
      await vi.waitFor(() => {
        const [next] = (watcher.manifest() as AssetManifest).routes['/'].css;
        expect(next).not.toBe(first.routes['/'].css[0]);
        expect(app.text(next)).toContain('color: olive');
        expect(app.text(next)).not.toContain('color: teal');
      }, { timeout: 10_000 });
    });
  }
}, 60_000);

it('a changed sheet changes the identity of the build, and the previous one is retained for open tabs', async () => {
  const app = application();
  app.write('src/app.ts', "import './widget.css';\ndocument.title = 'dashboard';\n");
  app.write('src/widget.css', '.widget { color: teal; }\n');
  const config = (outputDir: string, extra: Partial<BuildConfig> = {}): BuildConfig => ({
    entryPoints: [{ entry: app.at('src/app.ts'), outfile: 'dashboard.js' }], routes: { '/': { js: ['dashboard'], css: [] } }, outputDir, ...extra,
  });
  const before = await build(config(app.at('release-1')));
  const [old] = before.manifest.routes['/'].css;
  app.write('src/widget.css', '.widget { color: olive; }\n');
  const after = await build(config(app.dist, { previousDist: app.at('release-1') }));
  const [now] = after.manifest.routes['/'].css;
  expect(after.manifest.build).not.toBe(before.manifest.build);
  expect(now).not.toBe(old);
  expect(after.manifest.routes['/'].css).toEqual([now]);
  expect(after.manifest.assets[old]).toEqual({ immutable: true, retained: true, integrity: before.manifest.assets[old].integrity });
  expect(app.text(old)).toBe('.widget{color:teal}\n');
  expect(app.text(now)).toBe('.widget{color:olive}\n');
});

it('a navigation group has one sheet for what its owners import, linked to each of its routes', async () => {
  const app = application();
  app.write('src/Header.ts', "import { h } from '@getforma/core';\nimport './header.css';\nexport function Header() { return h('header', null, 'persistent'); }\n");
  app.write('src/shell.ts', `import { h, mount } from '@getforma/core';
import { Header } from './Header';
function Shell() { return h('main', null, Header(), h('div', { 'data-forma-outlet': 'child' })); }
mount(() => Shell(), '#app');
`);
  app.write('src/Counter.ts', "import { h } from '@getforma/core';\nimport './counter.css';\nexport function Counter(props: { count: number }) { return h('button', null, props.count); }\n");
  const owner = (name: string, sheet = ''): string => app.write(`src/${name}.ts`, `import { h, mount, activateIslands } from '@getforma/core';
${sheet}import { Counter } from './Counter';
function Page(props: { count: number }) { return h('section', null, '${name}', Counter({ count: props.count })); }
activateIslands({ Counter }); mount(() => Page({ count: 0 }), '#app');
`);
  owner('a'); owner('b');
  for (const name of ['header', 'counter', 'a']) app.write(`src/${name}.css`, `.of-${name} { color: red; }\n`);
  app.write('src/client.ts', 'export default function initialize() {}\n');
  const config: BuildConfig = {
    ssr: true, outputDir: app.dist,
    entryPoints: ['shell', 'a', 'b'].map(name => ({ entry: app.at(`src/${name}.ts`), outfile: `${name}.js` })),
    cssEntries: [{ input: app.write('src/app.css', '.of-app { color: red; }\n'), outfile: 'app.css' }],
    routes: { '/shell': { js: ['shell'], css: ['app'] }, '/a': { js: ['a'], css: ['app'] }, '/b': { js: ['b'], css: ['app'] } },
    navigationGroups: [{ id: 'app', owners: ['shell', 'a', 'b'], client: app.at('src/client.ts') }],
  };
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const { manifest } = await build(config);
  const sheet = manifest.aliases['forma-navigation-app.page.css'];
  expect(sheet).toMatch(/^forma-navigation-app\.page\.[0-9a-f]{8}\.css$/);
  expect(app.text(sheet)).toBe('.of-header{color:red}.of-counter{color:red}\n');
  for (const route of ['/shell', '/a', '/b']) expect(manifest.routes[route].css).toEqual([sheet, manifest.aliases['app.css']]);
  expect(manifest.aliases).toMatchObject({ 'shell.page.css': sheet, 'a.page.css': sheet, 'b.page.css': sheet });
  expect(app.sheets()).toEqual([manifest.aliases['app.css'], sheet].sort());
  // Its name is the group's own, as the script's is.
  for (const outfile of ['Forma-Navigation-app.page.css', './forma-navigation-app.page.css']) await expect(build({ ...config, cssEntries: [...config.cssEntries!, { ...config.cssEntries![0], outfile }] }))
    .rejects.toThrow('BUILD-827 navigationGroups: reserved style sheet filename forma-navigation-app.page.css');
  // The entry of an owner is only read for what it registers, and the compiler refuses an import there that is
  // for its effect alone. The sheet goes into a component.
  owner('a', "import './a.css';\n");
  await expect(build(config)).rejects.toThrow(/BUILD-611 .*a\.ts:2:1: registration-only entry cannot contain side-effect-only imports/);
});

it("a sheet whose url() names a file fails the build with the bundler's message, and an address of another kind stays", async () => {
  const app = application();
  app.write('src/app.ts', "import './map.css';\n");
  app.write('src/pin.png', 'not a picture');
  const config: BuildConfig = { entryPoints: [{ entry: app.at('src/app.ts'), outfile: 'app.js' }], routes: { '/': { js: ['app'], css: [] } }, outputDir: app.dist };
  vi.spyOn(console, 'error').mockImplementation(() => {});
  for (const [address, message] of [['./pin.png', /No loader is configured for "\.png" files/], ['/fonts/inter.woff2', /Could not resolve "\/fonts\/inter\.woff2"/]] as const) {
    app.write('src/map.css', `.pin { background: url(${address}); }\n`);
    await expect(build(config)).rejects.toThrow(message);
    expect(existsSync(app.dist)).toBe(false);
  }
  app.write('src/map.css', '.pin { background: url(data:image/gif;base64,R0lGODlhAQABAAAAACw=); }\n.far { background: url(https://example.com/pin.png); }\n');
  const { manifest } = await build(config);
  expect(app.text(manifest.routes['/'].css[0])).toBe('.pin{background:url(data:image/gif;base64,R0lGODlhAQABAAAAACw=)}.far{background:url(https://example.com/pin.png)}\n');
});

it('a cssEntry takes a url() as it is written, so one that the application serves works there, and no picture is copied', async () => {
  const app = application();
  app.write('src/pin.png', 'not a picture');
  const rules = '.served { background: url(/static/pin.png); }\n.lost { background: url(./pin.png); }\n';
  const { manifest } = await build({
    entryPoints: [{ entry: app.write('src/app.ts', 'document.title = "map";\n'), outfile: 'app.js' }], routes: { '/': { js: ['app'], css: ['map'] } },
    cssEntries: [{ input: app.write('src/map.css', rules), outfile: 'map.css' }], outputDir: app.dist,
  });
  expect(app.text(manifest.routes['/'].css[0])).toBe(rules);
  expect(readdirSync(app.dist).filter(file => file.endsWith('.png'))).toEqual([]);
});

it("serverInlined keeps an unhashed copy of a page's own sheet, in one graph and in separate bundles", async () => {
  for (const [codeSplitting, isolated] of [[false, false], [true, false], [true, true]]) {
    const app = application();
    for (const name of ['a', 'b']) app.write(`src/${name}.css`, `.${name} { color: red; }\n`);
    const { manifest } = await build({
      entryPoints: [
        { entry: app.write('src/a.ts', "import './a.css';\ndocument.title = 'a';\n"), outfile: 'a.js', isolated },
        { entry: app.write('src/b.ts', "import './b.css';\ndocument.title = 'b';\n"), outfile: 'b.js' },
        { entry: app.write('src/c.ts', "document.title = 'c';\n"), outfile: 'c.js' },
      ],
      cssEntries: [{ input: app.write('src/app.css', '.app { color: red; }\n'), outfile: 'app.css' }],
      routes: { '/a': { js: ['a'], css: ['app'] }, '/b': { js: ['b'], css: [] }, '/c': { js: ['c'], css: [] } },
      outputDir: app.dist, codeSplitting,
      // Of the two others, b has a sheet that is not named here, and c has none.
      serverInlined: ['a.js', 'a.page.css', 'app.css', 'c.page.css'],
    });
    const unhashed = readdirSync(app.dist).filter(file => /^[abc](pp)?(\.page)?\.(js|css)$/.test(file)).sort();
    expect(unhashed, `${codeSplitting} ${isolated}`).toEqual(['a.js', 'a.page.css', 'app.css']);
    expect(app.text('a.page.css')).toBe('.a{color:red}\n');
    expect(app.text(manifest.aliases['a.page.css'])).toBe('.a{color:red}\n');
    expect(manifest.routes['/a'].css).toEqual([manifest.aliases['a.page.css'], manifest.aliases['app.css']]);
  }
});

// The other side of all the above: without such an import nothing of an output changes. The templates of create-app
// import no sheet, so their outputs have the names they had, and their routes the sheets that build.ts names.
it('a build without such an import writes what it wrote: the dashboard and minimal templates of create-app', async () => {
  const root = mkdtempSync(join(tmpdir(), 'forma-page-css-templates-')); roots.push(root);
  const runner = join(root, 'build-runner.mjs');
  await bundleBuildRunner(runner);
  const built = (template: string): { dist: string; manifest: AssetManifest; files: string[] } => {
    const admin = join(root, template);
    cpSync(resolve(`../create-app/templates/${template}/admin`), admin, { recursive: true });
    // The packages of this repository as they are built, as static-hook-product.test.ts takes core's.
    mkdirSync(join(admin, 'node_modules/@getforma'), { recursive: true });
    for (const name of ['core', 'router']) symlinkSync(resolve(`../${name}`), join(admin, 'node_modules/@getforma', name), 'junction');
    const fake = application();
    tailwind(fake);
    cpSync(fake.at('node_modules/@tailwindcss'), join(admin, 'node_modules/@tailwindcss'), { recursive: true });
    // The template's own build.ts, which has no TypeScript in it, with its two placeholders filled in.
    const script = readFileSync(join(admin, 'build.ts'), 'utf8').replace("from '@getforma/build'", `from ${JSON.stringify(pathToFileURL(runner).href)}`).replaceAll('{{APP_NAME}}', 'demo');
    expect(script).not.toContain('@getforma/build');
    writeFileSync(join(admin, 'build.mjs'), script);
    const run = spawnSync(process.execPath, ['build.mjs'], { cwd: admin, encoding: 'utf8' });
    expect(run.status, run.stdout + run.stderr).toBe(0);
    const dist = join(admin, 'dist');
    return { dist, manifest: JSON.parse(readFileSync(join(dist, 'manifest.json'), 'utf8')), files: readdirSync(dist).map(file => file.replace(/\.[0-9a-f]{8}\./, '.<hash>.')).sort() };
  };
  const asset = (name: string): string[] => [name, `${name}.br`, `${name}.gz`];

  const dashboard = built('dashboard');
  expect(dashboard.files).toEqual([...asset('dashboard.<hash>.css'), ...asset('dashboard.<hash>.js'), 'manifest.json', 'size-report.json', 'sw.js']);
  expect(Object.keys(dashboard.manifest.aliases).sort()).toEqual(['dashboard.css', 'dashboard.js']);
  expect(dashboard.manifest.routes['/'].css).toEqual([dashboard.manifest.aliases['dashboard.css']]);
  expect(readFileSync(join(dashboard.dist, dashboard.manifest.aliases['dashboard.css']), 'utf8'))
    .toBe(`/* tailwind */\n${readFileSync(resolve('../create-app/templates/dashboard/admin/src/styles/dashboard.css'), 'utf8')}`);

  const minimal = built('minimal');
  expect(minimal.files).toEqual([...asset('about.<hash>.js'), ...asset('app.<hash>.css'), ...asset('home.<hash>.js'), 'manifest.json', 'size-report.json', 'sw.js']);
  expect(Object.keys(minimal.manifest.aliases).sort()).toEqual(['about.js', 'app.css', 'home.js']);
  for (const route of ['/', '/about']) expect(minimal.manifest.routes[route].css).toEqual([minimal.manifest.aliases['app.css']]);
  expect(readFileSync(join(minimal.dist, minimal.manifest.aliases['app.css'])).equals(readFileSync(resolve('../create-app/templates/minimal/admin/src/styles/app.css')))).toBe(true);
}, 60_000);

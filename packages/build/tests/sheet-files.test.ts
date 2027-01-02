/**
 * FORMA-655: the pictures and fonts that a style sheet names by a relative address come with the sheet, whether a page
 * imports it or `cssEntries` names it. Every case runs the real build.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import * as esbuild from 'esbuild';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { application, from } from './helpers/application';
import { buildInChild } from './helpers/child-build';
import { build } from './helpers/named-build';
import { tailwind } from './helpers/tailwind';
import { watching } from './helpers/watch';
import { SheetFiles, shownPath } from '../src/sheet-files';
import type { AssetManifest, BuildConfig } from '../src/types';

type Application = ReturnType<typeof application>;
const sha384 = (bytes: Uint8Array): string => `sha384-${createHash('sha384').update(bytes).digest('base64')}`;
/** The name that a file has in the output. */
const hashed = (name: string, content: string): string => name.replace(/\.(\w+)$/, `.${createHash('sha256').update(content).digest('hex').slice(0, 8)}.$1`);
/** The files of an output that are neither the build's own nor scripts, sheets or compressed copies. */
const brought = (app: Application): string[] => readdirSync(app.dist).filter(file => !/\.(?:js|css|json|br|gz)$/.test(file)).sort();

/** A map, as packages bring one: a sheet, two pictures, a font, and a second sheet in a folder below. */
function map(app: Application): void {
  app.write('node_modules/map/package.json', '{"name":"map","version":"1.0.0"}');
  app.write('node_modules/map/map.css', `@import "./below/controls.css";
.layers { background-image: url(images/layers.png); }
.pin { background-image: url("./images/pin.png"); }
.far { background-image: url(https://example.com/far.png); }
.vml { behavior: url(#default#VML); }
.own { background-image: url(/static/own.png); }
.host { background-image: url(//example.com/host.png); }
.data { background-image: url(data:image/gif;base64,R0lGODlhAQABAAAAACw=); }
`);
  app.write('node_modules/map/below/controls.css', `@font-face { font-family: map; src: url('../fonts/map.eot?v=4.7.0'), url('../fonts/map.eot?#iefix&v=4.7.0') format('embedded-opentype'), url('../fonts/map.woff2?v=4.7.0') format('woff2'), url('../fonts/map.svg?v=4.7.0#map') format('svg'); }
.again { background-image: url(../images/pin.png); }
`);
  for (const file of ['images/layers.png', 'images/pin.png', 'fonts/map.eot', 'fonts/map.woff2']) app.write(`node_modules/map/${file}`, file);
  app.write('node_modules/map/fonts/map.svg', SVG);
}
/** What the build says of a file that the sheet of an installed package cannot bring. */
const outside = 'is in no package of node_modules, and the sheet of an installed package can name no other file';
const ofApplication = 'is a file of your application, and the sheet of an installed package cannot name one';
const twoWays = 'For the sheet of an installed package there are two ways. Take the address out of it with a patch of the package, and name the file in a sheet of your own. Or keep the package in a folder of your own that node_modules links to: then its sheets can name any file of yours.';
const SVG = `<svg>${' '.repeat(2000)}</svg>`;
const [layers, pin, eot, svg, woff2] = [hashed('layers.png', 'images/layers.png'), hashed('pin.png', 'images/pin.png'), hashed('map.eot', 'fonts/map.eot'), hashed('map.svg', SVG), hashed('map.woff2', 'fonts/map.woff2')];
const MAP = [layers, pin, eot, svg, woff2].sort();

const page = (app: Application, script: string, extra: Partial<BuildConfig> = {}): BuildConfig => ({
  entryPoints: [{ entry: app.write('src/app.ts', script), outfile: 'app.js', ssr: false }], routes: { '/': { js: ['app'], css: [] } }, outputDir: app.dist, ...extra,
});
const entries = (app: Application, input: string | string[], extra: object = {}): BuildConfig =>
  page(app, 'document.title = "map";\n', { cssEntries: [{ input, outfile: 'main.css', ...extra }], routes: { '/': { js: ['app'], css: ['main'] } } });

afterEach(() => vi.unstubAllEnvs());

describe('the files that a sheet names', () => {
  it('come with the sheet of a package, in a page, in cssEntries and through Tailwind', async () => {
    const ways: [string, (app: Application) => BuildConfig][] = [
      ['a page', app => page(app, "import 'map/map.css';\n")],
      ['a page of a split graph', app => page(app, "import 'map/map.css';\n", { codeSplitting: true })],
      ['a part of a page that comes later', app => { app.write('src/later.ts', "import 'map/map.css';\nexport const later = 1;\n"); return page(app, "export const open = () => import('./later');\n", { codeSplitting: true }); }],
      ['cssEntries', app => entries(app, app.at('node_modules/map/map.css'))],
      ['a sheet of cssEntries that imports it', app => entries(app, app.write('src/main.css', '@import "map/map.css";\n.title { color: red; }\n'))],
      ['cssEntries with Tailwind', app => { tailwind(app); return entries(app, app.write('src/main.css', '@import "tailwindcss";\n@import "map/map.css";\n'), { tailwind: true }); }],
    ];
    for (const [way, config] of ways) {
      const app = application();
      map(app);
      const { manifest, sizes } = await from(app.root, () => build(config(app)));
      const [sheet] = manifest.routes['/'].css, css = app.text(sheet!);
      // Two sheets name the one pin, and it is there once.
      expect(brought(app), way).toEqual(MAP);
      for (const address of [layers, `${eot}?v=4.7.0`, `${eot}?#iefix&v=4.7.0`, `${svg}?v=4.7.0#map`, `${woff2}?v=4.7.0`]) expect(css, way).toMatch(new RegExp(`url\\(["']?/_assets/${address.replace(/[.?]/g, '\\$&')}["']?\\)`));
      expect(css.split(`/_assets/${pin}`), way).toHaveLength(3);
      for (const address of ['https://example.com/far.png', '#default#VML', '/static/own.png', '//example.com/host.png', 'data:image/gif;base64,R0lGODlhAQABAAAAACw=']) expect(css, way).toMatch(new RegExp(`url\\(["']?${address}["']?\\)`));
      for (const file of MAP) {
        expect(manifest.assets[file], `${way} ${file}`).toEqual({ immutable: true, integrity: sha384(readFileSync(join(app.dist, file))) });
        expect(app.text('sw.js')).toContain(JSON.stringify([`/_assets/${file}`, manifest.assets[file]!.integrity]));
      }
      // Compressed are those that are not already. A page preloads none of them, and they are in no figure of its size.
      expect(readdirSync(app.dist).filter(file => /\.(?:png|eot|svg|woff2)\.(?:br|gz)$/.test(file)), way).toEqual([`${svg}.br`, `${svg}.gz`]);
      const route = manifest.routes['/'];
      expect(route.fonts, way).toEqual([]);
      expect(route.total_size_br, way).toBe([...route.js, sheet!].reduce((total, file) => total + statSync(existsSync(join(app.dist, `${file}.br`)) ? join(app.dist, `${file}.br`) : join(app.dist, file)).size, 0));
      expect(sizes[0]!.sheetFiles, way).toEqual({ count: 5, raw: MAP.reduce((total, file) => total + statSync(join(app.dist, file)).size, 0) });
    }
  }, 60_000);

  it('are found from the file that says the address: several inputs, one name in two folders, one file by two paths, and rules that Tailwind makes one', async () => {
    for (const way of ['page', 'inputs', 'tailwind']) {
      const app = application();
      for (const name of ['one', 'two']) {
        app.write(`src/${name}/${name}.css`, `.${name} { background: url(./icon.png); }\n`);
        app.write(`src/${name}/icon.png`, name);
      }
      app.write('src/three.css', '.three { background: url(./two/../one/icon.png); }\n');
      const names = ['one/one', 'two/two', 'three'];
      if (way === 'tailwind') tailwind(app);
      const config = way === 'page' ? page(app, names.map(name => `import './${name}.css';\n`).join(''))
        : way === 'inputs' ? entries(app, names.map(name => app.at(`src/${name}.css`)))
          : entries(app, app.write('src/main.css', names.map(name => `@import "./${name}.css";\n`).join('')), { tailwind: true });
      const { manifest } = await from(app.root, () => build(config));
      const one = hashed('icon.png', 'one'), two = hashed('icon.png', 'two');
      expect(brought(app), way).toEqual([one, two].sort());
      const css = app.text(manifest.routes['/'].css[0]!).replaceAll(/["'\s;]/g, '');
      for (const [name, file] of [['one', one], ['two', two], ['three', one]]) expect(css, way).toContain(`.${name}{background:url(/_assets/${file})}`);
    }
  });

  it('are found behind spaces, brackets, quotes, escapes and capitals, in image-set() and in a value of its own, and not in a comment or a string', async () => {
    for (const way of ['page', 'inputs', 'tailwind']) {
      const app = application();
      const files = ['a b.png', 'c(1).png', "d'e.png", 'F.PNG', 'g.webp', 'h.avif', 'i.svg', 'ü.gif', '50%.jpg'];
      for (const file of files) app.write(`src/${file}`, file);
      const sheet = app.write('src/main.css', `/* url(./no.png) */
.a { background: url(a%20b.png); content: "url(./no.png)"; }
.b { background: url(a\\ b.png); }
.c { background: URL( "./c(1).png" ); }
.d { background: url("d'e.png"); }
.f { background: url(F.PNG); }
.g { background: image-set("g.webp" 1x, url(h.avif) 2x); }
.i { --icon: url(i.svg); }
.u { background: url(ü.gif); }
.v { background: url("50%.jpg"); }
${'/*#'} sourceMappingURL=main.css.map */
`);
      if (way === 'tailwind') tailwind(app);
      const { manifest } = await from(app.root, () => build(way === 'page' ? page(app, "import './main.css';\n") : entries(app, sheet, { tailwind: way === 'tailwind' })));
      const names = ['a-b.png', 'c-1-.png', 'd-e.png', 'f.png', 'g.webp', 'h.avif', 'i.svg', '-.gif', '50-.jpg'].map((name, i) => hashed(name, files[i]!));
      expect(brought(app), way).toEqual([...names].sort());
      const css = app.text(manifest.routes['/'].css[0]!);
      for (const name of names) expect(css, `${way} ${name}`).toContain(`/_assets/${name}`);
      expect(css, way).toContain('"url(./no.png)"');
    }
  });

  it('that are not there stop the build of a page with one message for all of them, and the output stays as it was', async () => {
    const app = application();
    app.write('src/page.css', '@import "./deep/deep.css";\n.a { color: red; }\n.b { background: url(./gone.png); }\n.c { background: url(./gone.png); }\n.d { background: url("../pictures/gone.png?v=1"); }\n');
    app.write('src/deep/deep.css', '\n\n.e { background: url(gone.woff2); }\n');
    const config = page(app, "import './page.css';\n", { cssEntries: [{ input: app.write('src/plain.css', '.f { background: url(./also-gone.png); }\n'), outfile: 'plain.css' }] });
    app.write('dist/manifest.json', 'the build before');
    await expect(from(app.root, () => build(config))).rejects.toThrow(`@getforma/build: a style sheet names a file that the build cannot take
  - src/deep/deep.css:3  gone.woff2: there is no file src/deep/gone.woff2
  - src/page.css:3, 4  ./gone.png: there is no file src/gone.png
  - src/page.css:5  ../pictures/gone.png?v=1: there is no file pictures/gone.png
  A relative address is a file beside the sheet that says it. Correct the address, or put the file there. An address that your server answers itself begins with a slash, as in url(/static/pin.png).`);
    expect(readdirSync(app.dist)).toEqual(['manifest.json']);
    expect(app.text('manifest.json')).toBe('the build before');
  });

  it('what built with 3.2 builds: what no file answers stays as it is written, and one warning says so', async () => {
    const app = application();
    app.write('src/pin.png', 'pin');
    app.write('src/tokens.css', ':root { --x: 1; }\n.deep { background: url(../pictures/deep.png); }\n');
    /** The sheet of the output, and the warnings about addresses, which the console has too. */
    const made = async (inputs: Record<string, string>): Promise<{ css: string; said: string[] }> => {
      const console_ = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const files = Object.entries(inputs).map(([file, text]) => app.write(file, text));
      const { manifest, warnings } = await from(app.root, () => build(entries(app, files)));
      const said = warnings.filter(warning => warning.startsWith('cssEntries'));
      expect(console_.mock.calls.flat().filter(line => String(line).includes('cssEntries'))).toEqual(said.map(line => `Warning: ${line}`));
      console_.mockRestore();
      return { css: app.text(manifest.routes['/'].css[0]!), said };
    };

    // Nothing in it has a file: every byte as it was, comments too. The server of the application has the picture.
    const served = '/* ours */\n@import "./gone.css";\n.b { background: url( ../images/pin.png ); }\n.c { background: url(../images/pin.png); }\n';
    const first = await made({ 'src/a.css': served });
    expect(first).toEqual({ css: served, said: [`cssEntries: the build has no file for these addresses, and leaves them as they are written
  - src/a.css:2  ./gone.css: there is no file src/gone.css. A browser will ask for /_assets/gone.css
  - src/a.css:3, 4  ../images/pin.png: there is no file images/pin.png. A browser will ask for /images/pin.png
  Where your server answers what the browser asks for, write that in the sheet, with its slash in front, and the build says nothing of it. Where it does not, correct the address, or put the file there.`] });
    // Written as the warning says, the build is silent.
    const silent = served.replaceAll('../images/', '/images/').replace('./gone.css', '/_assets/gone.css');
    expect(await made({ 'src/a.css': silent })).toEqual({ css: silent, said: [] });

    // Beside addresses that a file answers, in the sheet and in one that it imports: those alone are others now.
    const { css, said } = await made({
      'src/a.css': '@import "./tokens.css";\n@import "gone/theme.css";\n.a { background: url(pin.png); }\n',
      'src/b.css': '.b { background: url(../images/pin.png?v=1#x); }\n.c { background: image-set("gone.png" 1x); }\n',
    });
    for (const text of ['--x: 1', `.a{background:url(/_assets/${hashed('pin.png', 'pin')})}`, '"gone/theme.css"', 'url(../pictures/deep.png)', 'url(../images/pin.png?v=1#x)', 'url(gone.png) 1x']) expect(css).toContain(text);
    expect(said).toHaveLength(1);
    expect(said[0]!.split('\n').slice(1, -1)).toEqual([
      '  - src/a.css:2  gone/theme.css: there is no file src/gone/theme.css, and no installed package has it. A browser will ask for /_assets/gone/theme.css',
      '  - src/b.css:1  ../images/pin.png?v=1#x: there is no file images/pin.png. A browser will ask for /images/pin.png?v=1#x',
      '  - src/b.css:2  gone.png: there is no file src/gone.png. A browser will ask for /_assets/gone.png',
      '  - src/tokens.css:2  ../pictures/deep.png: there is no file pictures/deep.png. A browser will ask for /pictures/deep.png',
    ]);

    // An input with any ending is a sheet, and may import another of its kind.
    app.write('src/more.pcss', '.more { color: blue; }\n');
    const other = await made({ 'src/a.pcss': '@import "./more.pcss";\n.a { background: url(./pin.png); }\n.b { background: image-set("pin.png" 1x); }\n', 'src/plain': '.c { background: url(./pin.png); }\n' });
    expect(other.said).toEqual([]);
    expect(other.css).toMatch(/^\.more\{color:#?\w+\}/);
    expect(other.css.split(`/_assets/${hashed('pin.png', 'pin')}`)).toHaveLength(4);
    // No other file is one: what is imported is published.
    app.write('src/secret.env', 'KEY=1');
    const secret = await made({ 'src/a.css': '@import "./secret.env";\n.a { background: url(pin.png); }\n' });
    expect(secret.said[0]).toContain('src/a.css:1  ./secret.env: src/secret.env is no style sheet (.css). A browser will ask for /_assets/secret.env');
    expect(secret.css).not.toContain('KEY');
    expect(secret.css).toContain(hashed('pin.png', 'pin'));
  });

  it('have the bundler say what it finds in a sheet of cssEntries only where its output is what gets written', async () => {
    const app = application();
    app.write('src/pin.png', 'pin');
    const old = '.a { *zoom: 1; }\n.b { background: url(./pin.png); }\n.c { background: url(./gone.png); }\n';
    // The bundler writes to the console past this process, so the build runs in one of its own.
    const said = async (css: string): Promise<string> => {
      const { manifest, stderr } = await buildInChild(entries(app, app.write('src/old.css', css)), app.root, app.root);
      expect(manifest).toBeDefined();
      return stderr;
    };
    const left = await said(old.replace('./pin.png', './lost.png'));
    expect(left.trim().split('\n').filter(line => !line.startsWith('Warning: BUILD-809 no Cargo.lock'))).toEqual([
      'Warning: cssEntries: the build has no file for these addresses, and leaves them as they are written',
      expect.stringContaining('src/old.css:2  ./lost.png'), expect.stringContaining('src/old.css:3  ./gone.png'), expect.stringContaining('  Where your server answers'),
    ]);
    const bundled = await said(old);
    expect(bundled.split('[css-syntax-error]')).toHaveLength(2);
    expect(bundled).toMatch(/Expected identifier but found "\*"[^]*src\/old\.css:1/);
  }, 60_000);

  it('are shown from the folder of the build, whichever of its names the system gives for it', () => {
    // A link stands for the short name that Windows has for a folder, such as RUNNER~1 for runneradmin.
    const app = application(), short = application().at('short');
    symlinkSync(app.root, short, 'junction');
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(short);
    try {
      expect(shownPath(join(realpathSync.native(app.root), 'src/private.css'))).toBe('src/private.css');
      expect(shownPath(join(short, 'src/private.css'))).toBe('src/private.css');
    } finally { cwd.mockRestore(); }
  });

  it('are pictures and fonts, and a package can name files of packages alone, also not through a link', async () => {
    const app = application();
    app.write('secret.png', 'of the project');
    app.write('.env', 'KEY=1');
    app.write('node_modules/other/icon.png', 'of a package');
    const refused = async (sheet: string, address: string, reason: string): Promise<void> => {
      app.write(sheet, `.a { background: url("${address}"); }\n`);
      await expect(from(app.root, () => build(page(app, `import '../${sheet}';\n`))), address).rejects.toThrow(`${sheet}:1  ${address}: ${reason}`);
      expect(existsSync(app.dist), address).toBe(false);
      // In cssEntries it is left as it is, and brings nothing.
      const { manifest, warnings } = await from(app.root, () => build(entries(app, app.at(sheet))));
      expect(warnings.join('\n'), address).toContain(`${sheet}:1  ${address}: ${reason}. A browser will ask for /`);
      expect(app.text(manifest.routes['/'].css[0]!), address).toBe(readFileSync(app.at(sheet), 'utf8'));
      expect(brought(app), address).toEqual([]);
      rmSync(app.dist, { recursive: true });
    };
    const kinds = 'is neither a picture nor a font (png, jpg, jpeg, gif, webp, avif, svg, ico, cur, apng, bmp, woff2, woff, ttf, otf, eot)';
    await refused('src/own.css', '../.env', `.env ${kinds}`);
    await refused('src/own.css', '%2e%2e/.env', `.env ${kinds}`);
    await refused('src/own.css', '../package.json#a.png', `package.json ${kinds}`);
    await refused('src/own.css', '../node_modules', 'node_modules is not a file');
    await refused('src/own.css', 'a%00.png', 'src/a?.png cannot be read (ERR_INVALID_ARG_VALUE)');
    await refused('node_modules/map/map.css', '../../secret.png', `secret.png ${outside}`);
    symlinkSync(app.root, app.at('node_modules/map/root'), 'junction');
    await refused('node_modules/map/map.css', 'root/secret.png', `secret.png ${outside}`);
    if (process.platform !== 'win32' && process.getuid?.() !== 0) {
      chmodSync(app.write('src/closed.png', 'closed'), 0);
      await refused('src/own.css', 'closed.png', 'src/closed.png cannot be read (EACCES)');
    }

    app.write('node_modules/map/map.css', '.a { background: url(../other/icon.png); }\n');
    app.write('src/own.css', '.b { background: url(../secret.png); }\n');
    await from(app.root, () => build(page(app, "import 'map/map.css';\nimport './own.css';\n")));
    expect(brought(app)).toEqual([hashed('icon.png', 'of a package'), hashed('secret.png', 'of the project')].sort());
  });

  it('come from sheets of packages alone where a package imports them, in a page and in cssEntries, and the sheets of the application import what they like', async () => {
    const app = application();
    app.write('src/private.css', '.private { color: red; }\n');
    app.write('src/private.module.css', '.secret { color: red; }\n');
    app.write('src/own.css', '@import "./private.css";\n@import "map/map.css";\n');
    symlinkSync(app.at('src'), (app.write('node_modules/map/package.json', '{"name":"map","version":"1.0.0"}'), app.at('node_modules/map/linked')), 'junction');
    // A page that imports the package's sheet, and one whose own sheet does.
    for (const script of ["import 'map/map.css';\n", "import './own.css';\n"]) for (const address of ['../../src/private.css', 'linked/private.css']) {
      app.write('node_modules/map/map.css', `@import "${address}";\n.map { color: blue; }\n`);
      await expect(from(app.root, () => build(page(app, script))), address).rejects.toThrow(`node_modules/map/map.css:1  ${address}: src/private.css ${outside}`);
      expect(existsSync(app.dist)).toBe(false);
    }
    app.write('node_modules/map/map.module.css', '.map { composes: secret from "../../src/private.module.css"; }\n');
    await expect(from(app.root, () => build(page(app, "import { map } from 'map/map.module.css';\nconsole.log(map);\n")))).rejects.toThrow(`../../src/private.module.css: src/private.module.css ${outside}`);

    // In cssEntries it is left as it is written, as an import without a file is.
    app.write('src/pin.png', 'pin');
    app.write('node_modules/map/map.css', '@import "../../src/private.css";\n.map { color: blue; }\n');
    const made = async (css: string) => { const { manifest, warnings } = await from(app.root, () => build(entries(app, app.write('src/main.css', css)))); return { css: app.text(manifest.routes['/'].css[0]!), said: warnings.join('\n') }; };
    const left = await made('@import "map/map.css";\n.pin { background: url(pin.png); }\n');
    expect(left.said).toContain(`node_modules/map/map.css:1  ../../src/private.css: src/private.css ${outside}. A browser will ask for /src/private.css`);
    expect(left.css).toContain('.map{');
    expect(left.css).not.toContain('.private');

    // The application's own, a package that it links from its own folders, and one package from another.
    app.write('packages/theme/theme.css', '@import "../../src/private.css";\n.theme { color: green; }\n');
    symlinkSync(app.at('packages/theme'), app.at('node_modules/theme'), 'junction');
    app.write('node_modules/map/below/map.css', '.below { color: blue; }\n');
    app.write('node_modules/other/other.css', '.other { color: blue; }\n');
    app.write('node_modules/map/map.css', '@import "./below/map.css";\n@import "../other/other.css";\n');
    app.write('src/own.css', '@import "./private.css";\n@import "map/map.css";\n@import "theme/theme.css";\n');
    const all = ['.private{', '.theme{', '.below{', '.other{'];
    const { manifest } = await from(app.root, () => build(page(app, "import './own.css';\n")));
    for (const rule of all) expect(app.text(manifest.routes['/'].css[0]!)).toContain(rule);
    const entry = await made('@import "./own.css";\n');
    expect(entry.said).not.toContain('cssEntries');
    for (const rule of all) expect(entry.css).toContain(rule);
  });

  /**
   * The package `map` in the layouts of the installers, as real ones have it. `link` gives `map` a package from another
   * folder by a name, as a workspace does. `beside` is whether `../other/` leads from one package to the next.
   */
  const LAYOUTS: Record<string, { beside: boolean; install: (app: Application, link?: [name: string, folder: string]) => void }> = {
    npm: { beside: true, install: (app, link) => lay(app, name => `node_modules/${name}`, 'node_modules', link) },
    pnpm: { beside: true, install: (app, link) => lay(app, name => `node_modules/.pnpm/${name.replace('/', '+')}@1.0.0/node_modules/${name}`, 'node_modules/.pnpm/map@1.0.0/node_modules', link) },
    'the store of pnpm for a whole computer': { beside: true, install: (app, link) => lay(app, name => `store/links/${name}/1.0.0/node_modules/${name}`, 'store/links/map/1.0.0/node_modules', link) },
    "Plug'n'Play": { beside: false, install: (app, link) => {
      const folder = (name: string): string => `.yarn/unplugged/${name.replace('/', '-')}-npm-1.0.0/node_modules/${name}/`;
      lay(app, folder, undefined);
      const names = ['map', 'other', '@scope/other'];
      const all = [...names.map(name => [name, folder(name)]), ...(link ? [[link[0], `${link[1]}/`]] : [])] as [string, string][];
      const dependencies = all.map(([name]) => [name, 'npm:1.0.0']);
      // The bundler reads this file.
      app.write('.pnp.data.json', JSON.stringify({
        __info: [], dependencyTreeRoots: [{ name: 'app', reference: 'workspace:.' }], enableTopLevelFallback: false, ignorePatternData: null, fallbackExclusionList: [], fallbackPool: [],
        packageRegistryData: [[null, [[null, { packageLocation: './', packageDependencies: dependencies, linkType: 'SOFT' }]]],
          ...all.map(([name, location]) => [name, [['npm:1.0.0', { packageLocation: `./${location}`, packageDependencies: dependencies, linkType: 'HARD' }]]])],
      }));
      if (link) app.write('yarn.json', JSON.stringify(all.map(([name, location]) => [name, app.at(location)])));
    } },
  };
  /** Yarn puts this function into `node:module`, for what runs under it. An installed package is known without it. */
  const yarn = (app: Application): string => !existsSync(app.at('yarn.json')) ? '' : `import nodeModule from 'node:module';
    const folders = new Map(${readFileSync(app.at('yarn.json'), 'utf8')});
    nodeModule.findPnpApi = () => ({ resolveToUnqualified: name => { if (!folders.has(name)) throw new Error(name); return folders.get(name); } });`;
  /** What the build wrote as the sheet of the page, or its refusal, and what it says of `cssEntries`. */
  const built = async (app: Application, config: BuildConfig): Promise<{ text: string; said: string }> => {
    rmSync(app.dist, { recursive: true, force: true });
    const sheet = (manifest: AssetManifest): string => app.text(manifest.routes['/'].css[0]!);
    // The bundler looks for the file of Plug'n'Play once, from the folder in which its process started.
    if (existsSync(app.at('.pnp.data.json'))) {
      const { manifest, message, stderr } = await buildInChild(config, app.root, app.root, yarn(app));
      return { text: manifest ? sheet(manifest) : message!, said: /^Warning: (cssEntries[^]*?)(?=\nWarning: |$(?![^]))/m.exec(stderr.trimEnd())?.[1] ?? '' };
    }
    return from(app.root, () => build(config)).then(
      ({ manifest, warnings }) => ({ text: sheet(manifest), said: warnings.filter(each => each.startsWith('cssEntries')).join('\n') }),
      (error: Error) => ({ text: error.message, said: '' }));
  };
  /** Plug'n'Play knows a sheet by its path, and a folder for temporary files can be a link or have a short name. */
  const REAL = realpathSync.native(tmpdir());
  /** `folder` has the place of each package, and `links` is the folder from which `map` finds the others, where it is another. */
  function lay(app: Application, folder: (name: string) => string, links: string | undefined, link?: [name: string, folder: string]): void {
    const linked = (at: string, to: string): void => { if (existsSync(app.at(at))) return; mkdirSync(dirname(app.at(at)), { recursive: true }); symlinkSync(app.at(to), app.at(at), 'junction'); };
    for (const name of ['other', '@scope/other']) {
      const rule = name.replace(/\W/g, '');
      app.write(`${folder(name)}/package.json`, JSON.stringify({ name, version: '1.0.0', main: 'other.css', style: 'other.css' }));
      app.write(`${folder(name)}/other.css`, `.${rule} { background: url(./other.png); }\n`);
      app.write(`${folder(name)}/other.png`, name);
      app.write(`${folder(name)}/other.module.css`, `.its { --of: ${rule}; }\n`);
      if (links !== undefined) linked(`${links}/${name}`, folder(name));
    }
    app.write(`${folder('map')}/package.json`, '{"name":"map","version":"1.0.0"}');
    if (links !== undefined) linked('node_modules/map', folder('map'));
    if (links !== undefined && link) linked(`${links}/${link[0]}`, link[1]);
  }
  /** Writes a sheet of `map`, wherever the layout has it. */
  const inMap = (app: Application, file: string, css: string): void => {
    const folder = ['node_modules/map', '.yarn/unplugged/map-npm-1.0.0/node_modules/map'].find(each => existsSync(app.at(each)))!;
    app.write(`${folder}/${file}`, css);
  };
  /** The sheet of `map` with this one line in front, in a page and in `cssEntries`: the output's sheet, or what the build says. */
  const both = async (app: Application, line: string): Promise<{ page: string; entries: string; said: string }> => {
    inMap(app, 'map.css', `${line}\n.map { color: blue; }\n`);
    app.write('src/pin.png', 'pin');
    const ofPage = (await built(app, page(app, "import 'map/map.css';\n"))).text;
    const ofEntries = await built(app, entries(app, app.write('src/main.css', '@import "map/map.css";\n.pin { background: url(pin.png); }\n')));
    return { page: ofPage, entries: ofEntries.text, said: ofEntries.said };
  };
  const composed = async (app: Application, address: string): Promise<string> => {
    inMap(app, 'map.module.css', `.map { composes: its from "${address}"; }\n`);
    return (await built(app, page(app, "import { map } from 'map/map.module.css';\nconsole.log(map);\n"))).text;
  };

  it.each(Object.entries(LAYOUTS))('come from an installed package by its name, with a scope and without, and by the path to it, as %s lays packages out', async (_, { beside, install }) => {
    for (const [name, rule] of [['other', 'other'], ['@scope/other', 'scopeother']] as const) {
      const app = application(REAL);
      install(app);
      const picture = `url(/_assets/${hashed('other.png', name)})`;
      for (const address of [name, `${name}/other.css`, ...(beside ? [`../${name}/other.css`] : [])]) {
        const made = await both(app, `@import "${address}";`);
        for (const way of [made.page, made.entries]) for (const text of [`.${rule}{background:${picture}}`, '.map{']) expect(way, address).toContain(text);
        expect(made.said, address).toBe('');
      }
      for (const address of [`${name}/other.module.css`, ...(beside ? [`../${name}/other.module.css`] : [])]) expect(await composed(app, address), address).toContain(`--of: ${rule}`);
      if (beside) expect((await both(app, `.own { background: url(../${name}/other.png); }`)).page).toContain(`.own{background:${picture}}`);
    }
  }, 60_000);

  it.each(Object.entries(LAYOUTS))('come from a package of the workspace that the application links, inside its folder or outside, as %s lays packages out', async (layout, { beside, install }) => {
    const app = application(REAL);
    app.write('packages/tokens/package.json', '{"name":"@acme/tokens","version":"1.0.0","main":"tokens.css"}');
    app.write('packages/tokens/tokens.css', '@import "../../src/more.css";\n.tokens { background: url(./tokens.png); }\n');
    app.write('packages/tokens/tokens.png', 'tokens');
    app.write('packages/tokens/tokens.module.css', '.its { --of: tokens; }\n');
    app.write('src/more.css', '.more { color: red; }\n');
    install(app, ['@acme/tokens', 'packages/tokens']);
    const picture = `url(/_assets/${hashed('tokens.png', 'tokens')})`;
    for (const address of ['@acme/tokens', '@acme/tokens/tokens.css', ...(beside ? ['../@acme/tokens/tokens.css'] : [])]) {
      const made = await both(app, `@import "${address}";`);
      // What the package imports is its own matter, as what the application's sheets do.
      for (const way of [made.page, made.entries]) for (const text of [`.tokens{background:${picture}}`, '.map{', '.more{']) expect(way, address).toContain(text);
      expect(made.said, address).toBe('');
    }
    for (const address of ['@acme/tokens/tokens.module.css', ...(beside ? ['../@acme/tokens/tokens.module.css'] : [])]) expect(await composed(app, address), address).toContain('--of: tokens');
    if (beside) expect((await both(app, '.own { background: url(../@acme/tokens/tokens.png); }')).page).toContain(`.own{background:${picture}}`);

    // A link inside of that package leads out of it. Plug'n'Play has the folder from Yarn, and the others from the link.
    symlinkSync(app.at('src'), app.at('packages/tokens/out'), 'junction');
    const out = await both(app, '@import "@acme/tokens/out/more.css";');
    expect(out.page, layout).toContain(`@acme/tokens/out/more.css: src/more.css ${outside}`);
    expect(out.said, layout).toContain(`@acme/tokens/out/more.css: src/more.css ${outside}`);
    expect(out.entries, layout).not.toContain('.more{');
  }, 60_000);

  it.each(Object.entries(LAYOUTS))("are never the application's own, by whatever name it is linked, as %s lays packages out", async (_, { beside, install }) => {
    const app = application(REAL);
    app.write('src/private.css', '.private { color: red; }\n');
    app.write('src/private.module.css', '.its { --of: private; }\n');
    app.write('src/private.png', 'private');
    install(app, ['@acme/web', '.']);
    for (const address of ['@acme/web/src/private.css', ...(beside ? ['../@acme/web/src/private.css'] : [])]) {
      const made = await both(app, `@import "${address}";`);
      expect(made.page, address).toContain(`map.css:1  ${address}: src/private.css ${ofApplication}`);
      expect(made.said, address).toContain(`map.css:1  ${address}: src/private.css ${ofApplication}. A browser will ask for /`);
      expect(made.entries, address).toContain('.map{');
      expect(made.entries, address).not.toContain('.private');
    }
    expect(await composed(app, '@acme/web/src/private.module.css')).toContain(`@acme/web/src/private.module.css: src/private.module.css ${ofApplication}`);
    if (beside) expect((await both(app, '.own { background: url(../@acme/web/src/private.png); }')).page).toContain(`src/private.png ${ofApplication}`);
  }, 60_000);

  it.each(Object.entries(LAYOUTS))('are not in a folder that is no package or is above the application, which a dependency of an installed package can link, as %s lays packages out', async (layout, { beside, install }) => {
    // `"its": "file:../../src"` among the dependencies of `map`: npm and pnpm link that folder beside it, and Yarn knows it by the name.
    const cases: [why: string, folder: string, prepare: (app: Application, home: Application) => void, shown: string, reason: string][] = [
      ['the source', 'src', () => {}, 'src', outside],
      ['the source, where it says what its modules are', 'src', app => app.write('src/package.json', '{"type":"module"}'), 'src', ofApplication],
      ['a folder above, which is a package', '..', () => {}, '..', outside],
      ['a folder above, which is none', '..', (_, home) => rmSync(home.at('package.json')), '..', outside],
      ['a folder beside', '../pictures', () => {}, '../pictures', outside],
    ];
    for (const [why, folder, prepare, shown, reason] of cases) {
      const home = application(REAL), app = application(home.root);
      app.write(`${folder}/private.css`, '.private { color: red; }\n');
      app.write(`${folder}/private.module.css`, '.its { --of: private; }\n');
      app.write(`${folder}/private.png`, 'private');
      prepare(app, home);
      install(app, ['its', folder]);
      for (const address of ['its/private.css', ...(beside ? ['../its/private.css'] : [])]) {
        const made = await both(app, `@import "${address}";`);
        expect(made.page, `${why}: ${address}`).toContain(`map.css:1  ${address}: ${shown}/private.css ${reason}`);
        expect(made.said, `${why}: ${address}`).toContain(`map.css:1  ${address}: ${shown}/private.css ${reason}`);
        expect(made.entries, `${why}: ${address}`).toContain('.map{');
        expect(made.entries, `${why}: ${address}`).not.toContain('.private{');
      }
      expect(await composed(app, 'its/private.module.css'), why).toContain(`its/private.module.css: ${shown}/private.module.css ${reason}`);
      if (!beside) continue;
      const picture = await both(app, '.own { background: url(../its/private.png); }');
      expect(picture.page, why).toContain(`../its/private.png: ${shown}/private.png ${reason}`);
      expect(picture.said, why).toContain(`../its/private.png: ${shown}/private.png ${reason}`);
      expect(brought(app), why).toEqual([hashed('pin.png', 'pin')]);
    }
  }, 120_000);

  it('are not behind a link that a package has in a node_modules of its own', async () => {
    const app = application();
    LAYOUTS.npm!.install(app);
    app.write('src/private.css', '.private { color: red; }\n');
    app.write('src/private.png', 'private');
    // Yarn unpacks such a link out of an archive.
    mkdirSync(app.at('node_modules/map/node_modules'));
    symlinkSync(app.at('src'), app.at('node_modules/map/node_modules/its'), 'junction');
    for (const [line, file] of [['@import "its/private.css";', 'private.css'], ['@import "./node_modules/its/private.css";', 'private.css'], ['.own { background: url(node_modules/its/private.png); }', 'private.png']] as const) {
      const made = await both(app, line);
      for (const way of [made.page, made.said]) expect(way, line).toContain(`src/${file} ${outside}`);
      expect(made.entries, line).not.toContain('.private{');
      expect(brought(app), line).toEqual([hashed('pin.png', 'pin')]);
    }
  });

  it("are not the application's own either where the build runs above it, or the whole repository is linked", async () => {
    const app = application();
    const web = app.at('apps/web');
    app.write('apps/web/package.json', '{"name":"web","type":"module"}');
    app.write('apps/web/src/package.json', '{"type":"module"}');
    app.write('apps/web/src/private.css', '.private { color: red; }\n');
    app.write('apps/web/styles/private.css', '.private { color: red; }\n');
    app.write('packages/admin/package.json', '{"name":"admin","version":"1.0.0"}');
    app.write('packages/admin/admin.css', '.admin { color: red; }\n');
    app.write('node_modules/map/package.json', '{"name":"map","version":"1.0.0"}');
    for (const [name, folder] of [['web', web], ['admin', app.at('packages/admin')], ['repository', app.root]]) symlinkSync(folder!, app.at(`node_modules/${name}`), 'junction');
    const entry = app.at('apps/web/src/app.ts');
    const made = (folder: string, script: string) => { app.write('apps/web/src/app.ts', script); return from(folder, () => build({ ...page(app, ''), entryPoints: [{ entry, outfile: 'app.js', ssr: false }] })); };
    for (const folder of [web, app.root]) {
      for (const address of ['web/src/private.css', 'web/styles/private.css', 'repository/apps/web/src/private.css']) {
        app.write('node_modules/map/map.css', `@import "${address}";\n.map { color: blue; }\n`);
        await expect(made(folder, "import 'map/map.css';\n"), address).rejects.toThrow(`${address}: ${folder === web ? '' : 'apps/web/'}${/\w+\/private\.css$/.exec(address)![0]} ${ofApplication}`);
        expect(existsSync(app.dist), address).toBe(false);
      }
      app.write('node_modules/map/map.css', '@import "admin/admin.css";\n.map { color: blue; }\n');
      // The application names all of them as it likes.
      const { manifest } = await made(folder, "import 'web/src/private.css';\nimport 'map/map.css';\n");
      for (const rule of ['.private{', '.admin{']) expect(app.text(manifest.routes['/'].css[0]!)).toContain(rule);
      rmSync(app.dist, { recursive: true });
    }
    // Its entry can be in another package, and it is still the one where the build runs.
    app.write('node_modules/map/map.css', '@import "web/src/private.css";\n');
    app.write('packages/pages/package.json', '{"name":"pages","type":"module"}');
    const elsewhere = app.write('packages/pages/app.ts', "import 'map/map.css';\n");
    await expect(from(web, () => build({ ...page(app, ''), entryPoints: [{ entry: elsewhere, outfile: 'app.js', ssr: false }] }))).rejects.toThrow(`src/private.css ${ofApplication}`);
  });

  it("are not those of another project's packages, by a path, by a link or by the map of a package", async () => {
    const app = application();
    LAYOUTS.npm!.install(app);
    app.write('elsewhere/node_modules/far/far.css', '.far { color: red; }\n');
    app.write('elsewhere/node_modules/far/far.png', 'far');
    symlinkSync(app.at('elsewhere/node_modules/far'), app.at('node_modules/map/vendor'), 'junction');
    // The bundler follows this map for a name too.
    app.write('node_modules/map/package.json', '{"name":"map","version":"1.0.0","browser":{"mapped":"../../elsewhere/node_modules/far/far.css"}}');
    for (const address of ['../../elsewhere/node_modules/far/far.css', '../../elsewhere/node_modules/far/far', 'vendor/far.css', './vendor/far.css', 'mapped']) {
      expect((await both(app, `@import "${address}";`)).page, address).toContain(`${address}: elsewhere/node_modules/far/far.css ${outside}`);
    }
    for (const address of ['../../elsewhere/node_modules/far/far.png', 'vendor/far.png']) {
      expect((await both(app, `.far { background: url(${address}); }`)).page, address).toContain(`${address}: elsewhere/node_modules/far/far.png ${outside}`);
    }
  });

  it.each(Object.entries(LAYOUTS))('come by the name of their package, and not by every alias that another package has for it, as %s lays packages out', async (layout, { install }) => {
    const app = application(REAL);
    app.write('packages/tokens/package.json', '{"name":"tokens","version":"1.0.0"}');
    app.write('packages/tokens/tokens.css', '.tokens { color: red; }\n');
    install(app, ['tokens', 'packages/tokens']);
    inMap(app, 'own.css', '.own { color: red; }\n');
    inMap(app, 'package.json', JSON.stringify({
      name: 'map', version: '1.0.0',
      imports: { '#own': './own.css', '#other': 'other/other.css', '#tokens': 'tokens/tokens.css' },
      browser: { 'its-own': './own.css', 'its-other': 'other/other.css', 'its-tokens': 'tokens/tokens.css' },
    }));
    // Nothing but its place shows that the file behind an alias is a package's. So the changelog and the README name those that stop.
    const stopped = ['#tokens', 'its-tokens', ...({ 'the store of pnpm for a whole computer': ['#other', 'its-other'], "Plug'n'Play": ['#other'] }[layout] ?? [])];
    for (const name of ['own', 'other', 'tokens']) {
      const named = await both(app, `@import "${name === 'own' ? './own.css' : `${name}/${name}.css`}";`);
      for (const way of [named.page, named.entries]) expect(way, name).toContain(`.${name}{`);
      expect(named.said, name).toBe('');
      for (const alias of [`#${name}`, `its-${name}`]) {
        const made = await both(app, `@import "${alias}";`), isStopped = stopped.includes(alias);
        const refusal = new RegExp(`map\\.css:1  ${alias}: \\S*/${name}\\.css ${outside}`);
        if (isStopped) expect(made.page, alias).toMatch(refusal);
        else expect(made.page, alias).toContain(`.${name}{`);
        // In cssEntries an address that begins with # has always stayed as it is written.
        const isLeft = isStopped || alias.startsWith('#');
        expect(made.entries.includes(`.${name}{`), alias).toBe(!isLeft);
        expect(made.entries.includes(`@import"${alias}"`), alias).toBe(isLeft);
        if (isStopped && !alias.startsWith('#')) expect(made.said, alias).toMatch(refusal);
      }
    }
  }, 60_000);

  it('that a package cannot bring have a message of their own, and both ways that it names work', async () => {
    const app = application();
    app.write('src/private.css', '.private { color: red; }\n');
    LAYOUTS.npm!.install(app);
    const made = await both(app, '@import "../../src/private.css";');
    expect(made.page).toBe(`@getforma/build: a style sheet names a file that the build cannot take\n  - node_modules/map/map.css:1  ../../src/private.css: src/private.css ${outside}\n  ${twoWays}`);
    expect(made.said).toBe(`cssEntries: the build has no file for these addresses, and leaves them as they are written\n  - node_modules/map/map.css:1  ../../src/private.css: src/private.css ${outside}. A browser will ask for /src/private.css\n  ${twoWays}`);
    // Beside an address of another kind each has its own.
    const mixed = await both(app, '@import "../../src/private.css";\n.gone { background: url(gone.png); }');
    expect(mixed.page).toMatch(/\n {2}A relative address is a file beside the sheet[^\n]+\n {2}For the sheet of an installed package there are two ways\./);
    expect(mixed.said).toMatch(/\n {2}Where your server answers[^\n]+\n {2}For the sheet of an installed package there are two ways\./);
    // On a save in watch mode the bundler has it, at the place of the address.
    const saved = esbuild.build({ entryPoints: [app.at('node_modules/map/map.css')], bundle: true, write: false, logLevel: 'silent', plugins: [new SheetFiles(undefined, []).plugin()] });
    await expect(saved).rejects.toMatchObject({ errors: [{ text: `../../src/private.css: ${shownPath(realpathSync.native(app.at('src/private.css')))} ${outside}. ${twoWays}`, location: { line: 1 } }, { text: expect.stringMatching(/^url\(gone\.png\): there is no file [^ ]+gone\.png$/) }] });

    app.write('src/own.css', '@import "./private.css";\n');
    app.write('node_modules/map/map.css', '.map { color: blue; }\n');
    const css = async (script: string) => app.text((await from(app.root, () => build(page(app, script)))).manifest.routes['/'].css[0]!);
    expect(await css("import './own.css';\nimport 'map/map.css';\n")).toMatch(/\.private\{[^]*\.map\{/);
    rmSync(app.at('node_modules/map'), { recursive: true });
    app.write('packages/map/map.css', '@import "../../src/private.css";\n.map { color: blue; }\n');
    symlinkSync(app.at('packages/map'), app.at('node_modules/map'), 'junction');
    expect(await css("import 'map/map.css';\n")).toMatch(/\.private\{[^]*\.map\{/);
  });

  it('come from a package that is a link to another node_modules, as every one of pnpm is', async () => {
    const app = application();
    // The store that pnpm has for all applications of a computer: no folder above a sheet has the other package in its own.
    const map = 'store/map/1.0.0/node_modules', other = 'store/other/1.0.0/node_modules/other';
    app.write(`${map}/map/map.css`, '@import "other/other.css";\n.map { color: blue; }\n');
    app.write(`${other}/package.json`, '{"name":"other","version":"1.0.0"}');
    app.write(`${other}/other.css`, '.other { background: url(./other.png); }\n');
    app.write(`${other}/other.png`, 'other');
    symlinkSync(app.at(other), app.at(`${map}/other`), 'junction');
    symlinkSync(app.at(`${map}/map`), app.at('node_modules/map'), 'junction');
    const { manifest } = await from(app.root, () => build(page(app, "import 'map/map.css';\n")));
    expect(app.text(manifest.routes['/'].css[0]!)).toContain(`.other{background:url(/_assets/${hashed('other.png', 'other')})}`);
  });

  it('come from a package above the application too, as in a repository of several', async () => {
    const app = application();
    app.write('apps/web/node_modules/map/map.css', '@import "other/other.css";\n.map { color: blue; }\n');
    app.write('node_modules/other/other.css', '.other { background: url(./other.png); }\n');
    app.write('node_modules/other/other.png', 'other');
    const entry = app.write('apps/web/src/app.ts', "import 'map/map.css';\n");
    const { manifest } = await from(app.at('apps/web'), () => build({ ...page(app, ''), entryPoints: [{ entry, outfile: 'app.js', ssr: false }] }));
    expect(app.text(manifest.routes['/'].css[0]!)).toContain(`.other{background:url(/_assets/${hashed('other.png', 'other')})}`);
  });

  it('are no second copy of a font that fontDir copies, which an address has always reached by its name', async () => {
    const app = application();
    app.write('src/fonts/inter.woff2', 'inter');
    app.write('src/fonts/mono.woff2', 'mono');
    const fontDir = app.at('src/fonts');
    const rules = '@font-face { font-family: a; src: url(inter.woff2); }\n@font-face { font-family: b; src: url("./mono.woff2"), url(/_assets/mono.woff2); }\n';
    const sheet = app.write('src/styles/main.css', rules);
    const { manifest } = await build({ ...entries(app, sheet), fontDir });
    // Every byte as before: the font is beside the sheet in the output.
    expect(app.text(manifest.routes['/'].css[0]!)).toBe(rules);
    expect(brought(app)).toEqual(['inter.woff2', 'mono.woff2']);
    // Found beside the sheet, it is the copy that the page preloads, and not a second file.
    app.write('src/styles/main.css', '@font-face { font-family: a; src: url(../fonts/inter.woff2); }\n');
    const second = await build({ ...entries(app, sheet), fontDir });
    expect(app.text(second.manifest.routes['/'].css[0]!)).toBe('@font-face{font-family:a;src:url(/_assets/inter.woff2)}\n');
    expect(brought(app)).toEqual(['inter.woff2', 'mono.woff2']);
    expect(second.manifest.routes['/'].fonts).toEqual(['inter.woff2', 'mono.woff2']);
    // A package's own file goes before a copy of the same name.
    app.write('src/styles/inter.woff2', 'another inter');
    app.write('src/styles/main.css', rules);
    await build({ ...entries(app, sheet), fontDir });
    expect(brought(app)).toEqual([hashed('inter.woff2', 'another inter'), 'inter.woff2', 'mono.woff2'].sort());
  });

  it('of the build before stay for its open tabs, and a changed picture changes the identity of the build', async () => {
    const app = application();
    app.write('src/map.css', '.pin { background: url(./pin.png); }\n@font-face { font-family: a; src: url(a.woff2); }\n');
    app.write('src/pin.png', 'before');
    app.write('src/a.woff2', 'font');
    const config = page(app, "import './map.css';\n");
    const first = await build({ ...config, outputDir: app.at('release-1') });
    app.write('src/pin.png', 'after');
    const second = await build({ ...config, previousDist: app.at('release-1') });
    expect(second.manifest.build).not.toBe(first.manifest.build);
    const old = hashed('pin.png', 'before'), now = hashed('pin.png', 'after'), font = hashed('a.woff2', 'font');
    expect(brought(app)).toEqual([old, now, font].sort());
    expect(second.manifest.assets[old]).toEqual({ ...first.manifest.assets[old], retained: true });
    expect(second.manifest.assets[now]!.retained).toBeUndefined();
    // The worker of this build answers a tab of the last one too, and no page preloads a font of either.
    for (const file of [old, now]) expect(app.text('sw.js')).toContain(`"/_assets/${file}"`);
    app.write('src/map.css', '.pin { background: url(./pin.png); }\n');
    const third = await build({ ...config, outputDir: app.at('release-3'), previousDist: app.at('dist') });
    expect(third.manifest.assets[font]!.retained).toBe(true);
    expect(third.manifest.routes['/'].fonts).toEqual([]);
  });

  it('are in one line of the report, and a worker that has none is the one of before', async () => {
    const app = application();
    app.write('src/map.css', '.pin { background: url(./pin.png); }\n');
    app.write('src/pin.png', 'x'.repeat(1234));
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args) => { lines.push(...args.join(' ').split('\n')); });
    const line = '      pictures and fonts that its sheets name: 1, 1,234 B in all; not counted, a browser loads those that the page shows. sw.js keeps at most 64 of an application, each with a row of about 60 B gzip that counts in the JavaScript of every route that has any';
    await build(page(app, "import './map.css';\n"));
    expect(lines.filter(each => each.includes('pictures and fonts'))).toEqual([line]);
    expect(JSON.parse(app.text('size-report.json')).routes[0].sheetFiles).toEqual({ count: 1, raw: 1234 });
    expect(app.text('sw.js')).toContain('cache.match(url.pathname)');
    lines.length = 0;
    await build(page(app, 'document.title = "none";\n'));
    expect(lines.filter(each => each.includes('pictures and fonts'))).toEqual([]);
    expect(app.text('size-report.json')).not.toContain('sheetFiles');
    expect(app.text('sw.js')).toContain('cache.match(request)');
    expect(app.text('sw.js')).not.toMatch(/image|font/);
  });

  it('have a row each in the worker, which is JavaScript of every route: 64 at the most, the fonts first, and the number of the report is right', async () => {
    const app = application();
    const sheet = (count: number, fonts = ''): void => {
      app.write('src/flags.css', Array.from({ length: count }, (_, i) => `.f${i} { background: url(./f/${i}.svg); }\n`).join('') + fonts);
      for (let i = 0; i < count; i++) app.write(`src/f/${i}.svg`, `<svg id="${i}"/>`);
    };
    const made = (error = 76_800) => build(page(app, "import './flags.css';\n", { sizeBudgets: { version: 1, routes: { '/': { javascript: { error } } } } }));
    // A limit of its own is what an application may set. This repository's own policy, which CI sets, does not listen to one.
    vi.stubEnv('FORMA_SIZE_POLICY', 'application');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    sheet(1);
    const one = (await made()).sizes[0]!.worker.gzip;
    sheet(51);
    const many = (await made()).sizes[0]!.worker.gzip;
    expect((many - one) / 50).toBeGreaterThan(55);
    expect((many - one) / 50).toBeLessThan(65);

    // A sheet with 200 flags, and behind them two fonts. All of it is written and named, and the worker keeps 64.
    for (const font of ['a.woff2', 'b.ttf']) app.write(`src/${font}`, font);
    sheet(200, '@font-face { font-family: a; src: url(a.woff2), url(b.ttf); }\n');
    const { manifest, sizes } = await made();
    const written = Object.keys(manifest.assets).filter(file => /\.(?:svg|woff2|ttf)$/.test(file));
    expect(written).toHaveLength(202);
    const kept = written.filter(file => app.text('sw.js').includes(`/_assets/${file}`));
    expect(kept).toHaveLength(64);
    // The fonts, and of the pictures those that the sheet names first.
    const first = [hashed('a.woff2', 'a.woff2'), hashed('b.ttf', 'b.ttf'), ...Array.from({ length: 62 }, (_, i) => hashed(`${i}.svg`, `<svg id="${i}"/>`))];
    expect(kept.sort()).toEqual(first.sort());
    expect(sizes[0]!.worker.gzip - one).toBeLessThan(63 * 65);
    await expect(made(5000)).rejects.toThrow(/BUILD-819 .*, the largest parts \(estimated\) sw\.js \(with a row for each of 64 pictures and fonts that style sheets name\) 5,\d{3} B, /);
  }, 60_000);

  it('have one name whatever the case of an address, and it is the name of the file that is there', async () => {
    const app = application();
    // One file where the system ignores case, and two with one content where it does not.
    for (const file of ['src/img/Pin.png', 'src/img/pin.png']) app.write(file, 'pin');
    for (const file of ['src/fonts/Inter.woff2', 'src/fonts/inter.woff2']) app.write(file, 'inter');
    app.write('src/main.css', '.a { background: url(img/Pin.png); }\n.b { background: url(img/pin.png); }\n@font-face { font-family: a; src: url(fonts/inter.woff2); }\n');
    const { manifest } = await build({ ...entries(app, app.at('src/main.css')), fontDir: app.at('src/fonts') });
    const named = [...app.text(manifest.routes['/'].css[0]!).matchAll(/\/_assets\/([^)"']+)/g)].map(([, name]) => name!);
    expect(named.slice(0, 2)).toEqual([hashed('pin.png', 'pin'), hashed('pin.png', 'pin')]);
    expect(named).toHaveLength(3);
    const there = readdirSync(app.dist);
    for (const name of named) {
      expect(there, name).toContain(name);
      expect(Object.keys(manifest.assets)).toContain(name);
    }
    // A copy that is found by its name alone is found by that name exactly, on every system.
    const sheet = app.write('src/styles/other.css', '@font-face { font-family: a; src: url(INTER.woff2); }\n');
    const { warnings } = await build({ ...entries(app, sheet), fontDir: app.at('src/fonts') });
    expect(warnings.join('\n')).toContain('INTER.woff2: there is no file');
  });

  it('leave every address that is not relative as it is, beside one that is', async () => {
    const addresses = ['?x', '#x', '?x#y', '/static/a.png', '//example.com/a.png', 'https://example.com/a.png', 'data:image/gif;base64,R0lGODlhAQABAAAAACw=', 'about:invalid', 'blob:x'];
    for (const way of ['page', 'inputs']) {
      const app = application();
      app.write('src/pin.png', 'pin');
      const sheet = app.write('src/main.css', addresses.map((address, i) => `.a${i} { background: url("${address}"); }\n`).join('') + '.pin { background: url(pin.png); }\n');
      const { manifest } = await build(way === 'page' ? page(app, "import './main.css';\n") : entries(app, sheet));
      const css = app.text(manifest.routes['/'].css[0]!).replaceAll(/["']/g, '');
      addresses.forEach((address, i) => expect(css, `${way} ${address}`).toContain(`.a${i}{background:url(${address})}`));
      expect(brought(app), way).toEqual([hashed('pin.png', 'pin')]);
    }
  });

  it('leave the class names of a module in cssEntries as they are, with image-set() too, and a page has its own', async () => {
    const app = application();
    app.write('src/a.png', 'a');
    app.write('src/card.module.css', '.card { background: image-set("a.png" 1x); }\n.plain { background: url(a.png); }\n');
    for (const input of [app.at('src/card.module.css'), app.write('src/main.css', '@import "./card.module.css";\n')]) {
      const { manifest } = await build(entries(app, input));
      expect(app.text(manifest.routes['/'].css[0]!)).toMatch(/^\.card\{background:image-set\(.+\)\}\.plain\{/);
    }
    const { manifest } = await build(page(app, "import styles from './card.module.css';\ndocument.title = styles.card;\n"));
    const [, name] = /^\.([\w-]+)\{background:image-set/.exec(app.text(manifest.routes['/'].css[0]!)) ?? [];
    expect(name).not.toBe('card');
    expect(app.text(manifest.routes['/'].js[0]!)).toContain(`"${name}"`);
  });

  it('in watch mode: a changed picture, a missing one that comes, and the sheet of the last good build until then', async () => {
    for (const codeSplitting of [false, true]) {
      const app = application();
      app.write('src/map.css', '.pin { background: url(./pin.png); }\n');
      app.write('src/pin.png', 'before');
      await watching(page(app, "import './map.css';\n", { codeSplitting }), async watcher => {
        await watcher.ready();
        const sheet = (): string => app.text((watcher.manifest() as AssetManifest).routes['/'].css[0]!);
        const shows = (content: string): Promise<void> => vi.waitFor(() => {
          const file = hashed('pin.png', content);
          expect(sheet()).toContain(`/_assets/${file}`);
          expect(app.text(file)).toBe(content);
          expect((watcher.manifest() as AssetManifest).assets[file]!.immutable).toBe(false);
        }, { timeout: 10_000 });
        await shows('before');
        await watcher.change(() => writeFileSync(app.at('src/pin.png'), 'after'));
        await shows('after');
        await watcher.change(() => rmSync(app.at('src/pin.png')));
        await vi.waitFor(() => expect(watcher.output()).toContain('url(./pin.png): there is no file'), { timeout: 10_000 });
        await shows('after');
        await watcher.change(() => writeFileSync(app.at('src/pin.png'), 'again'));
        await shows('again');
      });
    }
  }, 60_000);

  it('are in the sheet of a navigation group', async () => {
    const app = application();
    app.write('src/Header.ts', "import { h } from '@getforma/core';\nimport './header.css';\nexport function Header() { return h('header', null, 'persistent'); }\n");
    app.write('src/header.css', '.a { background: url(./a.png); }\n');
    app.write('src/a.png', 'a');
    app.write('src/shell.ts', "import { h, mount } from '@getforma/core';\nimport { Header } from './Header';\nfunction Shell() { return h('main', null, Header(), h('div', { 'data-forma-outlet': 'child' })); }\nmount(() => Shell(), '#app');\n");
    app.write('src/client.ts', 'export default function initialize() {}\n');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { manifest } = await build({
      ssr: true, outputDir: app.dist, entryPoints: [{ entry: app.at('src/shell.ts'), outfile: 'shell.js' }], routes: { '/': { js: ['shell'], css: [] } },
      navigationGroups: [{ id: 'app', owners: ['shell'], client: app.at('src/client.ts') }],
    });
    expect(app.text(manifest.routes['/'].css[0]!)).toBe(`.a{background:url(/_assets/${hashed('a.png', 'a')})}\n`);
    expect(brought(app)).toContain(hashed('a.png', 'a'));
  });
});

describe('Tailwind and the files that a sheet names', () => {
  it("leaves a relative address as the sheet says it, and its map names that sheet, so it runs again only where there is one", async () => {
    const app = application();
    tailwind(app, '.from-a-class { background: url(./class.png); }');
    app.write('src/styles/theme.css', ':root { --hero: url(./hero.png); }\n');
    app.write('src/styles/hero.png', 'hero');
    app.write('src/class.png', 'class');
    const runs = (): string[] => { const log = readFileSync(app.at('tailwind.log'), 'utf8').trim().split('\n'); rmSync(app.at('tailwind.log')); return log; };
    const sheet = app.write('src/main.css', '@import "tailwindcss";\n@import "./styles/theme.css";\n');
    const { manifest } = await from(app.root, () => build(entries(app, sheet, { tailwind: true })));
    const css = app.text(manifest.routes['/'].css[0]!);
    expect(css).toContain(`--hero: url("/_assets/${hashed('hero.png', 'hero')}")`);
    // What Tailwind makes of a class in a page has no sheet that says it. It counts from the sheet that Tailwind was given.
    expect(css).toContain(`.from-a-class{ background: url("/_assets/${hashed('class.png', 'class')}"); }`);
    expect(css).not.toContain('sourceMappingURL');
    expect(runs()).toEqual(['--minify', '--map', '--minify']);
    await from(app.root, () => build(entries(app, app.write('src/none.css', '.a { background: url(/static/a.png); }\n'), { tailwind: true })));
    expect(runs()).toEqual(['--minify']);
  });

  it('leaves the sheet as Tailwind made it where no file answers, and says where an address comes from that no sheet has', async () => {
    const app = application();
    // As it makes a rule of the class `bg-[url(./hero.png)]` that it finds in a README.
    tailwind(app, '.from-a-text { background: url(./hero.png); }');
    app.write('src/a.png', 'a');
    const made = async (rules: string): Promise<{ css: string; said: string[] }> => {
      const { manifest, warnings } = await from(app.root, () => build(entries(app, app.write('src/main.css', rules), { tailwind: true })));
      return { css: app.text(manifest.routes['/'].css[0]!), said: warnings.filter(warning => warning.startsWith('cssEntries')) };
    };
    const lines = ({ said }: { said: string[] }): string[] => { expect(said).toHaveLength(1); return said[0]!.split('\n').slice(1, -1); };
    const none = await made('@import "tailwindcss";\n.b { background: url(../images/b.png); }\n');
    expect(none.css).toBe('.from-a-text{ background: url(./hero.png); }.b{ background: url(../images/b.png); }');
    expect(lines(none)).toEqual([
      '  - src/main.css  ./hero.png: there is no file src/hero.png, and no sheet has this address. Tailwind made it of a class, such as bg-[url(./hero.png)], in one of the files that it reads, a text too: search them for the address. A browser will ask for /_assets/hero.png',
      '  - src/main.css:2  ../images/b.png: there is no file images/b.png. A browser will ask for /images/b.png',
    ]);
    // Beside one that has a file.
    const some = await made('@import "tailwindcss";\n.a { background: url(./a.png); }\n');
    expect(some.css).toBe(`.from-a-text{ background: url(./hero.png); }.a{ background: url("/_assets/${hashed('a.png', 'a')}"); }`);
    expect(lines(some)).toHaveLength(1);
    // An import that it leaves.
    const left = await made('@import url(./other.css);\n');
    expect(left.css).toBe('@import url(./other.css);');
    expect(lines(left)).toEqual(['  - src/main.css:1  ./other.css: Tailwind leaves an @import with url() as it is. Write it as a string, @import "./other.css". A browser will ask for /_assets/other.css']);
    // An older one writes no map, or refuses the option.
    const cli = app.at('node_modules/@tailwindcss/cli/cli.mjs'), now = readFileSync(cli, 'utf8');
    for (const older of [now.replaceAll("'--map'", "'--none'"), `if (process.argv.includes('--map')) process.exit(1);\n${now}`]) {
      writeFileSync(cli, older);
      const { css, said } = await made('.a { background: url(./a.png); }\n');
      expect(css).toBe('.a{ background: url(./a.png); }');
      expect(lines({ said })).toEqual(['  - src/main.css:1  ./a.png: the installed @tailwindcss/cli does not say which sheet has it. Install one that has the option --map. A browser will ask for /_assets/a.png']);
    }
  });

  it('counts in the time of the phase `bundle`, as all the sheets of cssEntries do', async () => {
    const app = application();
    tailwind(app);
    const cli = app.at('node_modules/@tailwindcss/cli/cli.mjs');
    writeFileSync(cli, `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1_500);\n${readFileSync(cli, 'utf8')}`);
    const { sizeReport } = await from(app.root, () => build(entries(app, app.write('src/main.css', '.a { color: red; }\n'), { tailwind: true })));
    expect(sizeReport!.times.phases.bundle).toBeGreaterThan(1_500);
    expect(sizeReport!.times.totalMs).toBeGreaterThan(1_500);
  });
});

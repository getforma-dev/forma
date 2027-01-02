/**
 * FORMA-655, BUILD-828: the build says that a library's cascade layer loses to the application's, and the lines to write.
 * A line that the warning gives is written word for word by `follow`, and then the build is silent.
 */
import { expect, it, vi } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { layersIn } from '../src/css-read';
import { application, from } from './helpers/application';
import { build } from './helpers/named-build';
import { tailwind } from './helpers/tailwind';
import { watching } from './helpers/watch';
import type { BuildConfig } from '../src/types';

/** What Tailwind 4 writes, in small: its layers, of which `components` is empty and `properties` is only there for some classes. */
const TAILWIND = '@layer theme { :root { --red: red; } }\n@layer base { * { margin: 0; border: 0; } }\n@layer components;\n@layer utilities { .p-4 { padding: 1rem; } }\n';
const LIBRARY = '@layer lib { .lib-button { border: 1px solid; } }\n';

function project({ sheet = TAILWIND, isTailwind = true, script = "import 'lib/lib.css';\n" } = {}) {
  const app = application();
  tailwind(app);
  app.write('node_modules/tailwindcss/index.css', TAILWIND);
  app.write('node_modules/lib/package.json', '{"name":"lib","version":"1.0.0"}');
  app.write('node_modules/lib/lib.css', LIBRARY);
  app.write('src/app.ts', script);
  app.write('src/styles/main.css', isTailwind ? '@import "tailwindcss";\n' : sheet);
  const config: BuildConfig = {
    entryPoints: [{ entry: app.at('src/app.ts'), outfile: 'app.js', ssr: false }], routes: { '/': { js: ['app'], css: ['main'] } },
    cssEntries: [{ input: app.at('src/styles/main.css'), outfile: 'main.css', tailwind: isTailwind }], outputDir: app.dist,
  };
  const warned = async (extra: Partial<BuildConfig> = {}): Promise<string[]> => {
    const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { warnings } = await from(app.root, () => build({ ...config, ...extra }));
    const found = warnings.filter(warning => warning.startsWith('BUILD-828'));
    expect(said.mock.calls.flat().filter(line => String(line).startsWith('BUILD-828'))).toEqual(found);
    said.mockRestore();
    return found;
  };
  /** The layers of a route in the order that the browser gives them. */
  const order = (): string[] => {
    const { routes } = JSON.parse(app.text('manifest.json')) as { routes: Record<string, { css: string[] }> };
    return [...new Set(routes['/']!.css.flatMap(file => layersIn(readFileSync(join(app.dist, file), 'utf8')).named))];
  };
  /** Does what the warning says, line by line. With `last`, it writes the line for a layer that is meant to lose. */
  const follow = (warning: string, last = false): void => {
    const [, lowest = ''] = /write (?:it|them) first in that line(?:, with what .+ in an order with)?:\n {6}(.+)$/.exec(warning) ?? [];
    const steps = [...warning.matchAll(/^ {3}(\S.*):\n {6}(.+)$/gm)].filter(([, where]) => !where!.startsWith('If '));
    expect(steps.length).toBeGreaterThan(0);
    for (const [, where = '', given = ''] of steps) {
      const line = last && given.startsWith('@layer') ? lowest : given;
      const [file = ''] = /src\/[\w./]+/.exec(where) ?? [];
      const text = (): string => readFileSync(app.at(file), 'utf8');
      if (/write as the first line/.test(where)) app.write(file, `${line}\n${text()}`);
      else if (/write into/.test(where)) { expect(existsSync(app.at(file))).toBe(false); app.write(file, `${line}\n`); }
      else {
        const [, specifier] = /before the line that imports '(.+)'/.exec(where) ?? [];
        expect(text()).toContain(`import '${specifier}';`);
        app.write(file, text().replace(`import '${specifier}';`, `${line}\nimport '${specifier}';`));
      }
    }
  };
  return { ...app, config, warned, follow, order };
}

it('says which layer of which sheet loses, to what, and the lines for an application with Tailwind', async () => {
  const app = project();
  const [warning, ...more] = await app.warned();
  expect(more).toEqual([]);
  expect(warning).toBe(`BUILD-828 warning: on / the layer lib of node_modules/lib/lib.css loses to layers of the application: theme, base, components, utilities. The page's own sheet names it first, and of two layers the one that is named first loses, whatever its rules are.
   To say the order, write into src/layers.css:
      @layer properties, theme, base, lib, components, utilities;
   and in src/app.ts, before the line that imports 'lib/lib.css':
      import './layers.css';
   If lib is meant to lose to all of them, write it first in that line:
      @layer lib, properties, theme, base, components, utilities;`);
  app.follow(warning!);
  expect(await app.warned()).toEqual([]);
  expect(app.order()).toEqual(['properties', 'theme', 'base', 'lib', 'components', 'utilities']);
});

it('gives the lines for a layers.css where the application has no Tailwind, and for a layer that is meant to lose', async () => {
  for (const last of [false, true]) {
    const app = project({ isTailwind: false, sheet: '@layer my-reset { * { border: 0; } }\n@layer app { .a { color: red; } }\n' });
    const [warning, ...more] = await app.warned();
    expect(more).toEqual([]);
    expect(warning).toContain(`   To say the order, write into src/layers.css:
      @layer my-reset, lib, app;
   and in src/app.ts, before the line that imports 'lib/lib.css':
      import './layers.css';
   If lib is meant to lose to all of them, write it first in that line:
      @layer lib, my-reset, app;`);
    app.follow(warning!, last);
    expect(await app.warned(), String(last)).toEqual([]);
    expect(app.order()).toEqual(last ? ['lib', 'my-reset', 'app'] : ['my-reset', 'lib', 'app']);
  }
});

it('turns no order round where no layer has the name of a reset: the line keeps the order, and says how to have the other', async () => {
  const app = project({ isTailwind: false, sheet: '@layer utilities { .p-4 { padding: 1rem; } }\n' });
  const before = async (): Promise<string[]> => { await app.warned(); return app.order(); };
  expect(await before()).toEqual(['lib', 'utilities']);
  const [warning] = await app.warned();
  expect(warning!.split('\n').slice(1).join('\n')).toBe(`   To say the order, write into src/layers.css:
      @layer lib, utilities;
   and in src/app.ts, before the line that imports 'lib/lib.css':
      import './layers.css';
   No layer of the application has the name of a reset, so this line leaves the order as it is. If lib is meant to win over a layer, write it behind that one.`);
  app.follow(warning!);
  expect(await app.warned()).toEqual([]);
  expect(app.order()).toEqual(['lib', 'utilities']);
  app.write('src/layers.css', '@layer utilities, lib;\n');
  expect(await app.warned()).toEqual([]);
  expect(app.order()).toEqual(['utilities', 'lib']);
});

it('says to write the line first where there is a layers.css already, so that it counts', async () => {
  const app = project({ isTailwind: false, sheet: '@layer base { * { border: 0; } }\n@layer app { .a { color: red; } }\n', script: "import './layers.css';\nimport 'lib/lib.css';\n" });
  app.write('src/layers.css', '@layer lib;\n');
  const [warning] = await app.warned();
  expect(warning).toContain('   To say the order, write as the first line of src/layers.css:\n      @layer base, lib, app;\n');
  app.follow(warning!);
  expect(readFileSync(app.at('src/layers.css'), 'utf8')).toBe('@layer base, lib, app;\n@layer lib;\n');
  expect(await app.warned()).toEqual([]);
  expect(app.order()).toEqual(['base', 'lib', 'app']);
});

it('says of a layer without a name that it loses and is in no order, and with a name it has the lines', async () => {
  for (const [file, text] of [['node_modules/lib/lib.css', '@layer { .lib { color: red; } }\n'], ['src/vendor.css', '@import "lib/plain.css" layer;\n']] as const) {
    const app = project({ isTailwind: false, sheet: TAILWIND, script: `import '${file.startsWith('src') ? './vendor.css' : 'lib/lib.css'}';\n` });
    app.write('node_modules/lib/plain.css', '.lib { color: red; }\n');
    app.write(file, text);
    expect(await app.warned()).toEqual([`BUILD-828 warning: on / a layer without a name of ${file} loses to layers of the application: theme, base, components, utilities. The page's own sheet names it first, and of two layers the one that is named first loses, whatever its rules are. `
      + 'It has no name to write into an order: a sheet of your own can import its sheet into a layer that has one, as in @import "library.css" layer(library);']);
    // What the warning says, and then the lines for the name.
    app.write('src/own.css', `@import "${file.startsWith('src') ? 'lib/plain.css' : 'lib/lib.css'}" layer(library);\n`);
    app.write('src/app.ts', "import './own.css';\n");
    const [named] = await app.warned();
    app.follow(named!);
    expect(await app.warned()).toEqual([]);
    expect(app.order()).toEqual(['theme', 'base', 'library', 'components', 'utilities']);
    // A layer that is named before it loses to it.
    app.write('src/layers.css', '@layer theme, base;\n');
    app.write('src/app.ts', `import './layers.css';\nimport '${file.startsWith('src') ? './vendor.css' : 'lib/lib.css'}';\n`);
    expect(await app.warned()).toEqual([]);
  }
});

it('finds the line that brings the sheet: a script of a package, a sheet of the application, the way of import(), and a sheet of its own', async () => {
  const cases: [files: Record<string, string>, says: string[], order: string[]][] = [
    // A package whose script imports its sheet: Tailwind could not read it, so the order is a sheet of the page.
    [{ 'node_modules/lib/index.js': "import './lib.css';\nexport const lib = 1;\n", 'src/app.ts': "import { part } from './part';\nconsole.log(part);\n", 'src/part.ts': "import 'lib/index.js';\nexport const part = 1;\n" },
      ['of node_modules/lib/lib.css', 'write into src/layers.css:', "and in src/part.ts, before the line that imports 'lib/index.js':"], ['properties', 'theme', 'base', 'lib', 'components', 'utilities']],
    [{ 'src/vendor.css': '@import "lib/lib.css";\n', 'src/app.ts': "import './vendor.css';\n" },
      ['of node_modules/lib/lib.css', 'write as the first line of src/vendor.css:'], ['properties', 'theme', 'base', 'lib', 'components', 'utilities']],
    [{ 'src/vendor.css': '@import "lib/plain.css" layer(vendor.lib);\n', 'node_modules/lib/plain.css': '.lib { color: red; }\n', 'src/app.ts': "import './vendor.css';\n" },
      ['the layer vendor of src/vendor.css', "and in src/app.ts, before the line that imports './vendor.css':"], ['properties', 'theme', 'base', 'vendor', 'components', 'utilities']],
    [{ 'src/app.ts': "export const open = () => import('./later');\n", 'src/later.ts': "import 'lib/lib.css';\nexport const later = 1;\n" },
      ["and in src/later.ts, before the line that imports 'lib/lib.css':"], ['properties', 'theme', 'base', 'lib', 'components', 'utilities']],
    // A layer that the application has too: linked first, its components would lose to Tailwind's reset.
    [{ 'src/card.css': '@layer components { .card { border: 1px solid; } }\n', 'src/app.ts': "import './card.css';\n" },
      ['the layer components of src/card.css loses to layers of the application: theme, base, utilities.'], ['properties', 'theme', 'base', 'components', 'utilities']],
  ];
  for (const [files, says, order] of cases) {
    const app = project();
    for (const [file, text] of Object.entries(files)) app.write(file, text);
    const [warning, ...more] = await app.warned({ codeSplitting: true });
    expect(more).toEqual([]);
    for (const text of says) expect(warning).toContain(text);
    app.follow(warning!);
    expect(await app.warned({ codeSplitting: true }), says[0]).toEqual([]);
    expect(app.order()).toEqual(order);
  }
});

it('warns once for each sheet, with its losing layers and the routes, and the lines of two libraries are one order', async () => {
  const app = project({ isTailwind: false, sheet: TAILWIND, script: "import 'lib/lib.css';\nimport 'lib/other.css';\n" });
  app.write('node_modules/lib/lib.css', `${LIBRARY}@layer more { .more { color: red; } }\n`);
  app.write('node_modules/lib/other.css', '@layer other.deep { .other { color: red; } }\n');
  const same = { js: ['app'], css: ['main'] };
  for (const [count, said] of [[1, '/r0'], [2, '/r0, /r1'], [3, '/r0, /r1 and 1 more'], [13, '/r0, /r1 and 11 more']] as const) {
    const routes = { ...Object.fromEntries(Array.from({ length: count }, (_, i) => [`/r${i}`, same])), '/without': { js: ['app'], css: [] } };
    const warnings = await app.warned({ routes });
    expect(warnings.map(warning => warning.split('\n')[0])).toEqual([
      `BUILD-828 warning: on ${said} the layers lib, more of node_modules/lib/lib.css lose to layers of the application: theme, base, components, utilities. The page's own sheet names them first, and of two layers the one that is named first loses, whatever its rules are.`,
      `BUILD-828 warning: on ${said} the layer other of node_modules/lib/other.css loses to layers of the application: theme, base, components, utilities. The page's own sheet names it first, and of two layers the one that is named first loses, whatever its rules are.`,
    ]);
    for (const warning of warnings) expect(warning.split('      @layer theme, base, lib, more, other, components, utilities;\n')).toHaveLength(2);
    expect(warnings[0]).toContain('If they are meant to lose to all of them, write them first in that line:\n      @layer lib, more, theme, base, other, components, utilities;');
  }
  const [warning] = await app.warned();
  app.follow(warning!);
  expect(await app.warned()).toEqual([]);
  // Two routes with other sheets are two causes.
  app.write('src/app.ts', "import 'lib/lib.css';\n");
  const routes = { '/a': same, '/b': { js: ['app'], css: ['second'] } };
  const cssEntries = [{ input: app.at('src/styles/main.css'), outfile: 'main.css' }, { input: app.write('src/second.css', '@layer app { .a { color: red; } }\n'), outfile: 'second.css' }];
  expect((await app.warned({ routes, cssEntries })).map(each => /on (\S+) .+ application: (.+?)\./.exec(each)!.slice(1))).toEqual([['/a', 'theme, base, components, utilities'], ['/b', 'app']]);
});

it("keeps the library's own order, which its blocks may not have, and says so only where it is so", async () => {
  // The reset of the library loses to its own parts, though its block comes last. Nothing is in `tokens` yet.
  const library = '@layer reset-lib, tokens, parts;\n@layer parts { .b { border: 1px solid red; } }\n@layer reset-lib { button { border: 0; } }\n';
  const withReset = project();
  withReset.write('node_modules/lib/lib.css', library);
  const [warning, ...more] = await withReset.warned();
  expect(more).toEqual([]);
  expect(warning).toContain('the layers reset-lib, parts of node_modules/lib/lib.css lose to');
  withReset.follow(warning!);
  expect(await withReset.warned()).toEqual([]);
  expect(withReset.order()).toEqual(['properties', 'theme', 'base', 'reset-lib', 'tokens', 'parts', 'components', 'utilities']);

  // Where the library is meant to lose, its order is the same one, in whichever way and file it says it.
  const ways: [name: string, files: Record<string, string>, expected: string[]][] = [
    ['one sheet', { 'lib.css': library }, ['reset-lib', 'tokens', 'parts']],
    ['the empty one first', { 'lib.css': '@layer tokens, reset-lib, parts;\n@layer parts { .b { color: red; } }\n@layer reset-lib { .c { color: red; } }\n' }, ['tokens', 'reset-lib', 'parts']],
    ['no statement of all', { 'lib.css': '@layer tokens;\n@layer reset-lib { .c { color: red; } }\n@layer parts { .b { color: red; } }\n' }, ['tokens', 'reset-lib', 'parts']],
    ['a sheet for each layer', { 'lib.css': '@layer reset-lib, tokens;\n@layer tokens, parts;\n@import "./parts.css";\n@import "./reset.css";\n', 'parts.css': '@layer parts { .b { color: red; } }\n', 'reset.css': '@layer reset-lib { .c { color: red; } }\n' }, ['reset-lib', 'tokens', 'parts']],
  ];
  for (const [name, files, expected] of ways) {
    const loses = project();
    for (const [file, text] of Object.entries(files)) loses.write(`node_modules/lib/${file}`, text);
    const [first] = await loses.warned();
    expect(first, name).toContain(`:\n      @layer ${expected.join(', ')}, properties, theme, base, components, utilities;`);
    loses.follow(first!, true);
    expect(await loses.warned(), name).toEqual([]);
    expect(loses.order(), name).toEqual([...expected, 'properties', 'theme', 'base', 'components', 'utilities']);
  }

  // Another library beside it stays where the first line has it.
  const two = project({ script: "import 'lib/lib.css';\nimport 'other/other.css';\n" });
  two.write('node_modules/lib/lib.css', library);
  two.write('node_modules/other/package.json', '{"name":"other","version":"1.0.0"}');
  two.write('node_modules/other/other.css', '@layer other { .o { color: red; } }\n');
  const [ofLibrary, ofOther] = await two.warned();
  expect(ofLibrary).toContain('   If they are meant to lose to all of them, write them first in that line, with what they are in an order with:\n      @layer reset-lib, tokens, parts, properties, theme, base, other, components, utilities;');
  expect(ofOther).toContain('   If other is meant to lose to all of them, write it first in that line:\n      @layer other, properties, theme, base, reset-lib, tokens, parts, components, utilities;');

  // Without a reset in the application the line leaves the order as it is, also where a layer of the application is before the library's.
  const without = project({ isTailwind: false, sheet: '@layer first, app;\n@layer app { .a { color: red; } }\n@layer first { .a { color: blue; } }\n', script: "import './first.css';\nimport 'lib/lib.css';\n" });
  without.write('src/first.css', '@layer first;\n');
  without.write('node_modules/lib/lib.css', library);
  const [kept] = await without.warned();
  const before = without.order();
  expect(before).toEqual(['first', 'reset-lib', 'tokens', 'parts', 'app']);
  expect(kept).toContain(`      @layer ${before.join(', ')};\n`);
  expect(kept).toContain('so this line leaves the order as it is. If one of them is meant to win over a layer, write it behind that one.');
  without.follow(kept!);
  expect(await without.warned()).toEqual([]);
  expect(without.order()).toEqual(before);
});

it('says of each layer of a sheet what it loses to, where that is not the same, and of one without a name beside the others', async () => {
  const app = project({ isTailwind: false, sheet: '@layer base { * { border: 0; } }\n@layer app { .a { color: red; } }\n', script: "import './mixed.css';\n" });
  app.write('src/mixed.css', '@layer early { .e { color: red; } }\n@layer { .n { color: red; } }\n@layer base;\n@layer late { .l { color: red; } }\n');
  const [warning, ...more] = await app.warned();
  expect(more).toEqual([]);
  expect(warning!.split('\n')[0]).toBe("BUILD-828 warning: on / the layer early and a layer without a name of src/mixed.css lose to layers of the application: base, app; the layer late loses to layers of the application: app. The page's own sheet names them first, and of two layers the one that is named first loses, whatever its rules are. "
    + 'The one without a name has none to write into an order: a sheet of your own can import its sheet into a layer that has one, as in @import "library.css" layer(library);');
  expect(warning).toContain('      @layer base, early, late, app;');
});

it('is silent exactly where the order is said and holds, and where nothing of the layer can lose', async () => {
  const layered = '@layer base { * { border: 0; } }\n@layer app { .a { color: red; } }\n';
  const cases: [name: string, sheet: string, script: string, layers: string, warnings: number][] = [
    ['an order with the layer', layered, "import './layers.css';\nimport 'lib/lib.css';\n", '@layer base, lib;', 0],
    ['a layer that is named alone', layered, "import './layers.css';\nimport 'lib/lib.css';\n", '@layer lib;', 1],
    ['an order that comes too late, behind the library', layered, "import 'lib/lib.css';\nimport './layers.css';\n", '@layer base, lib, app;', 1],
    ['an order that comes too late, in the sheet of the application', `@layer base, lib, app;\n${layered}`, "import 'lib/lib.css';\n", '', 1],
    ['an order in a comment and in a string', layered, "import './layers.css';\nimport 'lib/lib.css';\n", '/* @layer base, lib; */ .a { content: "@layer base, lib;" }', 1],
    ['an order without the layer', layered, "import './layers.css';\nimport 'lib/lib.css';\n", '@layer base, other;', 1],
    ['an application without layers', '.a { color: red; }\n', "import 'lib/lib.css';\n", '', 0],
    ['an application whose layers have no name', '@layer { .a { color: red; } }\n', "import 'lib/lib.css';\n", '', 0],
    ['a library whose rules are in no layer', layered, "import './layers.css';\n", '.lib { color: red; }', 0],
    ['a layer without a rule', layered, "import './layers.css';\n", '@layer lib;', 0],
    ['a page without a sheet', layered, 'document.title = "none";\n', '', 0],
  ];
  for (const [name, sheet, script, layers, count] of cases) {
    const app = project({ isTailwind: false, sheet, script });
    app.write('src/layers.css', `${layers}\n`);
    expect(await app.warned(), name).toHaveLength(count);
  }
});

it('watch mode says it once, and again when it comes back', async () => {
  const app = project({ isTailwind: false, sheet: '@layer base { * { border: 0; } }\n' });
  const said = (output: string): number => output.split('BUILD-828').length - 1;
  await watching(app.config, async watcher => {
    await watcher.ready();
    await vi.waitFor(() => expect(said(watcher.output())).toBe(1), { timeout: 10_000 });
    await watcher.change(() => writeFileSync(app.at('src/app.ts'), "import 'lib/lib.css';\ndocument.title = 'again';\n"));
    expect(said(watcher.output())).toBe(1);
    app.write('src/layers.css', '@layer base, lib;\n');
    await watcher.change(() => writeFileSync(app.at('src/app.ts'), "import './layers.css';\nimport 'lib/lib.css';\n"));
    expect(said(watcher.output())).toBe(1);
    await watcher.change(() => writeFileSync(app.at('src/app.ts'), "import 'lib/lib.css';\n"));
    await vi.waitFor(() => expect(said(watcher.output())).toBe(2), { timeout: 10_000 });
  }, app.root);
}, 60_000);

// BB-070 (bug bash stage 1 round 3, T2.2 and T3.1): a page named after an
// Object.prototype member (constructor, toString, valueOf, hasOwnProperty,
// isPrototypeOf, __proto__) made `forma check` fail with an uncoded internal
// error, exit 1: `config.ssrEntryPoints[page] ?? entry` found the inherited
// member, and path.resolve threw on it. The tables build.ts gives (routes,
// ssrEntryPoints, every object the reader evaluates) are keyed by project
// text, so they have no prototype: a lookup finds what build.ts wrote, or
// nothing. The answers are then the ordinary ones (D45: the CHECK-102 note,
// exit 0).

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.js';
import { parseBuildConfig, ssrEntries } from '../../src/core/entries.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir } from '../fixtures.js';

const NAMES = ['constructor', 'toString', 'valueOf', 'hasOwnProperty', 'isPrototypeOf', '__proto__'];
const FILE = path.resolve('/app/admin/build.ts');
// A page that calls mount(): built in SSR mode and missing from ssrEntryPoints, it is the CHECK-102 note (D45).
const MOUNTED = "import { h, mount } from '@getforma/core';\nmount(() => <main>About</main>, '#app');\n";

/** A build.ts whose second page is `page`; `listed` names the pages of its ssrEntryPoints table. */
function buildTs(page: string, listed: string[]): string {
  return `import { build } from '@getforma/build';

await build({
  app: 'fake',
  ssr: true,
  entryPoints: [
    { entry: 'src/home/app.tsx', outfile: 'home.js' },
    { entry: 'src/about/app.tsx', outfile: '${page}.js' },
  ],
  ssrEntryPoints: { ${listed.map((p) => `${p}: 'src/${p}/app.tsx'`).join(', ')} },
  routes: { '/': { js: ['home'], css: [] }, '/about': { js: ['${page}'], css: [] } },
  outputDir: 'dist',
});
`;
}

async function check(cwd: string, ...args: string[]) {
  let out = '';
  let err = '';
  const exit = await run(['check', ...args], { cwd, env: {}, reexec: false, stdout: { write: (s: string) => (out += s) }, stderr: { write: (s: string) => (err += s) } });
  return { exit, out, err };
}

describe('BB-070: a page named after an Object.prototype member', () => {
  for (const name of NAMES) {
    for (const listed of [['home', 'about'], ['home']]) {
      it(`ssrEntries resolves page ${name} to its own entry (ssrEntryPoints lists ${listed.join(', ')})`, () => {
        const config = parseBuildConfig(buildTs(name, listed), FILE);
        const entries = ssrEntries(config);
        expect(entries.map((e) => e.page)).toEqual(['home', name]);
        expect(entries[1].entry).toBe(path.resolve('/app/admin/src/about/app.tsx'));
        expect(entries[1].client).toBe(path.resolve('/app/admin/src/about/app.tsx'));
      });
    }

    it(`forma check answers for page ${name}: the CHECK-102 note, exit 0, never an internal error`, async () => {
      const root = makeCheckApp(tempDir(), { about: MOUNTED }, buildTs(name, ['home', 'about']));
      const r = await check(root, '--json');
      expect(r.out + r.err).not.toContain('internal error');
      expect(r.exit).toBe(0);
      const body = JSON.parse(r.out) as { ok: boolean; diagnostics: Array<{ code: string; page?: string; severity: string }> };
      expect(body.diagnostics.map((d) => `${d.code} ${d.page} ${d.severity}`)).toEqual([`CHECK-102 ${name} note`]);
    });
  }

  it('the text door answers too (check --no-types)', async () => {
    const root = makeCheckApp(tempDir(), { about: MOUNTED }, buildTs('constructor', ['home']));
    const r = await check(root, '--no-types');
    expect(r.out + r.err).not.toContain('internal error');
    expect(r.exit).toBe(0);
    expect(r.out).toContain('CHECK-102');
  });
});

describe('BB-070: the tables build.ts gives have no prototype', () => {
  it('routes and ssrEntryPoints: a lookup by a prototype member name finds nothing', () => {
    const config = parseBuildConfig(buildTs('about', ['home', 'about']), FILE);
    expect(Object.getPrototypeOf(config.routes)).toBeNull();
    expect(Object.getPrototypeOf(config.ssrEntryPoints)).toBeNull();
    for (const name of NAMES) {
      expect(config.routes[name], name).toBeUndefined();
      expect(config.ssrEntryPoints[name], name).toBeUndefined();
    }
    expect(config.routes['/about']).toEqual(['about']);
    expect(config.ssrEntryPoints.about).toBe('src/about/app.tsx');
  });

  it('an empty and an unparsable build.ts give prototype-less tables too', () => {
    for (const source of ['', 'await build(', "import { build } from '@getforma/build';\nawait build(options);\n"]) {
      const config = parseBuildConfig(source, FILE);
      expect(Object.getPrototypeOf(config.routes), source).toBeNull();
      expect(Object.getPrototypeOf(config.ssrEntryPoints), source).toBeNull();
    }
  });

  it('a __proto__ key in build.ts is a key like any other: it sets no prototype', () => {
    const config = parseBuildConfig(
      `import { build } from '@getforma/build';
await build({
  ssr: true,
  entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }],
  ssrEntryPoints: { ['__proto__']: 'src/proto/app.tsx', home: 'src/home/ssr.tsx' },
  routes: { ['__proto__']: { js: ['home'] }, '/': { js: ['home'] } },
});
`,
      FILE,
    );
    expect(Object.getPrototypeOf(config.routes)).toBeNull();
    expect(Object.keys(config.routes).sort()).toEqual(['/', '__proto__']);
    expect(config.routes['__proto__']).toEqual(['home']);
    expect(Object.getPrototypeOf(config.ssrEntryPoints)).toBeNull();
    expect(Object.keys(config.ssrEntryPoints).sort()).toEqual(['__proto__', 'home']);
    expect(config.unread).toEqual([]);
  });

  it('a spread of an object with a __proto__ key keeps the key and sets no prototype', () => {
    const config = parseBuildConfig(
      `import { build } from '@getforma/build';
const more = { ['__proto__']: { js: ['home'] } };
await build({
  ssr: true,
  entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }],
  routes: { '/': { js: ['home'] }, ...more },
});
`,
      FILE,
    );
    expect(Object.getPrototypeOf(config.routes)).toBeNull();
    expect(Object.keys(config.routes).sort()).toEqual(['/', '__proto__']);
  });

  it('an entry object in build.ts does not read an inherited member as its value', () => {
    // `{ entry, outfile }` with no ssr key is server-rendered; a key named
    // after a prototype member is only that key.
    const config = parseBuildConfig(
      `import { build } from '@getforma/build';
await build({ ssr: true, entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js', constructor: 1, toString: 2 }] });
`,
      FILE,
    );
    expect(config.entryPoints).toEqual([{ entry: 'src/home/app.tsx', outfile: 'home.js', page: 'home', ssr: true }]);
  });
});

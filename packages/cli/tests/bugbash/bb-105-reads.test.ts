// BB-105, the other half of its rule: what is only read is still a literal.
// The first fix took a name for changed when any part of its value was given
// to any call, a page's file name too, or when a copy of the list was sorted.
// A healthy app whose build.ts checks that its entries exist lost its pages:
// CHECK-103, `pages: unknown`, and a BUILD-701 that check no longer found.

import { describe, expect, it } from 'vitest';
import { infoCommand, infoText, type InfoData } from '../../src/commands/info.js';
import { checkCommand } from '../../src/commands/check.js';
import { parseBuildConfig } from '../../src/core/entries.js';
import type { CheckData } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir } from '../fixtures.js';

const CLI = ownVersion();
const HEAD = `import { build } from '@getforma/build';
import path from 'node:path';
import { inspect } from 'node:util';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { report as sent } from './report.js';
`;
const DECLARED = `const home = { entry: 'src/home/app.tsx', outfile: 'home.js' };
const entryPoints = [home, { entry: 'src/about/app.tsx', outfile: 'about.js' }];
const routes = { '/': { js: ['home'] }, '/about': { js: ['about'] } };
`;
const CALL = "await build({ ssr: true, entryPoints, routes, outputDir: 'dist' });\n";
const source = (line: string, after = '') => `${HEAD}${DECLARED}${line}\n${CALL}${after}`;
const read = (line: string, after = '') => parseBuildConfig(source(line, after), '/app/admin/build.ts');

/** Each reads the lists, and changes none. */
const READS: string[] = [
  'for (const e of entryPoints) if (!existsSync(e.entry)) throw new Error(e.entry);',
  'for (const { entry } of entryPoints) if (!existsSync(entry)) throw new Error(entry);',
  'entryPoints.forEach(({ entry }) => { if (!existsSync(entry)) throw new Error(entry); });',
  'const names = entryPoints.map((e) => path.basename(e.outfile));\nsent(names);',
  'entryPoints.map((e, i) => sent(i, e.outfile));',
  'await stat(home.outfile);',
  'await stat(entryPoints[0].entry);',
  'await Promise.all(entryPoints.map((e) => stat(e.entry)));',
  'function report(list) { console.log(list.length); }\nreport(entryPoints);',
  'const report = (list) => list.map((e) => sent(e.entry)).join();\nreport(entryPoints);',
  'function page(e) { sent(e.entry); }\nentryPoints.forEach(page);',
  'console.log(Object.keys(routes).sort());',
  'Object.keys(routes).map((r) => encodeURI(r));',
  'for (const r of Object.keys(routes)) sent(r);',
  'for (const r in routes) sent(r);',
  'for (const [r, { js }] of Object.entries(routes)) sent(r, js.length, js.join());',
  'Object.entries(routes).map(([r]) => encodeURI(r));',
  'const sorted = [...entryPoints];\nsorted.sort();\nsorted.push(1);',
  'entryPoints.filter((e) => e.ssr).reverse();',
  'entryPoints.map((e) => e.outfile).sort().push("x.js");',
  'entryPoints.slice().sort((a, b) => sent(a.entry, b.entry));',
  'Object.values(routes).concat([]).pop();',
  'const seen = new Set(entryPoints);\nseen.add(home);\nseen.clear();',
  "writeFileSync('pages.json', JSON.stringify(entryPoints));",
  'sent(inspect(entryPoints), `${entryPoints.length} pages`);',
  'const total = entryPoints.reduce((n, e) => n + e.entry.length, 0);\nsent(total);',
  'const byFile = {};\nfor (const e of entryPoints) byFile[e.outfile] = e.entry;\nsent(byFile);',
  'function list() { const entryPoints = []; entryPoints.push(1); return entryPoints; }\nsent(list());',
  '{ const routes = {}; routes["/x"] = 1; }',
  'const m = new Map(entryPoints.map((e) => [e.outfile, e]));\nsent(m.get("home.js").entry, m.size);\nm.set("x", 1);\nm.delete("home.js");',
  'for (const [file, { entry }] of new Map(entryPoints.map((e) => [e.outfile, e]))) sent(file, entry);',
  'class P { list = []; add(x) { this.list.push(x); } }\nconst p = new P();\np.add(home.entry);\nsent(p);',
  '[1].map((home) => { home.entry = "x"; });',
];

describe('BB-105: a list or object that is only read keeps every page', () => {
  for (const line of READS) {
    it(`${line.replace(/\n/g, ' ')}`, () => {
      for (const config of [read(line), read('', `${line}\n`)]) {
        expect(config.unread).toEqual([]);
        expect(config.entryPoints.map((e) => e.page)).toEqual(['home', 'about']);
        expect(config.routes).toEqual({ '/': ['home'], '/about': ['about'] });
      }
    });
  }

  it('check and info answer as they do without the line', async () => {
    const answers = [];
    for (const line of ['', READS[0]]) {
      const root = makeCheckApp(tempDir(), {}, source(line));
      const check = ((await checkCommand.run({ noTypes: true }, { cwd: root, cliVersion: CLI })) as { data: CheckData }).data;
      const info = (infoCommand.run({}, { cwd: root, cliVersion: CLI }) as { data: InfoData }).data;
      expect(check.layers.compiler).toBe('ran');
      expect(infoText(info)).toContain('pages: 2');
      answers.push(check.diagnostics.map((d) => d.code));
    }
    expect(answers[1]).toEqual(answers[0]);
  });
});

/** Each changes `entryPoints`, by a way round that the first fix did not see. */
const CHANGES: string[] = [
  'function add({ list }) { list.push(home); }\nadd({ list: entryPoints });',
  'const o = { list: entryPoints };\no.list.push(home);',
  'const o = {};\no.list = entryPoints;\no.list.push(home);',
  'const l = process.env.X ? entryPoints : [];\nl.push(home);',
  'const l = globalThis.pages ?? entryPoints;\nl.push(home);',
  'let l;\nl = entryPoints;\nl.push(home);',
  'function add(l = entryPoints) { l.push(home); }\nadd();',
  'const add = (...lists) => lists[0].push(home);\nadd(entryPoints);',
  'const helpers = { add(l) { l.push(home); } };\nhelpers.add(entryPoints);',
  'const same = () => entryPoints;\nsame().push(home);',
  'sent(entryPoints);',
  'sent({ list: entryPoints });',
  'sent(...[entryPoints]);',
  'entryPoints.forEach(sent);',
  'entryPoints.sort();',
  '[entryPoints[0], entryPoints[1]] = [entryPoints[1], entryPoints[0]];',
  '({ a: entryPoints[0] } = { a: home });',
  'for (entryPoints[0] of [home]);',
  'Reflect.deleteProperty(entryPoints, 0);',
  'entryPoints.filter((e) => e.ssr !== true).forEach((e) => { e.ssr = false; });',
  'const [first] = entryPoints.slice(1);\nfirst.ssr = false;',
  'entryPoints.find((e) => e.entry).ssr = false;',
  "const m = new Map(entryPoints.map((e) => [e.outfile, e]));\nm.get('home.js').ssr = false;",
  "const m = new Map([['home', home]]);\nm.get('home').ssr = false;",
  'for (const [, e] of new Map(Object.entries({ home }))) e.ssr = false;',
  'const o = Object.fromEntries(entryPoints.map((e) => [e.outfile, e]));\no.home.ssr = false;',
  'class P { list = entryPoints; add(x) { this.list.push(x); } }\nnew P().add({ entry: "x", outfile: "x.js" });',
  'class P { #list = entryPoints; add(x) { this.#list.push(x); } }\nnew P().add({ entry: "x", outfile: "x.js" });',
  'class P { take(list) { list.pop(); } }\nnew P().take(entryPoints);',
  'class P { take(list) { list.pop(); } }\nconst p = new P();\np.take(entryPoints);',
  'function P() { this.list = entryPoints; }\nP.prototype.add = function (x) { this.list.push(x); };\nnew P().add({ entry: "x", outfile: "x.js" });',
  'const o = { list: entryPoints, add(x) { this.list.push(x); } };\no.add({ entry: "x", outfile: "x.js" });',
];

describe('BB-105: a change by a way round is a change', () => {
  for (const line of CHANGES) {
    it(`${line.replace(/\n/g, ' ')}`, () => {
      const config = read(line);
      expect(config.unread.filter((k) => k.startsWith('entryPoints'))).not.toEqual([]);
    });
  }

  it('what the analysis cannot finish within its budget is not read', () => {
    let doubled = 'const a0 = { ...routes };\n';
    for (let i = 1; i < 40; i++) doubled += `const a${i} = { ...a${i - 1}, ...a${i - 1} };\n`;
    expect(read(`${doubled}a39['/'].js = [];`).unread).toEqual(['build call']);
    const deep = `routes${'.x'.repeat(5000)} = 1;`;
    expect(read(deep).unread).toEqual(['build call']);
  });
});

describe('BB-105: a call that may change what it is given', () => {
  const WHICH = 'the call at line 10 of build.ts is given a list or object that it may change: give it a copy (structuredClone) to have that read';

  it('check and info name its line, and the copy it can be given', async () => {
    const root = makeCheckApp(tempDir(), {}, source('sent(entryPoints);'));
    const check = ((await checkCommand.run({ noTypes: true }, { cwd: root, cliVersion: CLI })) as { data: CheckData }).data;
    expect(check.diagnostics.map((d) => d.code)).toEqual(['CHECK-103']);
    expect(check.info).toContain(WHICH);
    expect((infoCommand.run({}, { cwd: root, cliVersion: CLI }) as { data: InfoData }).data.info).toContain(WHICH);
  });

  it('a call through a name, and one that is given only the routes', () => {
    for (const [line, unread] of [
      ['const pages = entryPoints; await sent({ pages });', ['entryPoints']],
      ['sent(routes);', ['routes']],
      ['sent(entryPoints[0]);', ['entryPoints[]']],
    ] as Array<[string, string[]]>) {
      const config = read(line);
      expect(config.unread, line).toEqual(unread);
      expect(config.givenAt, line).toBe(10);
    }
  });

  it('a copy is read, and neither it nor a change that is no call is named', () => {
    expect(read('sent(structuredClone(entryPoints));')).toMatchObject({ unread: [], entryPoints: [{ page: 'home' }, { page: 'about' }] });
    for (const line of ['sent(structuredClone(entryPoints));', 'entryPoints.push(home);', 'sent(entryPoints.length);']) expect(read(line).givenAt, line).toBeUndefined();
  });
});

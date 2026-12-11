// BB-105 (bug bash stage 1 round 4, C.3): the reader of build.ts takes a
// const's initializer for what it holds at the build call. With `const
// entryPoints = []` filled in a loop, info said "pages: 0" and check "build.ts
// declares no server-rendered entry", exit 0, on an app whose build refuses a
// page. A list or object that is changed after it is declared is not a
// literal: its use is named as what could not be read (CHECK-103).

import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { infoCommand, infoText, type InfoData } from '../../src/commands/info.js';
import { parseBuildConfig } from '../../src/core/entries.js';
import type { CheckData } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir } from '../fixtures.js';

const CLI = ownVersion();
const HEAD = "import { build } from '@getforma/build';\n";
const HOME = "{ entry: 'src/home/app.tsx', outfile: 'home.js' }";
const read = (source: string) => parseBuildConfig(HEAD + source, '/app/admin/build.ts');

const LOOP = `const entryPoints: { entry: string; outfile: string }[] = [];
const ssrEntryPoints: Record<string, string> = {};
for (const page of ['home', 'about']) {
  entryPoints.push({ entry: \`src/\${page}/app.tsx\`, outfile: \`\${page}.js\` });
  ssrEntryPoints[page] = \`src/\${page}/app.tsx\`;
}
await build({ ssr: true, entryPoints, ssrEntryPoints, routes: { '/': { js: ['home'] } }, outputDir: 'dist' });
`;

/** Each changes `entryPoints`, declared as a literal list with one page. */
const LIST: string[] = [
  'entryPoints.push({ entry, outfile });',
  'entryPoints.unshift({ entry, outfile });',
  'entryPoints.splice(0, 1);',
  'entryPoints.length = 0;',
  'entryPoints[0] = { entry, outfile };',
  'entryPoints[0].ssr = false;',
  'entryPoints[0]!.ssr = false;',
  '(entryPoints as any[]).push({ entry, outfile });',
  'delete entryPoints[0];',
  'if (process.argv.includes("--x")) { entryPoints.pop(); }',
  'for (const e of entryPoints) e.ssr = false;',
  'entryPoints.forEach((e) => { e.ssr = false; });',
  'const list = entryPoints;\nlist.push({ entry, outfile });',
  'const options = { entryPoints };\noptions.entryPoints.push({ entry, outfile });',
  'function add(list) { list.push({ entry, outfile }); }\nadd(entryPoints);',
  'Array.prototype.push.apply(entryPoints, more);',
];

/** Each changes `routes`, declared as an object literal. */
const OBJECT: string[] = [
  "routes['/x'] = { js: ['x'] };",
  "routes['/'].js.push('x');",
  "Object.assign(routes, { '/x': { js: ['x'] } });",
  "Object.assign(routes['/'], { js: ['x'] });",
  "delete routes['/'];",
  "for (const [path, r] of Object.entries(routes)) r.js.push('x');",
  "Object.values(routes).forEach(({ js }) => js.push('x'));",
];

describe('BB-105: a list or object that is changed after it is declared', () => {
  it('a loop that fills the entries: CHECK-103, exit 0, and nothing is claimed about the pages', async () => {
    expect(read(LOOP).unread).toEqual(['entryPoints', 'ssrEntryPoints']);
    const root = makeCheckApp(tempDir(), {}, HEAD + LOOP);
    const r = (await checkCommand.run({ noTypes: true }, { cwd: root, cliVersion: CLI })) as { exit: number; data: CheckData };
    expect(r.exit).toBe(0);
    expect(r.data.diagnostics.map((d) => d.code)).toEqual(['CHECK-103']);
    expect(r.data.info.join('\n')).not.toContain('declares no server-rendered entry');
    const { data } = infoCommand.run({}, { cwd: root, cliVersion: CLI }) as { data: InfoData };
    expect(data.info?.join('\n')).toContain('build.ts: entryPoints is not a literal info can read');
    expect(infoText(data)).not.toContain('pages: 0');
    expect(infoText(data)).toContain('pages: unknown');
  });

  it('options that are changed: the keys that are, where they are written out, else the build call', () => {
    const options = `const options = { ssr: false, entryPoints: [${HOME}], outputDir: 'out' };\n`;
    const of = (change: string) => read(`${options}${change}\nawait build(options);\n`);
    for (const change of ['options.ssr = true;', "options['ssr'] = true;", 'Object.assign(options, { ssr: true });', 'delete options.ssr;']) {
      const config = of(change);
      expect(config.unread, change).toEqual([]);
      expect(config.ssrMode, change).toBe('conditional');
      expect(config.entryPoints.map((e) => e.page), change).toEqual(['home']);
      expect(config.outputDir, change).toBe('out');
    }
    expect(of('options.outputDir = out;').unread).toEqual(['outputDir']);
    expect(of('options.entryPoints = [];').unread).toEqual(['entryPoints']);
    for (const change of ['options[key] = true;', 'Object.assign(options, more);', 'Object.assign(options, { ...more });', 'shared(options);']) {
      expect(of(change).unread, change).toEqual(['build call']);
      expect(of(change).entryPoints, change).toEqual([]);
    }
    expect(read(`const base = { ssr: true };\nbase.strict = true;\nawait build({ ...base, entryPoints: [${HOME}] });\n`).unread).toEqual([]);
  });

  for (const change of LIST) {
    it(`entryPoints: ${change.replace(/\n/g, ' ')}`, () => {
      const config = read(`const entryPoints = [${HOME}];\n${change}\nawait build({ ssr: true, entryPoints });\n`);
      expect(config.unread).toEqual(['entryPoints']);
      expect(config.entryPoints).toEqual([]);
    });
  }

  for (const change of OBJECT) {
    it(`routes: ${change}`, () => {
      const config = read(`const routes = { '/': { js: ['home'] } };\n${change}\nawait build({ ssr: true, entryPoints: [${HOME}], routes });\n`);
      expect(config.unread).toEqual(['routes']);
      expect(config.routes).toEqual({});
    });
  }

  it('a list of which some pages are read: info says how many it read, not how many there are', () => {
    const root = makeCheckApp(tempDir(), {}, `${HEAD}const about = { entry: 'src/about/app.tsx' };\nabout.outfile = 'about.js';\nawait build({ ssr: true, entryPoints: [${HOME}, about] });\n`);
    const { data } = infoCommand.run({}, { cwd: root, cliVersion: CLI }) as { data: InfoData };
    expect(infoText(data)).toContain('pages: 1 read; build.ts may declare more');
  });

  it('control: a list that is only read, and a change to something else, keep every page', () => {
    const config = read(`const entryPoints = [${HOME}];
const flag = 'x';
const result = { pages: 0 };
process.env.MODE = flag;
console.log(entryPoints, JSON.stringify(entryPoints), entryPoints.map((e) => e.entry).join(), entryPoints.length);
for (const e of entryPoints) console.log(e.entry);
const names = new Set(entryPoints.map((e) => e.outfile));
names.add(flag);
await build({ ssr: true, entryPoints });
result.pages = entryPoints.length;
`);
    expect(config.unread).toEqual([]);
    expect(config.entryPoints.map((e) => e.page)).toEqual(['home']);
  });
});

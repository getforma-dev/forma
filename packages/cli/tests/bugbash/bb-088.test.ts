// BB-071 and BB-088 (bug bash stage 1 round 3; ruling D69(a)): the scan of
// src/main.rs works within a counted budget, so no file under the scan's 1 MiB
// cap makes `forma info` slow, and none makes it crash.
//
// Three review rounds on BB-071 each found one more file the scan read in time
// that grows with the square of its size; the last was a run of struct heads
// before one body, read once per head (4 s at 109 KB, a heap abort at 313 KB).
// BB-088 is a crash on the same files: a main.rs with about 115,000 binds made
// info fail, uncoded, with 'Maximum call stack size exceeded'. D69(a) closes
// the class with a budget instead of one more case: the scan counts its work,
// stops when a file takes more than its size allows, keeps what it found, and
// info says the file was read only in part. Exit 0, never an error.
//
// The files below are the ones the review named. Each is the minimal
// template's main.rs with the hostile text after it, asked about through
// `forma info` itself. The time bound is loose on purpose and is the fastest
// of up to three runs; the budget is counted, not timed, so what the answer
// says is the same on every machine.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { infoCommand, type InfoData } from '../../src/commands/info.js';
import { distLink } from '../../src/core/build-report.js';
import { readBuildConfig } from '../../src/core/entries.js';
import { findProject } from '../../src/core/project.js';
import { readInPart, RUST_FILE_CAP, RUST_FILES_CAP, SCAN_RUN_KEEP, SCAN_RUN_WORK, SCAN_WORK_FLOOR, SCAN_WORK_PER_BYTE, scanBudget, scanRust, scanRustSource, scanRustSourceCounted, type RustField, type RustScan } from '../../src/core/rust-scan.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeStack, tempDir, write } from '../fixtures.js';
import { MINIMAL_MAIN_RS } from '../rust-fixtures.js';

const CLI = ownVersion();
const BOUND_MS = 5_000;
const IN_PART = 'src/main.rs was read only in part: it takes more work to scan than forma allows, so some routes or props may be missing';

const BUILD_TS = `import { build } from '@getforma/build';
await build({
  ssr: true,
  entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }],
  ssrEntryPoints: { home: 'src/home/app.tsx' },
  routes: { '/': { js: ['home'] } },
  outputDir: 'dist',
});
`;

function app(mainRs: string): string {
  const root = makeStack(tempDir());
  write(path.join(root, 'admin', 'build.ts'), BUILD_TS);
  write(path.join(root, 'src', 'main.rs'), mainRs);
  return root;
}

/** `forma info` on the app: the fastest of up to three runs (a run under the bound ends it, so does one far over it). */
function info(root: string): { ms: number; exit: number; data: InfoData } {
  let best = Infinity;
  let last: { exit: number; data: InfoData } | undefined;
  for (let k = 0; k < 3 && best >= BOUND_MS && (k === 0 || best < 4 * BOUND_MS); k++) {
    const t = performance.now();
    last = infoCommand.run({}, { cwd: root, cliVersion: CLI }) as { exit: number; data: InfoData };
    best = Math.min(best, performance.now() - t);
  }
  return { ms: best, ...(last as { exit: number; data: InfoData }) };
}

describe('BB-071 / BB-088: forma info answers on a main.rs that takes more work than its size allows', () => {
  it('struct heads before one body, 2,000 x 6,000 then 6,000 x 18,000: read only in part, exit 0, under 5 s', { timeout: 900_000 }, () => {
    // The smaller size comes first: before the fix it fails here (no line; 4 s), and the larger one (a heap abort then) is never reached.
    for (const [heads, fields] of [
      [2_000, 6_000],
      [6_000, 18_000],
    ]) {
      const src = MINIMAL_MAIN_RS + '#[derive(PageProps) '.repeat(heads) + '] struct A '.repeat(heads) + '{ ' + 'a: u8, '.repeat(fields) + '}\n';
      expect(src.length).toBeLessThan(RUST_FILE_CAP);
      const r = info(app(src));
      const what = `${heads} heads before ${fields} fields`;
      expect(r.exit, what).toBe(0);
      expect(r.data.info, what).toContain(IN_PART);
      expect(r.data.info?.filter((line) => line.includes('read only in part')), what).toEqual([IN_PART]);
      expect(r.ms, what).toBeLessThan(BOUND_MS);
      // What the scan did not reach is unknown, never "no struct" or "no route".
      expect(r.data.pages?.map((p) => [p.name, p.rust_struct, p.rust_route]), what).toEqual([['home', 'unknown', 'unknown']]);
    }
  });

  it("86,000 x '#[#[#[mod a;': read only in part, exit 0, under 5 s", { timeout: 900_000 }, () => {
    const src = MINIMAL_MAIN_RS + '#[#[#[mod a;'.repeat(86_000) + '\n';
    expect(src.length).toBeLessThan(RUST_FILE_CAP);
    const r = info(app(src));
    expect(r.exit).toBe(0);
    expect(r.data.info).toContain(IN_PART);
    expect(r.ms).toBeLessThan(BOUND_MS);
    // The structs, binds and routes are read before the modules: the page keeps its answer.
    expect(r.data.pages?.map((p) => [p.name, p.rust_struct === null || p.rust_struct === 'unknown' ? p.rust_struct : p.rust_struct.name, p.rust_route])).toEqual([['home', 'HomeProps', true]]);
  });

  // BB-088. The scan copied each file's finds with one call that took every
  // find as an argument, and a call takes only so many. How many depends on
  // the stack: the forma process fails on the 115,000 binds, a test worker's
  // larger stack takes them and fails on the 173,000 x '.nest(' below.
  it("115,000 x '.bind(\"\")': no 'Maximum call stack size exceeded', exit 0, under 5 s", { timeout: 900_000 }, () => {
    const src = MINIMAL_MAIN_RS + '.bind("")'.repeat(115_000) + '\n';
    expect(src.length).toBeLessThan(RUST_FILE_CAP);
    const r = info(app(src));
    expect(r.exit).toBe(0);
    expect(r.ms).toBeLessThan(BOUND_MS);
    expect(r.data.info ?? []).not.toContain('rust: src/main.rs could not be scanned');
    expect(r.data.pages?.map((p) => [p.name, p.rust_struct === null || p.rust_struct === 'unknown' ? p.rust_struct : p.rust_struct.name, p.rust_route])).toEqual([['home', 'HomeProps', true]]);
  });

  it("173,000 x '.nest(': no 'Maximum call stack size exceeded', exit 0, under 5 s", { timeout: 900_000 }, () => {
    const src = MINIMAL_MAIN_RS + '.nest('.repeat(173_000) + '\n';
    expect(src.length).toBeLessThan(RUST_FILE_CAP);
    const r = info(app(src));
    expect(r.exit).toBe(0);
    expect(r.ms).toBeLessThan(BOUND_MS);
    // A .nest( may serve routes the scan does not list: the route is found all the same.
    expect(r.data.pages?.map((p) => [p.name, p.rust_route])).toEqual([['home', true]]);
  });
});

// The fourth review round: the budget above is one file's, and a run reads up
// to 64 files. Each module below stops at its own budget with 43 structs of
// 130,000 fields kept (5.59 million field objects, 284 MB), and the run copied
// every file's finds into one answer: about 14 such modules filled the heap,
// and `forma info` on 63 of them aborted ('JavaScript heap out of memory',
// exit 134, no answer). What a run keeps is counted too, across its files.
describe('BB-071 / BB-088: forma info answers on an app whose modules each keep all that their budget allows', () => {
  const KEEP = 1_000_000;
  const MODULE = '#[derive(PageProps) '.repeat(16_000) + '] struct A '.repeat(16_000) + '{' + 'a:u,'.repeat(130_000) + '}\n';
  const NOT_READ = (file: string) => `rust: the app takes more work to scan than forma allows; ${file} and later ones were not read`;
  const modules = (count: number): string => {
    const root = app(MINIMAL_MAIN_RS + Array.from({ length: count }, (_, k) => `mod m${k};\n`).join(''));
    for (let k = 0; k < count; k++) write(path.join(root, 'src', `m${k}.rs`), MODULE);
    return root;
  };
  /** What an answer holds: one for each item, and one for each character of a name, a type, a page or a path. A field list several structs share is counted once. */
  const held = (scan: RustScan): number => {
    let n = scan.unknown.length;
    for (const b of scan.binds) n += 1 + (b.page ?? '').length + (b.type ?? '').length;
    for (const r of scan.routes) n += 1 + (r.path ?? '').length;
    const lists = new Set<RustField[]>();
    for (const st of scan.structs) {
      n += 1 + st.name.length;
      if (st.fields !== 'unknown') lists.add(st.fields);
    }
    for (const list of lists) for (const f of list) n += 1 + f.name.length + f.type.length + (f.rename ?? '').length;
    return n;
  };

  it('2 then 63 modules of 16,000 heads before 130,000 fields: the answer holds no more than 1,000,000, one line that a module was read only in part, exit 0, under 5 s', { timeout: 900_000 }, () => {
    expect(MODULE.length).toBe(1_016_003);
    expect(MODULE.length).toBeLessThan(RUST_FILE_CAP);
    // Two modules come first: before the fix the answer holds both in full and it fails here; the 63 (a heap abort then) are never reached.
    const scan = scanRust(modules(2));
    expect(held(scan)).toBeLessThanOrEqual(KEEP);
    expect(scan.partial.map((f) => path.basename(f))).toEqual(['m0.rs']);

    const root = modules(63);
    const r = info(root);
    expect(r.exit).toBe(0);
    expect(r.data.info?.[0]).toBe(readInPart('src/m0.rs'));
    expect(r.data.info?.filter((line) => line.includes('read only in part'))).toEqual([readInPart('src/m0.rs')]);
    // The files after it are not read, and that is said once.
    expect(r.data.info?.filter((line) => line.includes('not read'))).toEqual([NOT_READ('src/m1.rs')]);
    expect(r.ms).toBeLessThan(BOUND_MS);
    // main.rs was read whole before the modules: the page keeps its answer.
    expect(r.data.pages?.map((p) => [p.name, p.rust_struct === null || p.rust_struct === 'unknown' ? p.rust_struct : p.rust_struct.name, p.rust_route])).toEqual([['home', 'HomeProps', true]]);
  });
});
// The same gap in time: a body whose first field is none of the scan's (`9`)
// is read again for each head and leaves nothing to keep, so each module
// spends its whole budget and the keeping never ends the run: 63 took over a
// minute. What a run spends is counted across its files as well.
describe('BB-071 / BB-088: forma info answers on an app whose modules each spend all their budget and keep nothing', () => {
  it('20 modules: those that fit in the run are read, the rest are not and it is said once, exit 0', { timeout: 900_000 }, () => {
    const text = '#[derive(PageProps) '.repeat(16_000) + '] struct A '.repeat(16_000) + '{9,' + 'a:u,'.repeat(130_000) + '}\n';
    expect(text.length).toBeLessThan(RUST_FILE_CAP);
    const root = app(MINIMAL_MAIN_RS + Array.from({ length: 20 }, (_, k) => `mod m${k};\n`).join(''));
    for (let k = 0; k < 20; k++) write(path.join(root, 'src', `m${k}.rs`), text);
    const r = info(root);
    expect(r.exit).toBe(0);
    // Two files at their budget are what a run may spend (less what main.rs took of it).
    expect(r.data.info?.slice(0, 2)).toEqual([readInPart('src/m0.rs'), readInPart('src/m1.rs')]);
    expect(r.data.info?.filter((line) => line.includes('read only in part')).length).toBeLessThanOrEqual(3);
    expect(r.data.info?.filter((line) => line.includes('not read'))).toHaveLength(1);
    expect(r.data.info?.find((line) => line.includes('not read'))).toMatch(/^rust: the app takes more work to scan than forma allows; src\/m[23]\.rs and later ones were not read$/);
    expect(r.data.pages?.map((p) => [p.name, p.rust_struct === null || p.rust_struct === 'unknown' ? p.rust_struct : p.rust_struct.name, p.rust_route])).toEqual([['home', 'HomeProps', true]]);
  });
});

// Added with the fix: the budget itself, what a scan that stopped at it
// answers, and the two readers the fix wrote by hand so that their work could
// be counted (the attributes before a `mod`, a field's visibility and name).

const FILE = '/app/src/main.rs';
const headsBeforeOneBody = (heads: number, fields: number) => '#[derive(PageProps) '.repeat(heads) + '] struct A '.repeat(heads) + '{ ' + 'a: u8, '.repeat(fields) + '}\n';

/** A seeded generator (mulberry32): the same inputs on every run. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('D69(a): the work budget of a scan', () => {
  it('grows with the file: 64 for each character and a floor of 2 million, worked out from the length alone', () => {
    expect([SCAN_WORK_PER_BYTE, SCAN_WORK_FLOOR]).toEqual([64, 2_000_000]);
    expect(scanBudget(0)).toBe(2_000_000);
    expect(scanBudget(8_045)).toBe(2_514_880);
    expect(scanBudget(RUST_FILE_CAP)).toBe(69_108_864);
    expect(scanRustSourceCounted('fn main() {}\n', FILE).budget).toBe(scanBudget(13));
  });

  // The numbers at this commit: minimal 81,344 of 2,514,880 (3.2 %), dashboard
  // 83,847 of 2,524,608 (3.3 %), native-router 63,466 of 2,400,320 (2.6 %).
  // About 10 for each character: eleven passes over the text and little else.
  it("every 3.2 template's main.rs is read whole for under 100,000, less than a twentieth of its budget", () => {
    const templates = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'create-app', 'templates');
    const seen: Record<string, number> = {};
    for (const name of ['minimal', 'dashboard', 'native-router']) {
      const src = readFileSync(path.join(templates, name, 'src', 'main.rs'), 'utf8');
      const r = scanRustSourceCounted(src, FILE);
      expect('partial' in r.scan, name).toBe(false);
      expect(r.scan.routes.length, name).toBeGreaterThanOrEqual(5);
      expect(r.work, name).toBeLessThan(100_000);
      expect(r.work * 20, name).toBeLessThan(r.budget);
      seen[name] = r.work;
    }
    expect(Object.keys(seen)).toEqual(['minimal', 'dashboard', 'native-router']);
  });

  it('the work is counted, not timed: the same file costs the same on every run, and a plain file about 10 for each character', () => {
    const src = MINIMAL_MAIN_RS.repeat(40);
    const one = scanRustSourceCounted(src, FILE);
    const two = scanRustSourceCounted(src, FILE);
    expect(two.work).toBe(one.work);
    expect(one.work).toBeGreaterThan(8 * src.length);
    expect(one.work).toBeLessThan(16 * src.length);
    expect('partial' in one.scan).toBe(false);
  });

  it('a scan that stops at its budget keeps what it found, is marked partial, and says no list is whole', () => {
    const src = MINIMAL_MAIN_RS + headsBeforeOneBody(2_000, 6_000);
    const r = scanRustSourceCounted(src, FILE);
    expect(r.work).toBe(r.budget);
    expect(r.scan.partial).toBe(true);
    expect(r.scan.bindsComplete).toBe(false);
    expect(r.scan.routesComplete).toBe(false);
    // The template's two structs stand before the heads, and were read; the binds and routes come after the structs, and were not.
    expect(r.scan.structs.slice(0, 2).map((st) => [st.name, st.fields])).toEqual([
      ['HomeProps', [{ name: 'count', type: 'u32' }]],
      ['AboutProps', []],
    ]);
    expect(r.scan.structs.length).toBeGreaterThan(2);
    expect(r.scan.structs.length).toBeLessThan(2_002);
    expect([r.scan.binds, r.scan.routes]).toEqual([[], []]);
    // The same answer on every run.
    expect(scanRustSource(src, FILE)).toEqual(r.scan);
  });

  it("the review's files, at the scan: which stop at the budget and which are read whole", () => {
    const heads = scanRustSourceCounted(MINIMAL_MAIN_RS + headsBeforeOneBody(6_000, 18_000), FILE);
    expect([heads.scan.partial, heads.work]).toEqual([true, heads.budget]);
    const mods = scanRustSourceCounted(MINIMAL_MAIN_RS + '#[#[#[mod a;'.repeat(86_000) + '\n', FILE);
    expect([mods.scan.partial, mods.work]).toEqual([true, mods.budget]);
    // Each find of these two costs a few characters' work, far less than its own text allows: the files are read whole.
    const binds = scanRustSourceCounted(MINIMAL_MAIN_RS + '.bind("")'.repeat(115_000) + '\n', FILE);
    expect('partial' in binds.scan).toBe(false);
    expect(binds.scan.binds.length).toBe(115_002);
    expect(binds.work * 4).toBeLessThan(binds.budget);
    const nests = scanRustSourceCounted(MINIMAL_MAIN_RS + '.nest('.repeat(173_000) + '\n', FILE);
    expect('partial' in nests.scan).toBe(false);
    expect(nests.scan.unknown.length).toBe(173_000);
    expect(nests.work * 4).toBeLessThan(nests.budget);
  });

  // Each 3.2 template keeps 208 to 309 and spends 63,000 to 84,000: thousands of
  // times less than a run may keep, and over a thousand times less than it may spend.
  it('a run of files may keep 1,000,000 and spend two of the largest files: an app of 64 files, each 16 times a template, is read whole', () => {
    expect([SCAN_RUN_KEEP, SCAN_RUN_WORK]).toEqual([1_000_000, 138_217_728]);
    const one = scanRustSourceCounted(MINIMAL_MAIN_RS, FILE);
    expect(one.kept).toBeLessThan(400);
    expect(one.kept * 2_000).toBeLessThan(SCAN_RUN_KEEP);
    expect(one.work * 1_000).toBeLessThan(SCAN_RUN_WORK);
    const root = app(MINIMAL_MAIN_RS + Array.from({ length: RUST_FILES_CAP - 1 }, (_, k) => `mod m${k};\n`).join(''));
    const text = MINIMAL_MAIN_RS.repeat(16);
    for (let k = 0; k < RUST_FILES_CAP - 1; k++) write(path.join(root, 'src', `m${k}.rs`), text);
    const scan = scanRust(root);
    expect(scan.files.length).toBe(RUST_FILES_CAP);
    expect([scan.partial, scan.bindsComplete, scan.routesComplete]).toEqual([[], true, true]);
    expect(scan.unknown.filter((line) => line.includes('not read'))).toEqual([]);
  });

  it('a module read only in part is named by its own path; main.rs keeps its answers', () => {
    const root = app(MINIMAL_MAIN_RS + 'mod big;\n');
    write(path.join(root, 'src', 'big.rs'), headsBeforeOneBody(2_000, 6_000));
    const scan = scanRust(root);
    expect(scan.partial.map((f) => path.relative(root, f).split(path.sep).join('/'))).toEqual(['src/big.rs']);
    expect([scan.bindsComplete, scan.routesComplete]).toEqual([false, false]);
    const r = info(root);
    expect(r.exit).toBe(0);
    expect(r.data.info?.[0]).toBe(readInPart('src/big.rs'));
    expect(r.data.info?.filter((line) => line.includes('read only in part'))).toEqual([readInPart('src/big.rs')]);
    expect(r.data.pages?.map((p) => [p.name, p.rust_struct === null || p.rust_struct === 'unknown' ? p.rust_struct : p.rust_struct.name, p.rust_route])).toEqual([['home', 'HomeProps', true]]);
  });

  it('a module declared again in the same file is looked for once, and a missing one is said once', () => {
    const root = app(MINIMAL_MAIN_RS + '#[cfg(unix)]\nmod sys;\n#[cfg(windows)]\nmod sys;\nmod other;\n');
    const scan = scanRust(root);
    expect(scan.unknown.map((line) => line.replace(/ declared in .*/, ''))).toEqual(['module sys', 'module other']);
    expect(scan.partial).toEqual([]);
  });

  it('a file read whole has no such line, and no partial mark', () => {
    const root = app(MINIMAL_MAIN_RS);
    expect(scanRust(root).partial).toEqual([]);
    expect((info(root).data.info ?? []).filter((line) => line.includes('read only in part'))).toEqual([]);
  });

  // verify's dist step asks distLink, and prints the line for each file in `partial`.
  it('the dist link of a file read only in part: never "differs", and the file is named', () => {
    const embed = (folder: string) => `#[derive(RustEmbed)]\n#[folder = "${folder}"]\nstruct Assets;\nfn main() {}\n`;
    const link = (mainRs: string) => {
      const root = app(mainRs);
      const project = findProject(root);
      return { root, link: distLink(project, readBuildConfig(project)) };
    };
    // build.ts writes admin/dist. Read whole, an embed of another folder of the frontend differs.
    expect(link(embed('admin/out/')).link.state).toBe('differs');
    // Read only in part, the text the scan did not reach may name admin/dist: unknown, with the file.
    const other = link(embed('admin/out/') + headsBeforeOneBody(2_000, 6_000));
    expect(other.link).toEqual({ state: 'unknown', partial: [path.join(other.root, 'src', 'main.rs')] });
    // What was read names the build's folder: the same, and the file is still named.
    const same = link(embed('admin/dist/') + headsBeforeOneBody(2_000, 6_000));
    expect(same.link).toEqual({ state: 'same', partial: [path.join(same.root, 'src', 'main.rs')] });
    expect(link(embed('admin/dist/')).link).toEqual({ state: 'same' });
  });
});

describe('D69(a): the readers written by hand read what the patterns read', () => {
  it('the attributes before a mod: 30000 seeded runs against the pattern the scan used', () => {
    const was = /((?:#\s*\[[^\]]*\]\s*)*)(?:pub\b\s*(?:\([^)]*\))?\s*)?$/;
    const parts = ['#[cfg(test)]', '#[cfg(test)]', '# [ cfg ( test ) ]', '#[path = "x.rs"]', '#[path]', '#[allow(x)]', '#[a #[b]', '#[', '#', ']', '[', 'pub', 'pub ', 'pub(crate)', 'pub(crate) ', 'pub(in a::b) ', 'pub(', 'pub()', ')', '(', 'xpub ', 'public ', ' ', ' ', '\n', '\t', ' ', 'x', ';', 'fn f();', 'cfg(test)', 'p', 'pubpub ', '_'];
    const next = prng(881);
    const seen = { skipped: 0, refused: 0, followed: 0 };
    for (let k = 0; k < 30_000; k++) {
      let before = '';
      // Some runs are longer than the 400 characters the scan looks back over.
      const count = 1 + Math.floor(next() * (k % 10 === 0 ? 120 : 8));
      for (let j = 0; j < count; j++) before += parts[Math.floor(next() * parts.length)];
      const scan = scanRustSource(`${before}mod a;`, FILE);
      // The pattern needs a boundary before `mod`; without one the scan finds no module at all.
      const found = !/[A-Za-z0-9_]$/.test(before);
      const attrs = (was.exec(before.slice(Math.max(0, before.length - 400))) as RegExpExecArray)[1];
      const expected = !found ? 'none' : /#\s*\[\s*cfg\s*\(\s*test\s*\)\s*\]/.test(attrs) ? 'skipped' : /#\s*\[\s*path\b/.test(attrs) ? 'refused' : 'followed';
      const got = scan.mods.length === 1 ? 'followed' : scan.unknown.some((line) => line.startsWith('module a at')) ? 'refused' : found ? 'skipped' : 'none';
      expect(got, JSON.stringify(before)).toBe(expected);
      if (expected !== 'none') seen[expected]++;
    }
    // Each outcome is reached often enough to tell the two readings apart.
    expect(seen.skipped).toBeGreaterThan(1_000);
    expect(seen.refused).toBeGreaterThan(1_000);
    expect(seen.followed).toBeGreaterThan(5_000);
  });

  it("a field's visibility and name: 30000 seeded fields against the patterns the scan used", () => {
    const vis = /^pub\b\s*(\([^)]*\))?\s*/;
    const decl = /^(?:r#)?([A-Za-z_][A-Za-z0-9_]*)\s*:/;
    const parts = ['pub', 'pub ', 'pub(crate) ', 'pub(crate)', 'pub (in a::b)\n', 'pub(', 'pub()', 'public', 'r#', 'r#type', 'a', 'b_2', '_', '9', ' ', ' ', '\n', ' ', ':', ':', ': u8', ': Vec<u8>', '(', ')', 'x'];
    const next = prng(882);
    let named = 0;
    let withVis = 0;
    for (let k = 0; k < 30_000; k++) {
      let text = '';
      const pick = (from: string[]) => from[Math.floor(next() * from.length)];
      if (k % 2 === 0) {
        // Half of them are shaped like a field: a visibility or none, a name, a colon or none, a type or none.
        text = pick(['', '', 'pub ', 'pub(crate) ', 'pub(crate)', 'pub (in a::b)\n', 'pub', 'pub(', 'public ']) + pick(['a', 'b_2', '_', 'r#type', 'r#', '9', 'pub']) + pick([':', ' :', '\n: ', '\u00a0:', '', ' ']) + pick([' u8', 'Vec<u8>', ' Option< String >', '', ' ']);
      } else {
        const count = 1 + Math.floor(next() * 6);
        for (let j = 0; j < count; j++) text += pick(parts);
      }
      const structs = scanRustSource(`#[derive(PageProps)] struct A { ${text} }`, FILE).structs;
      // What the scan read of the field: its leading whitespace is skipped before either pattern is asked.
      const field = text.trimStart() + ' ';
      const v = vis.exec(field);
      const rest = v ? field.slice(v[0].length) : field;
      const d = decl.exec(rest);
      const type = d ? rest.slice(d[0].length).replace(/\s+/g, ' ').trim() : '';
      // A bracket left open or a comma changes where the field ends: nothing to compare.
      if (/[(),]/.test(text.replace(/pub\s*\([^()]*\)/g, ''))) continue;
      const expected = d && type ? [{ name: d[1], type }] : 'unknown';
      expect(structs.length === 1 ? structs[0].fields : null, JSON.stringify(text)).toEqual(text.trim() === '' ? [] : expected);
      if (expected !== 'unknown') named++;
      if (expected !== 'unknown' && v) withVis++;
    }
    // Fields are read often enough, with a visibility and without, to tell the two readings apart.
    expect(named).toBeGreaterThan(3_000);
    expect(withVis).toBeGreaterThan(500);
  });
});

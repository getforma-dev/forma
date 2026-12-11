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

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { infoCommand, type InfoData } from '../../src/commands/info.js';
import { RUST_FILE_CAP } from '../../src/core/rust-scan.js';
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

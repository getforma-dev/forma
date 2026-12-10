/**
 * Every BUILD code is exercised and explained (FORMA-388; plan step 8.8,
 * framework change F11 part 1).
 *
 * For each code in the catalogue (src/diagnostics.ts) this test requires:
 *
 *   - an entry in tests/fixtures/conformance-coverage.json, which says how the
 *     code is exercised:
 *       pair     a fail/pass fixture pair in tests/fixtures/conformance/<code>/
 *                (the fail half marks the code with `expect: <code>`), which
 *                tests/diagnostics-conformance.test.ts compiles and checks at
 *                the marked lines;
 *       example  a code no page can trigger (the build's own, its config, the
 *                raw-entry lint, or the compiler failing): its section in
 *                docs/subset.md carries an "#### Example" subsection, in a
 *                fixed format, with the triggering input and the message, and
 *                `tested_by` names existing tests that trigger it, each of which
 *                names the code literally; and the message's first line shares
 *                a literal run of at least 20 characters (outside the code and
 *                placeholders such as <project>) with packages/compiler/src or
 *                packages/build/src, so a later wording change fails here;
 *   - an anchor (the code lowercased) in the output of
 *     scripts/diagnostics-json.mjs, the JSON `forma explain` and the site read;
 *   - a non-empty why and fix, in the catalogue and in that output.
 *
 * A code added to the catalogue without a pair or an example, an anchor, a why
 * and a fix fails here, so CI refuses it.
 *
 * Part 2 (FORMA-388, step 8.8): every FORMA_E_* runtime code a file under
 * packages/<name>/src names (tests excluded; scripts/diagnostics-json.mjs's
 * runtimeCodes()) has one entry in docs/DIAGNOSTICS.md with a documented
 * example, and a row in the diagnostics JSON with its anchor and a title, why
 * and fix (runtimeCoverageProblems()). packages/cli/tests/runtime-codes.test.ts
 * runs the same rule on macOS, which this suite's CI jobs do not.
 */

import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { DIAGNOSTIC_CATALOGUE } from '../src/diagnostics';
// The repository's diagnostics JSON generator (plain ESM, no types).
// @ts-expect-error -- untyped .mjs module outside the package
import { buildDiagnostics, openSource, runtimeCodes, runtimeCoverageProblems, validateDiagnostics } from '../../../scripts/diagnostics-json.mjs';

const REPO = resolve(__dirname, '../../..');
const CORPUS = resolve(__dirname, 'fixtures/conformance');
const MANIFEST = resolve(__dirname, 'fixtures/conformance-coverage.json');
const CATALOGUE_DOC = resolve(__dirname, '../docs/subset.md');

type Coverage = { kind: 'pair' } | { kind: 'example'; tested_by: string[] };

const CODES = DIAGNOSTIC_CATALOGUE.map((e) => e.code);

/** Reads a text file with LF line endings: Windows checkouts may hold CRLF. */
function readText(path: string): string {
  return readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
}

function filesUnder(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) filesUnder(path, out);
    else out.push(path);
  }
  return out;
}

let sourceText: string | undefined;
/** Every file of packages/compiler/src and packages/build/src, joined. */
function source(): string {
  sourceText ??= ['packages/compiler/src', 'packages/build/src']
    .flatMap((dir) => filesUnder(join(REPO, dir)))
    .map(readText)
    .join('\n');
  return sourceText;
}

/** The shortest literal run of a message the source must contain. */
const MIN_RUN = 20;

/**
 * The longest run of the message's first line that appears literally in the
 * source, outside the code and the placeholders (<project>, <line>, …).
 */
function longestSourceRun(message: string, code: string): string {
  const src = source();
  let best = '';
  const segments = message.split('\n')[0]!.split(code).flatMap((s) => s.split(/<[a-z]+>|…/));
  for (const seg of segments) {
    for (let i = 0; i + best.length < seg.length; i++) {
      for (let j = i + best.length + 1; j <= seg.length && src.includes(seg.slice(i, j)); j++) {
        best = seg.slice(i, j);
      }
    }
  }
  return best;
}

function manifest(): Record<string, Coverage> {
  if (!existsSync(MANIFEST)) throw new Error(`no coverage manifest at ${MANIFEST}`);
  const parsed = JSON.parse(readText(MANIFEST)) as { version: number; codes: Record<string, Coverage> };
  expect(parsed.version).toBe(1);
  return parsed.codes;
}

/** A code's section in docs/subset.md, from its heading to the next code's. */
function section(doc: string, code: string): string {
  const start = doc.indexOf(`\n### ${code} `);
  if (start < 0) return '';
  const next = doc.indexOf('\n### ', start + 1);
  return doc.slice(start, next < 0 ? undefined : next);
}

/**
 * The documented example of a section, in the fixed format:
 *
 *   #### Example
 *
 *   **Input.** <one line saying what triggers it>
 *
 *   ```<lang>
 *   <the config, command or source>
 *   ```
 *
 *   **Message.**
 *
 *   ```text
 *   <the message the code prints>
 *   ```
 */
const EXAMPLE = /\n#### Example\n\n\*\*Input\.\*\* [^\n]+\n\n```[a-z]*\n([\s\S]+?)\n```\n\n\*\*Message\.\*\*\n\n```text\n([\s\S]+?)\n```\n/;

function example(text: string): { input: string; message: string } | undefined {
  const m = EXAMPLE.exec(text);
  return m ? { input: m[1]!, message: m[2]! } : undefined;
}

describe('every BUILD code has a fail/pass pair or a documented example', () => {
  it('the coverage manifest names every catalogue code, in order, and no other', () => {
    expect(Object.keys(manifest())).toEqual(CODES);
  });

  it.each(CODES)('%s', (code) => {
    const coverage = manifest()[code];
    expect(coverage, `${code}: not in ${MANIFEST}`).toBeDefined();
    const dir = join(CORPUS, code);
    const doc = readText(CATALOGUE_DOC);
    const text = section(doc, code);
    expect(text, `${code}: no section in docs/subset.md`).not.toBe('');

    if (coverage!.kind === 'pair') {
      expect(existsSync(join(dir, 'fail')), `${code}: no fail/ fixture`).toBe(true);
      expect(existsSync(join(dir, 'pass')), `${code}: no pass/ fixture`).toBe(true);
      const marked = readdirSync(join(dir, 'fail'))
        .some((name) => readFileSync(join(dir, 'fail', name), 'utf8').includes(`expect: ${code}`));
      expect(marked, `${code}: fail/ marks no line with expect: ${code}`).toBe(true);
      // A pair is linked from the documentation, not described twice.
      expect(text, code).toContain(`(../tests/fixtures/conformance/${code}/fail/)`);
      expect(text, code).not.toContain('#### Example');
      return;
    }

    expect(coverage!.kind, `${code}: kind must be "pair" or "example"`).toBe('example');
    // A code with a fixture directory is a pair: it is not documented instead.
    expect(existsSync(dir), `${code}: has fixtures but is listed as an example`).toBe(false);
    const found = example(text);
    expect(found, `${code}: docs/subset.md has no "#### Example" with **Input.** and **Message.** blocks`).toBeDefined();
    expect(found!.input.trim(), code).not.toBe('');
    expect(found!.message, `${code}: the example's message does not carry the code`).toContain(code);
    const run = longestSourceRun(found!.message, code);
    expect(
      run.length,
      `${code}: the example's message shares no ${MIN_RUN}-character literal run with packages/compiler/src or packages/build/src (longest: ${JSON.stringify(run)}); copy the message the source prints`,
    ).toBeGreaterThanOrEqual(MIN_RUN);
    const tested = coverage!.tested_by;
    expect(Array.isArray(tested) && tested.length > 0, `${code}: tested_by names no test`).toBe(true);
    for (const path of tested) {
      expect(path, path).toMatch(/^packages\/[a-z-]+\/tests\/[\w./-]+\.test\.ts$/);
      expect(existsSync(join(REPO, path)), `${code}: ${path} does not exist`).toBe(true);
      expect(readText(join(REPO, path)).includes(code), `${code}: ${path} never names ${code}`).toBe(true);
    }
  });
});

describe('every BUILD code is explained and anchored', () => {
  it('has a why and a fix in the catalogue', () => {
    for (const e of DIAGNOSTIC_CATALOGUE) {
      expect(e.why.trim(), `${e.code}: empty why`).not.toBe('');
      expect(e.fix.trim(), `${e.code}: empty fix`).not.toBe('');
    }
  });

  it('has an anchor, a why and a fix in the output of scripts/diagnostics-json.mjs', () => {
    const { doc } = buildDiagnostics({ root: REPO }) as {
      doc: { codes: Array<{ code: string; family: string; anchor: string; why: string; fix: string }> };
    };
    // The BUILD rows alone: the other families are scripts/diagnostics-json.test.mjs's.
    const build = doc.codes.filter((d) => d.family === 'BUILD');
    expect(validateDiagnostics({ ...doc, codes: build })).toEqual([]);
    const byCode = new Map(build.map((d) => [d.code, d]));
    for (const code of CODES) {
      const entry = byCode.get(code);
      expect(entry, `${code}: not in the diagnostics JSON`).toBeDefined();
      expect(entry!.anchor, code).toBe(code.toLowerCase());
      expect(entry!.why.trim(), `${code}: empty why in the JSON`).not.toBe('');
      expect(entry!.fix.trim(), `${code}: empty fix in the JSON`).not.toBe('');
    }
    // And the JSON's BUILD family is exactly the catalogue.
    expect(build.map((d) => d.code)).toEqual(CODES);
  });
});

describe('every FORMA_E_* runtime code is documented, exemplified, anchored and explained', () => {
  type Row = { code: string; family: string; anchor: string; title: string; why: string; fix: string };
  type Doc = { codes: Row[] };
  const DIAGNOSTICS_DOC = join(REPO, 'docs/DIAGNOSTICS.md');
  const tree = () => {
    const named = runtimeCodes(openSource(REPO)) as Map<string, Set<string>>;
    const { doc } = buildDiagnostics({ root: REPO }) as { doc: Doc };
    return { named, doc, docText: readText(DIAGNOSTICS_DOC) };
  };

  it('holds on the tree: every code packages/*/src names has a docs entry, an example and a JSON row', () => {
    const { named, doc, docText } = tree();
    // 48 when FORMA-388 landed; a code is added with its entry, never dropped silently.
    expect(named.size).toBeGreaterThanOrEqual(48);
    expect(runtimeCoverageProblems({ named, docText, doc })).toEqual([]);
    const runtime = doc.codes.filter((d) => d.family === 'FORMA_E');
    expect(validateDiagnostics({ ...doc, codes: runtime })).toEqual([]);
    expect(runtime.map((d) => d.code).sort()).toEqual([...named.keys()].sort());
  });

  it('refuses a planted undocumented code, a code without an example, a missing JSON row and a stale entry', () => {
    const { named, doc, docText } = tree();
    const planted = new Map(named);
    planted.set('FORMA_E_PLANTED_UNDOCUMENTED', new Set(['packages/core/src/planted.ts']));
    expect(runtimeCoverageProblems({ named: planted, docText, doc })).toEqual([
      'FORMA_E_PLANTED_UNDOCUMENTED: named in packages/core/src/planted.ts but docs/DIAGNOSTICS.md has no entry for it',
    ]);

    const noExample = docText.replace(/(### FORMA_E_SYNTAX [^\n]*\n[\s\S]*?)#### Example/, '$1#### Sample');
    expect(noExample).not.toBe(docText);
    expect(runtimeCoverageProblems({ named, docText: noExample, doc })).toEqual([
      'FORMA_E_SYNTAX: its docs/DIAGNOSTICS.md section has no "#### Example" with **Input.** and **Message.** blocks',
    ]);
    const noLine = docText.replace(/^- `FORMA_E_HYDRATE_REF`: .*$/m, '');
    expect(runtimeCoverageProblems({ named, docText: noLine, doc })).toEqual([
      'FORMA_E_HYDRATE_REF: docs/DIAGNOSTICS.md has no example line "- `FORMA_E_HYDRATE_REF`: …" for its table row',
    ]);

    const noRow = { ...doc, codes: doc.codes.filter((d) => d.code !== 'FORMA_E_BUDGET') };
    expect(runtimeCoverageProblems({ named, docText, doc: noRow })).toEqual(['FORMA_E_BUDGET: not in the diagnostics JSON']);
    const emptyFix = { ...doc, codes: doc.codes.map((d) => (d.code === 'FORMA_E_LIMIT' ? { ...d, fix: ' ' } : d)) };
    expect(runtimeCoverageProblems({ named, docText, doc: emptyFix })).toEqual(['FORMA_E_LIMIT: empty fix in the diagnostics JSON']);

    const retired = new Map(named);
    retired.delete('FORMA_E_MOUNT_GONE');
    expect(runtimeCoverageProblems({ named: retired, docText, doc })).toEqual([
      'FORMA_E_MOUNT_GONE: docs/DIAGNOSTICS.md documents it but no packages/*/src file names it; retire its entry with the code',
    ]);
  });

  // D49: --ref v3.2.0 gives every runtime code the tag's sources name, with the
  // working tree's text. A clone without the tag skips this case, unless
  // FORMA_DIAGNOSTICS_REQUIRE_TAG=1 (CI's check job) says the tag is there.
  const TAG = 'v3.2.0';
  const tagged = (() => {
    try { return !!openSource(REPO, TAG); } catch { return process.env.FORMA_DIAGNOSTICS_REQUIRE_TAG === '1'; }
  })();
  // At the tag only the tag's codes are checked: a code documented today that
  // the tag lacks is legal (D49), so the stale-entry check is off.
  it.runIf(tagged)(`holds at ${TAG}: every code the tag names is in --ref ${TAG}, with today's entry`, () => {
    const named = runtimeCodes(openSource(REPO, TAG)) as Map<string, Set<string>>;
    const { doc } = buildDiagnostics({ root: REPO, ref: TAG }) as { doc: Doc };
    expect(named.size).toBe(48);
    expect(runtimeCoverageProblems({ named, docText: readText(DIAGNOSTICS_DOC), doc, stale: false })).toEqual([]);
    expect(doc.codes.filter((d) => d.family === 'FORMA_E').map((d) => d.code).sort()).toEqual([...named.keys()].sort());
  });

  it('allows a code documented today but absent at an older ref, and still requires its docs on the tree', () => {
    const { named, doc, docText } = tree();
    const PLANTED = 'FORMA_E_PLANTED_MAIN';
    const section = [
      `### ${PLANTED} A code only main names`,
      '',
      'Planted by the test: main names it and the tag does not. Remove the planted code.',
      '',
      '#### Example',
      '',
      '**Input.** Anything.',
      '',
      '```ts',
      'planted();',
      '```',
      '',
      '**Message.**',
      '',
      '```text',
      `${PLANTED}: planted`,
      '```',
      '',
    ].join('\n');
    const documented = docText.replace(/\n## Network diagnostics\n/, `\n${section}\n## Network diagnostics\n`);
    expect(documented).not.toBe(docText);
    const onMain = new Map(named);
    onMain.set(PLANTED, new Set(['packages/core/src/planted.ts']));

    // The tag's codes (here the tree's, which lack the planted one) with today's
    // docs and the ref's JSON: legal (D49).
    expect(runtimeCoverageProblems({ named, docText: documented, doc, stale: false })).toEqual([]);
    if (tagged) {
      const atTag = runtimeCodes(openSource(REPO, TAG)) as Map<string, Set<string>>;
      const { doc: tagDoc } = buildDiagnostics({ root: REPO, ref: TAG }) as { doc: Doc };
      expect(atTag.has(PLANTED)).toBe(false);
      expect(runtimeCoverageProblems({ named: atTag, docText: documented, doc: tagDoc, stale: false })).toEqual([]);
    }
    // The stale check still runs on the working tree.
    expect(runtimeCoverageProblems({ named, docText: documented, doc })).toEqual([
      `${PLANTED}: docs/DIAGNOSTICS.md documents it but no packages/*/src file names it; retire its entry with the code`,
    ]);
    // On the working tree, where main names it, its docs are still required.
    expect(runtimeCoverageProblems({ named: onMain, docText, doc })).toEqual([
      `${PLANTED}: named in packages/core/src/planted.ts but docs/DIAGNOSTICS.md has no entry for it`,
    ]);
    expect(runtimeCoverageProblems({ named: onMain, docText, doc, stale: false })).toEqual([
      `${PLANTED}: named in packages/core/src/planted.ts but docs/DIAGNOSTICS.md has no entry for it`,
    ]);
    expect(runtimeCoverageProblems({ named: onMain, docText: documented, doc })).toEqual([`${PLANTED}: not in the diagnostics JSON`]);
  });

  it('reads the table-row example lines under the Examples heading only', () => {
    const { named, doc, docText } = tree();
    // The same line outside the Examples heading is no example (N1).
    const line = /^- `FORMA_E_HYDRATE_REF`: .*$/m.exec(docText)![0];
    const moved = docText.replace(`${line}\n`, '').replace(/\n## Expression diagnostics\n\n/, `\n## Expression diagnostics\n\n${line}\n\n`);
    expect(moved).not.toBe(docText);
    expect(moved).toContain(line);
    expect(runtimeCoverageProblems({ named, docText: moved, doc })).toEqual([
      'FORMA_E_HYDRATE_REF: docs/DIAGNOSTICS.md has no example line "- `FORMA_E_HYDRATE_REF`: …" for its table row',
    ]);
  });

  it('carries the documented example in the JSON, on FORMA_E_* rows only', () => {
    const { named, doc } = tree();
    const runtime = doc.codes.filter((d) => d.family === 'FORMA_E') as (Row & { example?: string })[];
    expect(runtime.filter((d) => d.example?.trim()).map((d) => d.code).sort()).toEqual([...named.keys()].sort());
    const noExample = { ...doc, codes: doc.codes.map((d) => (d.code === 'FORMA_E_BUDGET' ? { ...d, example: undefined } : d)) };
    expect(runtimeCoverageProblems({ named, docText: readText(DIAGNOSTICS_DOC), doc: noExample })).toEqual(['FORMA_E_BUDGET: no example in the diagnostics JSON']);
    const at = doc.codes.findIndex((d) => d.code === 'BUILD-601');
    const onBuild = { ...doc, codes: doc.codes.map((d, k) => (k === at ? { ...d, example: 'x' } : d)) };
    expect(validateDiagnostics(onBuild)).toEqual([`codes[${at}] BUILD-601: example is a non-empty string on FORMA_E codes only`]);
    const blank = { ...doc, codes: doc.codes.map((d) => (d.code === 'FORMA_E_BUDGET' ? { ...d, example: ' ' } : d)) };
    expect(validateDiagnostics(blank).join('\n')).toMatch(/FORMA_E_BUDGET: example is a non-empty string on FORMA_E codes only/);
  });

  it('reads a CRLF checkout of the docs as the LF one', () => {
    const { named, doc, docText } = tree();
    expect(runtimeCoverageProblems({ named, docText: docText.replace(/\n/g, '\r\n'), doc })).toEqual([]);
  });

  it('counts whole codes in non-test sources only: no prefix, no test file', () => {
    const files: Record<string, string> = {
      'packages/core/src/a.ts': "throw err('FORMA_E_PLANTED_ONE'); // refused with a `FORMA_E_GRANT_*` code",
      'packages/core/src/b.ts': 'const code = `FORMA_E_RAW_${sink}`; // FORMA_E_PLANTED_TWO\r\n',
    };
    const source = { runtimeFiles: () => Object.keys(files), read: (path: string) => files[path]! };
    const found = runtimeCodes(source) as Map<string, Set<string>>;
    expect([...found.keys()].sort()).toEqual(['FORMA_E_PLANTED_ONE', 'FORMA_E_PLANTED_TWO']);
    const listed = openSource(REPO).runtimeFiles() as string[];
    expect(listed.some((path) => /__tests__\/|\.test\./.test(path))).toBe(false);
    expect(listed).toContain('packages/core/src/expr/errors.ts');
    expect(listed).toContain('packages/build/src/service-worker.ts');
  });
});

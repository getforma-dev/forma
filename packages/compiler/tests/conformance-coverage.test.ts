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
 */

import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { DIAGNOSTIC_CATALOGUE } from '../src/diagnostics';
// The repository's diagnostics JSON generator (plain ESM, no types).
// @ts-expect-error -- untyped .mjs module outside the package
import { buildDiagnostics, validateDiagnostics } from '../../../scripts/diagnostics-json.mjs';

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

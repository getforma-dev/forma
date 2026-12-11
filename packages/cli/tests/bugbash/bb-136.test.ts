// BB-136 (bug bash round 5, C.2): where a fail/pass pair does not fit in the
// answer, forma explain kept the first of its lines. For BUILD-612 and
// BUILD-613 that cut the faulty line, the one its fixture marks with
// `expect: CODE`; for BUILD-622 both sides were cut to one and the same text.
// The marked line is kept, and two sides that would print the same text print
// their file paths only.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { explainCode, explainText } from '../../src/commands/explain.js';
import { loadBundle } from '../../src/core/knowledge.js';
import { ownPackageDir } from '../../src/core/versions.js';

const bundle = loadBundle('3.2.0');
const pairs = bundle.diagnostics.codes.map((row) => explainCode(bundle, row.code)).filter((data) => data.examples !== null);

/** What the text prints under `fail:` or `pass:`. */
const printed = (text: string, side: 'fail' | 'pass') => new RegExp(`^${side}: .*\\n((?: {2}\\| .*\\n)*)`, 'm').exec(text)![1];

describe("BB-136: explain's examples show the fault", () => {
  it('every fail excerpt keeps the line its fixture marks', () => {
    expect(pairs.length).toBe(52);
    for (const { code, examples } of pairs) {
      const { path: file, excerpt } = examples!.fail;
      const marked = readFileSync(path.join(ownPackageDir(), ...file.split('/')), 'utf8').split(/\r?\n/).find((l) => l.includes(`expect: ${code}`))!.trim();
      expect(excerpt.split('\n').some((l) => marked.startsWith(l.trim().replace(/…$/, ''))), code).toBe(true);
    }
  });

  it('BUILD-612, BUILD-613 and BUILD-616 show the fault, and the line that clears it', () => {
    const shown = (code: string) => pairs.find((p) => p.code === code)!.examples!;
    expect(shown('BUILD-612').fail.excerpt).toContain("createList(todos, (r) => r.id + '!',");
    expect(shown('BUILD-612').pass.excerpt).toContain('createList(todos, (r) => r.id,');
    expect(shown('BUILD-613').fail.excerpt).toContain('(r) => r.done ? <li>');
    expect(shown('BUILD-613').pass.excerpt).toContain('(r) => <li>{r.title}</li>');
    expect(shown('BUILD-616').fail.excerpt).toContain("const todos = [{ id: 1, title: 'a' }];\n<ul>{createList(todos,");
    expect(shown('BUILD-616').pass.excerpt).toContain('createList(todos,');
  });

  it('no example prints one text for both sides', () => {
    for (const data of pairs) {
      const text = explainText(data);
      const [fail, pass] = [printed(text, 'fail'), printed(text, 'pass')];
      if (fail === pass) expect([fail, pass], data.code).toEqual(['', '']);
    }
    const text = explainText(pairs.find((p) => p.code === 'BUILD-622')!);
    expect(text).toContain('fail: knowledge/3.2.0/pairs/BUILD-622/fail/app.ts\npass: knowledge/3.2.0/pairs/BUILD-622/pass/app.ts\n');
  });
});

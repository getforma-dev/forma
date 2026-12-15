// BB-058 (bug bash stage 1 round 2, T3.8): `forma docs recipes` lists the
// recipes and the docs index advertises it, but `forma docs 'recipes#nope'`,
// `recipes --cursor 1`, `recipes/#x` and `recipes.md` said "no document
// recipes", next `forma docs`: the message denied a slug the tool offers and
// the next line sent the reader a step back. The list is a known target in
// every spelling; it has no sections and no pages, and says so with the next
// line `forma docs recipes`. The code (CLI-016) and exit (2) do not change.

import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.js';
import { tempDir } from '../fixtures.js';

interface Refusal {
  ok: boolean;
  code: string | null;
  message: string;
  next: string[];
}

async function docs(...args: string[]): Promise<{ exit: number; body: Record<string, unknown> }> {
  let out = '';
  const exit = await run(['docs', ...args, '--json'], { cwd: tempDir(), reexec: false, stdout: { write: (s: string) => (out += s) }, stderr: { write: () => true } });
  return { exit, body: JSON.parse(out) as Record<string, unknown> };
}

describe('BB-058: the recipes list is a known docs target in every spelling', () => {
  for (const args of [['recipes#nope'], ['recipes/#x'], ['recipes.md#x'], ['  recipes#nope '], ['recipes', '--cursor', '1'], ['recipes/', '--cursor', '5'], ['recipes.md', '--cursor', '2']]) {
    it(`forma docs ${args.join(' ')}: CLI-016, exit 2, never "no document recipes", next forma docs recipes`, async () => {
      const r = await docs(...args);
      expect(r.exit).toBe(2);
      const body = r.body as unknown as Refusal;
      expect(body.code).toBe('CLI-016');
      expect(body.message).not.toContain('no document');
      expect(body.message).toContain('the recipes list');
      expect(body.next).toEqual(['forma docs recipes']);
    });
  }

  it('an anchor on the list is named in the refusal, and a cursor too', async () => {
    expect(((await docs('recipes#nope')).body as unknown as Refusal).message).toContain('#nope');
    expect(((await docs('recipes', '--cursor', '7')).body as unknown as Refusal).message).toContain('--cursor');
  });

  for (const spelling of ['recipes', 'recipes/', 'recipes.md', 'recipes#', ' recipes ']) {
    it(`forma docs "${spelling}" is the list itself`, async () => {
      const r = await docs(spelling);
      expect(r.exit).toBe(0);
      expect(r.body).toMatchObject({ schema: 'forma-docs/1', kind: 'index', next: ['forma docs recipes/<name>'] });
      expect(Object.keys(r.body.documents as Record<string, string>).every((slug) => slug.startsWith('recipes/'))).toBe(true);
    });
  }

  it('the neighbours keep their answers: an unknown recipe, an unknown document, an unknown section', async () => {
    const recipe = (await docs('recipes/nope')).body as unknown as Refusal;
    expect(recipe).toMatchObject({ code: 'CLI-016', next: ['forma docs recipes'] });
    expect(recipe.message).toContain('no document');
    const doc = (await docs('nope#x')).body as unknown as Refusal;
    expect(doc).toMatchObject({ code: 'CLI-016', next: ['forma docs'] });
    const section = (await docs('recipes/add-page#nope')).body as unknown as Refusal;
    expect(section).toMatchObject({ code: 'CLI-016', next: ['forma docs recipes/add-page'] });
    // A document whose name only starts like the list is not the list.
    expect(((await docs('recipesx#y')).body as unknown as Refusal).message).toContain('no document');
  });
});

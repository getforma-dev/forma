// The texts that the page and a server read alike: spec/agent-ui/corpus/markdown. This writes what the page makes of
// each, and `crates/forma-a2ui/tests/markdown.rs` holds the server to it.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { readMarkdown } from '../../src/basic/markdown.js';
import { richText } from '../../src/basic/rich-text.js';
import type { Count, RenderContext } from '../../src/renderer/types.js';

const CORPUS = resolve(import.meta.dirname, '../../../../spec/agent-ui/corpus/markdown');
const { texts } = JSON.parse(readFileSync(resolve(CORPUS, 'cases.json'), 'utf8')) as { texts: string[] };

/** What the Text makes of a text for its place, and what it counts for: the setting is read as the kernel reads it. */
export function drawn(text: string, phrasing: boolean): { nodes: unknown; counted: number } {
  let counted = 0;
  let nodes: unknown;
  const context = {
    phrasing, adopting: () => false, text: (value: unknown) => String(value),
    prop(name: string, as?: (value: unknown, count: Count) => unknown) {
      if (name === 'text') nodes = as?.(text, more => { counted += more; });
      return () => undefined;
    },
  };
  richText.render(context as unknown as RenderContext);
  return { nodes, counted };
}

it('every text of the corpus is read once, and the texts are told apart', () => {
  expect(new Set(texts).size).toBe(texts.length);
  expect(texts.length).toBeGreaterThan(150);
});

// Written anew by `npx vitest run tests/basic/markdown-corpus.test.ts -u` in packages/a2ui.
it('the page reads the texts of the corpus as the file says, in a place for blocks and in one that takes none', async () => {
  const lines = texts.map(text => {
    const [block, phrasing] = [drawn(text, false), drawn(text, true)];
    return ` ${JSON.stringify({ text, tree: readMarkdown(text, () => {}), block: block.nodes, phrasing: phrasing.nodes, counted: [block.counted, phrasing.counted] })}`;
  });
  const about = 'What the page makes of each text of cases.json, recorded by packages/a2ui/tests/basic/markdown-corpus.test.ts. README.md beside it has the rest.';
  await expect(`{"about": ${JSON.stringify(about)},\n "cases": [\n${lines.join(',\n')}\n]}\n`).toMatchFileSnapshot(resolve(CORPUS, 'drawn.json'));
});

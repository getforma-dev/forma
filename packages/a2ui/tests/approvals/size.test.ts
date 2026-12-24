// @vitest-environment node
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { bundle, measure } from '../../../../scripts/agent-ui-size.mjs';

// The source, not the build, so that this measures what is being changed.
const SOURCE = resolve(import.meta.dirname, '../../src/ag-ui.ts');
/** What only the forms have, and what only the renderer has. */
const MARKS = ['a2ui-questions-text', 'uniqueItems', 'a2ui-surface-content'];

const page = async (names: string): Promise<{ marks: string[]; gzip: number }> => {
  const { loaded } = await bundle(`export { ${names} } from ${JSON.stringify(SOURCE)};`);
  const text = new TextDecoder().decode(loaded);
  return { marks: MARKS.filter(mark => text.includes(mark)), gzip: measure(loaded).gzip };
};

it('a page that carries surfaces and names no form pays for none, and for nothing that draws', async () => {
  const bridge = await page('createSurfaceBridge');
  expect(bridge.marks).toEqual([]);
  expect(bridge.gzip).toBeLessThan(4_000);
  expect((await page('createSurfaceBridge, renderInterrupts')).marks).toEqual(MARKS);
});

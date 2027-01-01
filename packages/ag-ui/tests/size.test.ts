import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { bundle, measure } from '../../../scripts/agent-ui-size.mjs';

// The source, not the build, so that this measures what is being changed. A page's bundler leaves out the same.
const SOURCE = fileURLToPath(new URL('../src/index.ts', import.meta.url));
const page = async (names: string): Promise<Uint8Array> => (await bundle(`export { createAgUiClient, ${names} } from ${JSON.stringify(SOURCE)};`)).code;
const DRAWS = 'text, selectMessages, activities, selectActivities';
/** Strings of `families/tools.ts`, `tools.ts` and `parameters.ts` that a minifier keeps. */
const OF_TOOLS = ['the arguments were cut off', 'the arguments are not JSON', 'tool-call-not-kept', 'this page has no tool of that name', 'cannot be checked', 'the person did not allow it'];

describe('what a page pays for', () => {
  it('a page that names only text() and activities() has nothing of the tool family, and still expands chunks', async () => {
    const holds = async (names: string) => {
      const code = new TextDecoder().decode(await page(names));
      return OF_TOOLS.filter(each => code.includes(each)).concat(code.includes('TOOL_CALL_ARGS') && code.includes('an item opens with') ? 'chunks' : []);
    };
    expect(await holds(DRAWS)).toEqual(['chunks']);
    expect(await holds(`${DRAWS}, tools, selectToolCalls, createToolRegistry`)).toEqual([...OF_TOOLS, 'chunks']);
  });

  it('text(), steps() and activities() together stay under the line of the byte plan', async () => {
    const { gzip } = measure(await page(`${DRAWS}, steps, selectSteps`));
    // Section 9 of docs/design/agent-ui/ARCHITECTURE.md. Below 5,000 the page would not have its families. It was 9,800
    // while a page put these parts together itself. A page of `conversation` has them in its own measure, so this line
    // is for the few that do not, and a failure that says more is worth 100 bytes to them (FORMA-615).
    expect(gzip).toBeLessThanOrEqual(9_900);
    expect(gzip).toBeGreaterThan(5_000);
  });
});

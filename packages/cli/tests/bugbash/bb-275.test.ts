// BB-275 (3.2.5 round 2, H2.4): forma explain CLI-012 gave one line as the
// refusal's next line, the recipe for a router layout, where the refusal of a
// page that the browser renders prints another. It names both, each with its case.

import { describe, expect, it } from 'vitest';
import { ADD_LAYOUT, BROWSER_PAGE } from '../../src/gen/page.js';
import { makeStack, tempDir } from '../fixtures.js';
import { call, connect } from '../mcp-client.js';
import { forma } from '../scaffold-app.js';

describe('BB-275: forma explain CLI-012 names the next line of each of its refusals', () => {
  it('at both doors, each beside its case', async () => {
    const root = makeStack(tempDir());
    const shell = JSON.parse((await forma(root, ['explain', 'CLI-012', '--json'])).out).fix as string;
    const { fix } = (await call(await connect(root), 'explain', { code: 'CLI-012' })).structuredContent as { fix: string };
    expect(fix).toBe(shell);
    expect(shell).toMatch(new RegExp(`browser[^,;.]*: ${BROWSER_PAGE}\\b`));
    expect(shell).toMatch(new RegExp(`router layout: ${ADD_LAYOUT}\\b`));
  });
});

// The MCP budgets of plan §5 and D40, measured on what a client receives: the
// minified JSON.stringify of tools/list (≤4,200 chars), each description
// (≤240), the instructions (≤900), and each result's structuredContent JSON
// (check ≤12,000, explain ≤1,500, every docs page ≤12,000).

import { describe, expect, it } from 'vitest';
import { EXPLAIN_MAX_CHARS } from '../src/commands/explain.js';
import { docsIndex } from '../src/core/docs.js';
import { bundledVersions, loadBundle } from '../src/core/knowledge.js';
import { ANSWER_CAP } from '../src/core/render.js';
import { makeCheckApp } from './check-fixtures.js';
import { makeStack, tempDir } from './fixtures.js';
import { call, connect } from './mcp-client.js';

const TOOLS_LIST_MAX = 4200;
const DESCRIPTION_MAX = 240;
const INSTRUCTIONS_MAX = 900;

describe('mcp-budget', () => {
  it('tools/list minified is at most 4,200 chars, each description at most 240', async () => {
    const client = await connect(makeStack(tempDir()));
    const list = await client.listTools();
    expect(JSON.stringify(list).length).toBeLessThanOrEqual(TOOLS_LIST_MAX);
    for (const tool of list.tools) expect((tool.description ?? '').length, tool.name).toBeLessThanOrEqual(DESCRIPTION_MAX);
  });

  it('the instructions are at most 900 chars and name every tool and the done command', async () => {
    const client = await connect(makeStack(tempDir()));
    const instructions = client.getInstructions() ?? '';
    expect(instructions.length).toBeLessThanOrEqual(INSTRUCTIONS_MAX);
    for (const tool of (await client.listTools()).tools) expect(instructions).toContain(tool.name);
    expect(instructions).toContain('npx --offline --no-install @getforma/cli verify full');
    expect(instructions).toMatch(/clean check is not done/);
    // verify full exits 0 on a page with a type error (#319).
    expect(instructions).toContain('Verify does not run TypeScript, so done needs both.');
  });

  it('a check with many findings stays within 12,000 chars of structuredContent JSON', async () => {
    const lines = Array.from({ length: 120 }, (_, i) => `// report: BUILD-501 ${i + 1} 3 ${'a long message '.repeat(20)}`);
    const root = makeCheckApp(tempDir(), { home: lines.join('\n'), about: lines.join('\n') });
    const result = await call(await connect(root), 'check');
    expect(result.isError).toBeFalsy();
    const sc = result.structuredContent as { total: number; truncated: boolean };
    expect(sc.total).toBe(240);
    expect(sc.truncated).toBe(true);
    expect(JSON.stringify(sc).length).toBeLessThanOrEqual(ANSWER_CAP);
  });

  it('every docs page, followed through its cursors, stays within 12,000 chars of structuredContent JSON', async () => {
    const client = await connect(makeStack(tempDir()));
    const index = docsIndex(loadBundle('3.2.0'));
    expect(index?.documents.length).toBeGreaterThan(20);
    let largest = 0;
    let pages = 0;
    for (const doc of index?.documents ?? []) {
      let args: Record<string, unknown> = { target: doc.slug };
      for (;;) {
        const result = await call(client, 'docs', args);
        expect(result.isError, doc.slug).toBeFalsy();
        const sc = result.structuredContent as { cursor?: number };
        largest = Math.max(largest, JSON.stringify(sc).length);
        pages++;
        if (sc.cursor === undefined) break;
        args = { target: doc.slug, cursor: sc.cursor };
      }
    }
    expect(pages).toBeGreaterThan(index?.documents.length ?? 0);
    expect(largest).toBeLessThanOrEqual(ANSWER_CAP);
  });

  it('every explain answer stays within 1,500 chars of structuredContent JSON', async () => {
    const client = await connect(makeStack(tempDir()));
    const codes = bundledVersions().flatMap((v) => loadBundle(v).diagnostics.codes.map((c) => c.code));
    expect(codes.length).toBeGreaterThan(50);
    let largest = 0;
    for (const code of new Set(codes)) {
      const result = await call(client, 'explain', { code });
      expect(result.isError, code).toBeFalsy();
      largest = Math.max(largest, JSON.stringify(result.structuredContent).length);
    }
    expect(largest).toBeLessThanOrEqual(EXPLAIN_MAX_CHARS);
  });
});

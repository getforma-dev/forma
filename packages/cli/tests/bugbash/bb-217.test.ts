// BB-217 (bug bash round 12, E.1): quoted project text that held a lone UTF-16
// surrogate went through the renderer unchanged, and the JSON and MCP doors
// wrote it as a bare \udXXX escape that strict JSON readers refuse. The
// renderer makes it U+FFFD; the doors never write such an escape.

import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import type { AnyCommandSpec } from '../../src/core/commands.js';
import { stripKeepSpaces, stripUnsafe, stripUnsafeLine, toJson } from '../../src/core/render.js';
import { call, connect } from '../mcp-client.js';
import { makeStack, tempDir } from '../fixtures.js';

const LONE = /(?<!\\)(?:\\\\)*\\ud[89a-f][0-9a-f]{2}/i;

describe('BB-217: well-formed text out', () => {
  it.each([
    ['stripUnsafe', stripUnsafe],
    ['stripUnsafeLine', stripUnsafeLine],
    ['stripKeepSpaces', stripKeepSpaces],
  ] as const)('%s: a lone surrogate is U+FFFD; a pair stays', (_, strip) => {
    expect(strip('/x\ud800y')).toBe('/x�y');
    expect(strip('/x\udc00y')).toBe('/x�y');
    expect(strip('/x😀y')).toBe('/x😀y');
  });

  it('--json: no unpaired surrogate escape, in a value or a key', () => {
    const out = toJson({ route: '/x\ud800y', ['k\udc00']: 1, pair: '😀' });
    expect(out).not.toMatch(LONE);
    expect(JSON.parse(out)).toEqual({ route: '/x�y', ['k�']: 1, pair: '😀' });
  });

  it('--json: a backslash the text holds stays as it was', () => {
    expect(JSON.parse(toJson({ s: '\\ud800' }))).toEqual({ s: '\\ud800' });
  });

  it('mcp: neither structuredContent nor content carries one', async () => {
    const raw: AnyCommandSpec = {
      name: 'raw',
      summary: 'raw',
      mcpTool: 'raw',
      input: z.object({}).strict(),
      caps: { writes: false, execs: false },
      run: () => ({ exit: 0, data: { route: '/x\ud800y' } }),
      text: () => 'route /x\udc00y',
    };
    const client = await connect(makeStack(tempDir()), [raw]);
    const result = await call(client, 'raw');
    expect(JSON.stringify(result)).not.toMatch(LONE);
    expect(result.structuredContent).toMatchObject({ route: '/x�y' });
  });
});

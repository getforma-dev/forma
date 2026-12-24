// Parity between the two doors (plan §4, step 5.1): every MCP tool comes from a
// command-table entry with an mcpTool, and its arguments are that command's CLI
// flags (plus its positional), from the same zod input. PINNED is today's
// surface and is extend-only: a later tool or argument adds a row or a key, and
// no row or key is removed.

import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { flagsFor } from '../src/cli.js';
import { COMMANDS, type AnyCommandSpec } from '../src/core/commands.js';
import { inputSchemaFor } from '../src/mcp.js';
import { call, connect } from './mcp-client.js';
import { makeStack, tempDir } from './fixtures.js';

/** Tool name → its argument names (extend-only). */
const PINNED: Readonly<Record<string, readonly string[]>> = Object.freeze({
  info: [],
  check: ['cursor'],
  explain: ['code'],
  docs: ['target', 'search', 'cursor'],
});

/** Commands that are never MCP tools (extend-only): they write or execute, or are the door itself. */
const NEVER_TOOLS: readonly string[] = ['mcp', 'verify', 'new', 'upgrade', 'dev', 'agents', 'catalog'];

function cliArguments(name: string): string[] {
  const spec = COMMANDS.find((c) => c.mcpTool === name);
  if (!spec) throw new Error(`no command serves ${name}`);
  const keys = flagsFor(spec).map((f) => f.key);
  return spec.positional === undefined ? keys : [spec.positional, ...keys];
}

async function listTools() {
  const client = await connect(makeStack(tempDir()));
  return (await client.listTools()).tools;
}

describe('parity: MCP tools from the command table', () => {
  it('lists one tool per table entry with an mcpTool, in table order, and nothing else', async () => {
    const tools = await listTools();
    expect(tools.map((t) => t.name)).toEqual(COMMANDS.filter((c) => c.mcpTool !== undefined).map((c) => c.mcpTool));
    for (const name of NEVER_TOOLS) expect(tools.map((t) => t.name)).not.toContain(name);
  });

  it('pins today’s tools and their arguments (extend-only)', async () => {
    const tools = new Map((await listTools()).map((t) => [t.name, t]));
    for (const [name, args] of Object.entries(PINNED)) {
      const tool = tools.get(name);
      expect(tool, name).toBeDefined();
      for (const arg of args) expect(Object.keys(tool?.inputSchema.properties ?? {}), name).toContain(arg);
    }
  });

  it('gives each tool exactly its command’s CLI flags and positional as arguments', async () => {
    for (const tool of await listTools()) {
      expect(Object.keys(tool.inputSchema.properties ?? {}).sort(), tool.name).toEqual(cliArguments(tool.name).sort());
      expect(tool.inputSchema.additionalProperties, tool.name).toBe(false);
    }
  });

  it('requires the positional, as the CLI does (explain CODE)', async () => {
    const explain = (await listTools()).find((t) => t.name === 'explain');
    expect(explain?.inputSchema.required).toEqual(['code']);
  });

  it('carries each command’s summary and flag descriptions', async () => {
    for (const tool of await listTools()) {
      const spec = COMMANDS.find((c) => c.mcpTool === tool.name);
      expect(tool.description).toBe(spec?.summary);
      for (const flag of flagsFor(spec!)) {
        if (flag.description) expect((tool.inputSchema.properties?.[flag.key] as { description?: string }).description).toBe(flag.description);
      }
    }
  });

  it('marks every tool read-only and closed-world, with an unprefixed name', async () => {
    for (const tool of await listTools()) {
      expect(tool.annotations, tool.name).toEqual({ readOnlyHint: true, openWorldHint: false });
      expect(tool.name).toMatch(/^[a-z][a-z0-9_]*$/);
      expect(tool.name.startsWith('forma')).toBe(false);
    }
  });
});

describe('parity: a defaulted field is optional on both doors', () => {
  // A synthetic spec: a later command (docs, FORMA-376) may carry a defaulted
  // flag, which must not become a mandatory MCP argument.
  const seen: unknown[] = [];
  const spec: AnyCommandSpec = {
    name: 'probe',
    summary: 'probe',
    mcpTool: 'probe',
    positional: 'code',
    input: z.object({ code: z.string(), depth: z.number().int().default(2).describe('How deep') }).strict(),
    caps: { writes: false, execs: false },
    run: (args) => {
      seen.push(args);
      return { exit: 0, data: { done: true } };
    },
    text: () => 'ok',
  };

  it('lists the defaulted field as an optional argument, like its CLI flag', () => {
    const schema = inputSchemaFor(spec);
    expect(Object.keys(schema.properties ?? {}).sort()).toEqual(['code', 'depth']);
    expect(schema.required).toEqual(['code']);
    expect(flagsFor(spec).map((f) => f.flag)).toEqual(['--depth']);
    expect(spec.input.safeParse({ code: 'x' })).toMatchObject({ success: true, data: { code: 'x', depth: 2 } });
  });

  it('runs the tool without the defaulted argument and applies the default', async () => {
    const client = await connect(makeStack(tempDir()), [spec]);
    const tool = (await client.listTools()).tools.find((t) => t.name === 'probe');
    expect(tool?.inputSchema.required).toEqual(['code']);
    const result = await call(client, 'probe', { code: 'x' });
    expect(result.isError ?? false).toBe(false);
    expect(seen.at(-1)).toEqual({ code: 'x', depth: 2 });
  });
});

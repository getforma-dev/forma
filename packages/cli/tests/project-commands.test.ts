// The command table's capability guard (plan §10 A1, A2). Named
// project-commands so `npm test -- project versions` selects it.

import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { COMMANDS, EXEC_ALLOWED, commandTableProblems, type AnyCommandSpec } from '../src/core/commands.js';

const spec = (name: string, caps: AnyCommandSpec['caps'], mcpTool?: string): AnyCommandSpec => ({
  name,
  summary: name,
  ...(mcpTool ? { mcpTool } : {}),
  input: z.object({}).strict(),
  caps,
  run: () => ({ exit: 0, data: null }),
  text: () => '',
});

describe('command table', () => {
  it('ships info, read-only and served by MCP, and the table passes the guard', () => {
    expect(COMMANDS.map((c) => c.name)).toEqual(['info', 'check', 'explain', 'docs', 'mcp', 'verify', 'agents', 'new', 'add', 'scaffold', 'catalog', 'catalog_diff']);
    expect(COMMANDS[0].caps).toEqual({ writes: false, execs: false });
    expect(commandTableProblems(COMMANDS)).toEqual([]);
  });

  it('guard: no command with an MCP tool may write or execute', () => {
    expect(commandTableProblems([spec('check', { writes: true, execs: false }, 'check')])).toEqual([
      'check: an MCP tool (check) may not write or execute',
    ]);
    expect(commandTableProblems([spec('verify', { writes: false, execs: true }, 'verify')])).toEqual([
      'verify: an MCP tool (verify) may not write or execute',
    ]);
    expect(commandTableProblems([spec('agents', { writes: true, execs: false })])).toEqual([]);
  });

  it('guard: only verify, new, upgrade, dev and catalog may execute', () => {
    expect([...EXEC_ALLOWED].sort()).toEqual(['catalog', 'dev', 'new', 'upgrade', 'verify']);
    for (const name of EXEC_ALLOWED) expect(commandTableProblems([spec(name, { writes: true, execs: true })])).toEqual([]);
    expect(commandTableProblems([spec('info', { writes: false, execs: true })])).toEqual([
      'info: only verify, new, upgrade, dev, catalog may execute',
    ]);
    expect(commandTableProblems([spec('info', { writes: false, execs: false }), spec('info', { writes: false, execs: false })])).toEqual([
      'info: duplicate command name',
    ]);
  });
});

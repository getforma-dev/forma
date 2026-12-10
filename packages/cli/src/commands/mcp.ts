// `forma mcp`: the stdio MCP door (plan §4, §5, step 5.1). The server lives in
// src/mcp.ts and is imported only here, so the bundled MCP SDK is evaluated
// only for this command. The root comes from this CLI's own bin (D37), never
// from the cwd or an input; the command takes no flags.

import { z } from 'zod';
import { EXIT } from '../core/codes.js';
import type { CommandSpec } from '../core/commands.js';

const input = z.object({}).strict();

export const mcpCommand: CommandSpec<typeof input, null> = {
  name: 'mcp',
  summary: "Serve this app's read-only tools to an MCP client over stdio (server forma-stack)",
  input,
  // The server itself writes nothing and starts nothing; each tool it serves is
  // held to the same rule at startup (src/mcp.ts).
  caps: { writes: false, execs: false },
  ownsStdio: true,
  async run(_args, ctx) {
    const { serveStdio } = await import('../mcp.js');
    await serveStdio({ cliVersion: ctx.cliVersion });
    return { exit: EXIT.ok, data: null };
  },
  text: () => '',
};

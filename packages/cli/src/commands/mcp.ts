// `forma mcp`: the stdio MCP door (plan §4, §5, step 5.1). The server lives in
// src/mcp.ts and is imported only here, so the bundled MCP SDK is evaluated
// only for this command. The root comes from this CLI's own bin (D37), never
// from the cwd or an input; its one flag is --docs-only (step 5.2), which
// serves explain and docs only and loads no compiler, TypeScript or app code.

import { z } from 'zod';
import { CliRefusal, EXIT } from '../core/codes.js';
import type { CommandSpec } from '../core/commands.js';

const input = z
  .object({
    docsOnly: z.boolean().optional().describe('Serve explain and docs only: no compiler, TypeScript or app code is loaded'),
  })
  .strict();

export const mcpCommand: CommandSpec<typeof input, null> = {
  name: 'mcp',
  summary: "Serve this app's read-only tools to an MCP client over stdio (server forma-stack)",
  input,
  // The server itself writes nothing and starts nothing; each tool it serves is
  // held to the same rule at startup (src/mcp.ts).
  caps: { writes: false, execs: false },
  ownsStdio: true,
  async run(args, ctx) {
    const { serveStdio } = await import('../mcp.js').catch(() => {
      // The launcher's refusal (bin/forma.js, BB-158), for the one part of the CLI that it does not load itself.
      throw new CliRefusal('CLI-003', "part of @getforma/cli's install is missing or broken; run npm ci in the folder whose node_modules holds it", ['npm ci']);
    });
    // A session that ended on a transport error, not the client's end of stdin, is a tool failure.
    const { error } = await serveStdio({ cliVersion: ctx.cliVersion, docsOnly: args.docsOnly === true });
    return { exit: error === null ? EXIT.ok : EXIT.failure, data: null };
  },
  text: () => '',
};

// `forma agents [--client c] [--skill] [--check]` (plan §5, §6, §7, step 3.2):
// the managed block in AGENTS.md, the @AGENTS.md line in CLAUDE.md, and the
// project files of the named client. Runs nothing; writes only marker regions
// and the named client's files (plan §10 A2). The rules are in core/agents.ts.
//
// Exit 0 when written or current; --check writes nothing and exits 2 when a
// file is missing or stale.

import { z } from 'zod';
import { CliRefusal, EXIT, UsageError } from '../core/codes.js';
import type { CommandSpec } from '../core/commands.js';
import { CLIENTS, MCP_RELEASE, syncAgents, type AgentsFile, type AgentsOutcome } from '../core/agents.js';
import { findProject, STACK_APP_LINE, stackAround } from '../core/project.js';
import { mcpDoor } from '../core/release.js';
import { stripUnsafe } from '../core/render.js';

const input = z
  .object({
    client: z
      .enum(CLIENTS)
      .optional()
      .describe(
        mcpDoor()
          ? 'Also set up this client: claude and vscode write .mcp.json, cursor writes .cursor/mcp.json; codex and claude-desktop print an entry'
          : `Also set up this client (with --skill, its skill); its MCP config arrives in ${MCP_RELEASE}`,
      ),
    skill: z.boolean().optional().describe("Copy the forma-stack skill into the client's project skill folder (needs --client)"),
    check: z.boolean().optional().describe('Write nothing; exit 2 when a file is missing or stale'),
  })
  .strict();

export interface AgentsData extends AgentsOutcome {
  schema: 'forma-agents/1';
  ok: boolean;
  check: boolean;
  client: string | null;
}

/** One file line of the text form; `shown` is the path as printed. */
export function fileLine(file: AgentsFile, shown: string): string {
  const word = file.written ? (file.state === 'stale' ? 'updated' : 'written') : file.state === 'current' ? 'unchanged' : file.state;
  return `  ${word.padEnd(9)} ${stripUnsafe(shown)}${file.detail ? ` (${stripUnsafe(file.detail)})` : ''}`;
}

/** The client step, the pasteable entry, any other step, and the next lines of the text form. */
export function outcomeTail(data: Pick<AgentsOutcome, 'steps' | 'entry' | 'next'>): string[] {
  const [first, ...rest] = data.steps.map((step) => `step: ${stripUnsafe(step)}`);
  const lines = first === undefined ? [] : [first];
  // As it is: userEntry escaped what stripUnsafe would drop or fold, and the user copies it (BB-274).
  if (data.entry) for (const line of data.entry.text.split('\n')) lines.push(`  ${line}`);
  lines.push(...rest);
  for (const line of data.next) lines.push(`next: ${stripUnsafe(line)}`);
  return lines;
}

export function agentsText(data: AgentsData): string {
  const written = data.files.filter((f) => f.written).length;
  const head = data.check
    ? `forma agents --check: ${data.ok ? 'current' : 'missing or stale'} (block ${data.block})`
    : `forma agents: ${written} file${written === 1 ? '' : 's'} written (block ${data.block})`;
  return [stripUnsafe(head), ...data.files.map((f) => fileLine(f, f.path)), ...data.info.map((line) => `info: ${stripUnsafe(line)}`), ...outcomeTail(data)].join('\n');
}

export const agentsCommand: CommandSpec<typeof input, AgentsData> = {
  name: 'agents',
  summary: 'Write the Forma rules block to AGENTS.md, @AGENTS.md to CLAUDE.md, and a named client\'s project config',
  input,
  caps: { writes: true, execs: false },
  run(args, ctx) {
    if (args.skill && args.client === undefined) {
      throw new UsageError('--skill copies into a client\'s skill folder: name the client with --client', ['forma agents --client claude --skill']);
    }
    const project = findProject(ctx.cwd);
    if (project.mode !== 'stack') {
      const why = stackAround(project) === null ? 'no Cargo.toml beside admin/package.json above this folder' : 'this folder is in a TypeScript-only app inside one';
      throw new CliRefusal('CLI-003', `forma agents needs a Forma Stack app: ${why}`, [STACK_APP_LINE]);
    }
    const outcome = syncAgents(project.root, {
      ...(args.client ? { client: args.client } : {}),
      skill: args.skill === true,
      check: args.check === true,
      cliVersion: ctx.cliVersion,
      cwd: ctx.cwd,
    });
    const check = args.check === true;
    const ok = !check || outcome.files.every((f) => f.state === 'current');
    const data: AgentsData = { schema: 'forma-agents/1', ok, check, client: args.client ?? null, ...outcome };
    return { exit: ok ? EXIT.ok : EXIT.refused, data };
  },
  text: agentsText,
};

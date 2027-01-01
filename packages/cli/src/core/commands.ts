// The command table (plan §4, commands.ts). One CommandSpec per command; the
// doors only parse and print. Capabilities are declared, and the guard
// (commandTableProblems) holds the security model's two rules (plan §10 A1, A2):
// nothing an MCP tool runs may write or execute, and only verify, new, upgrade,
// dev and catalog may execute anything.

import type { z } from 'zod';
import type { ExitCode } from './codes.js';
import type { Toolchain } from './toolchain.js';
import { infoCommand } from '../commands/info.js';
import { explainCommand } from '../commands/explain.js';
import { checkCommand } from '../commands/check.js';
import { docsCommand } from '../commands/docs.js';
import { mcpCommand } from '../commands/mcp.js';
import { verifyCommand } from '../commands/verify.js';
import { agentsCommand } from '../commands/agents.js';
import { newCommand } from '../commands/new.js';
import { addCommand, scaffoldTool } from '../commands/scaffold.js';
import { catalogCommand, catalogDiffTool } from '../commands/catalog.js';

export interface CommandContext {
  /** The directory the command was run from. */
  cwd: string;
  /** This CLI's own version. */
  cliVersion: string;
  /** The environment the command runs with (children inherit it); process.env when absent. */
  env?: NodeJS.ProcessEnv;
  /**
   * The app's compiler, esbuild and typescript as this door loads them. The
   * shell door leaves it unset (resolved per run); the MCP door passes its
   * session's, resolved once (src/core/toolchain.ts).
   */
  toolchain?: Toolchain;
  /**
   * Set by the shell door when this run is the process itself (bin/forma.js,
   * not a test or the MCP door calling in): the command may move the process
   * out of the folder it was launched in (BB-031, project.ts leaveLaunchFolder).
   * `cwd` above stays the launch folder, as a string, for path arguments.
   */
  ownsProcess?: boolean;
  /** The shell door's stdin, for `forma check --log -`; the MCP door has none (its stdin is the protocol). */
  stdin?: () => NodeJS.ReadableStream;
}

export interface CommandResult<O> {
  exit: ExitCode;
  data: O;
}

export interface CommandCaps {
  /** Writes files (outside its own caches). */
  writes: boolean;
  /** Starts processes, or runs the app's own code. */
  execs: boolean;
}

export interface CommandSpec<I extends z.ZodObject = z.ZodObject, O = unknown> {
  name: string;
  summary: string;
  /** The MCP tool that serves this command, if any (step 5.1). */
  mcpTool?: string;
  /**
   * Set on a tool that the shell door does not have: the command there that
   * does its work (the tool scaffold gives forma add's diff, step 6.3).
   */
  shellCommand?: string;
  /**
   * The input key that the command's one positional argument fills
   * (`forma explain CODE`); that key gets no flag.
   */
  positional?: string;
  /**
   * The input keys that a command's bare arguments fill, in order, for a
   * command that takes more than one (`forma add page <name>`); those keys get
   * no flag. A spec sets `positional` or `positionals`, not both.
   */
  positionals?: readonly string[];
  /**
   * The string flag whose value, in the shell door, goes on over the bare
   * words after it, up to the next flag: `forma docs --search shared signal`
   * searches "shared signal" (BB-201).
   */
  words?: string;
  /** Flags; the CLI door derives `--kebab-case` flags from the object's keys. */
  input: I;
  caps: CommandCaps;
  /**
   * Answers from the bundled knowledge alone (and the installed package.json
   * versions): it loads no compiler, no TypeScript and no app module, so
   * `forma mcp --docs-only` serves it. Every other tool answers CLI-005 there.
   */
  knowledgeOnly?: boolean;
  /** The command owns stdin and stdout while it runs (the MCP server); the CLI door prints no result. */
  ownsStdio?: boolean;
  run(input: z.infer<I>, ctx: CommandContext): CommandResult<O> | Promise<CommandResult<O>>;
  /** The short text form of a result. */
  text(data: O): string;
}

/** The only commands that may start processes (plan §10 A2). catalog runs the app's catalog.ts, and git to read a commit (FORMA-504). */
export const EXEC_ALLOWED: ReadonlySet<string> = new Set(['verify', 'new', 'upgrade', 'dev', 'catalog']);

// Specs are stored with their input and output types erased; each spec's own
// run and text agree with each other.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyCommandSpec = CommandSpec<z.ZodObject, any>;

export const COMMANDS: readonly AnyCommandSpec[] = [
  infoCommand,
  checkCommand,
  explainCommand,
  docsCommand,
  mcpCommand,
  verifyCommand,
  agentsCommand,
  newCommand,
  addCommand,
  scaffoldTool,
  catalogCommand,
  catalogDiffTool,
];

/** The shell door's commands: the table without the tools that only MCP has. */
export const SHELL_COMMANDS: readonly AnyCommandSpec[] = COMMANDS.filter((spec) => spec.shellCommand === undefined);

/** Every way a table breaks the capability rules; empty when it holds. */
export function commandTableProblems(specs: readonly AnyCommandSpec[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const spec of specs) {
    if (seen.has(spec.name)) problems.push(`${spec.name}: duplicate command name`);
    seen.add(spec.name);
    if (spec.mcpTool !== undefined && (spec.caps.writes || spec.caps.execs)) {
      problems.push(`${spec.name}: an MCP tool (${spec.mcpTool}) may not write or execute`);
    }
    if (spec.caps.execs && !EXEC_ALLOWED.has(spec.name)) {
      problems.push(`${spec.name}: only ${[...EXEC_ALLOWED].join(', ')} may execute`);
    }
  }
  return problems;
}

/** The shell door's command of that name. */
export function findCommand(name: string): AnyCommandSpec | undefined {
  return SHELL_COMMANDS.find((spec) => spec.name === name);
}

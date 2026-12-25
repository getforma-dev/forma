// The CLI door: argv in, text or JSON out, an exit status. It only parses and
// prints; the work is in src/core and src/commands.
//
// Exit statuses: 0 clean; 1 tool failure (an unexpected exception); 2
// diagnostics or refusal (including an unknown command or flag); 3 environment.

import { CliRefusal, CODES, EXIT, StoppedError, UsageError } from './core/codes.js';
import { COMMANDS, findCommand, SHELL_COMMANDS, type AnyCommandSpec } from './core/commands.js';
import { issueReason, issueWhere } from './core/input-issue.js';
import { parseNumberFlag } from './core/number-flag.js';
import { quietWhenReaderGoes, statusWritten, writeAnswer } from './core/reader-gone.js';
import { currentDir, findProject } from './core/project.js';
import { failureJson, failureMessage, failureText, refusalJson, refusalText } from './core/refusal.js';
import { quoteArg, toJson } from './core/render.js';
import { ownVersion, planReexec, runReexec } from './core/versions.js';

// The shell door's commands, and the whole built table with the tools that
// only MCP has, for scripts/e2e.mjs's coverage guard: everything in this build
// needs a scenario there. The code table, so its MCP client gives a refusal
// its code's exit status, as the CLI door does.
export { CODES, SHELL_COMMANDS as COMMANDS, COMMANDS as TABLE };

export interface Writer {
  write(chunk: string): unknown;
}

export interface RunOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  /**
   * Hand over to the app's own installed CLI when it is a different version.
   * On for the shell door; the MCP door turns it off.
   */
  reexec?: boolean;
  stdout?: Writer;
  stderr?: Writer;
  /** Read only by a command given '-' for a file (forma check --log -); process.stdin when absent, touched only then. */
  stdin?: NodeJS.ReadableStream;
}

type FlagKind = 'boolean' | 'string' | 'number' | 'enum';

interface FlagSpec {
  key: string;
  flag: string;
  kind: FlagKind;
  values?: string[];
  description?: string;
}

interface ZodDefLike {
  type: string;
  innerType?: ZodLike;
  entries?: Record<string, string>;
}

interface ZodLike {
  def: ZodDefLike;
  description?: string;
}

function kebab(key: string): string {
  return key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`).replace(/_/g, '-');
}

function unwrap(schema: ZodLike): ZodLike {
  let s = schema;
  while ((s.def.type === 'optional' || s.def.type === 'default' || s.def.type === 'nullable') && s.def.innerType) {
    s = s.def.innerType;
  }
  return s;
}

/** The input keys a command's bare arguments fill, in order. */
export function positionalKeys(spec: AnyCommandSpec): readonly string[] {
  return spec.positionals ?? (spec.positional === undefined ? [] : [spec.positional]);
}

/** The flags a command accepts, generated from its zod input object. */
export function flagsFor(spec: AnyCommandSpec): FlagSpec[] {
  const shape = spec.input.shape as Record<string, ZodLike>;
  const bare = positionalKeys(spec);
  return Object.entries(shape).filter(([key]) => !bare.includes(key)).map(([key, field]) => {
    const inner = unwrap(field);
    const t = inner.def.type;
    const kind: FlagKind = t === 'boolean' ? 'boolean' : t === 'number' ? 'number' : t === 'enum' ? 'enum' : 'string';
    const out: FlagSpec = { key, flag: `--${kebab(key)}`, kind };
    if (kind === 'enum' && inner.def.entries) out.values = Object.values(inner.def.entries);
    const description = field.description ?? inner.description;
    if (description) out.description = description;
    return out;
  });
}

interface Parsed {
  json: boolean;
  help: boolean;
  version: boolean;
  command?: string;
  raw: Record<string, unknown>;
}

type GlobalKey = 'json' | 'help' | 'version';

/**
 * The flags that are not a command's own, in one table for both parsers
 * (BB-083). Each is a boolean: read after a flag is split at '=', so a value
 * on one (`--json=true`) is "takes no value", like any boolean flag, and never
 * "unknown flag". `--version` belongs before the command only.
 */
const GLOBAL_FLAGS: ReadonlyMap<string, { key: GlobalKey; beforeCommandOnly?: true }> = new Map([
  ['--json', { key: 'json' }],
  ['--help', { key: 'help' }],
  ['-h', { key: 'help' }],
  ['--version', { key: 'version', beforeCommandOnly: true }],
]);

/** A flag argument split at its first '=': `--log=a=b` is `--log` with the value `a=b`. */
function splitFlag(arg: string): { name: string; value: string | undefined } {
  const eq = arg.indexOf('=');
  return eq === -1 ? { name: arg, value: undefined } : { name: arg.slice(0, eq), value: arg.slice(eq + 1) };
}

/**
 * The global flag `arg` names where it stands (before the command, or among
 * `command`'s flags), or undefined when it is none. Throws the usage refusal
 * when the flag carries a value.
 */
function globalFlag(arg: string, command?: string): GlobalKey | undefined {
  if (!arg.startsWith('-')) return undefined;
  const { name, value } = splitFlag(arg);
  const flag = GLOBAL_FLAGS.get(name);
  if (!flag || (command !== undefined && flag.beforeCommandOnly)) return undefined;
  if (value !== undefined) throw new UsageError(`flag ${name} takes no value`, [command === undefined ? 'forma --help' : `forma ${command} --help`]);
  return flag.key;
}

/**
 * Whether argv asks for JSON: an argument that names --json, with a value too
 * (`--json=true` is refused, and the refusal is JSON on stdout, BB-012).
 */
function asksJson(argv: string[]): boolean {
  return argv.some((arg) => arg.startsWith('-') && GLOBAL_FLAGS.get(splitFlag(arg).name)?.key === 'json');
}

/** The command word of argv: its first argument that is not a flag. */
function firstOperand(argv: string[]): string | undefined {
  return argv.find((arg) => !arg.startsWith('-'));
}

/** Parses argv against the command table; throws UsageError on anything unknown. */
export function parseArgv(argv: string[]): Parsed {
  const parsed: Parsed = { json: false, help: false, version: false, raw: {} };
  let i = 0;
  for (; i < argv.length; i++) {
    const arg = argv[i];
    const global = globalFlag(arg);
    if (global !== undefined) parsed[global] = true;
    else if (arg.startsWith('-')) throw new UsageError(`unknown flag ${quoteArg(arg)}`, ['forma --help']);
    else break;
  }
  if (i >= argv.length) return parsed;
  const name = argv[i++];
  const spec = findCommand(name);
  if (!spec) throw new UsageError(`unknown command ${quoteArg(name)}`, ['forma --help']);
  parsed.command = name;
  const rest = parseCommandFlags(spec, argv.slice(i));
  parsed.raw = rest.raw;
  parsed.json ||= rest.json;
  parsed.help ||= rest.help;
  return parsed;
}

/**
 * Parses one command's flags, generated from its zod input: `--flag value`,
 * `--flag=value`, booleans as bare `--flag`; `--json` and `--help` anywhere.
 * A spec with `positional` takes one bare argument for that key; the bare
 * words right after the value of a spec's `words` flag join that value. Throws
 * UsageError (exit 2) on an unknown, repeated or valueless flag, or a
 * stray argument.
 */
export function parseCommandFlags(
  spec: AnyCommandSpec,
  argv: string[],
): { raw: Record<string, unknown>; json: boolean; help: boolean } {
  const name = spec.name;
  const parsed = { raw: {} as Record<string, unknown>, json: false, help: false };
  const flags = new Map(flagsFor(spec).map((f) => [f.flag, f]));
  // Set while the bare words that follow are more words of the `words` flag.
  let wordsOpen = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const global = globalFlag(arg, name);
    if (global === 'json' || global === 'help') {
      parsed[global] = true;
      wordsOpen = false;
      continue;
    }
    if (wordsOpen && spec.words !== undefined && !arg.startsWith('-')) {
      parsed.raw[spec.words] = `${parsed.raw[spec.words]} ${arg}`;
      continue;
    }
    wordsOpen = false;
    if (!arg.startsWith('-')) {
      const bare = positionalKeys(spec);
      if (bare.length === 0) throw new UsageError(`forma ${name} takes no argument ${quoteArg(arg)}`, [`forma ${name} --help`]);
      const key = bare.find((k) => !Object.hasOwn(parsed.raw, k));
      if (key === undefined) {
        const shown = bare.map((k) => `<${k}>`).join(' ');
        throw new UsageError(`forma ${name} takes ${bare.length === 1 ? `one ${shown}` : shown}, not also ${quoteArg(arg)}`, [`forma ${name} --help`]);
      }
      parsed.raw[key] = arg;
      continue;
    }
    const { name: flagName, value: given } = splitFlag(arg);
    const flag = flags.get(flagName);
    if (!flag) throw new UsageError(`unknown flag ${quoteArg(flagName)} for forma ${name}`, [`forma ${name} --help`]);
    if (Object.hasOwn(parsed.raw, flag.key)) throw new UsageError(`flag ${flagName} given twice`, [`forma ${name} --help`]);
    if (flag.kind === 'boolean') {
      if (given !== undefined) throw new UsageError(`flag ${flagName} takes no value`, [`forma ${name} --help`]);
      parsed.raw[flag.key] = true;
      continue;
    }
    let value: string;
    if (given !== undefined) value = given;
    else {
      const nextArg = argv[i + 1];
      if (nextArg === undefined || nextArg.startsWith('--')) {
        throw new UsageError(`flag ${flagName} needs a value`, [`forma ${name} --help`]);
      }
      value = nextArg;
      i++;
    }
    parsed.raw[flag.key] = flag.kind === 'number' ? parseNumberFlag(name, flag.key, value) : value;
    wordsOpen = flag.key === spec.words;
  }
  return parsed;
}

function helpText(spec?: AnyCommandSpec): string {
  if (!spec) {
    const width = Math.max(...SHELL_COMMANDS.map((c) => c.name.length));
    return [
      'Usage: forma [--json] <command> [flags]',
      '',
      'Commands:',
      ...SHELL_COMMANDS.map((c) => `  ${c.name.padEnd(width)}  ${c.summary}`),
      '',
      'Global flags: --json (machine output), --help, --version',
      'Exit status: 0 clean, 1 tool failure, 2 diagnostics or refusal, 3 environment',
    ].join('\n');
  }
  const flags = flagsFor(spec);
  const shape = spec.input.shape as Record<string, ZodLike>;
  const operand = positionalKeys(spec).map((k) => {
    const name = `<${spec.positionals ? Object.values(unwrap(shape[k]).def.entries ?? { k }).join('|') : k}>`;
    return spec.positionals && shape[k].def.type === 'optional' ? ` [${name}]` : ` ${name}`;
  }).join('');
  const lines = [`Usage: forma ${spec.name}${operand}${flags.length ? ' [flags]' : ''} [--json]`, '', spec.summary];
  const described = (spec.positionals ?? []).filter((k) => shape[k].description);
  if (described.length) lines.push('', 'Arguments:', ...described.map((k) => `  <${k}>  ${shape[k].description}`));
  if (flags.length) {
    lines.push('', 'Flags:');
    for (const f of flags) {
      // A `words` flag takes the bare words after it too (BB-201): its value is <words>.
      const value = f.kind === 'boolean' ? '' : f.values ? ` <${f.values.join('|')}>` : ` <${f.kind === 'number' ? 'n' : f.key === spec.words ? 'words' : 'value'}>`;
      lines.push(`  ${f.flag}${value}${f.description ? `  ${f.description}` : ''}`);
    }
  }
  return lines.join('\n');
}

/**
 * Runs the CLI and returns its exit status. bin/forma.js calls this with
 * process.argv; tests call it with their own streams.
 *
 * A run that is the process (no folder and no stream handed in) holds the
 * process's uncaught exceptions from here on (BB-069). A dependency can leave
 * an 'error' event nobody listens to, and it arrives when it likes: after the
 * answer is printed it changes nothing, so the exit code is the answer's and
 * no Node stack follows it; before the answer it is the tool's failure, in
 * the door's own words, exit 1. The MCP door is left as it is: its session
 * builds in a worker, whose errors never reach the process.
 */
export async function run(argv: string[], opts: RunOptions = {}): Promise<number> {
  const ownsProcess = opts.cwd === undefined && opts.stdout === undefined && opts.stderr === undefined;
  if (!ownsProcess) return runCommand(argv, opts);
  if (firstOperand(argv) === 'mcp') return statusWritten(await runCommand(argv, opts));
  let answered = false;
  process.on('uncaughtException', (err) => {
    if (answered) return;
    const message = failureMessage(err);
    if (asksJson(argv)) writeAnswer(`${toJson(failureJson(message))}\n`);
    else process.stderr.write(`${failureText(message)}\n`);
    process.exit(EXIT.failure);
  });
  try {
    return statusWritten(await runCommand(argv, opts));
  } finally {
    answered = true;
  }
}

async function runCommand(argv: string[], opts: RunOptions): Promise<number> {
  // A deleted working folder makes process.cwd() throw; MISSING_CWD stands in
  // and the commands that need a folder refuse it with CLI-003 (BB-001).
  const cwd = opts.cwd ?? currentDir();
  const env = opts.env ?? process.env;
  const stdout: Writer = opts.stdout ?? { write: writeAnswer };
  const stderr = opts.stderr ?? process.stderr;
  // No stream handed in: this run owns the process's own. A reader that has
  // gone ends the run in silence, with the status it reaches (BB-079, D68(e)).
  if (opts.stdout === undefined) quietWhenReaderGoes(process.stdout);
  if (opts.stderr === undefined) quietWhenReaderGoes(process.stderr);
  const wantsJson = asksJson(argv);
  try {
    const cliVersion = ownVersion();
    // The MCP door never hands over to another CLI (plan §4): its root and its
    // version come from this bin (D37).
    if ((opts.reexec ?? true) && firstOperand(argv) !== 'mcp') {
      let plan = null;
      try {
        plan = planReexec(findProject(cwd), { enabled: true, env, selfVersion: cliVersion });
      } catch (err) {
        if (!(err instanceof CliRefusal)) throw err;
      }
      if (plan) return await runReexec(plan, argv, env, cwd);
    }
    const parsed = parseArgv(argv);
    if (parsed.version && !parsed.command) {
      stdout.write(parsed.json ? `${JSON.stringify({ schema: 'forma-version/1', cli: cliVersion })}\n` : `${cliVersion}\n`);
      return EXIT.ok;
    }
    const spec = parsed.command ? findCommand(parsed.command) : undefined;
    if (parsed.help || !spec) {
      const text = helpText(spec);
      if (parsed.help) {
        stdout.write(`${text}\n`);
        return EXIT.ok;
      }
      // No command: under --json a usage refusal on stdout, like any other.
      if (parsed.json) throw new UsageError('no command given', ['forma --help']);
      stderr.write(`${text}\n`);
      return EXIT.refused;
    }
    const checked = spec.input.safeParse(parsed.raw);
    if (!checked.success) {
      const issue = checked.error.issues[0];
      const key = issue.path[0];
      if (typeof key === 'string' && positionalKeys(spec).includes(key) && parsed.raw[key] === undefined) {
        throw new UsageError(`forma ${spec.name} needs a ${key.toUpperCase()} argument`, [`forma ${spec.name} --help`]);
      }
      // The CLI's own words, never the schema library's message (BB-049).
      throw new UsageError(`invalid ${issueWhere(issue, 'input')}: ${issueReason(issue, parsed.raw)}`, [`forma ${spec.name} --help`]);
    }
    const result = await spec.run(checked.data, {
      cwd,
      cliVersion,
      env,
      // No cwd handed in: this run is the process (bin/forma.js), so a command may leave the launch folder (BB-031).
      ...(opts.cwd === undefined ? { ownsProcess: true } : {}),
      ...(spec.ownsStdio ? {} : { stdin: () => opts.stdin ?? process.stdin }),
    });
    // A command that owns stdin and stdout (the MCP server) has printed all it prints.
    if (spec.ownsStdio) return result.exit;
    stdout.write(parsed.json ? `${toJson(result.data)}\n` : `${spec.text(result.data)}\n`);
    return result.exit;
  } catch (err) {
    if (err instanceof CliRefusal || err instanceof StoppedError || err instanceof UsageError) {
      if (wantsJson) stdout.write(`${toJson(refusalJson(err))}\n`);
      else stderr.write(`${refusalText(err, true)}\n`);
      return err.exit;
    }
    const message = failureMessage(err);
    if (wantsJson) stdout.write(`${toJson(failureJson(message))}\n`);
    else stderr.write(`${failureText(message)}\n`);
    return EXIT.failure;
  }
}

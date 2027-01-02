// `forma new <name> --template <t> [--agents <client>]` (plan §5, §8 loop (a),
// step 3.3): a new app from the exact pinned @getforma/create-app, then, with
// --agents, that client's agent files (the same logic as `forma agents`).
//
// create-app runs as `process.execPath <its bin> <name> --template <t>`: an argv
// array, no shell, stdin closed, and both the name and the template given, so
// it never prompts. It copies the template and makes the app's first git
// commit; the whole run has 60 s (CLI-006), after which its process group is
// killed. The agent files are written after that commit and left for the
// user's next one, and so are the two npm files that take the place of the
// starter's (new-app.ts). An existing <name> is refused with CLI-018 and not touched.

import { spawn } from 'node:child_process';
import { accessSync, constants, lstatSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { z } from 'zod';
import { brokenInstall, CliRefusal, EXIT, isPermissionError, PERMISSION_ERRNOS, StoppedError, UsageError } from '../core/codes.js';
import type { CommandSpec } from '../core/commands.js';
import { CLIENT_NAMES, CLIENTS, syncAgents, type Client, type ClientEntry } from '../core/agents.js';
import { dieOnceAnswered, execDisabled, NO_EXEC_ENV, signalStatus } from '../core/exec.js';
import { repairStarter } from '../core/new-app.js';
import { includeDev, readJsonFile, realWorkingDir } from '../core/project.js';
import { mcpDoor } from '../core/release.js';
import { cap, stripUnsafe } from '../core/render.js';
import { npxCli, RELEASE_CRATES } from '../core/versions.js';
import { fileLine, outcomeTail } from './agents.js';

/** The create-app this CLI runs: an exact dependency (package.json, npm-shrinkwrap.json). */
export const CREATE_APP_VERSION = '3.2.0';
export const TEMPLATES = ['minimal', 'native-router', 'dashboard'] as const;
/** A directory name in the working folder. */
const NAME = /^[a-z][a-z0-9_-]{0,63}$/;

/**
 * The names NAME lets through that create-app 3.2.0 refuses (BB-053), mirrored
 * from its validateProjectName (it exports nothing): Rust keywords, cargo's
 * build directory names, and Windows device names. `test` is its fourth rule.
 * tests/bugbash/bb-053.test.ts compares these with the pinned create-app, so a
 * bump that changes a list fails there.
 */
export const REFUSED_APP_NAMES = Object.freeze({
  // prettier-ignore
  rustKeywords: new Set([
    'abstract', 'as', 'async', 'await', 'become', 'box', 'break', 'const', 'continue', 'crate', 'do', 'dyn', 'else', 'enum',
    'extern', 'false', 'final', 'fn', 'for', 'if', 'impl', 'in', 'let', 'loop', 'macro', 'match', 'mod', 'move', 'mut',
    'override', 'priv', 'pub', 'ref', 'return', 'self', 'static', 'struct', 'super', 'trait', 'true', 'try', 'type', 'typeof',
    'unsafe', 'unsized', 'use', 'virtual', 'where', 'while', 'yield',
  ]) as ReadonlySet<string>,
  cargoBuildDirs: new Set(['build', 'deps', 'examples', 'incremental']) as ReadonlySet<string>,
  // prettier-ignore
  windowsReserved: new Set([
    'con', 'prn', 'aux', 'nul',
    'com1', 'com2', 'com3', 'com4', 'com5', 'com6', 'com7', 'com8', 'com9',
    'lpt1', 'lpt2', 'lpt3', 'lpt4', 'lpt5', 'lpt6', 'lpt7', 'lpt8', 'lpt9',
  ]) as ReadonlySet<string>,
});

/**
 * Why `name` is refused as an app name, by create-app or because a Forma crate
 * the app depends on has it (BB-175), or null when it is not: the rule, as the end of "the app name "<name>" ...". For a name NAME
 * already accepts.
 */
export function refusedAppName(name: string): string | null {
  if (REFUSED_APP_NAMES.rustKeywords.has(name)) return 'is a Rust keyword, which cargo refuses as a package name';
  if (REFUSED_APP_NAMES.cargoBuildDirs.has(name)) {
    return `is one of cargo's build directory names (${[...REFUSED_APP_NAMES.cargoBuildDirs].join(', ')}), which cargo refuses for a package with a binary`;
  }
  if (name === 'test') return 'is "test", which cargo refuses as a package name (it conflicts with Rust\'s built-in test library)';
  if ((RELEASE_CRATES as readonly string[]).includes(name)) return `is one of Forma's own crates (${RELEASE_CRATES.join(', ')}), which the app depends on`;
  if (REFUSED_APP_NAMES.windowsReserved.has(name)) return 'is a Windows device name (con, prn, aux, nul, com1-com9, lpt1-lpt9), which cannot be a folder name there';
  return null;
}

/** create-app's own refusal of a name, as its last stderr line: `Project name "<name>": <rule>.` */
const CREATE_APP_NAME_REFUSAL = /^Project name (?:"[^"]*": |required\.)/;

/** The process seam: tests spy on spawn, shorten the timeout and say where create-app is. */
export const newSeams = {
  spawn: spawn as typeof spawn,
  timeoutMs: 60_000,
  bin: createAppBin,
};

const input = z
  .object({
    name: z.string().min(1).max(200).describe('The new app folder, created in the current folder'),
    template: z.enum(TEMPLATES).describe('minimal (native SSR), native-router or dashboard'),
    agents: z.enum(CLIENTS).optional().describe('Then write the agent files for this client, as forma agents --client'),
  })
  .strict();

export interface NewData {
  schema: 'forma-new/1';
  ok: true;
  /** The app folder, relative to where forma ran. */
  dir: string;
  template: (typeof TEMPLATES)[number];
  client: Client | null;
  /** Files forma wrote after create-app's commit (uncommitted), relative to where forma ran. */
  files: string[];
  steps: string[];
  entry: ClientEntry | null;
  next: string[];
}

/**
 * CLI-019 for a folder forma new cannot create `name` in (D61). The code's
 * meaning already says "Permission denied", so only a read-only file system
 * is named in the message.
 */
function cannotCreate(name: string, errno: string): CliRefusal {
  const why = errno === 'EROFS' ? ' (read-only file system)' : '';
  return new CliRefusal('CLI-019', `forma new cannot create ${name}/ in this folder${why}`);
}

/** The real path of create-app's bin; CLI-003 when it is not there, or is not the pinned version (BB-158). */
export function createAppBin(): string {
  try {
    return pinnedBin();
  } catch {
    // Whatever the reason, it names this machine's folders: it is not shown.
    throw brokenInstall();
  }
}

function pinnedBin(): string {
  const require = createRequire(import.meta.url);
  const pkgFile = require.resolve('@getforma/create-app/package.json');
  const read = readJsonFile(pkgFile);
  if (!read.ok || read.value === null || typeof read.value !== 'object') throw new Error("@getforma/create-app's package.json could not be read");
  const pkg = read.value as { version?: string; bin?: Record<string, string> | string };
  if (pkg.version !== CREATE_APP_VERSION) {
    throw new Error(`@getforma/create-app ${String(pkg.version)} is installed; this CLI runs exactly ${CREATE_APP_VERSION}`);
  }
  const rel = typeof pkg.bin === 'string' ? pkg.bin : (pkg.bin?.['create-app'] ?? 'dist/index.js');
  return realpathSync.native(path.resolve(path.dirname(pkgFile), rel));
}

/** Node's error for a module that is not there, with the file that asked for it: the one that imports it, or the first of its require stack. Node ends these lines with \r\n on Windows. */
const MODULE_NOT_FOUND = /^Error(?: \[ERR_MODULE_NOT_FOUND\])?: Cannot find (?:package|module) .*(?:\r?\nRequire stack:\r?\n.*)?/m;

/** Whether create-app ended because its own install lacks a module (BB-248): the error names a file of the node_modules that holds its `bin`. */
function lacksModule(stderr: string, bin: string): boolean {
  const modules = /^.*?[\\/]node_modules[\\/]/.exec(bin)?.[0];
  return modules !== undefined && MODULE_NOT_FOUND.exec(stderr)?.[0].includes(modules) === true;
}

interface CreateAppRun {
  status: number | null;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
  /** The signal sent to forma new that stopped create-app; null when none was. */
  stopped: NodeJS.Signals | null;
  stderr: string;
}

/** The signals that stop a command. */
const STOPS: readonly NodeJS.Signals[] = ['SIGINT', 'SIGTERM', 'SIGHUP'];

function runCreateApp(bin: string, name: string, template: string, cwd: string): Promise<CreateAppRun> {
  return new Promise((resolve, reject) => {
    const group = process.platform !== 'win32';
    const child = newSeams.spawn(process.execPath, [bin, name, '--template', template], {
      cwd,
      env: { ...process.env },
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
      windowsHide: true,
      // Its own process group, so a timeout or a signal stops git too.
      detached: group,
    });
    let stderr = '';
    child.stdout?.on('data', () => {});
    child.stderr?.on('data', (chunk: Buffer) => {
      // Room for a long require stack: what is missing is said above it (BB-248).
      stderr = (stderr + chunk.toString('utf8')).slice(-64_000);
    });
    let timedOut = false;
    const killTree = () => {
      try {
        if (group && child.pid !== undefined) process.kill(-child.pid, 'SIGKILL');
        else child.kill('SIGKILL');
      } catch {
        // Already gone.
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killTree();
    }, newSeams.timeoutMs);
    let stopped: NodeJS.Signals | null = null;
    const onSignal = (sig: NodeJS.Signals) => {
      stopped ??= sig;
      killTree();
    };
    for (const sig of STOPS) process.on(sig, onSignal);
    const done = () => {
      clearTimeout(timer);
      for (const sig of STOPS) process.off(sig, onSignal);
    };
    child.on('error', (err) => {
      done();
      reject(err);
    });
    child.on('close', (status, signal) => {
      done();
      resolve({ status, signal, timedOut, stopped, stderr });
    });
  });
}

function exists(p: string): boolean {
  try {
    lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

/** Whether `dir` is the top of a Git repository; of a worktree or a submodule, whose .git is a file, too. */
function isRepository(dir: string): boolean {
  const git = path.join(dir, '.git');
  try {
    return exists(path.join(git, 'HEAD')) || lstatSync(git).isFile();
  } catch {
    return false;
  }
}

/**
 * BB-315: the step for an app that create-app made a Git repository of its own
 * inside another one, which takes it for an embedded repository. What is right
 * there only the person knows, so nothing is deleted. None anywhere else.
 */
function nestedRepository(cwd: string, name: string): string[] {
  let outer = cwd;
  while (!isRepository(outer) && path.dirname(outer) !== outer) outer = path.dirname(outer);
  if (!isRepository(outer) || !isRepository(path.join(cwd, name))) return [];
  return [`create-app made ${name}/ a Git repository of its own, and it stands inside another one. A commit in the outer one holds none of the app's files. If the app is to be part of it, delete ${name}/.git before you add the app there.`];
}

/** The done command, last in next[] (plan §8 loop (a), D57). */
export const VERIFY_FULL_LINE =
  'npx --offline --no-install @getforma/cli verify full';

/** When the MCP tools arrive in the new app, in the client's own words. */
function mcpNextLine(name: string, client: Client): string {
  switch (client) {
    case 'claude':
      return `MCP tools arrive in the next session started in ${name}/ (approve forma-stack when asked)`;
    case 'cursor':
      return `MCP tools arrive when you open ${name}/ as the project in Cursor (forma-stack is listed under Customize in the sidebar)`;
    case 'vscode':
      return `MCP tools arrive when you open ${name}/ in VS Code with the setting chat.mcp.workspaceRootConfig.enabled on (trust forma-stack when asked)`;
    case 'codex':
    case 'claude-desktop':
      return `MCP tools (opt-in): add the printed forma-stack entry to your ${CLIENT_NAMES[client]} config, then start a new session in ${name}/`;
  }
}

/** The ordered next lines of loop (a) (plan §8); no MCP line while the MCP door is off (D56). `dev` is what includeDev gives for the new app. */
export function newNextLines(name: string, client: Client | null, cliVersion: string, dev = ''): string[] {
  const next = [`cd ${name}`];
  if (client !== null) {
    next.push('Read AGENTS.md now: the Forma rules for this app');
    if (mcpDoor()) next.push(mcpNextLine(name, client));
  }
  next.push(`cd admin && npm ci${dev} && npm i -D -E @getforma/cli@${cliVersion}${dev}`);
  next.push(VERIFY_FULL_LINE);
  return next;
}

export function newText(data: NewData): string {
  const lines = [stripUnsafe(`forma new: created ${data.dir}/ from the ${data.template} template`)];
  for (const file of data.files) lines.push(fileLine({ path: file, state: 'missing', written: true }, file));
  lines.push(...outcomeTail(data));
  return lines.join('\n');
}

export const newCommand: CommandSpec<typeof input, NewData> = {
  name: 'new',
  summary: 'Create a new Forma app with the pinned create-app, and the agent files for one client',
  positional: 'name',
  input,
  caps: { writes: true, execs: true },
  async run(args, ctx) {
    const { name, template } = args;
    const client = args.agents ?? null;
    if (!NAME.test(name)) {
      throw new UsageError(
        `the app name must be a folder name of lowercase letters, digits, "-" and "_", starting with a letter (at most 64)`,
        [`forma new my-app --template ${template}`],
      );
    }
    // BB-053: the names create-app refuses are refused here, before it runs, as
    // the request they are (exit 2), with the rule.
    const rule = refusedAppName(name);
    if (rule !== null) throw new UsageError(`the app name "${name}" ${rule}`, [`forma new my-app --template ${template}`]);
    // The same switch as forma verify's (exec.ts): any value but empty, 0 or false.
    if (execDisabled(ctx.env ?? process.env)) {
      throw new CliRefusal('CLI-005', `forma new runs create-app and git, and ${NO_EXEC_ENV} is set`);
    }
    // forma new needs no app, only a folder to create one in: the name is a
    // folder name, never a path, so a working folder that is gone is refused
    // in new's own words (CLI-003, the environment).
    const cwd = realWorkingDir(
      ctx.cwd,
      [`cd into a folder that exists, then re-run forma new ${name} --template ${template}`],
      `forma new creates ${name}/ in the working folder, and the working folder no longer exists`,
    );
    const dest = path.join(cwd, name);
    if (exists(dest)) {
      throw new CliRefusal('CLI-018', `${name} already exists here; forma new creates only a new folder and left it as it was`, [
        `Pick another name: forma new <name> --template ${template}`,
      ]);
    }
    // D61 (BB-005): a folder forma cannot write to is the environment, CLI-019.
    try {
      accessSync(cwd, constants.W_OK);
    } catch (err) {
      if (isPermissionError(err)) throw cannotCreate(name, (err as NodeJS.ErrnoException).code ?? 'EACCES');
      throw err;
    }
    const bin = newSeams.bin();
    // BB-316: yarn's runtime reads in the zip files of its cache, and the fs.cpSync that create-app copies with does not.
    if (process.versions.pnp !== undefined && /\.zip[\\/]/.test(bin)) {
      throw new CliRefusal('CLI-003', "forma new cannot run through yarn's Plug'n'Play: yarn keeps the starter in a zip file, and create-app cannot copy it from there", [
        npxCli(`new ${name} --template ${template}${client === null ? '' : ` --agents ${client}`}`),
      ]);
    }
    let ran: CreateAppRun;
    try {
      ran = await runCreateApp(bin, name, template, cwd);
    } catch (err) {
      // create-app could not be started at all. A working folder that went
      // after the checks above (BB-031's race) is the environment, in the
      // same words as a folder that was already gone.
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT' || exists(cwd)) throw err;
      throw new CliRefusal('CLI-003', `forma new creates ${name}/ in the working folder, and the working folder no longer exists`, [
        `cd into a folder that exists, then re-run forma new ${name} --template ${template}`,
      ]);
    }
    const startOver = `Delete the folder ${name}/ it may have left, then re-run forma new ${name} --template ${template}`;
    if (ran.stopped) {
      if (ctx.ownsProcess) dieOnceAnswered(ran.stopped);
      throw new StoppedError(`forma new was stopped by ${ran.stopped} while it made ${name}/`, signalStatus(ran.stopped), [startOver]);
    }
    if (ran.timedOut) {
      throw new CliRefusal(
        'CLI-006',
        `create-app did not finish within ${Math.round(newSeams.timeoutMs / 1000)} s (its git commit can wait on a signing prompt or a lock) and was stopped`,
        [startOver],
      );
    }
    if (ran.status !== 0) {
      if (lacksModule(ran.stderr, bin)) throw brokenInstall();
      // create-app's own permission failure (a folder made read-only after the
      // check, a read-only mount): CLI-019, never a stray stderr line (D61).
      const errno = /\b(EACCES|EPERM|EROFS)\b/.exec(ran.stderr)?.[1];
      if (errno !== undefined && PERMISSION_ERRNOS.has(errno)) throw cannotCreate(name, errno);
      const last = stripUnsafe(ran.stderr.split('\n').filter((l) => l.trim() !== '').pop() ?? '');
      // create-app refused the name by a rule this CLI does not mirror (BB-053):
      // still the request's fault, so a usage refusal, never an internal error.
      if (ran.status === 1 && CREATE_APP_NAME_REFUSAL.test(last.trim())) {
        throw new UsageError(`create-app refused the app name: ${cap(last.trim(), 200)}`, [`forma new my-app --template ${template}`]);
      }
      const how = ran.signal ? `was stopped by ${ran.signal}` : `exited with status ${String(ran.status)}`;
      throw new Error(`create-app ${how}${last ? `: ${cap(last, 200)}` : ''}`);
    }
    const st = lstatSync(dest);
    if (!st.isDirectory()) throw new Error(`create-app left no folder at ${name}`);
    const root = realpathSync.native(dest);
    const files: string[] = [];
    let steps: string[] = [];
    let entry: ClientEntry | null = null;
    if (client !== null) {
      let outcome;
      try {
        outcome = syncAgents(root, { client, skill: false, check: false, cliVersion: ctx.cliVersion });
      } catch (err) {
        // The app exists by now; a refusal of the agent files must say so, and
        // that none of them was written (BB-035's class: name what exists).
        if (!(err instanceof CliRefusal)) throw err;
        throw new CliRefusal(err.code, `${name}/ was created, but its agent files were not written: ${err.message}`, [
          `Fix what the message names, then run forma agents --client ${client} in ${name}/`,
        ], err.detail);
      }
      for (const f of outcome.files) if (f.written) files.push(`${name}/${f.path}`);
      steps = outcome.steps;
      entry = outcome.entry;
    }
    // Last: a refusal of the agent files names all that was done.
    const repair = repairStarter(root, template, path.resolve(bin, '..', '..', 'templates', template), ctx.env);
    files.push(...repair.files.map((file) => `${name}/${file}`));
    steps = [...steps, repair.step, ...nestedRepository(cwd, name)];
    const data: NewData = {
      schema: 'forma-new/1',
      ok: true,
      dir: name,
      template,
      client,
      files,
      steps: [...steps, 'The first verification compiles Rust. Allow 10 minutes or run it in the background.'],
      entry,
      next: newNextLines(name, client, ctx.cliVersion, includeDev(path.join(root, 'admin'), ctx.env)),
    };
    return { exit: EXIT.ok, data };
  },
  text: newText,
};

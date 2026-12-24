// Process control for the commands that execute (plan §4 exec.ts, §10 A2 and
// "Processes"). `verify` runs its steps through it, and `catalog` asks git one
// question at a time (`ask`); `check`, `info` and `explain` never reach this
// module (tests/exec-guard.test.ts).
//
// - Argv arrays only, never `shell: true` (CVE-2024-27980). npm runs as
//   `process.execPath <npm-cli.js>`, found through npm_execpath, beside node
//   or on PATH.
// - Every child gets its own process group (detached on POSIX, so the group id is
//   the child's pid); a tree is killed with `kill(-pgid)` on POSIX and
//   `taskkill /PID <pid> /T /F` on Windows.
// - One verify per app: the start lock (target/forma-cli/verify.pid.lock) is
//   taken with an exclusive create and held for the whole run. Its content is
//   the owner's pid and identity. A second run while the owner is alive (or
//   might be) is refused (SessionBusy, CLI-013) and touches nothing.
// - A process's identity is its command (argv[0]'s basename) plus its start
//   time; on Linux the raw start ticks of /proc/<pid>/stat plus the boot id, so
//   a stepped clock cannot change it. An owner counts as dead only when its pid
//   is not alive, or when its identity was read and differs; a live pid whose
//   identity cannot be read (ps or PowerShell failed, no ps) counts as alive
//   (fail closed). Linux reads /proc, so it needs no ps.
// - A stale lock (dead owner) is broken only under a break mutex
//   (verify.pid.lock.break, exclusive create, itself stale after 10 s): under
//   it the lock is re-read and unlinked only when it still holds the stale
//   bytes, then the create is retried, a bounded number of times.
// - Only the lock's holder reads, reaps and rewrites the pidfile
//   (target/forma-cli/verify.pid), which names the live groups, so the next
//   run reaps groups a dead run left behind (an orphan cargo holds the
//   target-dir lock: "Blocking waiting for file lock"). A group is killed only
//   when its leader is still the recorded process (a PID-reuse guard).
//   close() unlinks the pidfile, then the lock.
// - A run that builds into a cargo target folder other than the app's target/
//   takes the same lock there too (<folder>/forma-cli/verify.pid.lock, BB-203),
//   after the app's, by the same rules, and releases it with the app's. Where
//   that folder cannot be made for a reason other than permissions (a file, a
//   missing root), the run holds the app's lock alone and cargo says the rest.
// - A watchdog (a small node process holding a pipe from this one) kills every
//   registered group when that pipe reaches EOF, which happens even when this
//   process is killed with SIGKILL (spike 0.2: 0 survivors).
// - SIGINT, SIGTERM and SIGHUP are forwarded: children in their own group no
//   longer get the terminal's signals. A run with an answer to write then has
//   ANSWER_GRACE_MS for it, and dies of the signal (BB-122).
//
// The module uses only erasable TypeScript, so a test can run it under node's
// type stripping as a fake parent process.

import { spawn, spawnSync, type ChildProcess, type SpawnSyncReturns } from 'node:child_process';
import { linkSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { constants as osConstants } from 'node:os';
import path from 'node:path';

export const NO_EXEC_ENV = 'FORMA_CLI_NO_EXEC';
/** The default bound on one verify run (plan §5, CLI-006). */
export const DEFAULT_TIMEOUT_MS = 540_000;
/** Between SIGTERM and SIGKILL. */
export const KILL_GRACE_MS = 1_500;
/** What a run a signal stopped has for its answer, once its children are gone (BB-122). */
export const ANSWER_GRACE_MS = 3_000;
/** How cargo's line starts while it waits for a lock another process holds; ` on <which lock>` follows (verify.ts lockWait). */
export const LOCK_WAIT_LINE = 'Blocking waiting for file lock';
/** Cap on the output kept from one stream of one child. */
export const OUTPUT_CAP = 8 * 1024 * 1024;

/** Whether FORMA_CLI_NO_EXEC turns execution off (any value but empty, 0 or false). */
export function execDisabled(env: NodeJS.ProcessEnv): boolean {
  const v = env[NO_EXEC_ENV];
  return v !== undefined && v !== '' && v !== '0' && v.toLowerCase() !== 'false';
}

/**
 * npm's JavaScript entry: npm_execpath when it names a JS file (npx-cli.js is
 * swapped for its npm-cli.js sibling), else the npm that ships beside node,
 * else the first one PATH has (BB-171): the npm-cli.js an `npm` there links
 * to, on Windows the one beside npm.cmd. Null when none exists.
 */
export function npmCliPath(
  env: NodeJS.ProcessEnv,
  execPath: string = process.execPath,
  platform: NodeJS.Platform = process.platform,
  exists: (p: string) => boolean = isFile,
  real: (p: string) => string | null = realFile,
): string | null {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const fromEnv = env.npm_execpath;
  if (fromEnv && /\.[cm]?js$/i.test(fromEnv)) {
    if (/^npx-cli\.[cm]?js$/i.test(p.basename(fromEnv))) {
      const sibling = p.join(p.dirname(fromEnv), 'npm-cli.js');
      if (exists(sibling)) return sibling;
    } else if (exists(fromEnv)) return fromEnv;
  }
  const dir = p.dirname(execPath);
  const beside =
    platform === 'win32'
      ? p.join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js')
      : p.join(dir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js');
  if (exists(beside)) return beside;
  const onPath = Object.entries(env).find(([name]) => (platform === 'win32' ? name.toUpperCase() : name) === 'PATH')?.[1] ?? '';
  for (const folder of onPath.split(p.delimiter)) {
    if (!p.isAbsolute(folder)) continue;
    const npm = platform === 'win32' ? exists(p.join(folder, 'npm.cmd')) && p.join(folder, 'node_modules', 'npm', 'bin', 'npm-cli.js') : real(p.join(folder, 'npm'));
    if (npm && p.basename(npm) === 'npm-cli.js' && exists(npm)) return npm;
  }
  return null;
}

function realFile(p: string): string | null {
  try {
    return realpathSync.native(p);
  } catch {
    return null;
  }
}

function isFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Groups and trees
// ---------------------------------------------------------------------------

type SyncRunner = (command: string, args: string[], options: Record<string, unknown>) => Pick<SpawnSyncReturns<string>, 'stdout' | 'status'>;

const defaultRunner: SyncRunner = (command, args, options) =>
  spawnSync(command, args, { encoding: 'utf8', windowsHide: true, ...options }) as SpawnSyncReturns<string>;

/** How long one question to a program may take. */
const ASK_TIMEOUT_MS = 20_000;

/**
 * What a program answers to one short, read-only question: its exit status
 * (null when it was stopped) and what it printed, or null when there is no such program.
 */
export function ask(command: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv }): { status: number | null; stdout: string } | null {
  const { error, status, stdout } = spawnSync(command, args, { ...options, encoding: 'utf8', windowsHide: true, timeout: ASK_TIMEOUT_MS, maxBuffer: OUTPUT_CAP, stdio: ['ignore', 'pipe', 'ignore'] });
  return (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT' ? null : { status: error === undefined ? status : null, stdout: stdout ?? '' };
}

/** The argv that kills a process tree on Windows. */
export function taskkillArgs(pid: number): string[] {
  return ['/PID', String(pid), '/T', '/F'];
}

/** Signals a whole group (POSIX) or kills a whole tree (Windows, always forced). */
export function killTree(
  pgid: number,
  signal: NodeJS.Signals = 'SIGTERM',
  platform: NodeJS.Platform = process.platform,
  runner: SyncRunner = defaultRunner,
): void {
  if (!Number.isInteger(pgid) || pgid <= 1) return;
  if (platform === 'win32') {
    runner('taskkill', taskkillArgs(pgid), { stdio: 'ignore' });
    return;
  }
  try {
    process.kill(-pgid, signal);
  } catch {
    // ESRCH: the group is gone already.
  }
}

/** Whether any process of the group (POSIX) or the leader (Windows) is alive. */
export function groupAlive(pgid: number, platform: NodeJS.Platform = process.platform): boolean {
  if (!Number.isInteger(pgid) || pgid <= 1) return false;
  try {
    process.kill(platform === 'win32' ? pgid : -pgid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** SIGTERM, up to KILL_GRACE_MS for the group to go, then SIGKILL. */
export async function stopTree(pgid: number, platform: NodeJS.Platform = process.platform, graceMs = KILL_GRACE_MS): Promise<void> {
  killTree(pgid, 'SIGTERM', platform);
  if (platform === 'win32') return;
  const until = Date.now() + graceMs;
  while (groupAlive(pgid, platform) && Date.now() < until) await sleep(25);
  if (groupAlive(pgid, platform)) killTree(pgid, 'SIGKILL', platform);
}

/**
 * Where Linux exposes processes; a test points it at a fake tree. A caller that
 * injects its own runner (a test of the ps or tasklist parsing) gets no /proc
 * read unless it passes a root.
 */
export const PROC_ROOT = '/proc';
/** USER_HZ: the unit of /proc/<pid>/stat's start time; 100 on every Linux architecture Node supports. */
const LINUX_CLK_TCK = 100;

function readText(file: string): string | null {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/** /proc/<pid>/cmdline as one line (arguments joined by spaces), or null. */
export function procCommand(pid: number, procRoot: string = PROC_ROOT): string | null {
  const raw = readText(path.join(procRoot, String(pid), 'cmdline'));
  const out = raw?.split('\0').filter(Boolean).join(' ').trim();
  return out ? out : null;
}

/**
 * When a process started (ms since the epoch) from /proc: field 22 of
 * /proc/<pid>/stat (clock ticks after boot) plus btime of /proc/stat. The
 * command field (2) is in parentheses and may hold spaces or parentheses, so
 * the fields are counted after its last ')'.
 */
export function procStartTime(pid: number, procRoot: string = PROC_ROOT): number | null {
  const stat = readText(path.join(procRoot, String(pid), 'stat'));
  const boot = readText(path.join(procRoot, 'stat'));
  if (!stat || !boot) return null;
  const close = stat.lastIndexOf(')');
  if (close < 0) return null;
  const fields = stat.slice(close + 1).trim().split(/\s+/);
  // fields[0] is field 3 (state), so field 22 is fields[19].
  const ticks = Number(fields[19]);
  const btime = /^btime\s+(\d+)\s*$/m.exec(boot);
  if (!btime || !Number.isFinite(ticks)) return null;
  return Number(btime[1]) * 1000 + Math.round((ticks * 1000) / LINUX_CLK_TCK);
}

/** Field 22 of /proc/<pid>/stat: the raw start time in clock ticks after boot, or null. */
export function procStartTicks(pid: number, procRoot: string = PROC_ROOT): number | null {
  const stat = readText(path.join(procRoot, String(pid), 'stat'));
  if (!stat) return null;
  const close = stat.lastIndexOf(')');
  if (close < 0) return null;
  const raw = stat.slice(close + 1).trim().split(/\s+/)[19];
  return raw !== undefined && /^\d+$/.test(raw) ? Number(raw) : null;
}

/** /proc/sys/kernel/random/boot_id: one id per boot, so start ticks of two boots never compare equal. */
export function procBootId(procRoot: string = PROC_ROOT): string | null {
  const id = readText(path.join(procRoot, 'sys', 'kernel', 'random', 'boot_id'))?.trim();
  return id ? id : null;
}

/**
 * The command line of a running process, or null when it is gone or
 * unreadable. Linux reads /proc/<pid>/cmdline first (no ps needed), then ps.
 */
export function processCommand(
  pid: number,
  platform: NodeJS.Platform = process.platform,
  runner: SyncRunner = defaultRunner,
  procRoot: string | null = runner === defaultRunner ? PROC_ROOT : null,
): string | null {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  if (platform === 'win32') {
    const r = runner('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], {});
    const m = /^"([^"]+)","(\d+)"/m.exec(r.stdout ?? '');
    return m && Number(m[2]) === pid ? m[1] : null;
  }
  if (platform === 'linux' && procRoot !== null) {
    const fromProc = procCommand(pid, procRoot);
    if (fromProc) return fromProc;
  }
  const r = runner('ps', ['-o', 'command=', '-p', String(pid)], {});
  const out = (r.stdout ?? '').trim();
  return r.status === 0 && out ? out : null;
}

/** A command's basename without a trailing .exe. */
function exeBase(command: string): string {
  return command.split(/[\\/]/).pop()!.replace(/\.exe$/i, '');
}

/**
 * Whether a live command line still belongs to the recorded command
 * (PID-reuse guard): argv[0]'s basename equals the recorded basename exactly
 * (without .exe; case-folded on Windows). A recorded path also matches the
 * line that starts with that path, so a directory with a space in it still
 * reads as one argv[0]. On Windows the line is tasklist's image name, which
 * is argv[0] already.
 */
export function sameCommand(recorded: string, actual: string | null, platform: NodeJS.Platform = process.platform): boolean {
  if (!actual) return false;
  const fold = (s: string) => (platform === 'win32' ? s.toLowerCase() : s);
  const want = fold(exeBase(recorded));
  if (!want) return false;
  const line = actual.trim();
  if (/[\\/]/.test(recorded) && (line === recorded || line.startsWith(`${recorded} `))) return true;
  const argv0 = platform === 'win32' ? line : line.split(/\s+/)[0];
  return fold(exeBase(argv0)) === want;
}

/** ps prints the start time to the second; a record made from Date.now() is off by less. */
export const START_TOLERANCE_MS = 2_000;

/**
 * When a running process started (ms since the epoch), or null when it is gone
 * or unreadable. Linux reads /proc first (no ps needed). Other POSIX systems
 * read `ps -o lstart=` in the C locale and UTC (macOS and Linux print the same
 * shape), so two runs in different time zones agree. Windows reads the process
 * creation time through PowerShell.
 *
 * Cost on Windows: the PowerShell read is synchronous and takes about 0.3-1 s,
 * and it runs once per spawn and once per owner or group check. A verify run
 * spawns at most three children and checks a handful of pids, so this stays a
 * few seconds against a run of minutes; it is kept synchronous because the
 * callers (spawn, the reap under the lock) need the answer before they go on.
 */
export function processStartTime(
  pid: number,
  platform: NodeJS.Platform = process.platform,
  runner: SyncRunner = defaultRunner,
  procRoot: string | null = runner === defaultRunner ? PROC_ROOT : null,
): number | null {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  if (platform === 'win32') {
    const r = runner(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', `(Get-Process -Id ${pid}).StartTime.ToUniversalTime().ToString('o')`],
      {},
    );
    const t = Date.parse((r.stdout ?? '').trim());
    return r.status === 0 && Number.isFinite(t) ? t : null;
  }
  if (platform === 'linux' && procRoot !== null) {
    const fromProc = procStartTime(pid, procRoot);
    if (fromProc !== null) return fromProc;
  }
  const r = runner('ps', ['-o', 'lstart=', '-p', String(pid)], { env: { ...process.env, LC_ALL: 'C', LANG: 'C', TZ: 'UTC' } });
  const out = (r.stdout ?? '').trim().replace(/\s+/g, ' ');
  if (r.status !== 0 || !out) return null;
  const t = Date.parse(`${out} UTC`);
  return Number.isFinite(t) ? t : null;
}

/**
 * A process's identity: its command line and start time (ms since the epoch),
 * each null when it could not be read. On Linux, when /proc gives both, also
 * the raw start ticks and the boot id: those are compared instead of the wall
 * time, which moves when the clock is stepped.
 */
export interface Identity {
  command: string | null;
  started: number | null;
  ticks?: number;
  boot?: string;
}

/** Reads a pid's identity; the session takes another in tests. */
export type IdentityReader = (pid: number) => Identity;

export function readIdentity(
  pid: number,
  platform: NodeJS.Platform = process.platform,
  runner: SyncRunner = defaultRunner,
  procRoot: string | null = runner === defaultRunner ? PROC_ROOT : null,
): Identity {
  const id: Identity = { command: processCommand(pid, platform, runner, procRoot), started: processStartTime(pid, platform, runner, procRoot) };
  if (platform === 'linux' && procRoot !== null && Number.isInteger(pid) && pid > 0) {
    const ticks = procStartTicks(pid, procRoot);
    const boot = procBootId(procRoot);
    if (ticks !== null && boot !== null) Object.assign(id, { ticks, boot });
  }
  return id;
}

/** Whether a live start time is the recorded one. No record (an older pidfile) defers to the command. */
export function sameStart(recorded: number | undefined, actual: number | null): boolean {
  if (recorded === undefined || !Number.isFinite(recorded)) return true;
  return actual !== null && Math.abs(actual - recorded) <= START_TOLERANCE_MS;
}

/** A recorded start: the wall time, plus the Linux ticks and boot id when they were read. */
export interface RecordedStart {
  started?: number;
  ticks?: number;
  boot?: string;
}

/**
 * Compares a recorded start with a read identity: 'same', 'differs', or
 * 'unknown' (the start time could not be read). Ticks and boot id are compared
 * exactly when both sides have them; otherwise the wall times within
 * START_TOLERANCE_MS. No recorded start (an older record) is 'same'.
 */
export function compareStart(recorded: RecordedStart, actual: Identity): 'same' | 'differs' | 'unknown' {
  if (recorded.ticks !== undefined && recorded.boot !== undefined && actual.ticks !== undefined && actual.boot !== undefined) {
    return recorded.ticks === actual.ticks && recorded.boot === actual.boot ? 'same' : 'differs';
  }
  if (recorded.started === undefined || !Number.isFinite(recorded.started)) return 'same';
  if (actual.started === null) return 'unknown';
  return Math.abs(actual.started - recorded.started) <= START_TOLERANCE_MS ? 'same' : 'differs';
}

/** Whether `pid` is still the process that was recorded: same command, same start time. */
export function sameProcess(
  pid: number,
  recorded: { command: string } & RecordedStart,
  platform: NodeJS.Platform = process.platform,
  runner: SyncRunner = defaultRunner,
): boolean {
  return sameIdentity(recorded, readIdentity(pid, platform, runner), platform);
}

/**
 * Whether a read identity is the recorded process. Used before a kill, so it
 * fails safe: an unreadable command or start time is never a match.
 */
export function sameIdentity(recorded: { command: string } & RecordedStart, actual: Identity, platform: NodeJS.Platform = process.platform): boolean {
  return sameCommand(recorded.command, actual.command, platform) && compareStart(recorded, actual) === 'same';
}

/** The fields of a record that carry an identity's start (Linux ticks and boot only when both were read). */
function startFields(id: Identity, prefix: '' | 'owner'): Record<string, number | string> {
  const out: Record<string, number | string> = {};
  const key = (k: string) => (prefix ? `${prefix}${k[0].toUpperCase()}${k.slice(1)}` : k);
  if (id.started !== null) out[key('started')] = id.started;
  if (id.ticks !== undefined && id.boot !== undefined) {
    out[key('ticks')] = id.ticks;
    out[key('boot')] = id.boot;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Pidfile
// ---------------------------------------------------------------------------

export interface PidRecord {
  pgid: number;
  /** The command the group leader was started with (node, cargo, the app binary). */
  command: string;
  /** When the leader started (processStartTime, else the spawn time). */
  started: number;
  /** Linux: the leader's raw start ticks and the boot id, when /proc gave both. */
  ticks?: number;
  boot?: string;
}

/** Who holds the lock and the pidfile: a pid and its identity. */
export interface Owner {
  owner: number;
  ownerCommand: string;
  /** When the owning CLI process started; absent when it could not be read. */
  ownerStarted?: number;
  /** Linux: the owner's raw start ticks and the boot id. */
  ownerTicks?: number;
  ownerBoot?: string;
}

export interface PidFile extends Owner {
  schema: 'forma-cli-pids/1';
  groups: PidRecord[];
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** The owner fields of a parsed pidfile or lock; owner 0 when there is none. */
function ownerOf(d: Record<string, unknown>): Owner {
  return {
    owner: Number.isInteger(d.owner) ? (d.owner as number) : 0,
    ownerCommand: typeof d.ownerCommand === 'string' ? d.ownerCommand : '',
    ...(finite(d.ownerStarted) ? { ownerStarted: d.ownerStarted } : {}),
    ...(finite(d.ownerTicks) && typeof d.ownerBoot === 'string' ? { ownerTicks: d.ownerTicks, ownerBoot: d.ownerBoot } : {}),
  };
}

export function readPidfile(file: string, text?: string): PidFile | null {
  let data: unknown;
  try {
    data = JSON.parse(text ?? readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
  if (data === null || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (d.schema !== 'forma-cli-pids/1' || !Array.isArray(d.groups)) return null;
  // Only a full identity is a record this CLI wrote (PidRecord requires
  // `started`; Linux ticks and boot come as a pair). Anything less is never
  // reaped: fail closed (BB-004, D54), and the file is still unlinked.
  const groups = d.groups.filter(
    (g): g is PidRecord =>
      g !== null &&
      typeof g === 'object' &&
      Number.isInteger((g as PidRecord).pgid) &&
      typeof (g as PidRecord).command === 'string' &&
      finite((g as PidRecord).started) &&
      ((g as PidRecord).ticks === undefined) === ((g as PidRecord).boot === undefined) &&
      ((g as PidRecord).ticks === undefined || (finite((g as PidRecord).ticks) && typeof (g as PidRecord).boot === 'string')),
  );
  return { schema: 'forma-cli-pids/1', ...ownerOf(d), groups };
}

/** Errors a rename on Windows gives while another process has the target open. */
const RENAME_BUSY = new Set(['EPERM', 'EACCES', 'EBUSY']);
export const RENAME_RETRIES = 5;
export const RENAME_RETRY_MS = 40;

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Replaces the pidfile through a temp file and a rename. On Windows the rename
 * fails (EPERM) while another process has the file open: it is tried
 * RENAME_RETRIES times, RENAME_RETRY_MS apart (160 ms of waiting in all), then
 * the old file stays and the call returns false. Other errors are thrown.
 */
export function writePidfile(
  file: string,
  data: PidFile,
  rename: (from: string, to: string) => void = renameSync,
  wait: (ms: number) => void = sleepSync,
): boolean {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  // A temp left by a crashed run of this pid is ours to replace; 'wx' then
  // never follows a link planted at the temp name (BB-003).
  rmSync(tmp, { force: true });
  writeFileSync(tmp, `${JSON.stringify(data)}\n`, { flag: 'wx' });
  for (let attempt = 0; ; attempt++) {
    try {
      rename(tmp, file);
      return true;
    } catch (err) {
      if (!RENAME_BUSY.has((err as NodeJS.ErrnoException).code ?? '') || attempt >= RENAME_RETRIES - 1) {
        rmSync(tmp, { force: true });
        if (RENAME_BUSY.has((err as NodeJS.ErrnoException).code ?? '')) return false;
        throw err;
      }
      wait(RENAME_RETRY_MS);
    }
  }
}

/**
 * Creates `file` only when none exists (a hard link of a complete temp file:
 * atomic, and readers never see half a file). False when it exists.
 */
function createExclusive(file: string, text: string): boolean {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.claim`;
  writeFileSync(tmp, text, { flag: 'wx' });
  try {
    linkSync(tmp, file);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw err;
  } finally {
    rmSync(tmp, { force: true });
  }
}

/** Unlinks a file; false when it was not there (or could not be removed). */
function unlinkQuiet(file: string): boolean {
  try {
    unlinkSync(file);
    return true;
  } catch {
    return false;
  }
}

/** Creates the pidfile only when none exists. False when one is there. */
export function claimPidfile(file: string, data: PidFile): boolean {
  return createExclusive(file, `${JSON.stringify(data)}\n`);
}

/**
 * Whether the run that wrote a pidfile (or the lock) is still alive. It is dead
 * only when its pid is not alive, or when its identity (command, then start
 * time) was read and differs. A live pid whose identity cannot be read (ps or
 * PowerShell failed, no ps) counts as alive: never kill or replace a run that
 * might be live.
 */
export function ownerAlive(
  data: Owner,
  selfPid: number = process.pid,
  platform: NodeJS.Platform = process.platform,
  read: IdentityReader = (pid) => readIdentity(pid, platform),
): boolean {
  if (data.owner === selfPid || !pidAlive(data.owner)) return false;
  const id = read(data.owner);
  if (id.command === null) return pidAlive(data.owner);
  if (!sameCommand(data.ownerCommand || 'node', id.command, platform)) return false;
  const start = compareStart({ started: data.ownerStarted, ticks: data.ownerTicks, boot: data.ownerBoot }, id);
  if (start === 'unknown') return pidAlive(data.owner);
  return start === 'same';
}

/** Another verify holds the app's start lock (or its pidfile) and is alive (CLI-013). */
export class SessionBusy extends Error {
  readonly owner: number;
  /** The file that names the owner: the start lock, or the pidfile beside it. */
  readonly file: string;
  constructor(owner: number, file = '') {
    super(`another forma verify (pid ${owner}) is running in this app`);
    this.name = 'SessionBusy';
    this.owner = owner;
    this.file = file;
  }
}

export interface ReapResult {
  /** Groups that were alive, matched their command, and were stopped. */
  reaped: PidRecord[];
  /** The pid of another run that is still alive; its groups and its pidfile were left alone. */
  busyOwner?: number;
  /** The pidfile that was read (null when there was none). */
  previous?: PidFile | null;
}

/**
 * Stops the groups a previous run recorded and left alive, then unlinks its
 * pidfile. Only the holder of the start lock calls this, so no other run of
 * this CLI writes the pidfile meanwhile. When the run that wrote it is alive,
 * or might be (a lock deleted by hand), nothing is touched; a group whose
 * leader is no longer the recorded process (another command or another start:
 * the pid was reused), or cannot be read, is not touched either.
 */
export async function reapStale(
  file: string,
  selfPid: number = process.pid,
  platform: NodeJS.Platform = process.platform,
  read: IdentityReader = (pid) => readIdentity(pid, platform),
): Promise<ReapResult> {
  const raw = readText(file);
  const data = raw === null ? null : readPidfile(file, raw);
  const result: ReapResult = { reaped: [], previous: data };
  if (!data) {
    // Unreadable (not a pidfile this CLI wrote) or absent: nothing to reap; an unreadable file would block every claim.
    if (raw !== null) unlinkQuiet(file);
    return result;
  }
  if (ownerAlive(data, selfPid, platform, read)) {
    result.busyOwner = data.owner;
    return result;
  }
  for (const g of data.groups) {
    if (!groupAlive(g.pgid, platform)) continue;
    if (!sameIdentity(g, read(g.pgid), platform)) continue;
    await stopTree(g.pgid, platform);
    result.reaped.push(g);
  }
  unlinkQuiet(file);
  return result;
}

// ---------------------------------------------------------------------------
// The start lock: held for the whole run
// ---------------------------------------------------------------------------

export interface LockFile extends Owner {
  schema: 'forma-cli-lock/1';
}

/** The lock beside a pidfile. */
export function lockFor(pidfile: string): string {
  return `${pidfile}.lock`;
}

/** The break mutex beside a lock. */
export function breakMutexFor(lock: string): string {
  return `${lock}.break`;
}

/** A break mutex older than this is stale: it is held for milliseconds. */
export const BREAK_STALE_MS = 10_000;
/** Bound on the create, judge and break rounds of one acquireLock. */
export const LOCK_ATTEMPTS = 20;
/** The wait before the next round while another run breaks the lock. */
const LOCK_RETRY_MS = 10;

export interface LockOptions {
  /** Waits between rounds (a test passes a no-op). */
  wait?: (ms: number) => void;
  /** The clock the break mutex's age is measured on. */
  now?: () => number;
}

/** The owner a lock's bytes name (owner 0 when they are not a lock this CLI wrote). */
function lockOwner(raw: string): Owner {
  try {
    const d = JSON.parse(raw) as unknown;
    if (d !== null && typeof d === 'object') return ownerOf(d as Record<string, unknown>);
  } catch {
    // Not a lock this CLI wrote: stale.
  }
  return { owner: 0, ownerCommand: '' };
}

/**
 * Removes the stale lock `stale` (the bytes read from it) under the break
 * mutex, and returns true; returns false, removing nothing, when another
 * breaker holds the mutex. Under the mutex no other breaker runs, and a run
 * creates the lock only where none exists, so a lock that still holds the
 * stale bytes is the stale lock, and is unlinked. A mutex older than
 * BREAK_STALE_MS (its holder died within the milliseconds it holds it) is
 * unlinked when it still holds the bytes that were judged old.
 */
function breakStaleLock(lock: string, stale: string, now: () => number): boolean {
  const mutex = breakMutexFor(lock);
  const token = `${process.pid} ${now()} ${Math.random().toString(36).slice(2)}\n`;
  if (!createExclusive(mutex, token)) {
    const held = readText(mutex);
    let mtime: number;
    try {
      mtime = statSync(mutex).mtimeMs;
    } catch {
      return false; // released meanwhile
    }
    if (held !== null && now() - mtime > BREAK_STALE_MS && readText(mutex) === held) unlinkQuiet(mutex);
    return false;
  }
  try {
    if (readText(lock) === stale) unlinkQuiet(lock);
  } finally {
    if (readText(mutex) === token) unlinkQuiet(mutex);
  }
  return true;
}

/**
 * Takes the start lock with an exclusive create, and returns its release (which
 * unlinks the lock while it still holds this run's bytes). A lock whose owner
 * is alive (by ownerAlive: fail closed) throws SessionBusy naming the lock. A
 * stale one (the owner is dead) is broken under the break mutex and the create
 * is tried again, at most LOCK_ATTEMPTS times; then SessionBusy.
 */
export function acquireLock(lock: string, data: LockFile, platform: NodeJS.Platform, read: IdentityReader, opts: LockOptions = {}): () => void {
  const text = `${JSON.stringify(data)}\n`;
  const wait = opts.wait ?? sleepSync;
  const now = opts.now ?? Date.now;
  let holder = 0;
  for (let attempt = 0; attempt < LOCK_ATTEMPTS; attempt++) {
    if (createExclusive(lock, text)) {
      return () => {
        if (readText(lock) === text) unlinkQuiet(lock);
      };
    }
    const raw = readText(lock);
    if (raw === null) continue; // released meanwhile
    const held = lockOwner(raw);
    holder = held.owner;
    if (held.owner > 0 && ownerAlive(held, data.owner, platform, read)) throw new SessionBusy(held.owner, lock);
    if (!breakStaleLock(lock, raw, now)) wait(LOCK_RETRY_MS);
  }
  throw new SessionBusy(holder, lock);
}

/**
 * The start of a run: takes the start lock as `me`, then `targetLock` (the
 * cargo target folder's, BB-203) when given, reaps what an earlier dead run
 * left, and claims the pidfile. On any failure the locks are released and
 * nothing of another run is touched. The caller keeps the locks for the whole
 * run and calls `release` after it unlinks the pidfile.
 */
export async function claimSession(
  pidfile: string,
  me: Owner,
  platform: NodeJS.Platform,
  read: IdentityReader,
  opts: LockOptions = {},
  targetLock?: string,
): Promise<{ release: () => void; reap: ReapResult }> {
  const releaseApp = acquireLock(lockFor(pidfile), { schema: 'forma-cli-lock/1', ...me }, platform, read, opts);
  let releaseTarget = () => {};
  const release = () => {
    releaseApp();
    releaseTarget();
  };
  try {
    if (targetLock !== undefined) releaseTarget = targetLockOrNone(targetLock, me, platform, read, opts);
    const reap = await reapStale(pidfile, me.owner, platform, read);
    if (reap.busyOwner) throw new SessionBusy(reap.busyOwner, pidfile);
    // Under the lock no run of this CLI writes the pidfile; a file here now is another tool's.
    if (!claimPidfile(pidfile, { schema: 'forma-cli-pids/1', ...me, groups: [] })) {
      throw new SessionBusy(readPidfile(pidfile)?.owner ?? 0, pidfile);
    }
    return { release, reap };
  } catch (err) {
    release();
    throw err;
  }
}

/**
 * The cargo target folder's lock (BB-203), or none when that folder cannot be
 * made for a reason other than permissions (a file, a folder under a file, a
 * missing root): the folder cannot be worked out, so the run holds the app's
 * lock alone, and cargo meets the folder and says what it says. A live holder
 * (SessionBusy) and a folder it may not write (CLI-019) still refuse.
 */
function targetLockOrNone(lock: string, me: Owner, platform: NodeJS.Platform, read: IdentityReader, opts: LockOptions): () => void {
  try {
    return acquireLock(lock, { schema: 'forma-cli-lock/1', ...me }, platform, read, opts);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (err instanceof SessionBusy || typeof code !== 'string' || DENIED_ERRNOS.has(code)) throw err;
    return () => {};
  }
}

/**
 * codes.ts's PERMISSION_ERRNOS (CLI-019): this file imports no module of its
 * own, as the lifecycle tests run it alone under node's type stripping.
 */
const DENIED_ERRNOS: ReadonlySet<string> = new Set(['EACCES', 'EPERM', 'EROFS']);

/** Unlinks the pidfile when this owner wrote it (the lock's holder only). */
function unlinkOwnPidfile(pidfile: string, owner: number): void {
  const raw = readText(pidfile);
  if (raw !== null && readPidfile(pidfile, raw)?.owner === owner) unlinkQuiet(pidfile);
}

// ---------------------------------------------------------------------------
// Watchdog
// ---------------------------------------------------------------------------

/**
 * The watchdog, run as `node -e`. Lines on stdin: `+<pgid>` registers a group,
 * `-<pgid>` drops it. At EOF (the parent ended it, or the parent died) every
 * registered group gets SIGTERM, then SIGKILL after the grace (taskkill /T /F on
 * Windows). Single quotes only: the source is one argv element on Windows too.
 */
export const WATCHDOG_SOURCE = [
  "const cp = require('node:child_process');",
  "const win = process.platform === 'win32';",
  'const kids = new Set();',
  "let buf = '';",
  'let reaping = false;',
  "const kill = (p, s) => { if (win) { cp.spawnSync('taskkill', ['/PID', String(p), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); return; } try { process.kill(-p, s); } catch {} };",
  `const reap = () => { if (reaping) return; reaping = true; if (kids.size === 0) process.exit(0); for (const p of kids) kill(p, 'SIGTERM'); setTimeout(() => { if (!win) for (const p of kids) kill(p, 'SIGKILL'); process.exit(0); }, ${KILL_GRACE_MS}); };`,
  "process.stdin.setEncoding('utf8');",
  "process.stdin.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); const n = Number(l.slice(1)); if (!Number.isInteger(n) || n <= 1) continue; if (l[0] === '+') kids.add(n); else if (l[0] === '-') kids.delete(n); } });",
  "process.stdin.on('end', reap); process.stdin.on('close', reap); process.stdin.on('error', reap);",
  "for (const s of ['SIGINT', 'SIGHUP', 'SIGTERM']) process.on(s, () => {});",
].join('\n');

/** The exit status a shell gives a process that died of `sig`. */
export function signalStatus(sig: NodeJS.Signals): number {
  return 128 + (osConstants.signals[sig] ?? 1);
}

/** Dies of `sig`. Windows cannot send SIGHUP or SIGBREAK to itself (ENOSYS), so there the process exits with signalStatus. */
function dieOf(sig: NodeJS.Signals, platform: NodeJS.Platform): void {
  if (platform === 'win32') {
    process.exit(signalStatus(sig));
    return;
  }
  try {
    process.kill(process.pid, sig);
  } catch {
    process.exit(signalStatus(sig));
  }
}

/** Dies of `sig` when the process ends, with its answer written, or ANSWER_GRACE_MS from here if that is sooner. */
export function dieOnceAnswered(sig: NodeJS.Signals, platform: NodeJS.Platform = process.platform): void {
  // Node ends by itself only when a pipe has taken all that was written to it.
  process.once('exit', () => dieOf(sig, platform));
  setTimeout(() => dieOf(sig, platform), ANSWER_GRACE_MS).unref();
}

// ---------------------------------------------------------------------------
// The session: every child of one command run
// ---------------------------------------------------------------------------

export class ExecTimeout extends Error {
  readonly label: string;
  constructor(label: string) {
    super(`${label} did not finish before the timeout`);
    this.name = 'ExecTimeout';
    this.label = label;
  }
}

export interface SpawnOptions {
  cwd: string;
  env: NodeJS.ProcessEnv;
  /** Called with each complete line of stdout (no line break). */
  onStdoutLine?: (line: string) => void;
  onStderrLine?: (line: string) => void;
}

export interface ExitInfo {
  code: number | null;
  signal: NodeJS.Signals | null;
  /** Set when the process could not be started (ENOENT, EACCES, ENOEXEC). */
  error?: NodeJS.ErrnoException;
}

export interface RunResult extends ExitInfo {
  stdout: string;
  stderr: string;
  ms: number;
}

export interface Spawned {
  pid: number;
  exited: Promise<ExitInfo>;
  /** How the process ended, as soon as it did (`exited` waits for its output too); null while it lives. */
  ended(): Pick<ExitInfo, 'code' | 'signal'> | null;
  stdout(): string;
  stderr(): string;
}

export interface SessionOptions {
  /** target/forma-cli/verify.pid of the app. */
  pidfile: string;
  /** Absolute time (ms) after which a run is a timeout. */
  deadline: number;
  platform?: NodeJS.Platform;
  /** Forward SIGINT, SIGTERM and SIGHUP (off in tests that run in-process). */
  forwardSignals?: boolean;
  /** The run writes an answer when a signal stops it: it dies of the signal once that is out (BB-122), not at once. */
  answers?: boolean;
  /** Start the stdin-EOF watchdog. */
  watchdog?: boolean;
  /** Reads a pid's identity (command and start time); tests inject a failing one. */
  identity?: IdentityReader;
  /** A second start lock, taken after the app's and held as long (BB-203): the one of the cargo target folder the run builds into. */
  targetLock?: string;
}

const FORWARDED: NodeJS.Signals[] = ['SIGINT', 'SIGTERM', 'SIGHUP'];

export class ProcessSession {
  readonly pidfile: string;
  readonly deadline: number;
  private readonly platform: NodeJS.Platform;
  private readonly useWatchdog: boolean;
  private readonly forwardSignals: boolean;
  private readonly answers: boolean;
  private readonly read: IdentityReader;
  private readonly live = new Map<number, PidRecord>();
  private watchdogProc: ChildProcess | null = null;
  private readonly handlers = new Map<NodeJS.Signals, () => void>();
  private closed = false;
  private closing: Promise<void> | null = null;
  /** Set once this session holds the start lock and the pidfile; only then does close() remove them. */
  private claimed = false;
  /** This run as the owner of the lock and the pidfile. */
  private me: Owner = { owner: process.pid, ownerCommand: process.execPath };
  private releaseLock: (() => void) | null = null;
  private targetLock: string | undefined;
  private aborted: NodeJS.Signals | null = null;
  /** When (ms) a run that a signal stopped is out of time for its answer. */
  private answerBy = Infinity;
  /** What the start-up reap found. */
  startReap: ReapResult = { reaped: [] };
  private previous: PidFile | null = null;

  constructor(opts: SessionOptions) {
    this.pidfile = opts.pidfile;
    this.deadline = opts.deadline;
    this.platform = opts.platform ?? process.platform;
    this.useWatchdog = opts.watchdog ?? true;
    this.forwardSignals = opts.forwardSignals ?? true;
    this.answers = opts.answers ?? false;
    const platform = this.platform;
    this.read = opts.identity ?? ((pid) => readIdentity(pid, platform));
    this.targetLock = opts.targetLock;
  }

  /**
   * Takes the start lock (held until close()), reaps what an earlier, dead run
   * left, claims the pidfile; then forwards signals. Throws SessionBusy,
   * touching nothing, when another run that is (or may be) alive holds the
   * lock or the pidfile.
   */
  async start(): Promise<ReapResult> {
    this.me = { owner: process.pid, ownerCommand: process.execPath, ...(startFields(this.read(process.pid), 'owner') as Partial<Owner>) };
    const { release, reap } = await claimSession(this.pidfile, this.me, this.platform, this.read, {}, this.targetLock);
    this.releaseLock = release;
    if (reap.previous) this.previous = reap.previous;
    this.startReap = { reaped: reap.reaped };
    this.claimed = true;
    if (this.forwardSignals) {
      const signals = this.platform === 'win32' ? [...FORWARDED, 'SIGBREAK' as NodeJS.Signals] : FORWARDED;
      for (const sig of signals) {
        const handler = () => void this.abort(sig);
        this.handlers.set(sig, handler);
        process.on(sig, handler);
      }
    }
    return this.startReap;
  }

  /** Add the shared output discovered by Cargo after the app session starts. */
  holdWorkspaceTarget(lock: string): void {
    const releaseApp = this.releaseLock;
    if (!releaseApp || this.closed || this.targetLock !== undefined) throw new Error('expected an active app-only session');
    const releaseTarget = targetLockOrNone(lock, this.me, this.platform, this.read, {});
    this.targetLock = lock;
    this.releaseLock = () => {
      releaseTarget();
      releaseApp();
    };
  }

  /**
   * Reaps again the groups a dead previous run recorded (cargo reported a lock
   * wait). Never while that run is alive, and never a reused pid.
   */
  async reapPrevious(): Promise<number> {
    const prev = this.previous;
    if (!prev || ownerAlive(prev, process.pid, this.platform, this.read)) return 0;
    let n = 0;
    for (const g of prev.groups) {
      if (this.live.has(g.pgid) || !groupAlive(g.pgid, this.platform)) continue;
      if (!sameIdentity(g, this.read(g.pgid), this.platform)) continue;
      await stopTree(g.pgid, this.platform);
      n++;
    }
    return n;
  }

  /** The signal that stopped this session, or null. */
  get abortedBy(): NodeJS.Signals | null {
    return this.aborted;
  }

  remainingMs(): number {
    return Math.max(0, this.deadline - Date.now());
  }

  private ensureWatchdog(): void {
    if (!this.useWatchdog || this.watchdogProc) return;
    const w = spawn(process.execPath, ['-e', WATCHDOG_SOURCE], {
      detached: true,
      stdio: ['pipe', 'ignore', 'ignore'],
      windowsHide: true,
    });
    w.on('error', () => {});
    w.stdin?.on('error', () => {});
    w.unref();
    (w.stdin as unknown as { unref?: () => void } | null)?.unref?.();
    this.watchdogProc = w;
  }

  private tellWatchdog(line: string): void {
    const stdin = this.watchdogProc?.stdin;
    if (stdin && !stdin.destroyed) stdin.write(`${line}\n`);
  }

  private pidData(): PidFile {
    return { schema: 'forma-cli-pids/1', ...this.me, groups: [...this.live.values()] };
  }

  /** The watchdog's pid (0 when none runs); tests wait for it to exit. */
  get watchdogPid(): number {
    return this.watchdogProc?.pid ?? 0;
  }

  /** Never throws: it runs in a child's close handler, where a throw would be uncaught. */
  private savePidfile(): void {
    if (this.closed || !this.claimed) return;
    try {
      writePidfile(this.pidfile, this.pidData());
    } catch {
      // The old file stays; the watchdog still knows every group.
    }
  }

  /**
   * Starts a child in its own group, registered with the pidfile and the
   * watchdog. One that cannot be started, or whose watchdog cannot, has pid 0
   * and the error in `exited`: Node reports some of these errors as an event
   * (ENOENT, EACCES) and throws the others (ENOEXEC, EPERM; BB-092).
   */
  spawn(command: string, args: string[], opts: SpawnOptions): Spawned {
    // Refused from the moment a signal arrives, not only once close() is done: a
    // spawn during close()'s stops would miss its snapshot of the live groups.
    if (this.aborted) throw new Error(`process session was stopped by ${this.aborted}`);
    if (this.closed) throw new Error('process session is closed');
    let child: ChildProcess;
    try {
      this.ensureWatchdog();
      child = spawn(command, args, {
        cwd: opts.cwd,
        env: opts.env,
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (err) {
      const error = err as NodeJS.ErrnoException;
      if (!error.syscall?.startsWith('spawn')) throw err;
      return { pid: 0, exited: Promise.resolve({ code: null, signal: null, error }), ended: () => null, stdout: () => '', stderr: () => '' };
    }
    let out = '';
    let err = '';
    const lines = (onLine: ((line: string) => void) | undefined) => {
      let pending = '';
      return (chunk: string) => {
        if (!onLine) return;
        pending += chunk;
        let i;
        while ((i = pending.indexOf('\n')) >= 0) {
          onLine(pending.slice(0, i).replace(/\r$/, ''));
          pending = pending.slice(i + 1);
        }
      };
    };
    const outLines = lines(opts.onStdoutLine);
    const errLines = lines(opts.onStderrLine);
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (d: string) => {
      if (out.length < OUTPUT_CAP) out += d;
      outLines(d);
    });
    child.stderr?.on('data', (d: string) => {
      if (err.length < OUTPUT_CAP) err += d;
      errLines(d);
    });
    const pid = child.pid ?? 0;
    if (pid > 0) {
      const id = this.read(pid);
      this.live.set(pid, { pgid: pid, command, started: id.started ?? Date.now(), ...startFields({ ...id, started: null }, '') });
      this.savePidfile();
      this.tellWatchdog(`+${pid}`);
    }
    const exited = new Promise<ExitInfo>((resolve) => {
      let settled = false;
      const done = (info: ExitInfo) => {
        if (settled) return;
        settled = true;
        if (pid > 0) {
          this.live.delete(pid);
          this.tellWatchdog(`-${pid}`);
          this.savePidfile();
        }
        resolve(info);
      };
      child.on('error', (e: NodeJS.ErrnoException) => done({ code: null, signal: null, error: e }));
      child.on('close', (code, signal) => done({ code, signal }));
    });
    const ended = () => (child.exitCode === null && child.signalCode === null ? null : { code: child.exitCode, signal: child.signalCode });
    return { pid, exited, ended, stdout: () => out, stderr: () => err };
  }

  /** Runs a child to its end within the session deadline; throws ExecTimeout past it. */
  async run(label: string, command: string, args: string[], opts: SpawnOptions): Promise<RunResult> {
    const t0 = Date.now();
    const s = this.spawn(command, args, opts);
    const info = await this.within(label, s.pid, s.exited);
    return { ...info, stdout: s.stdout(), stderr: s.stderr(), ms: Date.now() - t0 };
  }

  /** Waits for `p` until the deadline; at the deadline stops the group and throws ExecTimeout. */
  async within<T>(label: string, pgid: number, p: Promise<T>): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), this.remainingMs());
    });
    const r = await Promise.race([p, timeout]);
    clearTimeout(timer);
    if (r === 'timeout') {
      if (pgid > 0) await stopTree(pgid, this.platform);
      throw new ExecTimeout(label);
    }
    return r as T;
  }

  /** Stops one child's group and waits for it. */
  async stop(s: Spawned): Promise<void> {
    if (s.pid > 0) await stopTree(s.pid, this.platform);
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([s.exited, new Promise<void>((resolve) => (timer = setTimeout(resolve, KILL_GRACE_MS * 2)))]);
    // Left running, it would keep a run that has its answer out from ending.
    clearTimeout(timer);
  }

  /**
   * Stops every live group, ends the watchdog, unlinks the pidfile, then the
   * lock, and drops the signal handlers. Once: a run that closes while a signal
   * is stopping its children waits until they are gone too.
   */
  close(): Promise<void> {
    this.closing ??= this.closeNow();
    return this.closing;
  }

  private async closeNow(): Promise<void> {
    for (const pgid of [...this.live.keys()]) await stopTree(pgid, this.platform);
    this.closed = true;
    this.live.clear();
    if (this.claimed) {
      // Both are this run's: it holds the lock, so no other run wrote them.
      unlinkOwnPidfile(this.pidfile, this.me.owner);
      this.releaseLock?.();
      this.releaseLock = null;
    }
    const w = this.watchdogProc;
    this.watchdogProc = null;
    if (w?.stdin && !w.stdin.destroyed) w.stdin.end();
    for (const [sig, handler] of this.handlers) process.off(sig, handler);
    this.handlers.clear();
  }

  /**
   * A forwarded signal: stop everything (no later spawn runs), then die of the
   * same signal. A run that `answers` dies when it ends, with its answer
   * written, or ANSWER_GRACE_MS from here if that is sooner; the handlers are
   * gone by then, so a second signal ends it at once. `die: false` is for
   * tests that run in-process.
   */
  async abort(sig: NodeJS.Signals, die = true): Promise<void> {
    if (this.aborted) return;
    this.aborted = sig;
    await this.close();
    if (!die) return;
    if (!this.answers) return dieOf(sig, this.platform);
    this.answerBy = Date.now() + ANSWER_GRACE_MS;
    dieOnceAnswered(sig, this.platform);
  }

  /** For the answer's own work to call as it goes: no timer fires during it. Ends a stopped run that is out of time. */
  checkAnswerTime(): void {
    if (this.aborted && Date.now() >= this.answerBy) dieOf(this.aborted, this.platform);
  }
}

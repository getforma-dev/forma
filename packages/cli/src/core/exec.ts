// Process control for the commands that execute (plan §4 exec.ts, §10 A2 and
// "Processes"). Only `verify` uses it today; `check`, `info` and `explain` never
// reach this module (tests/exec-guard.test.ts).
//
// - Argv arrays only, never `shell: true` (CVE-2024-27980). npm runs as
//   `process.execPath <npm-cli.js>`, found through npm_execpath or beside node.
// - Every child gets its own process group (detached on POSIX, so the group id is
//   the child's pid); a tree is killed with `kill(-pgid)` on POSIX and
//   `taskkill /PID <pid> /T /F` on Windows.
// - A pidfile (target/forma-cli/verify.pid) names the live groups, so the next
//   run reaps groups an earlier run left behind (an orphan cargo holds the
//   target-dir lock: "Blocking waiting for file lock"). A group is killed only
//   when its leader still runs the recorded command and started at the recorded
//   time (a PID-reuse guard), and never while the run that recorded it is alive:
//   the pidfile is claimed with an exclusive create, so a second run in the
//   same app is refused (SessionBusy, CLI-013) and leaves the first one alone.
// - A process's identity is its command plus its start time. The owner of a
//   pidfile counts as dead only when its pid is not alive, or when its identity
//   was read and differs; a live pid whose identity cannot be read (ps or
//   PowerShell failed, no ps) counts as alive (fail closed). Linux reads
//   /proc, so it needs no ps.
// - Reap and claim run under a separate lock (verify.pid.lock, exclusive
//   create, judged stale by the same identity rule), so two runs starting
//   together never both claim; a file is deleted only when it still holds what
//   was read (renamed aside, compared, then removed).
// - A watchdog (a small node process holding a pipe from this one) kills every
//   registered group when that pipe reaches EOF, which happens even when this
//   process is killed with SIGKILL (spike 0.2: 0 survivors).
// - SIGINT, SIGTERM and SIGHUP are forwarded: children in their own group no
//   longer get the terminal's signals.
//
// The module uses only erasable TypeScript, so a test can run it under node's
// type stripping as a fake parent process.

import { spawn, spawnSync, type ChildProcess, type SpawnSyncReturns } from 'node:child_process';
import { linkSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { constants as osConstants } from 'node:os';
import path from 'node:path';

export const NO_EXEC_ENV = 'FORMA_CLI_NO_EXEC';
/** The default bound on one verify run (plan §5, CLI-006). */
export const DEFAULT_TIMEOUT_MS = 540_000;
/** Between SIGTERM and SIGKILL. */
export const KILL_GRACE_MS = 1_500;
/** cargo's line when another process holds the target directory. */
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
 * swapped for its npm-cli.js sibling), else the npm that ships beside node.
 * Null when neither exists.
 */
export function npmCliPath(
  env: NodeJS.ProcessEnv,
  execPath: string = process.execPath,
  platform: NodeJS.Platform = process.platform,
  exists: (p: string) => boolean = isFile,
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
  return exists(beside) ? beside : null;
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

/** Whether a live command line still belongs to the recorded command (PID-reuse guard). */
export function sameCommand(recorded: string, actual: string | null): boolean {
  if (!actual) return false;
  const base = recorded.split(/[\\/]/).pop()!.replace(/\.(exe|cmd)$/i, '').toLowerCase();
  return base.length > 0 && actual.toLowerCase().includes(base);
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

/** A process's identity: its command line and start time, each null when it could not be read. */
export interface Identity {
  command: string | null;
  started: number | null;
}

/** Reads a pid's identity; the session takes another in tests. */
export type IdentityReader = (pid: number) => Identity;

export function readIdentity(
  pid: number,
  platform: NodeJS.Platform = process.platform,
  runner: SyncRunner = defaultRunner,
  procRoot: string | null = runner === defaultRunner ? PROC_ROOT : null,
): Identity {
  return { command: processCommand(pid, platform, runner, procRoot), started: processStartTime(pid, platform, runner, procRoot) };
}

/** Whether a live start time is the recorded one. No record (an older pidfile) defers to the command. */
export function sameStart(recorded: number | undefined, actual: number | null): boolean {
  if (recorded === undefined || !Number.isFinite(recorded)) return true;
  return actual !== null && Math.abs(actual - recorded) <= START_TOLERANCE_MS;
}

/** Whether `pid` is still the process that was recorded: same command, same start time. */
export function sameProcess(
  pid: number,
  recorded: { command: string; started?: number },
  platform: NodeJS.Platform = process.platform,
  runner: SyncRunner = defaultRunner,
): boolean {
  return sameIdentity(recorded, readIdentity(pid, platform, runner));
}

/**
 * Whether a read identity is the recorded process. Used before a kill, so it
 * fails safe: an unreadable command or start time is never a match.
 */
export function sameIdentity(recorded: { command: string; started?: number }, actual: Identity): boolean {
  return sameCommand(recorded.command, actual.command) && sameStart(recorded.started, actual.started);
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
}

export interface PidFile {
  schema: 'forma-cli-pids/1';
  owner: number;
  ownerCommand: string;
  /** When the owning CLI process started; absent in an older pidfile. */
  ownerStarted?: number;
  groups: PidRecord[];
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
  const groups = d.groups.filter(
    (g): g is PidRecord =>
      g !== null && typeof g === 'object' && Number.isInteger((g as PidRecord).pgid) && typeof (g as PidRecord).command === 'string',
  );
  return {
    schema: 'forma-cli-pids/1',
    owner: Number.isInteger(d.owner) ? (d.owner as number) : 0,
    ownerCommand: typeof d.ownerCommand === 'string' ? d.ownerCommand : '',
    ...(typeof d.ownerStarted === 'number' && Number.isFinite(d.ownerStarted) ? { ownerStarted: d.ownerStarted } : {}),
    groups,
  };
}

/** Errors a rename on Windows gives while another process has the target open. */
const RENAME_BUSY = new Set(['EPERM', 'EACCES', 'EBUSY']);
const RENAME_RETRIES = 5;
const RENAME_RETRY_MS = 40;

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Replaces the pidfile through a temp file and a rename. On Windows the rename
 * fails (EPERM) while another process has the file open (a refused run reading
 * it): it is retried a few times over at most 200 ms, then the old file stays
 * and the call returns false. Other errors are thrown.
 */
export function writePidfile(file: string, data: PidFile, rename: (from: string, to: string) => void = renameSync): boolean {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(data)}\n`);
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
      sleepSync(RENAME_RETRY_MS);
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
  writeFileSync(tmp, text);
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

/** Creates the pidfile only when none exists. False when another run holds it. */
export function claimPidfile(file: string, data: PidFile): boolean {
  return createExclusive(file, `${JSON.stringify(data)}\n`);
}

/**
 * Deletes `file` only when it still holds `expected` (compare-and-delete): it
 * is renamed to a unique name, which no other process can then change, and
 * compared. When it differs (another run replaced it after it was read), it is
 * put back with an exclusive create. True when the file that was read is gone.
 */
export function removeIfSame(file: string, expected: string): boolean {
  const aside = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.del`;
  try {
    renameSync(file, aside);
  } catch {
    // Gone already (another reaper took it), or busy on Windows: not removed by this call.
    return false;
  }
  const got = readText(aside);
  if (got === expected) {
    rmSync(aside, { force: true });
    return true;
  }
  try {
    linkSync(aside, file);
  } catch {
    // A third run created the file meanwhile; theirs stays.
  }
  rmSync(aside, { force: true });
  return false;
}

/**
 * Whether the run that wrote a pidfile (or the lock) is still alive. It is dead
 * only when its pid is not alive, or when its identity (command, then start
 * time) was read and differs. A live pid whose identity cannot be read (ps or
 * PowerShell failed, no ps) counts as alive: never kill or replace a run that
 * might be live.
 */
export function ownerAlive(
  data: Pick<PidFile, 'owner' | 'ownerCommand' | 'ownerStarted'>,
  selfPid: number = process.pid,
  platform: NodeJS.Platform = process.platform,
  read: IdentityReader = (pid) => readIdentity(pid, platform),
): boolean {
  if (data.owner === selfPid || !pidAlive(data.owner)) return false;
  const id = read(data.owner);
  if (id.command === null) return pidAlive(data.owner);
  if (!sameCommand(data.ownerCommand || 'node', id.command)) return false;
  if (data.ownerStarted === undefined || !Number.isFinite(data.ownerStarted)) return true;
  if (id.started === null) return pidAlive(data.owner);
  return Math.abs(id.started - data.ownerStarted) <= START_TOLERANCE_MS;
}

/** Another verify holds the app's pidfile, or the start lock, and is alive (CLI-013). */
export class SessionBusy extends Error {
  readonly owner: number;
  /** The file that names the owner: the pidfile, or the start lock beside it. */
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
 * Stops the groups a previous run recorded and left alive, then removes its
 * pidfile (only the one that was read). When the run that wrote it is alive,
 * or might be, nothing is touched, and a group whose leader is no longer the
 * recorded process (another command or another start time: the pid was
 * reused), or cannot be read, is not touched either. The session calls this
 * under the start lock.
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
    // Unreadable (not ours to parse) or absent: nothing to reap; an unreadable file would block every claim.
    if (raw !== null) removeIfSame(file, raw);
    return result;
  }
  if (ownerAlive(data, selfPid, platform, read)) {
    result.busyOwner = data.owner;
    return result;
  }
  for (const g of data.groups) {
    if (!groupAlive(g.pgid, platform)) continue;
    if (!sameIdentity(g, read(g.pgid))) continue;
    await stopTree(g.pgid, platform);
    result.reaped.push(g);
  }
  removeIfSame(file, raw!);
  return result;
}

// ---------------------------------------------------------------------------
// The start lock: held across reap and claim
// ---------------------------------------------------------------------------

export interface LockFile {
  schema: 'forma-cli-lock/1';
  owner: number;
  ownerCommand: string;
  ownerStarted?: number;
}

/** The lock beside a pidfile. */
export function lockFor(pidfile: string): string {
  return `${pidfile}.lock`;
}

const LOCK_ATTEMPTS = 5;

/**
 * Takes the start lock with an exclusive create, and returns its release. A
 * lock whose owner is alive (by ownerAlive: fail closed) throws SessionBusy; a
 * stale one (the owner died during its start) is removed by compare-and-delete
 * and the create is tried again.
 */
export function acquireLock(lock: string, data: LockFile, platform: NodeJS.Platform, read: IdentityReader): () => void {
  const text = `${JSON.stringify(data)}\n`;
  let holder = 0;
  for (let attempt = 0; attempt < LOCK_ATTEMPTS; attempt++) {
    if (createExclusive(lock, text)) return () => void removeIfSame(lock, text);
    const raw = readText(lock);
    if (raw === null) continue; // released meanwhile
    let held: Partial<LockFile> | null = null;
    try {
      held = JSON.parse(raw) as Partial<LockFile>;
    } catch {
      // Not a lock this CLI wrote completely: stale.
    }
    const owner = held && Number.isInteger(held.owner) ? (held.owner as number) : 0;
    holder = owner;
    const record = {
      owner,
      ownerCommand: typeof held?.ownerCommand === 'string' ? held.ownerCommand : '',
      ...(typeof held?.ownerStarted === 'number' ? { ownerStarted: held.ownerStarted } : {}),
    };
    if (owner > 0 && ownerAlive(record, process.pid, platform, read)) throw new SessionBusy(owner, lock);
    removeIfSame(lock, raw);
  }
  throw new SessionBusy(holder, lock);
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
  /** Set when the process could not be started (ENOENT, EACCES). */
  error?: NodeJS.ErrnoException;
}

export interface RunResult extends ExitInfo {
  stdout: string;
  stderr: string;
  ms: number;
}

export interface Spawned {
  pid: number;
  child: ChildProcess;
  exited: Promise<ExitInfo>;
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
  /** Start the stdin-EOF watchdog. */
  watchdog?: boolean;
  /** Reads a pid's identity (command and start time); tests inject a failing one. */
  identity?: IdentityReader;
}

const FORWARDED: NodeJS.Signals[] = ['SIGINT', 'SIGTERM', 'SIGHUP'];

export class ProcessSession {
  readonly pidfile: string;
  readonly deadline: number;
  private readonly platform: NodeJS.Platform;
  private readonly useWatchdog: boolean;
  private readonly forwardSignals: boolean;
  private readonly read: IdentityReader;
  private readonly live = new Map<number, PidRecord>();
  private watchdogProc: ChildProcess | null = null;
  private readonly handlers = new Map<NodeJS.Signals, () => void>();
  private closed = false;
  /** Set once this session holds the app's pidfile; only then does close() remove it. */
  private claimed = false;
  private ownerStarted: number | undefined;
  private aborted: NodeJS.Signals | null = null;
  /** What the start-up reap found. */
  startReap: ReapResult = { reaped: [] };
  private previous: PidFile | null = null;

  constructor(opts: SessionOptions) {
    this.pidfile = opts.pidfile;
    this.deadline = opts.deadline;
    this.platform = opts.platform ?? process.platform;
    this.useWatchdog = opts.watchdog ?? true;
    this.forwardSignals = opts.forwardSignals ?? true;
    const platform = this.platform;
    this.read = opts.identity ?? ((pid) => readIdentity(pid, platform));
  }

  /**
   * Under the start lock: reaps what an earlier, dead run left, claims the
   * pidfile, releases the lock; then forwards signals. Throws SessionBusy,
   * touching nothing, when another run that is (or may be) alive holds the
   * pidfile or the lock.
   */
  async start(): Promise<ReapResult> {
    this.ownerStarted = this.read(process.pid).started ?? undefined;
    const release = acquireLock(
      lockFor(this.pidfile),
      {
        schema: 'forma-cli-lock/1',
        owner: process.pid,
        ownerCommand: process.execPath,
        ...(this.ownerStarted !== undefined ? { ownerStarted: this.ownerStarted } : {}),
      },
      this.platform,
      this.read,
    );
    try {
      const reap = await reapStale(this.pidfile, process.pid, this.platform, this.read);
      if (reap.busyOwner) throw new SessionBusy(reap.busyOwner, this.pidfile);
      if (reap.previous) this.previous = reap.previous;
      this.startReap = { reaped: reap.reaped };
      // Under the lock no run of this CLI claims meanwhile; a file here now is another tool's.
      if (!claimPidfile(this.pidfile, this.pidData())) throw new SessionBusy(readPidfile(this.pidfile)?.owner ?? 0, this.pidfile);
    } finally {
      release();
    }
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
      if (!sameIdentity(g, this.read(g.pgid))) continue;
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
    return {
      schema: 'forma-cli-pids/1',
      owner: process.pid,
      ownerCommand: process.execPath,
      ...(this.ownerStarted !== undefined ? { ownerStarted: this.ownerStarted } : {}),
      groups: [...this.live.values()],
    };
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

  /** Starts a child in its own group, registered with the pidfile and the watchdog. */
  spawn(command: string, args: string[], opts: SpawnOptions): Spawned {
    // Refused from the moment a signal arrives, not only once close() is done: a
    // spawn during close()'s stops would miss its snapshot of the live groups.
    if (this.aborted) throw new Error(`process session was stopped by ${this.aborted}`);
    if (this.closed) throw new Error('process session is closed');
    this.ensureWatchdog();
    const child = spawn(command, args, {
      cwd: opts.cwd,
      env: opts.env,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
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
      this.live.set(pid, { pgid: pid, command, started: this.read(pid).started ?? Date.now() });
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
    return { pid, child, exited, stdout: () => out, stderr: () => err };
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
    await Promise.race([s.exited, sleep(KILL_GRACE_MS * 2)]);
  }

  /** Stops every live group, ends the watchdog, removes the pidfile and the signal handlers. */
  async close(): Promise<void> {
    if (this.closed) return;
    for (const pgid of [...this.live.keys()]) await stopTree(pgid, this.platform);
    this.closed = true;
    this.live.clear();
    if (this.claimed) {
      // Only the file this run wrote: never another run's.
      const raw = readText(this.pidfile);
      if (raw !== null && readPidfile(this.pidfile, raw)?.owner === process.pid) removeIfSame(this.pidfile, raw);
    }
    const w = this.watchdogProc;
    this.watchdogProc = null;
    if (w?.stdin && !w.stdin.destroyed) w.stdin.end();
    for (const [sig, handler] of this.handlers) process.off(sig, handler);
    this.handlers.clear();
  }

  /**
   * A forwarded signal: stop everything (no later spawn runs), then die of the
   * same signal. Windows cannot send SIGHUP or SIGBREAK to itself (ENOSYS), so
   * there the process exits with 128 + the signal number. `die: false` is for
   * tests that run in-process.
   */
  async abort(sig: NodeJS.Signals, die = true): Promise<void> {
    if (this.aborted) return;
    this.aborted = sig;
    await this.close();
    if (!die) return;
    if (this.platform === 'win32') {
      process.exit(128 + (osConstants.signals[sig] ?? 1));
      return;
    }
    try {
      process.kill(process.pid, sig);
    } catch {
      process.exit(128 + (osConstants.signals[sig] ?? 1));
    }
  }
}

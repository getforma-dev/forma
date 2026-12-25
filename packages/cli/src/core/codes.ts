// The CLI's own refusal codes (plan §5, "Codes"). Each has one meaning, one exit
// status and, where one exists, the default next line. Exit 3 means the
// environment is wrong (versions, install, timeouts, network, stale lock); exit 2
// means the request was refused or diagnostics were found.

import { installRecovery } from './install-recovery.js';

export const EXIT = { ok: 0, failure: 1, refused: 2, environment: 3 } as const;
export type ExitCode = (typeof EXIT)[keyof typeof EXIT];

export type CliCode =
  | 'CLI-001'
  | 'CLI-002'
  | 'CLI-003'
  | 'CLI-004'
  | 'CLI-005'
  | 'CLI-006'
  | 'CLI-007'
  | 'CLI-008'
  | 'CLI-009'
  | 'CLI-010'
  | 'CLI-011'
  | 'CLI-012'
  | 'CLI-013'
  | 'CLI-014'
  | 'CLI-015'
  | 'CLI-016'
  | 'CLI-017'
  | 'CLI-018'
  | 'CLI-019'
  // CLI-020 is unassigned: a test on main uses it as a code nobody defines
  // (tests/explain-own.test.ts). D65(b)'s code is CLI-021.
  | 'CLI-021';

export interface CodeInfo {
  meaning: string;
  exit: 2 | 3;
  /** The default next line; null where the code has none. */
  next: string | null;
}

export const CODES: Readonly<Record<CliCode, CodeInfo>> = Object.freeze({
  'CLI-001': { meaning: 'Version mismatch', exit: 3, next: 'npm i -D -E @getforma/cli@<version> --include=dev' },
  'CLI-002': { meaning: 'Path outside the root or not resolvable', exit: 2, next: null },
  'CLI-003': { meaning: 'No app, or no install', exit: 3, next: 'npm ci --include=dev' },
  'CLI-004': { meaning: 'Cannot place the edit for certain', exit: 2, next: 'Place the printed snippet by hand' },
  'CLI-005': { meaning: 'Execution disabled (FORMA_CLI_NO_EXEC=1, --docs-only)', exit: 2, next: null },
  'CLI-006': { meaning: 'Timeout (default 540 s)', exit: 3, next: 'Re-run the command in the background' },
  'CLI-007': { meaning: 'Stale or browser-mode dist for an SSR page', exit: 2, next: 'Run the SSR build' },
  'CLI-008': { meaning: 'Server listened off loopback', exit: 2, next: 'Fix the bind in src/main.rs' },
  'CLI-009': { meaning: 'Differing forma-stack entry in a client config, or a differing skill copy', exit: 2, next: 'Merge the forma-stack entry by hand' },
  'CLI-010': { meaning: 'The network, a permission or a full disk stopped cargo or npm', exit: 3, next: 'cargo fetch --locked (with network approval)' },
  'CLI-011': { meaning: 'Cargo.lock out of date', exit: 3, next: 'cargo build once, then re-run' },
  // Its refusals print one of two next lines, so it has no default (BB-275): commands/explain.ts names both.
  'CLI-012': { meaning: 'Shape the generator does not cover (a browser page or a router layout)', exit: 2, next: null },
  'CLI-013': {
    meaning: 'Another forma verify is using this app or its Cargo target directory',
    exit: 3,
    next: 'Wait for its pid; if none runs, delete target/forma-cli/verify.pid (or .lock)',
  },
  'CLI-014': {
    meaning: 'A build step was stopped by a signal verify did not send (out of memory or killed)',
    exit: 3,
    next: 'Free memory or stop other builds, then run forma verify full again',
  },
  'CLI-015': {
    meaning: 'forma mcp started outside <root>/admin/node_modules',
    exit: 3,
    next: 'node admin/node_modules/@getforma/cli/bin/forma.js mcp',
  },
  'CLI-016': { meaning: 'Unknown docs slug or anchor', exit: 2, next: 'forma docs' },
  // CLI-017 and CLI-018 belong to forma agents and forma new (FORMA-376).
  'CLI-017': { meaning: 'Unsafe write target (symlink or hard link)', exit: 2, next: 'Check the named file: replace the link with a plain file, then re-run' },
  'CLI-018': { meaning: 'Target directory already exists', exit: 2, next: 'Pick another name' },
  // D61, widened by D62(c) (bug bash BB-005, BB-006, BB-023, BB-024): EACCES,
  // EPERM or EROFS where forma reads or writes a file of its own.
  'CLI-019': {
    meaning: 'Permission denied (cannot read or write here)',
    exit: 3,
    next: "Fix the permissions on that path, or pick another path",
  },
  // D65(b) (bug bash BB-032, BB-050): a file forma agents or forma add would
  // have to edit that it cannot edit byte for byte.
  // Three callers: forma add's readSource (gen/source.ts), and two in
  // agents.ts: 'not UTF-8 text' is refuseUnplaceable
  // (BB-050), and 'larger than forma reads' is the write door's refusal of a
  // file over the read cap (BB-032: it is refused, not read whole and
  // appended to).
  'CLI-021': {
    meaning: 'Cannot edit this file safely (not UTF-8 text, or larger than forma reads)',
    exit: 2,
    next: 'Save <file> as UTF-8 text under 4 MiB, then re-run',
  },
});

/** The errno codes that mean the folder or file cannot be read or written (D61, D62c, CLI-019). */
export const PERMISSION_ERRNOS: ReadonlySet<string> = new Set(['EACCES', 'EPERM', 'EROFS']);

/** True when `err` is a read or write failure CLI-019 covers. */
export function isPermissionError(err: unknown): boolean {
  return err instanceof Error && PERMISSION_ERRNOS.has((err as NodeJS.ErrnoException).code ?? '');
}

/**
 * A refusal: a known code, a one-line message, and the next lines to run. The
 * doors print it; the exit status comes from the code's table row.
 */
export class CliRefusal extends Error {
  readonly code: CliCode;
  readonly exit: 2 | 3;
  readonly next: string[];
  readonly detail: Record<string, unknown> | undefined;
  /** The next line in place of `next` where an answer cuts the refusal's snippet. */
  cutNext: string[] | undefined;

  constructor(code: CliCode, message: string, next?: string[], detail?: Record<string, unknown>) {
    super(message);
    this.name = 'CliRefusal';
    this.code = code;
    this.exit = CODES[code].exit;
    const fallback = CODES[code].next;
    this.next = next ?? (fallback === null ? [] : [fallback]);
    this.detail = detail;
  }
}

/** A part of the CLI's own install that cannot be loaded (BB-158): what bin/forma.js says of one that it loads itself. */
export function brokenInstall(): CliRefusal {
  const { message, next } = installRecovery(import.meta.url);
  return new CliRefusal('CLI-003', message, next);
}

/** A command that a signal stopped (BB-151): the door prints it as a refusal, and the process dies of the signal. */
export class StoppedError extends Error {
  readonly exit: number;
  readonly next: string[];

  constructor(message: string, exit: number, next: string[]) {
    super(message);
    this.name = 'StoppedError';
    this.exit = exit;
    this.next = next;
  }
}

/** A malformed command line: unknown command or flag, bad value. Exit 2. */
export class UsageError extends Error {
  readonly exit = EXIT.refused;
  readonly next: string[];

  constructor(message: string, next: string[] = []) {
    super(message);
    this.name = 'UsageError';
    this.next = next;
  }
}

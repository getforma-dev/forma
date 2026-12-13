// The cargo level of `forma verify full` (plan §5 step 3, step 2.2):
// `cargo build --locked --message-format=json`, always (spike 0.2: a no-op
// build takes 70-100 ms, so there is no mtime skip rule).
//
// - rustc errors (`compiler-message`, level error) become layer "rust" findings,
//   coded VERIFY-002 with rustc's own code (E0308) at the start of the message;
// - an out-of-date Cargo.lock is CLI-011; an error of the machine's (the
//   network, a permission, a full disk: MACHINE_ERRORS) is CLI-010, in cargo's
//   own lines or in a rustc error with no code and no place, and never in what
//   a build script printed or in a source rustc names (BB-146);
// - a Rust target, a linker or a program that is not on this machine is
//   CLI-003 (BB-186, BB-188), from the same lines and the notes under an error;
// - cargo ended by a signal (another process stopped it) is reported as that,
//   never as success and never as its last stderr line;
// - the signal, the lock and the environment words are read from cargo's and
//   rustc's own lines only, never from a source line rustc quotes or from what
//   a build script printed (BB-062);
// - a process cargo ran (rustc, the linker) ended by a signal is CLI-014 (D51):
//   the out-of-memory killer usually kills rustc or the linker, not cargo, and
//   cargo then exits 101 with "(signal: 9, SIGKILL: kill)"; the caller drops
//   it when verify itself sent the signal;
// - the app binary is the `executable` of the bin artifact cargo's metadata
//   names (default-run, else the only bin, else the bin named after the
//   package; BB-061), so a custom target dir and Windows' `.exe` need no
//   guessing, and a tool in src/bin is never run for the server.

import { existsSync, readdirSync, realpathSync, statSync, type Dirent } from 'node:fs';
import { homedir, constants as osConstants } from 'node:os';
import path from 'node:path';
import { fileInside, readContained, readRegular, rustFile } from './project.js';
import type { RawVerifyDiagnostic } from './render.js';
import { isInsideRel, MESSAGE_CAP, projectText, quoteArg, stripUnsafe } from './render.js';
import { parseJson } from './json.js';
import { embedFoldersIn, RUST_FILE_CAP, RUST_FILES_CAP } from './rust-scan.js';
import { chooseBin, type CargoMeta } from './cargo-binary.js';

export const VERIFY_CARGO_FAILED = 'VERIFY-002';

export const CARGO_ARGS: readonly string[] = Object.freeze(['build', '--locked', '--message-format=json']);

/** The most packages of one build kept as its crates (a large workspace builds some hundreds). */
const BUILT_MANIFESTS = 8192;

export interface CargoOutcome {
  /** The executable of the root package's bin target, when cargo built one. */
  executable: string | null;
  findings: RawVerifyDiagnostic[];
  /**
   * CLI-003, CLI-010, CLI-011 or CLI-014 when the failure is the environment's, not the code's; `next` where the code's own next line is not the one;
   * `withoutRustup` in place of a `next` that only rustup can follow, where rustup is not on the PATH cargo runs with (BB-187, rustupOnPath);
   * `offline` where cargo said it is in offline mode (BB-206, cargoOfflineBy).
   */
  environment: { code: 'CLI-003' | 'CLI-010' | 'CLI-011' | 'CLI-014'; message: string; next?: string; withoutRustup?: string; offline?: true } | null;
  /** Units cargo compiled (not fresh). */
  rebuilt: number;
  /** Whether cargo reused the executable as it was (its artifact was fresh) and compiled nothing of it in this run (BB-060). */
  reused?: boolean;
  /** The Cargo.toml of each package with a unit cargo reused. */
  reusedManifests?: string[];
  /**
   * The Cargo.toml of each package cargo built a unit of in this run, reused
   * or compiled, in cargo's order: the crates of this build (BB-060). A path
   * dependency outside the app root is among them, and another checkout of a
   * crate never is: cargo names the Cargo.toml it resolved for this build,
   * also when the target directory was filled by another folder's build.
   */
  builtManifests?: string[];
  /**
   * Those of `builtManifests` whose package cargo took from a path (its
   * package id is `path+file:`), never from a registry or git: a crate that
   * `cargo vendor` copied into the checkout keeps its registry id (BB-193).
   */
  pathManifests?: string[];
  /** The bins of a build that names no default among several (BB-061): verify runs none, and `findings` says so. */
  undecided?: string[];
  /** What rustc printed of each error that points at no source (a link that failed): cargo gives it in its JSON only. */
  printed?: string[];
}

interface Span {
  file_name?: string;
  line_start?: number;
  column_start?: number;
  text?: Array<{ text?: string }>;
  is_primary?: boolean;
}

/** rustc counts Unicode scalars from one. Editor columns count UTF-16
 * units. Use the first line of the selected span as compiled (BB-230). */
function rustColumn(span: Span | undefined): number {
  const column = span?.column_start ?? 0;
  const line = span?.text?.[0]?.text;
  if (column <= 1 || typeof line !== 'string') return column;
  let position = 1;
  let units = 1;
  for (const character of line) {
    if (position === column) break;
    units += character.length;
    position++;
  }
  return position === column ? units : column;
}

interface CargoMessage {
  reason?: string;
  manifest_path?: string;
  package_id?: string;
  executable?: string | null;
  fresh?: boolean;
  target?: { name?: string; kind?: string[] };
  message?: { level?: string; message?: string; code?: { code?: string } | null; spans?: Span[]; rendered?: string; children?: Array<{ message?: string }> };
}

/** cargo's words when there is no Cargo.lock at all (BB-019): CLI-011, said plainly. */
const LOCK_MISSING = /cannot create the lock file .* because --locked was passed/i;
/** Cargo.lock exists but does not record what Cargo.toml asks for. */
const LOCK_STALE = /lock file .* needs to be updated but --locked was passed|cannot update the lock file .* because --locked was passed/i;
/** cargo's own words for its offline mode: the resolver's reminder, a git source's, and a download's. */
const OFFLINE = /you're using offline mode \(--offline\)|you are in the offline mode|--offline was (?:passed|specified)/i;
/** The package an error of offline cargo names: the resolver's words, a git source's and a download's. */
const OFFLINE_NAMED = /no matching package named `([^`\s]+)`|failed to select a version for (?:the requirement )?`([^`\s=]+)|failed to get `([^`\s]+)` as a dependency|failed to download `([^`\s]+)/;

/** The most of Cargo.lock the CLI reads (BB-002); a large app's is a few hundred KB. */
export const CARGO_LOCK_CAP = 16 * 1024 * 1024;

/**
 * Whether offline cargo failed on a package that Cargo.lock records (BB-206):
 * every name its lines give is one the app's Cargo.lock lists. A name it does
 * not list (a typo, a dependency not yet locked) is the code's, offline or not,
 * and so is an error that names none. A Cargo.lock that is not there or not
 * read (a workspace's, above the app root) says nothing against it.
 */
function offlineLocked(lines: readonly string[], root: string): boolean {
  const names = lines.flatMap((l) => {
    const m = OFFLINE_NAMED.exec(l);
    return m ? [m.slice(1).find((n) => n !== undefined)!] : [];
  });
  if (names.length === 0) return false;
  let read: ReturnType<typeof readContained>;
  try {
    read = readContained(root, path.join(root, 'Cargo.lock'), CARGO_LOCK_CAP);
  } catch {
    return true;
  }
  if (!read.ok) return true;
  const recorded = new Set(read.text.split(/\r?\n/).flatMap((l) => /^name = "([^"]+)"$/.exec(l.trim())?.slice(1) ?? []));
  return names.every((n) => recorded.has(n));
}

/**
 * The errors of the machine and not of the code (BB-146), in cargo's, rustc's
 * and rustup's words: CLI-010, each kind with the next line that fits it
 * (null: CLI-010's own, for the network).
 */
const MACHINE_ERRORS: ReadonlyArray<{ says: RegExp; next: string | null }> = [
  { says: /No space left on device|not enough space on the disk|quota exceeded|\b(?:ENOSPC|EDQUOT)\b/i, next: 'Free disk space, then run forma verify full again' },
  {
    says: /Permission denied|os error 13\b|Operation not permitted|Access is denied|Read-only file system|\b(?:EACCES|EPERM|EROFS)\b/i,
    next: 'Let cargo write what the message names (its permissions, or approval outside the sandbox), then run forma verify full again',
  },
  {
    says: /failed to (?:download|fetch|query replaced source|update registry|get successful HTTP response|lookup address information)|could not download|error sending request|dns error|Couldn't resolve host|Could not resolve host|spurious network error|network failure|got 40[13]\b|\bE40[13]\b|SSL (?:connect )?error|Connection (?:refused|reset|timed out)|unable to get packages from source/i,
    next: null,
  },
  // cargo in offline mode, which cannot get what Cargo.lock records (BB-206).
  { says: OFFLINE, next: null },
];

/** The last of these lines that says the machine failed, and the next line for it; null when none does. Offline words count only of a locked package (offlineLocked). */
function machineError(lines: readonly string[], root: string): { line: string; next: string | null } | null {
  let offline: boolean | undefined;
  for (const line of [...lines].reverse()) {
    const error = MACHINE_ERRORS.find((e) => e.says.test(line) && (e.says !== OFFLINE || (offline ??= offlineLocked(lines, root))));
    if (error) return { line, next: error.next };
  }
  return null;
}

/**
 * What cargo and rustc say is missing from this machine (BB-186, BB-188): a
 * Rust target in a note under rustc's error (never E0463 alone, which a
 * missing crate also gives), a linker rustc could not find or a C toolchain
 * the linker could not run, and a program cargo could not execute because no
 * such file is there. CLI-003, read from cargo's own lines, rustc's errors
 * with no code and no place, and the notes under an error only.
 */
const NO_TARGET = /\bthe `([^`]+)` target may not be installed\b/;
const NO_LINKER = /\blinker `([^`]+)` not found\b|`(link\.exe)` was not found\b/;
const NO_XCODE = /\bxcrun: error: invalid active developer path\b/;
/** cargo's own error at the margin, for a program it runs itself (rustc, the wrapper): a build script's is under another error. */
const NEVER_EXECUTED = /^error: could not execute process `([^`\s]+)[^`]*` \(never executed\)/;
/** A linker of a C toolchain: cc, gcc, clang, link.exe, and their cross-compiling names (x86_64-linux-gnu-gcc). */
const C_LINKER = /^(?:.*-)?(?:cc|gcc|clang|c\+\+|g\+\+|clang\+\+|link\.exe)$/i;
const C_TOOLCHAIN =
  'Install a C toolchain (macOS: xcode-select --install; Debian and Ubuntu: the package build-essential; Windows: the Visual C++ build tools), then run forma verify full again';

/** The CLI-003 of a tool `program` names that is not there: a C toolchain for a C linker, else the program itself. */
function toolMissing(message: string, program: string | null): NonNullable<CargoOutcome['environment']> {
  const c = program === null || C_LINKER.test(program.split(/[\\/]/).pop() ?? '');
  const next = c ? C_TOOLCHAIN : `Install ${projectText(program, 80)}, or correct the setting that names it (.cargo/config.toml, RUSTC_WRAPPER), then run forma verify full again`;
  return { code: 'CLI-003', message, next };
}

/** The next line of a missing cargo, and of a rustup line where there is no rustup (BB-187). */
export const INSTALL_RUST = 'Install Rust with rustup, then run forma verify full again';

/**
 * Whether a rustup is in a folder of the PATH `env` gives: the PATH cargo runs
 * with, where a next line of rustup's can be run (BB-187).
 */
export function rustupOnPath(env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): boolean {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const onPath = Object.entries(env).find(([name]) => (platform === 'win32' ? name.toUpperCase() : name) === 'PATH')?.[1] ?? '';
  return onPath.split(p.delimiter).some((folder) => p.isAbsolute(folder) && isFile(p.join(folder, platform === 'win32' ? 'rustup.exe' : 'rustup')));
}

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/** The CLI-003 of a rustc error that says what this machine is missing (`own`: it has no code and no place); else null. */
function missingFromMachine(text: string, notes: readonly string[], own: boolean): CargoOutcome['environment'] {
  for (const note of notes) {
    const target = NO_TARGET.exec(note);
    if (target) {
      const plain = /^[A-Za-z0-9._-]+$/.test(target[1]);
      const named = plain ? `the target ${target[1]}` : 'the target the message names';
      return {
        code: 'CLI-003',
        message: `${text} (${note})`,
        next: plain ? `rustup target add ${target[1]}` : 'Install the Rust target the message names with rustup, then run forma verify full again',
        withoutRustup: `Install Rust with rustup and ${named}, then run forma verify full again`,
      };
    }
    if (NO_XCODE.test(note)) return toolMissing(`${text} (${note})`, null);
  }
  for (const said of own ? [text, ...notes] : notes) {
    const linker = NO_LINKER.exec(said);
    if (linker) return toolMissing(said === text ? text : `${text} (${said})`, linker[1] ?? linker[2]);
  }
  return null;
}

/** rustup's own error when there is no toolchain to run cargo with (BB-095); whether it is a custom one, and its name, when it names one. */
const NO_TOOLCHAIN = /^error: (?:(custom )?(?:override )?toolchain '([^']*)'(?: specified in override file '.*')? is not installed|rustup could not choose a version of cargo to run)/;

/**
 * cargo's words when it stops before it compiles because this Rust is too old
 * for the app or a crate of it (BB-173). Of the `resolver` settings only 3,
 * which cargo 1.84 brought, and of the editions only 2024: any other that is
 * not valid is a slip in Cargo.toml.
 */
const RUST_TOO_OLD =
  /^(?:error: )?(?:rustc .+ is not supported by the following packages?:|package `[^`]+` cannot be built because it requires rustc |`?resolver`? setting `?3`? is not valid|lock file version `?\d+`? (?:was found, but this version of Cargo does not understand this lock file|requires `-Znext-lockfile-bump`)|this version of Cargo is older than the `2024` edition|feature `?edition2024`? is required)/;

/** cargo's line for a child it ran that a signal ended: "(signal: 9, SIGKILL: kill)". */
const CARGO_CHILD_SIGNAL = /\(signal: (\d+)(?:, (SIG[A-Z0-9]+))?/;
/** rustc's line for a linker a signal ended (std's ExitStatus): "signal: 9 (SIGKILL)". */
const RUSTC_CHILD_SIGNAL = /\bsignal: (\d+) \((SIG[A-Z0-9]+)\)/;

/**
 * The signal that ended a process cargo ran (rustc or the linker), read from
 * cargo's output, or null. Named (SIGKILL) when the line or this platform
 * names it, else "signal N".
 */
export function childSignal(output: string): string | null {
  const m = CARGO_CHILD_SIGNAL.exec(output) ?? RUSTC_CHILD_SIGNAL.exec(output);
  if (!m) return null;
  if (m[2]) return m[2];
  const n = Number(m[1]);
  const name = Object.entries(osConstants.signals).find(([, v]) => v === n)?.[0];
  return name ?? `signal ${n}`;
}

/** A section of cargo's stderr that holds what a build script printed. */
const SCRIPT_SECTION = /^\s*--- (?:stdout|stderr)\s*$/;
/** A build script's `cargo::warning=` or `cargo::error=`, as cargo shows it: "warning: app@0.1.0: ...". */
const SCRIPT_LINE = /^(?:warning|error): [^\s@]+@\S+: /;
/** A line of a quoted file (a Cargo.toml cargo refuses): the gutter of a snippet, "5 | ...". */
const SNIPPET_LINE = /^\s*\d*\s*\|/;
/** cargo's line for a process it ran that did not end well; the status is at its end. */
const CARGO_PROCESS_LINE = /process didn't exit successfully: .*(\(signal: \d+[^()]*\))\s*$/;

/**
 * cargo's own lines of its stderr (BB-062): what a failed build script
 * printed (the `--- stdout` and `--- stderr` sections, which cargo indents
 * and which end at its next line at the margin), a build script's
 * `warning: pkg@version:` line and a quoted line of a file are left out.
 * Those are the project's text, and the words in them say nothing about
 * cargo's lock file, the network or a signal.
 */
export function cargoOwnLines(stderr: string): string[] {
  const out: string[] = [];
  let section = false;
  for (const line of stderr.split(/\r?\n/)) {
    if (SCRIPT_SECTION.test(line)) {
      section = true;
      continue;
    }
    if (section) {
      if (line === '' || /^\s/.test(line)) continue;
      section = false;
    }
    if (SCRIPT_LINE.test(line) || SNIPPET_LINE.test(line)) continue;
    out.push(line);
  }
  return out;
}

/**
 * The signal that ended a process cargo ran, where cargo or rustc states it
 * (BB-062): the status at the end of cargo's own "process didn't exit
 * successfully" line, or the text of a compiler error that points at no
 * source (rustc's "linking with `cc` failed: signal: 9 (SIGKILL)").
 * Never a source line rustc quotes, and never a build script's output.
 */
function statedSignal(stderr: string, rustcOwn: readonly string[]): string | null {
  for (const line of cargoOwnLines(stderr)) {
    const m = CARGO_PROCESS_LINE.exec(line);
    const sig = m ? childSignal(m[1]) : null;
    if (sig) return sig;
  }
  for (const text of rustcOwn) {
    const sig = childSignal(text);
    if (sig) return sig;
  }
  return null;
}

function sameFile(a: string | undefined, b: string): boolean {
  if (!a) return false;
  const norm = (p: string) => path.resolve(p).replace(/\\/g, '/').replace(/^\/private(?=\/)/, '');
  return process.platform === 'win32' ? norm(a).toLowerCase() === norm(b).toLowerCase() : norm(a) === norm(b);
}

/** The most of one dep-info file read. */
const DEP_INFO_CAP = 16 * 1024 * 1024;
/** The most of one Cargo.toml read, of the crate folders looked at, and of the folders walked under one crate's src/. */
export const CARGO_TOML_CAP = 1_048_576;
export const PATH_CRATES = 64;
const SRC_DIRS = 256;

/**
 * The artifact a cargo dep-info file (target/debug/<name>.d) is for: the path
 * before the first ": " of its first line, a space in it written "\ ". Null
 * when the text is not of that form.
 */
export function depInfoTarget(text: string): string | null {
  const line = text.split(/\r?\n/, 1)[0];
  const end = /:(?: |$)/.exec(line);
  if (!end || end.index === 0) return null;
  return line.slice(0, end.index).replace(/\\ /g, ' ');
}

/**
 * The folder the named artifacts in `debugDir` (a target/debug) were built
 * in, when that is another folder than `debugDir` itself; else null (BB-034).
 * cargo writes each artifact's absolute path into its dep-info file when it
 * builds it, and a target/ that was copied or moved with its app still names
 * the folder it came from: cargo calls such a binary fresh, and a debug build
 * of rust-embed reads the dist of the folder compiled into it. Read BEFORE
 * cargo runs: a build rewrites the dep-info of a binary it left alone.
 *
 * Only `<name>.d` of `artifacts` is read (crateArtifacts: the targets of the
 * crates verify would clean, D65a). Any other dep-info in the folder may be
 * one cargo no longer rewrites (a bin that was removed or renamed, a crate
 * the cargo step does not build), and reading it would make every later run
 * clean again. Null too when nothing can be told (no target yet, relative
 * paths from build.dep-info-basedir).
 */
export function builtElsewhere(debugDir: string, artifacts: readonly string[]): string | null {
  let here: string;
  try {
    here = realpathSync.native(debugDir);
  } catch {
    return null;
  }
  for (const name of new Set(artifacts)) {
    const read = readRegular(path.join(debugDir, `${name}.d`), DEP_INFO_CAP);
    if (!read.ok) continue;
    const target = depInfoTarget(read.text);
    if (target === null || !path.isAbsolute(target)) continue;
    const dir = path.dirname(target);
    let real = dir;
    try {
      real = realpathSync.native(dir);
    } catch {
      // The folder it was built in is gone (the app was moved): its own spelling stands.
    }
    if (!sameFile(real, here)) return dir;
  }
  return null;
}

/**
 * Whether a unit of a crate under `<debugDir>/deps` (`<name>-<hash>.d`, its
 * names as Rust writes them) was built in another folder (BB-193). A path
 * crate that is no package cargo was asked to build has no dep-info of its
 * own in debugDir, only in deps/. Asked only once builtElsewhere found the
 * target built elsewhere (the caller): a stale unit there cleans nothing on
 * a run that was built here.
 */
export function depsBuiltElsewhere(debugDir: string): (names: readonly string[]) => boolean {
  const deps = path.join(debugDir, 'deps');
  let here: string;
  let entries: string[];
  try {
    here = realpathSync.native(deps);
    entries = readdirSync(deps);
  } catch {
    return () => false;
  }
  return (names) => {
    const stems = new Set(names.map((n) => n.replace(/-/g, '_')));
    for (const entry of entries) {
      const m = /^(.+)-[0-9a-f]{1,64}\.d$/.exec(entry);
      if (m === null || !stems.has(m[1])) continue;
      const read = readRegular(path.join(deps, entry), DEP_INFO_CAP);
      const target = read.ok ? depInfoTarget(read.text) : null;
      if (target === null || !path.isAbsolute(target)) continue;
      let real = path.dirname(target);
      try {
        real = realpathSync.native(real);
      } catch {
        // The folder it was built in is gone: its own spelling stands.
      }
      if (!sameFile(real, here)) return true;
    }
    return false;
  };
}

// ── The TOML of a Cargo.toml and of a cargo config ──────────────────────────

/** A TOML value as far as verify reads one: a string, a boolean, an array, a table; any other scalar (a number, a date) is null. */
export type TomlValue = string | boolean | null | TomlValue[] | TomlTable;
export interface TomlTable {
  [key: string]: TomlValue;
}

class TomlUnread extends Error {}

function unread(): never {
  throw new TomlUnread();
}

/** The deepest nesting of arrays and inline tables read. */
const TOML_DEPTH = 32;
const TOML_ESCAPES = new Map([['b', '\b'], ['t', '\t'], ['n', '\n'], ['f', '\f'], ['r', '\r'], ['e', '\x1b'], ['"', '"'], ['\\', '\\']]);

function isTable(v: TomlValue | undefined): v is TomlTable {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Reads a TOML document into its tables, or null when it is not TOML this
 * reader knows (BB-034): the caller then says the file could not be read,
 * and never guesses. It reads what cargo reads: `[table]` and `[[array]]`
 * headers, indented or with a comment after them, bare, quoted and dotted
 * keys, basic and literal strings, also over several lines, arrays and
 * inline tables. One pass over the text, no dependency, and a bound on the
 * nesting; tables have no prototype, so no key names anything of Object's.
 */
export function readToml(text: string): TomlTable | null {
  try {
    return parseToml(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch (err) {
    if (err instanceof TomlUnread) return null;
    throw err;
  }
}

function parseToml(src: string): TomlTable {
  const n = src.length;
  let i = 0;
  const newTable = (): TomlTable => Object.create(null) as TomlTable;
  const lineStop = (): number => {
    const e = src.indexOf('\n', i);
    return e === -1 ? n : e;
  };
  const space = (): void => {
    while (src[i] === ' ' || src[i] === '\t') i++;
  };
  /** Spaces, line ends and comments. */
  const blank = (): void => {
    for (;;) {
      const c = src[i];
      if (c === ' ' || c === '\t' || c === '\n' || c === '\r') i++;
      else if (c === '#') i = lineStop();
      else return;
    }
  };
  /** After a header or a key's value: spaces, a comment, then the line's end. */
  const lineEnd = (): void => {
    space();
    if (src[i] === '#') i = lineStop();
    if (i >= n) return;
    if (src[i] === '\r' && src[i + 1] === '\n') i += 2;
    else if (src[i] === '\n') i++;
    else unread();
  };

  const basic = (multi: boolean): string => {
    let out = '';
    let from = i;
    for (;;) {
      if (i >= n) unread();
      const c = src[i];
      if (c === '"') {
        if (!multi) {
          out += src.slice(from, i);
          i++;
          return out;
        }
        if (src.startsWith('"""', i)) {
          // Up to two quotes before the closing three belong to the text.
          let extra = 0;
          while (extra < 2 && src[i + 3 + extra] === '"') extra++;
          out += src.slice(from, i + extra);
          i += 3 + extra;
          return out;
        }
        i++;
      } else if (c === '\\') {
        out += src.slice(from, i);
        const e = src[i + 1];
        const hexLength = e === 'u' ? 4 : e === 'U' ? 8 : e === 'x' ? 2 : 0;
        if (hexLength) {
          const hex = src.slice(i + 2, i + 2 + hexLength);
          if (hex.length !== hexLength || /[^0-9A-Fa-f]/.test(hex)) unread();
          const point = parseInt(hex, 16);
          if (point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff)) unread();
          out += String.fromCodePoint(point);
          i += 2 + hexLength;
        } else if (e !== undefined && TOML_ESCAPES.has(e)) {
          out += TOML_ESCAPES.get(e);
          i += 2;
        } else if (multi && (e === '\n' || e === '\r' || e === ' ' || e === '\t')) {
          // A backslash that ends a line: the line end and the white space after it are no text.
          let j = i + 1;
          while (src[j] === ' ' || src[j] === '\t') j++;
          if (src[j] === '\r') j++;
          if (src[j] !== '\n') unread();
          while (src[j] === ' ' || src[j] === '\t' || src[j] === '\n' || src[j] === '\r') j++;
          i = j;
        } else {
          unread();
        }
        from = i;
      } else if (c === '\n' && !multi) {
        unread();
      } else {
        i++;
      }
    }
  };
  const literal = (multi: boolean): string => {
    const end = src.indexOf(multi ? "'''" : "'", i);
    if (end === -1) unread();
    let extra = 0;
    if (multi) while (extra < 2 && src[end + 3 + extra] === "'") extra++;
    const out = src.slice(i, end + extra);
    if (!multi && out.includes('\n')) unread();
    i = end + extra + (multi ? 3 : 1);
    return out;
  };
  /** A string, `i` at its opening quote. */
  const string = (): string => {
    const quote = src[i];
    if (src.startsWith(quote.repeat(3), i)) {
      i += 3;
      // A line end right after the opening quotes is no text.
      if (src[i] === '\r' && src[i + 1] === '\n') i += 2;
      else if (src[i] === '\n') i++;
      return quote === '"' ? basic(true) : literal(true);
    }
    i++;
    return quote === '"' ? basic(false) : literal(false);
  };

  const BARE = /[A-Za-z0-9_-]+/y;
  /** A key, maybe dotted: `name`, `"na me"`, `build.target-dir`. */
  const key = (): string[] => {
    const keys: string[] = [];
    for (;;) {
      space();
      const c = src[i];
      if (c === '"' || c === "'") {
        if (src.startsWith(c.repeat(3), i)) unread();
        keys.push(string());
      } else {
        BARE.lastIndex = i;
        const m = BARE.exec(src);
        if (!m) unread();
        keys.push(m[0]);
        i = BARE.lastIndex;
      }
      space();
      if (src[i] !== '.') return keys;
      i++;
    }
  };

  const SCALAR = /[^,\]}#\r\n]*/y;
  const value = (depth: number): TomlValue => {
    if (depth > TOML_DEPTH) unread();
    const c = src[i];
    if (c === '"' || c === "'") return string();
    if (c === '[') {
      i++;
      const items: TomlValue[] = [];
      for (;;) {
        blank();
        if (src[i] === ']') break;
        items.push(value(depth + 1));
        blank();
        if (src[i] === ',') i++;
        else if (src[i] !== ']') unread();
      }
      i++;
      return items;
    }
    if (c === '{') {
      i++;
      const table = newTable();
      for (;;) {
        blank();
        if (src[i] === '}') break;
        pair(table, depth + 1);
        blank();
        if (src[i] === ',') i++;
        else if (src[i] !== '}') unread();
      }
      i++;
      return table;
    }
    SCALAR.lastIndex = i;
    const raw = (SCALAR.exec(src)?.[0] ?? '').trim();
    i = SCALAR.lastIndex;
    if (raw === '') unread();
    return raw === 'true' ? true : raw === 'false' ? false : null;
  };

  /** `key = value` into `into`, a dotted key through the tables it names. */
  const pair = (into: TomlTable, depth: number): void => {
    const keys = key();
    if (src[i] !== '=') unread();
    i++;
    space();
    const v = value(depth);
    let table = into;
    for (const k of keys.slice(0, -1)) {
      const next = table[k];
      if (next === undefined) {
        const made = newTable();
        table[k] = made;
        table = made;
      } else if (isTable(next)) {
        table = next;
      } else {
        unread();
      }
    }
    const last = keys[keys.length - 1];
    if (table[last] !== undefined) unread();
    table[last] = v;
  };

  const root = newTable();
  let current = root;
  for (;;) {
    blank();
    if (i >= n) return root;
    if (src[i] === '[') {
      const array = src[i + 1] === '[';
      i += array ? 2 : 1;
      const keys = key();
      if (!src.startsWith(array ? ']]' : ']', i)) unread();
      i += array ? 2 : 1;
      let table = root;
      keys.forEach((k, at) => {
        const have = table[k];
        if (array && at === keys.length - 1) {
          const list = have === undefined ? [] : have;
          if (!Array.isArray(list)) unread();
          const made = newTable();
          list.push(made);
          table[k] = list;
          table = made;
        } else if (have === undefined) {
          const made = newTable();
          table[k] = made;
          table = made;
        } else if (Array.isArray(have)) {
          // [bin.x] after [[bin]]: the last table of the array.
          const tail = have[have.length - 1];
          if (!isTable(tail)) unread();
          table = tail;
        } else if (isTable(have)) {
          table = have;
        } else {
          unread();
        }
      });
      current = table;
    } else {
      pair(current, 0);
    }
    lineEnd();
  }
}

function tableOf(v: TomlValue | undefined): TomlTable | null {
  return isTable(v) ? v : null;
}

function textOf(v: TomlValue | undefined): string | null {
  return typeof v === 'string' && v !== '' ? v : null;
}

/**
 * cargo's rule for the name of a package or a target: letters, digits, `-`
 * and `_`. A name goes into a path (target/debug/<name>.d) or onto cargo's
 * command line only when it passes, so no `..`, no separator and no option
 * gets there; any other name is not read (cargo refuses it too).
 */
const CARGO_NAME = /^[\p{L}\p{N}_-]{1,255}$/u;

function cargoName(v: TomlValue | undefined): string | null {
  return typeof v === 'string' && CARGO_NAME.test(v) && !v.startsWith('-') ? v : null;
}

function packageName(doc: TomlTable): string | null {
  return cargoName(tableOf(doc.package)?.name);
}

/** The package name in a Cargo.toml's [package] table, or null (also for a name cargo would refuse). */
export function crateName(cargoToml: string): string | null {
  const doc = readToml(cargoToml);
  return doc ? packageName(doc) : null;
}

/** The most bin targets of one crate read. */
const BIN_TARGETS = 1024;

/**
 * What the built-elsewhere check could not read, as the end of an info line
 * (BB-034's class, never in silence): the crate, pattern or target, the
 * reason in brackets, and what verify therefore did not check. A name or a
 * path from Cargo.toml is shown as projectText shows it (BB-120), but for a
 * members pattern and the name in nameWhy, whose form tests pin (quoteArg).
 */
function unreadNote(what: string, why: string, subject: 'it was' | 'they were' | 'the crates it names were' = 'it was'): string {
  return `${what} ${subject === 'they were' ? 'were' : 'was'} not read (${why}), so verify did not check whether ${subject} built in another folder`;
}

/** Why a package or target name is not read: cargo's name rule rejects it (cargoName), or it is no text at all. */
function nameWhy(kind: 'package name' | 'name', v: TomlValue | undefined): string {
  return typeof v === 'string' ? `its ${kind} ${quoteArg(v)} is not a name cargo takes` : `its ${kind} could not be read`;
}

/**
 * The dep-info names (target/debug/<name>.d) of the targets of the crate in
 * `dir`, as its Cargo.toml and src/ say: each [[bin]] (a `bin = [{ ... }]`
 * is the same), the bins cargo finds on its own (src/main.rs, src/bin/*.rs,
 * src/bin/<name>/main.rs; none when autobins is off) and the lib. As cargo
 * does, a found bin is dropped when a [[bin]] has its name or its file:
 * `path = "src/bin/foo.rs"` with `name = "bar"` leaves no bin `foo`.
 * These are files `cargo clean -p <crate>` removes and a build of the crate
 * writes again, so a clean followed by a build leaves none that names another
 * folder. A name with no file in target/debug is no harm: it is not read.
 */
export function crateArtifacts(dir: string, cargoToml: string): string[] {
  const doc = readToml(cargoToml);
  return doc ? artifactsOf(dir, doc) : [];
}

/**
 * `notes` takes an unreadNote for each target whose name cargo's rule
 * rejects, and for the targets past a bound; `crate` is how a note names the
 * crate ("the app crate", "the crate in crates/x").
 */
function artifactsOf(dir: string, doc: TomlTable, notes: string[] = [], crate = 'the crate'): string[] {
  const name = packageName(doc);
  const pkg = tableOf(doc.package);
  if (name === null || pkg === null) return [];
  const declared = Array.isArray(doc.bin) ? doc.bin : [];
  if (declared.length > BIN_TARGETS) notes.push(unreadNote(`${declared.length - BIN_TARGETS} [[bin]] targets of ${crate}`, `verify reads the first ${BIN_TARGETS}`, 'they were'));
  const bins = declared.slice(0, BIN_TARGETS).flatMap((b) => (isTable(b) ? [{ name: textOf(b.name), path: textOf(b.path) }] : []));
  const takenNames = new Set(bins.map((b) => b.name));
  const takenFiles = new Set(bins.flatMap((b) => (b.path === null ? [] : [path.normalize(b.path)])));
  const out = new Set<string>();
  const add = (candidate: string | null, target: string, prefix = ''): void => {
    const ok = cargoName(candidate);
    if (ok !== null) out.add(prefix + (prefix ? ok.replace(/-/g, '_') : ok));
    else if (candidate !== null) notes.push(unreadNote(`${target} of ${crate}`, nameWhy('name', candidate)));
  };
  for (const b of bins) add(b.name, 'a [[bin]] target');
  if (pkg.autobins !== false) {
    const found: Array<[name: string, file: string]> = [];
    if (existsSync(path.join(dir, 'src', 'main.rs'))) found.push([name, path.join('src', 'main.rs')]);
    try {
      const entries = readdirSync(path.join(dir, 'src', 'bin'), { withFileTypes: true });
      if (entries.length > PATH_CRATES) notes.push(unreadNote(`${entries.length - PATH_CRATES} entries of src/bin in ${crate}`, `verify reads the first ${PATH_CRATES}`, 'they were'));
      for (const e of entries.slice(0, PATH_CRATES)) {
        if (e.isFile() && e.name.endsWith('.rs')) found.push([e.name.slice(0, -3), path.join('src', 'bin', e.name)]);
        else if (e.isDirectory() && existsSync(path.join(dir, 'src', 'bin', e.name, 'main.rs'))) found.push([e.name, path.join('src', 'bin', e.name, 'main.rs')]);
      }
    } catch {
      // No src/bin: no bin there.
    }
    for (const [bin, file] of found) if (!takenNames.has(bin) && !takenFiles.has(file)) add(bin, 'a bin target in src/bin');
  }
  const lib = tableOf(doc.lib);
  if (lib !== null || (pkg.autolib !== false && existsSync(path.join(dir, 'src', 'lib.rs')))) {
    add(lib !== null && lib.name !== undefined ? textOf(lib.name) : name, 'the [lib] target', 'lib');
  }
  return [...out];
}

/**
 * Whether a Rust file under `<dir>/src` holds a `#[folder = ...]` attribute
 * (rust-embed's). A plain walk, not the `mod` chain: a crate's lib.rs, bins
 * and modules alike. Links are not followed. True as well when the walk
 * passed its bounds before it could tell: cleaning one crate more costs a
 * rebuild, missing one leaves a binary that reads another folder.
 */
function holdsEmbed(dir: string): boolean {
  const queue = [path.join(dir, 'src')];
  let files = 0;
  let dirs = 0;
  while (queue.length) {
    const current = queue.shift() as string;
    if (++dirs > SRC_DIRS) return true;
    let entries: Dirent[];
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const file = path.join(current, e.name);
      if (e.isDirectory()) {
        queue.push(file);
      } else if (e.isFile() && e.name.endsWith('.rs')) {
        if (++files > RUST_FILES_CAP) return true;
        const read = readRegular(file, RUST_FILE_CAP);
        if (!read.ok) continue;
        try {
          if (embedFoldersIn(read.text, file).length > 0) return true;
        } catch {
          // Not readable as Rust: nothing to say about this file.
        }
      }
    }
  }
  return false;
}

export interface EmbedCrate {
  /** The package name, as `cargo clean -p` takes it. */
  name: string;
  dir: string;
  /** crateArtifacts of it. */
  artifacts: string[];
}

/** The most values of one Cargo.toml looked at for a `path`. */
const TOML_NODES = 100_000;

/**
 * The folders a root Cargo.toml names that may hold a crate: the
 * `[workspace] members` (a trailing `/*` is listed, without what `exclude`
 * names, as cargo does; any other pattern is not read, and `notes` names it)
 * and every `path = "..."` in it (a path
 * dependency; a target's source file is no folder with a Cargo.toml and
 * falls out later).
 */
export function crateFolders(realRoot: string, doc: TomlTable, notes: string[]): string[] {
  const named: string[] = [];
  const { members, exclude } = tableOf(doc.workspace) ?? {};
  const excluded = new Set((Array.isArray(exclude) ? exclude : []).map((e) => path.resolve(realRoot, textOf(e) ?? '')));
  for (const member of Array.isArray(members) ? members : []) {
    const rel = textOf(member);
    if (rel === null) continue;
    if (/\/\*$/.test(rel) && !/[*?[]/.test(rel.slice(0, -2))) {
      try {
        for (const e of readdirSync(path.resolve(realRoot, rel.slice(0, -2)), { withFileTypes: true })) {
          if (e.isDirectory() && !excluded.has(path.resolve(realRoot, rel.slice(0, -2), e.name))) named.push(path.join(rel.slice(0, -2), e.name));
        }
      } catch {
        // No such folder: no member there.
      }
    } else if (!/[*?[]/.test(rel)) {
      named.push(rel);
    } else {
      notes.push(unreadNote(`the workspace members pattern ${quoteArg(rel)}`, 'verify lists only a pattern that ends in /*', 'the crates it names were'));
    }
  }
  const queue: TomlValue[] = [doc];
  for (let at = 0; at < queue.length && at < TOML_NODES; at++) {
    const v = queue[at];
    if (Array.isArray(v)) {
      for (const item of v) if (typeof item === 'object' && item !== null) queue.push(item);
    } else if (isTable(v)) {
      for (const k of Object.keys(v)) {
        const child = v[k];
        if (k === 'path' && typeof child === 'string') named.push(child);
        else if (typeof child === 'object' && child !== null) queue.push(child);
      }
    }
  }
  return named;
}

/**
 * The crates inside the app root, other than the root's own, that the root
 * Cargo.toml names (crateFolders), each with its package name and the
 * dep-info names of its targets. Their sources are not read here. A crate
 * outside the root did not move with the app and is left out; so is one
 * whose name cannot be read. A crate that is left out because it could not
 * be read (its Cargo.toml is over the cap, is not TOML, or holds a package
 * name cargo's rule rejects; a members pattern; the folders past the bound)
 * gets a line in `notes`, as does a target name of a crate that was read.
 */
function pathCrates(root: string, doc: TomlTable, notes: string[] = []): EmbedCrate[] {
  let realRoot: string;
  try {
    realRoot = realpathSync.native(root);
  } catch {
    return [];
  }
  const out: EmbedCrate[] = [];
  const seen = new Set<string>();
  const folders = crateFolders(realRoot, doc, notes);
  if (folders.length > PATH_CRATES) {
    const more = folders.length - PATH_CRATES;
    notes.push(unreadNote(`${more} crate folder${more === 1 ? '' : 's'} that Cargo.toml names`, `verify reads the first ${PATH_CRATES}`, more === 1 ? 'it was' : 'they were'));
  }
  for (const rel of folders.slice(0, PATH_CRATES)) {
    if (rel.includes('\0')) continue;
    let dir: string;
    try {
      dir = realpathSync.native(path.resolve(realRoot, rel));
    } catch {
      continue;
    }
    const inRoot = path.relative(realRoot, dir);
    if (inRoot === '' || !isInsideRel(inRoot) || seen.has(dir)) continue;
    seen.add(dir);
    const crate = `the crate in ${projectText(rel, 80)}`;
    const toml = readRegular(path.join(dir, 'Cargo.toml'), CARGO_TOML_CAP);
    if (!toml.ok) {
      // No Cargo.toml there: no crate (a target's source file, a folder that is gone). Any other reason is said.
      if (toml.why === 'too-large') notes.push(unreadNote(crate, `its Cargo.toml is larger than verify reads, ${CARGO_TOML_CAP / 1_048_576} MiB`));
      else if (toml.why !== 'missing') notes.push(unreadNote(crate, toml.why === 'not-file' ? 'its Cargo.toml is not a regular file' : 'its Cargo.toml could not be read'));
      continue;
    }
    const member = readToml(toml.text);
    if (member === null) {
      notes.push(unreadNote(crate, 'its Cargo.toml is not TOML verify can read'));
      continue;
    }
    // No [package]: a manifest of a workspace only, which has no targets of its own.
    if (member.package === undefined) continue;
    const name = packageName(member);
    if (name === null) {
      notes.push(unreadNote(crate, nameWhy('package name', tableOf(member.package)?.name)));
      continue;
    }
    if (out.some((c) => c.name === name)) continue;
    out.push({ name, dir, artifacts: artifactsOf(dir, member, notes, crate) });
  }
  return out;
}

/**
 * The crates inside the app root, other than the root's own, that hold an
 * embed struct (D65a): the workspace members and path dependencies of the
 * root Cargo.toml. Their `#[folder = "..."]` keeps the absolute path of the
 * folder they were compiled in, as the root crate's does, so a target/ that
 * was built in another folder needs them rebuilt too.
 */
export function embedCrates(root: string, cargoToml: string, holds: (dir: string) => boolean = holdsEmbed): EmbedCrate[] {
  const doc = readToml(cargoToml);
  return doc === null ? [] : pathCrates(root, doc).filter((c) => holds(c.dir));
}

/**
 * What cleanPlan found: built here, built in another folder (the crates to
 * clean), or names it could not read. `notes`, there only when it holds one:
 * a line for each crate, members pattern or target name the plan had to
 * leave out (unreadNote), so no part of the check is skipped in silence.
 */
export type CleanPlan = ({ kind: 'here' } | { kind: 'elsewhere'; crates: string[]; from: string } | { kind: 'unread'; why: string }) & { notes?: string[] };

/**
 * What a target/ built in another folder needs (BB-034, D65a). The crates
 * whose dep-info is read, in `debugDir`, are the root's own and each crate
 * inside the root that the root Cargo.toml names; the crates to clean are
 * the root's own, first, and those of them that hold an embed struct. In a
 * virtual workspace (no [package]) there is no root crate, and the members
 * stand alone.
 *
 * The dep-info files are read first. A crate's src/ is walked for an embed
 * struct (`holds`) only once one of them names another folder, so a run of
 * an app that was built here walks none.
 *
 * `unread` when the names cannot be read (the text is not TOML, the package
 * name is none cargo takes, there is neither a package nor a workspace
 * member): the caller says so, and never passes the check in silence.
 */
export function cleanPlan(root: string, cargoToml: string | null, debugDir: string, holds: (dir: string) => boolean = holdsEmbed): CleanPlan {
  const doc = cargoToml === null ? null : readToml(cargoToml);
  if (doc === null) return { kind: 'unread', why: 'Cargo.toml could not be read' };
  const rootName = packageName(doc);
  if (doc.package !== undefined && rootName === null) {
    // The name itself, when it is one cargo's rule rejects (cargo refuses it too).
    const declared = tableOf(doc.package)?.name;
    return { kind: 'unread', why: typeof declared === 'string' ? `the package name ${projectText(declared, 80)} in Cargo.toml is not a name cargo takes` : 'the package name in Cargo.toml could not be read' };
  }
  if (rootName === null && tableOf(doc.workspace) === null) return { kind: 'unread', why: 'Cargo.toml names no package and no workspace' };
  const notes: string[] = [];
  const noted = <P extends CleanPlan>(plan: P): P => (notes.length ? { ...plan, notes } : plan);
  const rootArtifacts = rootName === null ? [] : artifactsOf(root, doc, notes, 'the app crate');
  const members = pathCrates(root, doc, notes).filter((m) => m.name !== rootName);
  if (rootName === null && members.length === 0) return noted({ kind: 'unread', why: 'the member crates of the workspace in Cargo.toml could not be read' });

  const rootFrom = rootName === null ? null : builtElsewhere(debugDir, rootArtifacts);
  const memberFrom = new Map(members.map((m) => [m.name, builtElsewhere(debugDir, m.artifacts)]));
  if (rootFrom === null && [...memberFrom.values()].every((from) => from === null)) return noted({ kind: 'here' });

  const embed = members.filter((m) => holds(m.dir));
  const from = rootFrom ?? embed.map((m) => memberFrom.get(m.name) ?? null).find((f) => f !== null) ?? null;
  if (from === null) return noted({ kind: 'here' });
  return noted({ kind: 'elsewhere', crates: [...(rootName === null ? [] : [rootName]), ...embed.map((m) => m.name)], from });
}

/** The most folders above the app looked at for a cargo config. */
const CONFIG_PARENTS = 64;
/** A target triple, or the name of a target spec file, as a folder name. */
const TARGET_NAME = /^(?!\.+$)[A-Za-z0-9_.-]{1,128}$/;

/**
 * The folder cargo writes this app's debug artifacts and their dep-info to
 * (BB-034): `<target dir>/debug`, or `<target dir>/<target>/debug` when the
 * build is for a named target. As cargo decides it: CARGO_TARGET_DIR (or
 * CARGO_BUILD_TARGET_DIR) and CARGO_BUILD_TARGET first, then `build.target-dir`
 * and `build.target` of the cargo configs, the nearest first: `.cargo/config`
 * or `.cargo/config.toml` in the app root and each folder above it, then in
 * CARGO_HOME. A relative `target-dir` of a config is from the folder that
 * holds its `.cargo`; one from the environment is from the app root, where
 * verify runs cargo.
 *
 * `unknown` when it cannot be worked out (a config that is not read as TOML,
 * a build for more than one target): the caller skips the check and says so.
 */
export function cargoDebugDir(root: string, env: NodeJS.ProcessEnv): { dir: string } | { unknown: string } {
  const at = cargoTargetDir(root, env);
  return 'unknown' in at ? at : { dir: path.join(at.dir, at.sub, 'debug') };
}

/** The folders cargo reads its configs from for `root`, the nearest first: each `.cargo` up from the app root, then CARGO_HOME. */
function configFolders(root: string, env: NodeJS.ProcessEnv): Array<{ cargo: string; base: string; shown: string }> {
  let start = path.resolve(root);
  try {
    start = realpathSync.native(root);
  } catch {
    // As spelled, then.
  }
  const folders: Array<{ cargo: string; base: string; shown: string }> = [];
  for (let dir = start, n = 0; n < CONFIG_PARENTS; n++) {
    folders.push({ cargo: path.join(dir, '.cargo'), base: dir, shown: dir === start ? '.cargo' : 'a folder above the app: .cargo' });
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  let home: string | null = env.CARGO_HOME ? path.resolve(root, env.CARGO_HOME) : null;
  try {
    home ??= path.join(homedir(), '.cargo');
  } catch {
    // No home folder to name: no config there.
  }
  if (home !== null && !folders.some((f) => f.cargo === home)) folders.push({ cargo: home, base: path.dirname(home), shown: 'CARGO_HOME' });
  return folders;
}

/**
 * What turns cargo's offline mode on for `root` (BB-206), as cargo decides it:
 * CARGO_NET_OFFLINE, else `net.offline` of the nearest cargo config that sets
 * it; null where neither does (an --offline flag of the user's own).
 */
export function cargoOfflineBy(root: string, env: NodeJS.ProcessEnv): string | null {
  if (env.CARGO_NET_OFFLINE !== undefined) return env.CARGO_NET_OFFLINE === 'true' ? 'CARGO_NET_OFFLINE=true' : null;
  for (const folder of configFolders(root, env)) {
    for (const file of ['config', 'config.toml']) {
      const read = readRegular(path.join(folder.cargo, file), CARGO_TOML_CAP);
      if (!read.ok) continue;
      const offline = tableOf(readToml(read.text)?.net)?.offline;
      if (offline !== undefined) return offline === true ? `net.offline in ${folder.shown}/${file}` : null;
      break;
    }
  }
  return null;
}

/**
 * Cargo expands member globs, but not exclusions. Match one known app path
 * without enumerating directories. Keep the reachable offsets after each
 * token instead of backtracking through runs of stars.
 */
function memberMatches(pattern: string, name: string): boolean {
  const parts = Array.from(pattern);
  const chars = Array.from(name);
  let positions = new Set([0]);
  for (let i = 0; i < parts.length; i++) {
    const token = parts[i];
    if (token === '*') {
      const recursive = parts[i + 1] === '*' && (i === 0 || parts[i - 1] === path.sep) && parts[i + 2] === path.sep;
      if (recursive) i += 2;
      const next = new Set<number>();
      for (const pos of positions) {
        next.add(pos);
        for (let j = pos; j < chars.length; j++) {
          if (!recursive && chars[j] === path.sep) break;
          if (recursive && chars[j] !== path.sep) continue;
          if (next.has(j + 1)) break;
          next.add(j + 1);
        }
      }
      positions = next;
      continue;
    }
    let matches = (c: string) => token === '?' ? c !== path.sep : c === token;
    if (token === '[') {
      const negate = parts[i + 1] === '!';
      const start = i + (negate ? 2 : 1);
      const end = parts.indexOf(']', start + 1);
      if (end < 0) return false;
      matches = (c) => {
        if (c === path.sep) return false;
        for (let k = start; k < end; k++) {
          if (parts[k + 1] === '-' && k + 2 < end) {
            if (parts[k] <= c && c <= parts[k + 2]) return !negate;
            k += 2;
          } else if (parts[k] === c) return !negate;
        }
        return negate;
      };
      i = end;
    }
    const next = new Set<number>();
    for (const pos of positions) if (pos < chars.length && matches(chars[pos])) next.add(pos + 1);
    if (!next.size) return false;
    positions = next;
  }
  return positions.has(chars.length);
}

/**
 * Resolve an implicit shared output folder before the process session starts
 * (BB-232). An enclosing manifest alone does not imply membership.
 * Only consider ancestor workspaces, never an arbitrary path from a manifest.
 */
export function workspaceTarget(root: string): string | null {
  const own = readRegular(path.join(root, 'Cargo.toml'), CARGO_TOML_CAP);
  const doc = own.ok ? readToml(own.text) : null;
  const pkg = tableOf(doc?.package);
  if (!pkg || doc?.workspace !== undefined) return null;
  for (let dir = path.dirname(root), below = root; dir !== below; below = dir, dir = path.dirname(dir)) {
    const read = readRegular(path.join(dir, 'Cargo.toml'), CARGO_TOML_CAP);
    if (!read.ok) {
      if (read.why === 'missing') continue;
      return null;
    }
    const manifest = readToml(read.text);
    if (!manifest) return null;
    const workspace = tableOf(manifest.workspace);
    if (!workspace) continue;
    if (pkg.workspace !== undefined && (typeof pkg.workspace !== 'string' || path.resolve(root, pkg.workspace) !== dir)) return null;
    const { members, exclude } = workspace;
    if (!Array.isArray(members)) return null;
    const target = path.join(dir, 'target');
    // Explicit membership wins over exclusions. A directory exclusion also
    // excludes its children, unless the member was explicitly listed.
    if (members.some((m) => typeof m === 'string' && path.resolve(dir, m) === root)) return target;
    if (exclude !== undefined) {
      if (!Array.isArray(exclude)) return null;
      for (const e of exclude) {
        if (typeof e !== 'string') return null;
        const rel = path.relative(path.resolve(dir, e), root);
        if (!rel || isInsideRel(rel)) return null;
      }
    }
    const member = path.relative(dir, root);
    for (const item of members) {
      if (typeof item !== 'string' || !/[*?[]/.test(item)) continue;
      if (memberMatches(path.relative(dir, path.resolve(dir, item)), member)) return target;
    }
    return null;
  }
  return null;
}

/** The target folder of cargoDebugDir, and the folder in it of the target cargo builds for ('' for the host's). */
export function cargoTargetDir(root: string, env: NodeJS.ProcessEnv): { dir: string; sub: string; implicit: boolean } | { unknown: string } {
  const envDir = env.CARGO_TARGET_DIR || env.CARGO_BUILD_TARGET_DIR;
  let targetDir: string | null = envDir ? path.resolve(root, envDir) : null;
  let target: string | null = env.CARGO_BUILD_TARGET || null;

  for (const folder of configFolders(root, env)) {
    if (targetDir !== null && target !== null) break;
    // Where both are there cargo reads the one with no extension.
    for (const file of ['config', 'config.toml']) {
      const read = readRegular(path.join(folder.cargo, file), CARGO_TOML_CAP);
      if (!read.ok && (read.why === 'missing' || read.why === 'not-file')) continue;
      const shown = `${folder.shown}/${file}`;
      const doc = read.ok ? readToml(read.text) : null;
      const build = doc === null || doc.build === undefined ? null : tableOf(doc.build);
      if (doc === null || (doc.build !== undefined && build === null)) return { unknown: `the cargo config (${shown}) could not be read` };
      if (build !== null && targetDir === null && build['target-dir'] !== undefined) {
        const dir = textOf(build['target-dir']);
        if (dir === null || dir.includes('\0')) return { unknown: `build.target-dir of the cargo config (${shown}) could not be read` };
        targetDir = path.resolve(folder.base, dir);
      }
      if (build !== null && target === null && build.target !== undefined) {
        const named = Array.isArray(build.target) ? build.target : [build.target];
        if (named.length > 1) return { unknown: `the cargo config (${shown}) builds for more than one target` };
        if (named.length === 1) {
          target = textOf(named[0]);
          if (target === null) return { unknown: `build.target of the cargo config (${shown}) could not be read` };
        }
      }
      break;
    }
  }

  let sub = '';
  if (target !== null) {
    // A target spec file (my-board.json) builds into a folder of its name.
    sub = /\.json$/i.test(target) ? path.basename(target).slice(0, -5) : target;
    if (!TARGET_NAME.test(sub)) return { unknown: 'the target cargo builds for could not be read' };
  }
  return { dir: targetDir ?? path.resolve(root, 'target'), sub, implicit: targetDir === null };
}

/** The most names of one info line; the rest are counted. */
const ENV_SHOWN = 5;

/**
 * `env` with the variables `cargo run` gives the app's binary from `[env]` of
 * the app's own cargo config (BB-091): `.cargo/config`, else
 * `.cargo/config.toml`, in the app root. A value is a string, or a table of
 * `value`, `force` and `relative`, as cargo's documentation says: a variable
 * of the environment wins unless `force`, and a `relative` value is joined to
 * the folder that holds `.cargo`. `unread` is there when something was
 * skipped: the line that says what.
 */
export function cargoConfigEnv(root: string, env: NodeJS.ProcessEnv): { env: NodeJS.ProcessEnv; unread?: string } {
  for (const file of ['config', 'config.toml']) {
    const read = readRegular(path.join(root, '.cargo', file), CARGO_TOML_CAP);
    if (!read.ok && (read.why === 'missing' || read.why === 'not-file')) continue;
    const doc = read.ok ? readToml(read.text) : null;
    const table = doc === null ? null : doc.env === undefined ? {} : tableOf(doc.env);
    if (table === null) return { env, unread: `[env] of .cargo/${file} could not be read, so the app was started without the variables it sets` };
    const out = { ...env };
    const skipped: string[] = [];
    for (const [name, v] of Object.entries(table)) {
      const given = isTable(v) ? v : { value: v };
      const { value, force = false, relative = false } = given;
      if (typeof value !== 'string' || typeof force !== 'boolean' || typeof relative !== 'boolean' || !/^[^=\0]+$/.test(name) || value.includes('\0')) {
        skipped.push(projectText(name, 80));
      } else if (force || env[name] === undefined) {
        out[name] = relative ? path.resolve(root, value) : value;
      }
    }
    if (skipped.length === 0) return { env: out };
    const more = skipped.length > ENV_SHOWN ? ` and ${skipped.length - ENV_SHOWN} more` : '';
    return { env: out, unread: `[env] of .cargo/${file}: ${skipped.slice(0, ENV_SHOWN).join(', ')}${more} could not be read, so the app was started without` };
  }
  return { env };
}

/** The CLI-010 of `error` where it, or a line under it, is an error of the machine's; else null. */
function machineEnvironment(error: string, lines: readonly string[], root: string): CargoOutcome['environment'] {
  const machine = machineError(lines, root);
  if (machine === null) return null;
  return {
    code: 'CLI-010',
    message: machine.line === error ? error : `${error} (${machine.line})`,
    ...(machine.next === null ? {} : { next: machine.next }),
    ...(lines.some((l) => OFFLINE.test(l)) ? { offline: true as const } : {}),
  };
}

/** The `rust-version` of the Cargo.toml in `root`, its own or its workspace's; null when it gives none. */
function rustVersion(root: string): string | null {
  const read = readRegular(path.join(root, 'Cargo.toml'), CARGO_TOML_CAP);
  const doc = read.ok ? readToml(read.text) : null;
  if (doc === null) return null;
  return textOf(tableOf(doc.package)?.['rust-version']) ?? textOf(tableOf(tableOf(doc.workspace)?.package)?.['rust-version']);
}

/** The channel the rust-toolchain file rustup reads for `root` gives, the nearest folder's first, and that file as a next line names it; null when there is none. */
function pinnedChannel(root: string): { channel: string; file: string } | null {
  for (let dir = path.resolve(root), n = 0; n < CONFIG_PARENTS; n++, dir = path.dirname(dir)) {
    // Where both are there rustup reads the one with no extension, which may be the channel and nothing else.
    for (const file of ['rust-toolchain', 'rust-toolchain.toml']) {
      const read = readRegular(path.join(dir, file), CARGO_TOML_CAP);
      if (!read.ok) continue;
      const plain = file === 'rust-toolchain' && /^\s*[^\s[=]+\s*$/.test(read.text);
      const channel = plain ? read.text.trim() : textOf(tableOf(readToml(read.text)?.toolchain)?.channel);
      return channel === null ? null : { channel, file: n === 0 ? file : `the ${file} above the app` };
    }
    if (path.dirname(dir) === dir) break;
  }
  return null;
}

/** The CLI-003 of a cargo that this Rust is too old for (BB-173), with cargo's words for it; else null. */
function rustTooOld(stderr: string, firstError: string, root: string): CargoOutcome['environment'] {
  const lines = cargoOwnLines(stderr).map((l) => stripUnsafe(l));
  const at = lines.findIndex((l) => RUST_TOO_OLD.test(l));
  if (at < 0) return null;
  const end = lines.indexOf('', at);
  const said = lines.slice(at, end < 0 ? undefined : end).join(' ');
  // The packages cargo names ("a@0.1.0 requires rustc 1.95", or "package `a v0.1.0 (...)`"): the app's
  // rust-version is quoted only when its own package is among them (BB-189).
  const named = lines.slice(at, end < 0 ? undefined : end).flatMap((l) => {
    const m = /^\s*([^\s@]+)@\S+ requires rustc\b/.exec(l) ?? /\bpackage `([^\s`]+) v/.exec(l);
    return m ? [m[1]] : [];
  });
  const toml = readRegular(path.join(root, 'Cargo.toml'), CARGO_TOML_CAP);
  const own = toml.ok ? crateName(toml.text) : null;
  const others = named.length > 0 && own !== null && !named.includes(own);
  const version = others ? null : rustVersion(root);
  const pinned = pinnedChannel(root);
  // A channel of rustup's own moves, so it is updated; any other is raised where it is written.
  const moves = pinned === null ? 'stable' : /^(stable|beta|nightly)(?!-\d)/.exec(pinned.channel)?.[1];
  return {
    code: 'CLI-003',
    message: `this Rust is older than ${others ? 'a crate the app uses' : 'the app'} asks for${version === null ? '' : ` (rust-version ${projectText(version, 40)} in Cargo.toml)`}: ${(lines[at] === firstError ? said : `${firstError} (${said})`).replace(/^error: /, '')}`,
    next: moves ? `rustup update ${moves}` : `Raise the channel in ${pinned!.file} (it pins ${projectText(pinned!.channel, 40)}), then run forma verify full again`,
    withoutRustup: INSTALL_RUST,
  };
}

/**
 * What the stderr of a cargo command that failed without a compiler message
 * says: the environment's failure (CLI-003 for a Rust toolchain that is not
 * there or is older than the app needs, CLI-011 for a Cargo.lock that is missing or out of date, CLI-010 for
 * an error of the machine's), or none, and the line to show. One set of rules for `cargo build` and `cargo clean`.
 */
function stderrFailure(stderr: string, fallback: string, root: string): { environment: CargoOutcome['environment']; firstError: string; all: string } {
  // cargo's own lines only: a build script's output may hold the same words (BB-062).
  const plain = cargoOwnLines(stderr).map((l) => stripUnsafe(l)).filter(Boolean);
  const all = plain.join(' ');
  const firstError = plain.find((l) => /^error\b/.test(l)) ?? plain[plain.length - 1] ?? fallback;
  const noToolchain = NO_TOOLCHAIN.exec(firstError);
  if (noToolchain) {
    const [, custom, name = ''] = noToolchain;
    // A custom toolchain is one the user built: rustup links it and has none to install.
    const install = custom ? `rustup toolchain link ${projectText(name)} <path>` : `rustup toolchain install ${projectText(name)}`;
    const next = /^[A-Za-z0-9._-]+$/.test(name) ? install : 'rustup default stable';
    return { environment: { code: 'CLI-003', message: firstError, next }, firstError, all };
  }
  // Before the network's: cargo says "failed to download" of a crate whose Cargo.toml this Rust cannot read.
  const tooOld = rustTooOld(stderr, firstError, root);
  if (tooOld) return { environment: tooOld, firstError, all };
  const lockMissing = LOCK_MISSING.test(all);
  if (lockMissing || LOCK_STALE.test(all)) {
    return { environment: { code: 'CLI-011', message: lockMissing ? `Cargo.lock is missing, and verify builds with --locked (${firstError})` : firstError }, firstError, all };
  }
  const never = plain.findIndex((l) => NEVER_EXECUTED.test(l));
  // Its own cause only: the Caused-by lines under it, up to what cargo says next (an error, a warning).
  const below = never < 0 ? [] : plain.slice(never + 1);
  const end = below.findIndex((l) => CARGO_SAYS.test(l));
  const gone = below.slice(0, end < 0 ? undefined : end).find((l) => /\(os error 2\)/.test(l));
  if (gone !== undefined) {
    const said = `${plain[never].replace(/^error: /, '')}: ${gone.trim()}`;
    const message = plain[never] === firstError ? said : `${firstError.replace(/^error: /, '')} (${said})`;
    return { environment: toolMissing(message, NEVER_EXECUTED.exec(plain[never])![1]), firstError, all };
  }
  // What cargo warned of and got past (a download it tried again) is not what stopped it.
  return { environment: machineEnvironment(firstError, plain.slice(plain.indexOf(firstError)).filter((l) => !/^warning\b/.test(l)), root), firstError, all };
}

/** cargo's line for a unit's progress: a word at the right of twelve columns, "   Compiling app v0.1.0". */
export function isCargoProgress(line: string): boolean {
  return /^ *[A-Z][a-z]+$/.test(line.slice(0, 12)) && line[12] === ' ';
}

/** Ends what cargo says under an error: its next line at the margin of one of these. */
const CARGO_SAYS = /^(?:error|warning|note|help|info)\b/;
/** A line under an error that gives no reason: a context line of the resolver's, or how a process ended. */
const NO_REASON = /^\s*(?:\.\.\. |process didn't exit successfully: )/;

/**
 * cargo's own error when rustc gave none (BB-129): `firstError` with what
 * cargo says under it (the resolver's reason, each `Caused by:` text), only
 * the last cause when all of it is too long to show; and the place cargo
 * gives (`--> Cargo.toml:19:11`), when that is inside the app. What a failed
 * build script printed is not among them (cargoOwnLines).
 */
function cargoError(stderr: string, firstError: string, root: string): Pick<RawVerifyDiagnostic, 'file' | 'line' | 'column' | 'message'> {
  const lines = cargoOwnLines(stderr);
  const at = lines.findIndex((l) => stripUnsafe(l) === firstError);
  const under = at < 0 ? [] : lines.slice(at + 1);
  const end = under.findIndex((l) => CARGO_SAYS.test(l));
  const parts = [[firstError]];
  let place: { file: string; line: number; column: number } | null = null;
  for (const line of end < 0 ? under : under.slice(0, end)) {
    const arrow = /^\s*--> (.+):(\d+):(\d+)$/.exec(line);
    if (arrow) place ??= { file: path.resolve(root, arrow[1]), line: Number(arrow[2]), column: Number(arrow[3]) };
    else if (line === 'Caused by:') parts.push([]);
    else if (line.trim() !== '' && !NO_REASON.test(line) && !isCargoProgress(line)) parts[parts.length - 1].push(stripUnsafe(line));
  }
  const said = parts.map((p) => p.join(' ')).filter(Boolean);
  const all = said.join(': ');
  // The root is shown as a relative path, so it takes no room.
  const long = all.split(root).join('').length > MESSAGE_CAP;
  const inside = place !== null && isInsideRel(path.relative(root, place.file));
  return { ...(place && inside ? place : { file: '', line: 0, column: 0 }), message: long && said.length > 1 ? `${firstError}: ${said[said.length - 1]}` : all };
}

/** cargo's words for a `-p <name>` that names no package of the build ("package ID specification `x` did not match any packages"). */
const UNKNOWN_PACKAGE = /\bdid not match any packages\b|\bmatched no packages\b/i;

export interface CleanFailure {
  /** CLI-003, CLI-011 or CLI-010 when the clean failed for the toolchain, the lock file, the network or a permission. */
  environment: CargoOutcome['environment'];
  /** cargo knows no package by a name the clean gave: the one failure a clean of the whole target answers. */
  unknownPackage: boolean;
  /** cargo's own first error line (its last line when none starts with "error"); null when the clean said nothing. */
  firstError: string | null;
}

/**
 * Reads the stderr of a `cargo clean --locked -p <crate> ...` that failed
 * (BB-034), with the rules of the build's own stderr: cargo refuses a clean
 * for a missing or stale Cargo.lock in the words it refuses the build with.
 */
export function parseCleanFailure(stderr: string, root: string): CleanFailure {
  const failure = stderrFailure(stderr, 'cargo clean failed', root);
  const environment = failure.environment;
  return { environment, unknownPackage: environment === null && UNKNOWN_PACKAGE.test(failure.all), firstError: failure.all === '' ? null : failure.firstError };
}

/** The file rustc names: from the workspace root cargo metadata gives (BB-148), else looked for from the app root up (rustFile). */
function spanFile(root: string, file: string, meta: CargoMeta | null | undefined): string {
  const from = meta?.workspaceRoot;
  if (from === undefined) return rustFile(root, file);
  return fileInside(root, [from], file) ?? path.resolve(from, file);
}

/** The most bin names an undecided build's finding lists; the rest are counted. */
const BINS_SHOWN = 8;

/**
 * Parses cargo's JSON stdout and its stderr into the verify outcome.
 *
 * `meta` is cargo's own answer about the workspace (cargo metadata), and the
 * executable is the bin it names (chooseBin, BB-061): default-run, else the
 * only bin, else the bin named after the package. Several bins and none of
 * these: no executable, and a VERIFY-002 that names them. Without `meta`
 * (cargo metadata gave no answer) the choice is the one verify had: the root
 * package's bin named after `crate`, else the first cargo printed.
 */
export function parseCargo(
  stdout: string,
  stderr: string,
  exitCode: number | null,
  root: string,
  crate?: string | null,
  signal?: NodeJS.Signals | null,
  meta?: CargoMeta | null,
): CargoOutcome {
  const out: CargoOutcome = { executable: null, findings: [], environment: null, rebuilt: 0 };
  const manifest = path.join(root, 'Cargo.toml');
  const bins: CargoMessage[] = [];
  const rustcOwn: string[] = [];
  /** rustc's errors with no code and no place, with what it printed of each. */
  const uncoded: Array<{ text: string; rendered: string[] }> = [];
  /** The first error that says what this machine is missing (BB-186, BB-188). */
  let machine: CargoOutcome['environment'] = null;
  const reusedManifests = new Set<string>();
  const builtManifests = new Set<string>();
  const pathManifests = new Set<string>();
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.startsWith('{')) continue;
    let msg: CargoMessage;
    try {
      msg = parseJson(line) as CargoMessage;
    } catch {
      continue;
    }
    if (msg.reason === 'compiler-artifact') {
      if (msg.fresh === false) out.rebuilt++;
      else if (msg.fresh === true && typeof msg.manifest_path === 'string') reusedManifests.add(msg.manifest_path);
      if (typeof msg.manifest_path === 'string' && builtManifests.size < BUILT_MANIFESTS) {
        builtManifests.add(msg.manifest_path);
        // `path+file:///…#name@1.0.0` since cargo 1.77, `name 1.0.0 (path+file:///…)` before.
        if (/(?:^|\()path\+file:/.test(msg.package_id ?? '')) pathManifests.add(msg.manifest_path);
      }
      if (msg.executable && msg.target?.kind?.includes('bin')) bins.push(msg);
    } else if (msg.reason === 'compiler-message' && msg.message?.level === 'error') {
      const text = msg.message.message ?? '';
      if (/^aborting due to/.test(text)) continue;
      // An error that points at no source is rustc's own (a linker that failed); any other may quote the project.
      if (!msg.message.spans?.length) {
        rustcOwn.push(text);
        (out.printed ??= []).push(msg.message.rendered ?? text);
      }
      const span = msg.message.spans?.find((s) => s.is_primary) ?? msg.message.spans?.[0];
      const rustc = msg.message.code?.code;
      const notes = (msg.message.children ?? []).flatMap((c) => (typeof c?.message === 'string' ? [stripUnsafe(c.message)] : []));
      const missing = missingFromMachine(stripUnsafe(text), notes, !span && !rustc);
      if (missing) {
        // Its finding would only repeat it (BB-186, BB-188).
        machine ??= missing;
        continue;
      }
      if (!span && !rustc) uncoded.push({ text, rendered: (msg.message.rendered ?? '').split(/\r?\n/).map(stripUnsafe) });
      out.findings.push({
        layer: 'rust',
        code: VERIFY_CARGO_FAILED,
        severity: 'error',
        file: span?.file_name ? spanFile(root, span.file_name, meta) : '',
        line: span?.line_start ?? 0,
        column: rustColumn(span),
        message: rustc ? `${rustc} ${text}` : text,
      });
    }
  }
  const choice = meta ? chooseBin(meta, root) : null;
  let pick: CargoMessage | undefined;
  if (choice === null) {
    const own = bins.filter((b) => sameFile(b.manifest_path, manifest));
    const pool = own.length ? own : bins.length === 1 ? bins : [];
    pick = pool.find((b) => crate && (b.target?.name === crate || b.target?.name === crate.replace(/-/g, '_'))) ?? pool[0];
  } else if (choice.kind === 'bin') {
    pick = bins.find((b) => sameFile(b.manifest_path, choice.manifest) && b.target?.name === choice.name);
  }
  out.executable = pick?.executable ?? null;
  if (out.executable !== null) out.reused = pick?.fresh === true;
  if (reusedManifests.size) out.reusedManifests = [...reusedManifests];
  if (builtManifests.size) out.builtManifests = [...builtManifests];
  if (pathManifests.size) out.pathManifests = [...pathManifests];

  if (exitCode === null) {
    // Stopped by a signal: whatever it printed last is no Rust error, and it built nothing to run.
    out.executable = null;
    out.findings.push({
      layer: 'rust',
      code: VERIFY_CARGO_FAILED,
      severity: 'error',
      file: '',
      line: 0,
      column: 0,
      message: `cargo build was stopped by ${signal ?? 'a signal'} before it finished; it reported no Rust error`,
    });
    return out;
  }
  if (exitCode !== 0) {
    const sig = statedSignal(stderr, rustcOwn);
    if (sig) {
      // Out of memory or killed: what rustc or the linker printed before it died is no finding about the code.
      out.executable = null;
      out.findings = [];
      out.environment = { code: 'CLI-014', message: `a process cargo build ran (rustc or the linker) was stopped by ${sig}, a signal verify did not send (out of memory or killed)` };
      return out;
    }
  }
  if (exitCode !== 0) {
    const failure = stderrFailure(stderr, 'cargo build failed', root);
    out.environment = failure.environment ?? machine;
    for (const error of uncoded) out.environment ??= machineEnvironment(error.text, [...error.rendered, error.text], root);
    // Every error with no place is the machine's then; one with a place is the code's, and stays.
    if (out.environment) out.findings = out.findings.filter((d) => d.file !== '');
    else if (out.findings.length === 0) out.findings.push({ layer: 'rust', code: VERIFY_CARGO_FAILED, severity: 'error', ...cargoError(stderr, failure.firstError, root) });
  }
  if (exitCode === 0 && out.findings.length === 0 && choice?.kind === 'none' && choice.bins.length > 1) {
    // Several bins and no default: any one of them may be a tool, so none is run (BB-061).
    const names = choice.bins.slice(0, BINS_SHOWN).map((b) => projectText(b, 80)).join(', ');
    const more = choice.bins.length > BINS_SHOWN ? ` and ${choice.bins.length - BINS_SHOWN} more` : '';
    out.undecided = [...choice.bins];
    out.findings.push({
      layer: 'rust',
      code: VERIFY_CARGO_FAILED,
      severity: 'error',
      file: '',
      line: 0,
      column: 0,
      // The bin targets cargo metadata names: one behind required-features is among them, and cargo did not build it.
      message: `cargo names ${choice.bins.length} bin targets (${names}${more}) and Cargo.toml names no default among them, so verify ran none; set default-run in [package] of Cargo.toml to the server's binary`,
    });
  }
  return out;
}

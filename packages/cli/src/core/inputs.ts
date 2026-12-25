// The inputs of a verify run, for stale:true (plan §5 step 5; BB-063).
//
// An input is a file a step of the run reads, and it changed when its content
// did (its size and a hash of its bytes, as fileStamp compares the manifest):
// - the frontend build reads the files under the npm folder, outside
//   node_modules, the build's own output and the working folders an
//   interrupted build leaves beside it; and the files outside it that the
//   pages' imports lead to, with the package.json and tsconfig.json files that
//   lead there (BB-290): see frontendFiles. Of these, only a change after the
//   build has ended counts: a monorepo's build script often builds the shared
//   package first (runChanges);
// - the cargo step reads Cargo.toml, Cargo.lock, build.rs, the cargo config
//   and the sources cargo's own record names: the dep-info of the root crate's
//   targets (target/debug/<name>.d lists every source and include file rustc
//   read), and every .rs file in the tree outside the npm folder: they stand
//   in until a first build has written the dep-info, and after it they hold
//   a source made while verify ran. That is wider than the dep-info, to the
//   safe side: stale by name, never a false done. Another git worktree inside
//   the app and any cargo target folder are left out (BB-291): what is in them
//   is an input only where the dep-info names it.
// A folder link is followed, and what is left out is decided by the real
// path: see snapshotInputs.
// A file a child of the run writes beside its sources (a log, a database in
// the app root) is not an input, and a file rewritten with the same bytes did
// not change. A build that writes new bytes into a file under the npm folder
// on every run stays stale, by name: verify cannot tell that from an edit made
// while it ran.

import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { cargoTargetDir, crateArtifacts, depInfoTarget } from './cargo.js';
import { appImports } from './app-imports.js';
import { BUILD_FILE_CAP, entriesUnknown, pagesUnread, parseBuildConfig } from './entries.js';
import { inNodeModules, linkedPackages, realOrNull } from './linked-packages.js';
import { LINT_FILE_CAP, reactiveReadsFrom } from './lint.js';
import { CONFIG_FILE_CAP, readRegular, readRegularBytes } from './project.js';

/** What tells one content of an input from another. */
export interface InputStamp {
  size: number;
  hash: string;
  /** Set when only the dep-info, or an import of the pages, names the file: nothing else would have found it before that did. */
  listed?: true;
  /** Set on a file outside the npm folder that is an input by the pages' imports. */
  outside?: true;
}
export type InputSnapshot = Map<string, InputStamp>;

/** Which steps the run has, and so which files are its inputs. */
export interface InputSources {
  /** The npm folder (admin/ in a stack app, the root in a TypeScript-only one): the frontend build's inputs. */
  npmDir?: string;
  /** False when the run has no cargo step (verify build, a TypeScript-only app). */
  rust?: boolean;
  /** The environment cargo runs in, which says where its dep-info is; without it no dep-info is read. */
  env?: NodeJS.ProcessEnv;
  /** Told each place from which the pages' imports could not be followed out of the npm folder; line 0 is the file as a whole. */
  unwatched?: (at: Unwatched) => void;
}

export interface Unwatched {
  file: string;
  line: number;
  column: number;
}

/** Folders that hold no input wherever they are: installed packages and tool state. */
const NEVER = new Set(['node_modules', '.git', '.forma']);
const SNAPSHOT_CAP = 50_000;
/** The most of one input hashed; a larger file is told apart by its size and mtime. */
const HASH_CAP = 64 * 1024 * 1024;
/** The most of one dep-info file read (as cargo.ts reads it). */
const DEP_INFO_CAP = 16 * 1024 * 1024;
/** The files cargo reads in the app root besides the sources. */
const CARGO_FILES = ['Cargo.toml', 'Cargo.lock', 'build.rs', '.cargo/config.toml', '.cargo/config'];

/** A folder @getforma/build works in beside its output folder (packages/build/src/output.ts): an interrupted build leaves it, the next removes it. */
const BUILD_WORKING = /^\.(.+)\.forma-(?:staging|previous)-\d+-[0-9a-f]{8}$/;

/** Whether a path from the npm folder is in a working folder of the build, whatever its output folder is. */
export function inBuildWorking(rel: string): boolean {
  return rel.split(path.sep).some((part) => BUILD_WORKING.test(part));
}

const under = (dir: string, file: string): boolean => {
  const rel = path.relative(dir, file);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

/** The most read of a file that only marks a folder. */
const MARK_CAP = 64 * 1024;
const marked = (file: string, mark: RegExp): boolean => {
  const read = readRegular(file, MARK_CAP);
  return read.ok && mark.test(read.text);
};
/** Whether a folder is the root of a git worktree beside the main one, another checkout: a submodule's .git leads to .git/modules/. */
const isWorktree = (dir: string): boolean => marked(path.join(dir, '.git'), /^gitdir:.*\.git[\\/]worktrees[\\/]/);
/** Whether a folder is one that cargo builds into, by the tag it writes there. */
const isCargoTarget = (dir: string): boolean => marked(path.join(dir, 'CACHEDIR.TAG'), /^Signature: 8a477f597d28d172789f06886806bc55[^]*\bcargo\b/);

/**
 * The files a cargo dep-info text names after each target
 * (`<target>: <file> <file> ...`, a space in a path written "\ ").
 */
export function depInfoFiles(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('#')) continue;
    const target = depInfoTarget(line);
    if (target === null) continue;
    const rest = line.slice(target.replace(/ /g, '\\ ').length + 1);
    for (const m of rest.match(/(?:\\ |\S)+/g) ?? []) out.push(m.replace(/\\ /g, ' '));
  }
  return out;
}

/**
 * What the dep-info of the root crate's targets names, with the folders cargo
 * writes to; `files` is null when there is no dep-info to read (no build yet,
 * a target folder that cannot be worked out, relative paths).
 */
function cargoRecord(root: string, env: NodeJS.ProcessEnv | undefined): { files: string[] | null; writes: string[] } {
  if (!env) return { files: null, writes: [] };
  const target = cargoTargetDir(root, env);
  if ('unknown' in target) return { files: null, writes: [] };
  const debugDir = path.join(target.dir, target.sub, 'debug');
  let names: string[] = [];
  try {
    const toml = readRegular(path.join(root, 'Cargo.toml'), CONFIG_FILE_CAP);
    if (toml.ok) names = crateArtifacts(root, toml.text);
  } catch {
    // Not read: no names, so the .rs files stand in.
  }
  let files: string[] | null = null;
  for (const name of new Set(names)) {
    const read = readRegular(path.join(debugDir, `${name}.d`), DEP_INFO_CAP);
    if (!read.ok) continue;
    const listed = depInfoFiles(read.text).filter((f) => path.isAbsolute(f));
    if (listed.length) (files ??= []).push(...listed);
  }
  return { files, writes: [target.dir, debugDir] };
}

/**
 * The real path of `p`, also when its last segments are not there yet (an
 * output folder before the first build): the nearest folder that exists is
 * resolved and the rest is joined on.
 */
function realish(p: string): string {
  const rest: string[] = [];
  for (let at = p; ; ) {
    try {
      return path.join(realpathSync.native(at), ...rest);
    } catch {
      const up = path.dirname(at);
      if (up === at) return p;
      rest.unshift(path.basename(at));
      at = up;
    }
  }
}

/**
 * Those of the folders cargo writes that hold no input (BB-150): each is left
 * out whole, but for one that is the app root, or holds it, its src/ or its
 * npm folder.
 */
function holdNoInput(root: string, npmDir: string | undefined, folders: readonly string[]): string[] {
  const inputs = [root, path.join(root, 'src'), npmDir ?? root].map(realish);
  return folders.filter((dir) => !inputs.some((input) => under(realish(dir), input)));
}

/** The changed inputs without those in a folder cargo says it writes (cargo metadata, BB-150). */
export function outsideCargo(changed: readonly string[], project: { root: string; npmDir: string }, folders: readonly string[]): string[] {
  const left = holdNoInput(project.root, project.npmDir, folders).map(realish);
  return changed.filter((file) => !left.some((dir) => under(dir, realish(file))));
}

const SCRIPT = /\.[cm]?[jt]sx?$/;
const CSS_IMPORT = /@import\s+(?:url\(\s*)?["']?([^"'\s);]+)/g;
const CSS_IN_BUILD_TS = /["'`]([^"'`\n]+\.css)["'`]/g;

/**
 * The files that the frontend build reads by the imports of the app, by real
 * path, for their stamps alone: from build.ts and the entries it declares, or
 * from every script in `own` (the files of the npm folder) where it does not
 * say them. An installed package's are not among them. They are followed
 * wherever they lead, so the walk is given the file system's root for its own.
 */
function frontendFiles(npmDir: string, own: readonly string[], each: () => void, unwatched: (at: Unwatched) => void): Set<string> {
  const files = new Set<string>();
  const root = path.parse(npmDir).root;
  const leads = appImports(root, linkedPackages({ root, npmDir }));
  const buildTs = path.join(npmDir, 'build.ts');
  const read = readRegular(buildTs, BUILD_FILE_CAP);
  const config = read.ok ? parseBuildConfig(read.text, buildTs, () => []) : null;
  const known = config !== null && entriesUnknown(config) === null && pagesUnread(config).length === 0;
  const entries = known
    ? [...config.entryPoints.map((e) => e.entry), ...Object.values(config.ssrEntryPoints), ...(config.navigationClients ?? []).map((n) => n.client)].map((entry) => path.resolve(npmDir, entry))
    : own.filter((file) => SCRIPT.test(file));
  const whole = (file: string) => unwatched({ file, line: 0, column: 0 });
  for (const entry of new Set([buildTs, ...entries])) {
    const real = realOrNull(entry);
    if (real === null || files.has(real)) continue;
    reactiveReadsFrom(real, root, {
      onFile: (file) => {
        each();
        files.add(file);
      },
      onPattern: (file, { start, ...at }) => {
        const folder = path.resolve(path.dirname(realish(file)), start.slice(0, start.lastIndexOf('/') + 1));
        if (!under(npmDir, folder)) unwatched({ file, ...at });
      },
      onNowhere: whole,
      onUnparsed: whole,
      onUnread: (file) => whole(file),
      onOutside: whole,
      onBound: () => whole(entry),
    }, undefined, leads);
  }
  // A style sheet's own imports: of those that the pages import, that build.ts names, and that are in the npm folder.
  const sheets = [...files, ...own].filter((file) => file.endsWith('.css'));
  if (read.ok) sheets.push(...[...read.text.matchAll(CSS_IN_BUILD_TS)].map((m) => path.resolve(npmDir, m[1])));
  const followed = new Set<string>();
  for (let sheet = sheets.pop(); sheet !== undefined; sheet = sheets.pop()) {
    const real = realOrNull(sheet);
    if (real === null || followed.has(real) || inNodeModules(real)) continue;
    followed.add(real);
    files.add(real);
    each();
    const text = readRegular(real, LINT_FILE_CAP);
    for (const [, name] of text.ok ? text.text.matchAll(CSS_IMPORT) : []) {
      const lead = leads(path.dirname(real), name);
      if (lead !== null && 'file' in lead && lead.file.endsWith('.css')) sheets.push(lead.file);
    }
  }
  for (const file of leads.configsRead()) {
    const real = realOrNull(file);
    if (real !== null && !inNodeModules(real)) files.add(real);
  }
  return files;
}

/**
 * The stamp of every input as it is now. `skip` is what the run itself
 * writes (the build's output folder, its diagnostics JSON).
 *
 * The walk follows a link, so what is left out is decided by the real path
 * as well as by the path as spelled, and a folder is walked once: a link
 * that leads back to an ancestor (admin/up -> the app root) ends at its
 * first turn and never reaches the output or target/ under another spelling.
 * A file is stamped once, under its own name before a link's. `each` is called
 * at each name on the way: it may end the process (BB-122).
 */
export function snapshotInputs(root: string, skip: readonly string[] = [], sources: InputSources = {}, each: () => void = () => {}): InputSnapshot {
  const out: InputSnapshot = new Map();
  const base = path.resolve(root);
  const record = sources.rust === false ? { files: null, writes: [] } : cargoRecord(base, sources.env);
  // Written by the run, never read as a source: the output, cargo's target and verify's own files under target/.
  const written = [...skip.map((s) => path.resolve(s)), path.join(base, 'target'), ...holdNoInput(base, sources.npmDir, record.writes)];
  const writtenReal = written.map(realish);
  /** Whether `file` is the build's working folder beside one of `outputs` (BB-089). */
  const working = (outputs: readonly string[], file: string) => {
    const m = BUILD_WORKING.exec(path.basename(file));
    return m !== null && outputs.includes(path.join(path.dirname(file), m[1]));
  };
  const isWritten = (file: string, real: string) =>
    written.some((w) => under(w, file)) || writtenReal.some((w) => under(w, real)) || working(written, file) || working(writtenReal, real);
  /** The real path of every file stamped: one reached again through a link is the same input. */
  const stamped = new Set<string>();
  const add = (file: string, real: string, listed: boolean, outside = false) => {
    each();
    if (out.size >= SNAPSHOT_CAP || out.has(file) || stamped.has(real) || isWritten(file, real)) return;
    // The bounded read: a regular file only, so a FIFO at an input's name is never opened to block (BB-026).
    const read = readRegularBytes(file, HASH_CAP);
    let stamp: InputStamp;
    if (read.ok) stamp = { size: read.bytes.length, hash: createHash('sha256').update(read.bytes).digest('hex') };
    else if (read.why === 'too-large') {
      try {
        const s = statSync(file);
        stamp = { size: s.size, hash: `mtime ${s.mtimeMs}` };
      } catch {
        return;
      }
    } else return; // Gone or not a regular file: not stamped, so a file that was there before counts as changed.
    stamped.add(real);
    out.set(file, { ...stamp, ...(listed ? { listed: true } : {}), ...(outside ? { outside: true } : {}) });
  };
  const walk = (start: string, take: (file: string) => boolean, leave: readonly string[], notInput: (dir: string) => boolean) => {
    const realStart = realish(start);
    const leaveReal = leave.map(realish);
    const walked = new Set<string>();
    const visit = (dir: string, realDir: string) => {
      walked.add(realDir);
      let names: string[];
      try {
        names = readdirSync(dir).sort();
      } catch {
        return;
      }
      for (const name of names) {
        if (out.size >= SNAPSHOT_CAP) return;
        if (NEVER.has(name)) continue;
        each();
        const p = path.join(dir, name);
        let real = path.join(realDir, name);
        let linked = false;
        let isDir: boolean;
        try {
          linked = lstatSync(p).isSymbolicLink();
          if (linked) real = realpathSync.native(p);
          isDir = statSync(p).isDirectory();
        } catch {
          continue; // Gone, or a link to nothing.
        }
        if (isWritten(p, real) || leaveReal.some((l) => under(l, real))) continue;
        // A link into the folder being walked adds nothing: what it leads to
        // is an input under its own name, or is left out by a rule above
        // (node_modules, the output).
        if (linked && under(realStart, real)) continue;
        if (!isDir) {
          if (take(p)) add(p, real, false);
          continue;
        }
        // Any other folder is walked once, so a loop ends at its first turn.
        if (walked.has(real) || notInput(p)) continue;
        visit(p, real);
      }
    };
    visit(start, realStart);
  };
  const npmDir = sources.npmDir ? path.resolve(sources.npmDir) : null;
  if (sources.rust !== false) {
    for (const rel of CARGO_FILES) {
      const file = path.join(base, ...rel.split('/'));
      add(file, realish(file), false);
    }
    // Every .rs file outside the npm folder, with or without a dep-info:
    // they stand in until a build has written it, and a source made while
    // verify ran is among them before the dep-info names it.
    walk(base, (file) => file.endsWith('.rs'), npmDir && npmDir !== base ? [npmDir] : [], (dir) => isWorktree(dir) || isCargoTarget(dir));
  }
  // After the cargo step's files, so that one the npm folder reaches through a link keeps its own name.
  if (npmDir) walk(npmDir, () => true, [], isWorktree);
  // cargo and the imports name a file by the root's real path: under a root spelled through a link it is the same file.
  const realBase = realish(base);
  const addListed = (file: string, outside = false) => add(realBase !== base && under(realBase, file) ? path.join(base, path.relative(realBase, file)) : file, file, true, outside);
  if (npmDir) {
    const real = realish(npmDir);
    for (const file of frontendFiles(real, [...out.keys()].filter((f) => under(npmDir, f)), each, sources.unwatched ?? (() => {}))) addListed(file, !under(real, file));
  }
  if (sources.rust !== false) for (const listed of record.files ?? []) addListed(path.normalize(listed));
  return out;
}

/**
 * The inputs whose content differs between two snapshots, in name order: a
 * file that is new, gone or of another size or hash. A file only the dep-info
 * names counts when both snapshots hold it, or when it was deleted: one the
 * first build's dep-info brought in has no earlier stamp to compare.
 */
export function changedInputs(before: InputSnapshot, after: InputSnapshot): string[] {
  const changed: string[] = [];
  for (const [file, stamp] of after) {
    const was = before.get(file);
    if (!was ? !stamp.listed : was.size !== stamp.size || was.hash !== stamp.hash) changed.push(file);
  }
  for (const [file, stamp] of before) {
    if (!after.has(file) && (!stamp.listed || !existsSync(file))) changed.push(file);
  }
  return changed.sort();
}

/**
 * What changed in a run, by its snapshots before it, when the frontend build
 * had ended (null when it did not end) and after it. A file outside the npm
 * folder that changed while the build ran may be the build's own work: it is in
 * `duringBuild`, and in `changed` only when it changed after that (BB-290).
 */
export function runChanges(before: InputSnapshot, built: InputSnapshot | null, after: InputSnapshot): { changed: string[]; duringBuild: string[] } {
  const ended = built ?? after;
  const outside = (file: string) => [after, ended, before].some((snapshot) => snapshot.get(file)?.outside === true);
  const changed = [...changedInputs(before, after).filter((file) => !outside(file)), ...changedInputs(ended, after).filter(outside)].sort();
  return { changed, duringBuild: changedInputs(before, ended).filter((file) => outside(file) && !changed.includes(file)) };
}

export function inputsChanged(before: InputSnapshot, after: InputSnapshot): boolean {
  return changedInputs(before, after).length > 0;
}

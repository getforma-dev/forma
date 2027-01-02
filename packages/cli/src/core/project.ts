// Project discovery and path containment (plan §4, "Project modes").
//
// The nearest Forma app upward (BB-157). Stack mode: a Cargo.toml beside an
// admin/package.json, with a sign of Forma in either; the npm packages live
// under admin/. TS-only mode: a package.json that depends on @getforma/core,
// not inside the admin/ of a stack app; the npm packages live beside it.
// Neither: the nearest Cargo.toml beside an admin/package.json, then CLI-003.

import { closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readdirSync, readlinkSync, readSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { CARGO_LOCK_CAP, crateFolders, readToml, type TomlTable, type TomlValue } from './cargo.js';
import { CliRefusal, isPermissionError } from './codes.js';
import { ADMIN_LINKED, ADMIN_LINKED_NEXT, adminLinked, isAdmin, linksNote, moduleLinks, unlinkCommand } from './install-links.js';
import { parseJson } from './json.js';
import { lacksMember, lockIncomplete } from './npm-lock.js';
import { isInsideRel, projectText, quoteArg } from './render.js';
import { installedAbove, isYarn1, lockAccepts, npxCli, packageManager, plugAndPlayStep } from './versions.js';

export type ProjectMode = 'stack' | 'ts-only';

export interface Project {
  /** Real path of the app root: the stack directory, or the TS-only package directory. */
  root: string;
  mode: ProjectMode;
  /** Real path of the directory whose node_modules holds the Forma packages. */
  npmDir: string;
}

/** Cap on a path a refusal echoes (a cwd, a target): quoted through quoteArg (BB-043). */
const PATH_ECHO_CAP = 200;

/** The line that starts a new app: forma new, since npm install breaks an app that create-app 3.2.0 made (BB-319). */
export const createAppLine = (): string => npxCli('new <name> --template minimal');

/**
 * The next line for a command that needs a Forma Stack app and found a
 * TS-only package (BB-057): `npm ci`, CLI-003's default, cannot clear that.
 */
export const stackAppLine = (): string => `cd to a Forma Stack app root (Cargo.toml beside admin/package.json), or create one: ${createAppLine()}`;

function isFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

/**
 * The verb of every npm install line for the app: npm ci needs a lockfile in
 * the folder where npm installs (BB-207, BB-273), and one that agrees with
 * package.json (BB-251).
 */
export function npmInstallVerb(npmDir: string): 'ci' | 'install' {
  return ['package-lock.json', 'npm-shrinkwrap.json'].some((name) => isFile(path.join(npmDir, name))) && !lockDisagrees(npmDir) ? 'ci' : 'install';
}

/** The lines of an .npmrc that leave a kind of dependency out. npm takes a key without a value as true, and what follows a `;` or `#` as a comment. */
const NPMRC_OMITS = {
  dev: /^[ \t]*(?:omit(?:\[\])?[ \t]*=[ \t]*"?dev"?|production(?:[ \t]*=[ \t]*"?true"?)?)[ \t]*(?:[;#].*)?\r?$/m,
  optional: /^[ \t]*(?:omit(?:\[\])?[ \t]*=[ \t]*"?optional"?|optional[ \t]*=[ \t]*"?false"?)[ \t]*(?:[;#].*)?\r?$/m,
};

/** The text of a file of npm's below the app's npm folder; null when it is not there or was not read. */
function npmFile(npmDir: string, name: string, cap: number): string | null {
  try {
    const read = readContained(npmDir, path.join(npmDir, name), cap);
    return read.ok ? read.text : null;
  } catch {
    // The folder itself is gone.
    return null;
  }
}

/** The lockfile that npm reads in the app's npm folder; null when forma cannot read it, or it has no entry of the app itself, as npm writes one. */
export function npmLock(npmDir: string): unknown {
  const read = (name: string) => parseJson(npmFile(npmDir, name, CARGO_LOCK_CAP) ?? 'null');
  try {
    const lock = read('npm-shrinkwrap.json') ?? read('package-lock.json');
    return lock?.packages?.[''] === undefined ? null : lock;
  } catch {
    return null;
  }
}

/** Whether the lockfile that npm reads was read, and is no JSON object: merge markers, an empty file, one cut short (BB-262). */
function lockIsNotJson(npmDir: string): boolean {
  const name = ['npm-shrinkwrap.json', 'package-lock.json'].find((file) => isFile(path.join(npmDir, file)));
  const text = name === undefined ? null : npmFile(npmDir, name, CARGO_LOCK_CAP);
  if (text === null) return false;
  try {
    const lock: unknown = parseJson(text);
    return lock === null || typeof lock !== 'object' || Array.isArray(lock);
  } catch {
    return true;
  }
}

/**
 * Whether npm refuses npm ci in the app's npm folder (BB-251): its lockfile
 * is no JSON object, or does not hold a package that package.json declares, at
 * a version in its range, or is not complete below those (BB-263). One that
 * npmLock does not give else is not known to.
 */
function lockDisagrees(npmDir: string): boolean {
  if (lockIsNotJson(npmDir)) return true;
  const lock = npmLock(npmDir) as { packages: Record<string, { peerDependencies?: Record<string, unknown> }> } | null;
  if (lock === null) return false;
  const manifest = (folder: string) => parseJson(npmFile(npmDir, path.join(folder, 'package.json'), CONFIG_FILE_CAP) ?? 'null');
  try {
    const pkg = manifest('');
    // npm installs an app's own peers too, unless it was told not to (legacy-peer-deps): then the lockfile declares them alone.
    const settled = lock.packages[''].peerDependencies ?? {};
    const peers = Object.entries(pkg.peerDependencies ?? {}).filter(([name, range]) => pkg.peerDependenciesMeta?.[name]?.optional !== true && settled[name] !== range);
    // npm takes the last of these that names a package.
    const declared = { ...Object.fromEntries(peers), ...pkg.dependencies, ...pkg.optionalDependencies, ...pkg.devDependencies };
    return Object.entries(declared).some(([name, range]) => !lockAccepts(lock, name, String(range))) || lockIncomplete(lock.packages, Object.keys({ ...pkg.peerDependencies, ...declared }), pkg.overrides, manifest) || lacksMember(lock.packages, npmDir, pkg.workspaces);
  } catch {
    // package.json is not JSON, or not of npm's shape: npm's own words on it are what helps.
    return false;
  }
}

/** Whether a package lock names a dev dependency; null when it is not there or was not read. */
function locksDev(npmDir: string, name: string): boolean | null {
  const text = npmFile(npmDir, name, CARGO_LOCK_CAP);
  if (text === null) return null;
  try {
    // Lockfile versions 2 and 3 have `packages`; version 1 has `dependencies` alone.
    const doc = parseJson(text) as Record<string, Record<string, { dev?: unknown } | null> | undefined> | null;
    return Object.values({ ...doc?.dependencies, ...doc?.packages }).some((entry) => entry?.dev === true);
  } catch {
    return null;
  }
}

/** Whether npm leaves a kind of dependency out where forma runs: see includeDev. */
function omits(kind: keyof typeof NPMRC_OMITS, npmDir: string, env: NodeJS.ProcessEnv): boolean {
  // npm reads its own variables in any letter case, and a list with a blank line between its items.
  const own = new Map(Object.entries(env).map(([name, value = '']) => [name.toLowerCase(), value.toLowerCase()]));
  const names = (key: string) => (own.get(key) ?? '').split(/\s+/).includes(kind);
  if (names('npm_config_include')) return false; // It wins over every other sign.
  if (names('npm_config_omit') || NPMRC_OMITS[kind].test(npmFile(npmDir, '.npmrc', CONFIG_FILE_CAP) ?? '')) return true;
  if (kind === 'optional') return own.get('npm_config_optional') === 'false';
  const production = own.get('npm_config_production');
  if (production === 'true' || (env.NODE_ENV === 'production' && production !== 'false')) return true;
  return locksDev(npmDir, 'node_modules/.package-lock.json') === false && (locksDev(npmDir, 'npm-shrinkwrap.json') ?? locksDev(npmDir, 'package-lock.json')) === true;
}

/**
 * What the end of every npm install line that forma prints for the app needs
 * (BB-240, BB-250): ` --include=dev` where npm leaves dev dependencies out,
 * since Forma's build, compiler and CLI are such, ` --include=optional` where
 * it leaves out optional ones, since esbuild's program is one, and nothing
 * elsewhere. Any one sign is enough: npm's own settings in the environment or
 * in the .npmrc beside the app's package.json. For dev also NODE_ENV=production,
 * or the last install, when npm's record of it in node_modules has no dev
 * dependency and the app's lockfile has some.
 */
export function includeDev(npmDir: string, env: NodeJS.ProcessEnv = process.env): string {
  return (['dev', 'optional'] as const).map((kind) => (omits(kind, npmDir, env) ? ` --include=${kind}` : '')).join('');
}

/** Why a line ends with the flags that includeDev gave, as CLI-003 says it at the end of its message; empty for none. */
export function leftOut(flags: string): string {
  const kinds = flags.split(' --include=').slice(1);
  return kinds.length === 0 ? '' : ` (npm can leave out ${kinds.join(' and ')} dependencies)`;
}

/** Whether a package.json declares a package `wanted` takes; null when the file is not a JSON object that can be read. */
export function declaresPackage(packageJson: string, wanted: (name: string) => boolean): boolean | null {
  const read = readJsonFile(packageJson);
  if (!read.ok) return null;
  const pkg = read.value;
  if (pkg === null || typeof pkg !== 'object' || Array.isArray(pkg)) return null;
  return ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'].some((field) => {
    const deps = (pkg as Record<string, unknown>)[field];
    return deps !== null && typeof deps === 'object' && Object.keys(deps).some(wanted);
  });
}

/** The Cargo.toml in `dir`; null when there is none, or it cannot be read. */
function cargoToml(dir: string): TomlTable | null {
  const read = readContained(dir, path.join(dir, 'Cargo.toml'), CONFIG_FILE_CAP);
  return read.ok ? readToml(read.text) : null;
}

/** The Forma crate a Cargo.toml names, forma-server first; null when it names none. */
function formaCrate(doc: TomlTable | null): string | null {
  const tables: TomlValue[] = [doc];
  const named = new Set<TomlValue>();
  for (const table of tables) {
    if (typeof table !== 'object' || table === null || Array.isArray(table)) continue;
    for (const [key, value] of Object.entries(table)) {
      tables.push(value);
      named.add(key === 'package' ? value : key);
    }
  }
  return ['forma-server', 'forma-ir'].find((crate) => named.has(crate)) ?? null;
}

function ancestors(start: string): string[] {
  const out: string[] = [];
  let dir = start;
  for (;;) {
    out.push(dir);
    const parent = path.dirname(dir);
    if (parent === dir) return out;
    dir = parent;
  }
}

/**
 * Stands in for the working directory when process.cwd() fails because the
 * folder was deleted (BB-001). findProject and realWorkingDir refuse it with
 * CLI-003, so commands that need no folder (--version, docs, explain) answer.
 */
export const MISSING_CWD = '\0forma:working-folder-missing';

/** process.cwd(), or MISSING_CWD when the working folder no longer exists. */
export function currentDir(): string {
  try {
    return process.cwd();
  } catch {
    return MISSING_CWD;
  }
}

/**
 * Moves the process out of the folder it was launched in, into `dir` (the
 * app's npm directory), and reports whether it did (BB-031). A long-running
 * read-only command must not depend on the launch folder staying: esbuild
 * captures process.cwd() when it is loaded and starts its service child, and
 * the child of its sync worker, in that folder, so a folder deleted meanwhile
 * makes the spawn fail (ENOENT) or the sync call wait for good. Path arguments
 * are resolved against the launch folder's string before this, never against
 * process.cwd(). Only a door that is the process itself calls it.
 */
export function leaveLaunchFolder(dir: string): boolean {
  try {
    process.chdir(dir);
    return true;
  } catch {
    // The target is gone or this is a worker thread: the process stays where it is.
    return false;
  }
}

function missingCwd(next: string[], message = 'No Forma app found: the working folder no longer exists'): CliRefusal {
  return new CliRefusal('CLI-003', message, next);
}

/**
 * The working folder exists but the system will not resolve it: a folder on
 * the way to it has no search permission. That is CLI-019 (D62c), not
 * CLI-003's "does not exist" (BB-037's class).
 */
function unreadableCwd(): CliRefusal {
  return new CliRefusal('CLI-019', 'forma cannot read the working folder, or a folder above it');
}

/**
 * The real path of the working folder `cwd`; CLI-003 when it is gone.
 * `message` is for a command that needs the folder but no app in it (forma
 * new): it says what the command wanted there.
 */
export function realWorkingDir(cwd: string, next: string[], message?: string): string {
  if (cwd === MISSING_CWD) throw missingCwd(next, message);
  try {
    return realpathSync.native(cwd);
  } catch (err) {
    if (isPermissionError(err)) throw unreadableCwd();
    throw missingCwd(next, message);
  }
}

/** Whether `dir` has the shape of a Forma Stack app's root: a Cargo.toml beside admin/package.json. */
function isStackRoot(dir: string): boolean {
  return isFile(path.join(dir, 'Cargo.toml')) && isFile(path.join(dir, 'admin', 'package.json'));
}

/** Whether `dir` has that shape and a sign of Forma (BB-157): an @getforma package in admin/package.json (or one that cannot be parsed), or a Forma crate in Cargo.toml. */
function isFormaStack(dir: string): boolean {
  return isStackRoot(dir) && (declaresPackage(path.join(dir, 'admin', 'package.json'), (name) => name.startsWith('@getforma/')) !== false || formaCrate(cargoToml(dir)) !== null);
}

/** Whether the path `dir` is the folder whose real path is `real`. */
function sameFolder(dir: string, real: string): boolean {
  try {
    return realpathSync.native(dir) === real;
  } catch {
    return false;
  }
}

/** The Forma Stack app whose folder, outside its admin/, holds this TypeScript-only app; null when there is none (BB-157). */
export function stackAround(project: Project): string | null {
  return project.mode === 'stack' ? null : (ancestors(project.root).slice(1).find(isFormaStack) ?? null);
}

/** What `command`, which needs a Forma Stack app, says in this TypeScript-only one; its next line is stackAppLine (BB-057). */
export function needsStackApp(command: string, project: Project): string {
  const why = stackAround(project) === null ? 'no Cargo.toml beside admin/package.json above this folder' : 'this folder is in a TypeScript-only app inside one';
  return `${command} needs a Forma Stack app: ${why}`;
}

/** What an answer about a TypeScript-only app says of the Stack app around it. */
export const INSIDE_STACK_INFO = "this package is a TypeScript-only app inside a Forma Stack app; this answer is not about that app's admin/ or its server";

/** The most folders beside and below a TypeScript-only app that serverNear looks into. */
const NEAR_FOLDERS = 64;

/** The folders directly in `dir`; a link is none of them. */
function subfolders(dir: string): string[] {
  try {
    const entries = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules');
    return entries.map((e) => path.join(dir, e.name)).sort();
  } catch {
    return [];
  }
}

/** Whether the Cargo.toml in `dir` may name a Forma crate for the Forma Stack apps of its workspace only: it has no package, and one of its members is such an app, or they cannot be listed. */
function forStackMembers(dir: string, doc: TomlTable | null): boolean {
  if (doc === null || doc.package !== undefined) return false;
  const notRead: string[] = [];
  const members = crateFolders(dir, doc, notRead).slice(0, NEAR_FOLDERS);
  return notRead.length > 0 || members.some((member) => {
    try {
      return isFormaStack(containedPath(dir, member));
    } catch {
      // It leads out of the workspace's folder: not looked at.
      return false;
    }
  });
}

/**
 * The folders near a TypeScript-only app that serverNear looks into: up to
 * four above it, no further than the repository's root, then those directly
 * in the app's folder and in its parent, at most NEAR_FOLDERS.
 */
function nearFolders(root: string): string[] {
  const above: string[] = [];
  for (let dir = root; above.length < 4 && !existsSync(path.join(dir, '.git')) && path.dirname(dir) !== dir; dir = path.dirname(dir)) above.push(path.dirname(dir));
  const beside = [root, ...above.slice(0, 1)].flatMap(subfolders).slice(0, NEAR_FOLDERS);
  return [...above, ...beside];
}

/**
 * The line about a Rust server of this TypeScript-only app's, which forma does
 * not build (BB-156); null when there is none. `sure` is false when the server
 * may be a Forma Stack app's: that is an info line, never an error. It is looked for in the app's
 * folder and those above it, up to the repository's root and at most four, and
 * in the folders directly in the app's and in its parent. Another app's is not
 * this one's: a Cargo.toml beside an admin/package.json, or any crate where a
 * Forma Stack app is around this one.
 */
export function serverNear(project: Project): { line: string; sure: boolean } | null {
  if (project.mode === 'stack' || stackAround(project) !== null) return null;
  const { root } = project;
  let maybe: { line: string; sure: boolean } | null = null;
  for (const dir of [root, ...nearFolders(root)]) {
    let crate: string | null = null;
    let sure = false;
    try {
      // One whose admin/ is this package is this app's, not another's (BB-194).
      const doc = isStackRoot(dir) && !sameFolder(path.join(dir, 'admin'), root) ? null : cargoToml(dir);
      crate = formaCrate(doc);
      sure = crate !== null && !forStackMembers(dir, doc);
    } catch {
      // The folder went meanwhile.
    }
    if (crate === null) continue;
    const file = projectText(path.relative(root, path.join(dir, 'Cargo.toml')).split(path.sep).join('/'), 120);
    const line = `${file} uses ${crate}, but forma builds a server only where Cargo.toml stands beside admin/package.json, so that server was not built or requested`;
    if (sure) return { line, sure };
    maybe ??= { line, sure };
  }
  return maybe;
}

/** Finds the app that contains `cwd`, or refuses with CLI-003. */
export function findProject(cwd: string): Project {
  if (cwd === MISSING_CWD) throw missingCwd([createAppLine()]);
  let start: string;
  try {
    start = realpathSync.native(cwd);
  } catch (err) {
    if (isPermissionError(err)) throw unreadableCwd();
    throw new CliRefusal('CLI-003', `No Forma app found: ${quoteArg(cwd, PATH_ECHO_CAP)} does not exist`, [createAppLine()]);
  }
  const chain = ancestors(start);
  const stack = (dir: string): Project => ({ root: dir, mode: 'stack', npmDir: path.join(dir, 'admin') });
  for (const [i, dir] of chain.entries()) {
    if (isFormaStack(dir)) return stack(dir);
    if (declaresPackage(path.join(dir, 'package.json'), (name) => name === '@getforma/core') !== true) continue;
    // admin/, or a package inside it, belongs to the stack app above.
    const above = chain.find((folder, j) => j > i && isFormaStack(folder) && sameFolder(path.join(folder, 'admin'), chain[j - 1]));
    if (above !== undefined) return stack(above);
    // BB-194: a Cargo.toml in a folder near it whose admin/ is, by real path, this package is its
    // Stack app, as if forma ran there. Two such folders: neither is chosen, and serverNear names them.
    const linked = nearFolders(dir).filter((folder) => isStackRoot(folder) && sameFolder(path.join(folder, 'admin'), dir));
    return linked.length === 1 ? stack(linked[0]) : { root: dir, mode: 'ts-only', npmDir: dir };
  }
  const bare = chain.find(isStackRoot);
  if (bare !== undefined) return stack(bare);
  // BB-161: a package.json that does not parse may be the app's. It may be a link to any file, so none of its text is shown.
  for (const dir of chain) {
    const read = readJsonFile(path.join(dir, 'package.json'));
    if (read.ok || read.why !== 'not-json') continue;
    const file = path.relative(start, path.join(dir, 'package.json')).split(path.sep).join('/');
    const place = / \(line \d+ column \d+\)$/.exec(read.error ?? '')?.[0] ?? '';
    throw new CliRefusal('CLI-003', `No Forma app found here: ${file} is not valid JSON${place}`, [`Fix ${file}, then run the command again`, createAppLine()]);
  }
  throw new CliRefusal(
    'CLI-003',
    'No Forma app found here: no Cargo.toml beside admin/package.json, and no package.json that depends on @getforma/core',
    [createAppLine()],
  );
}

/** True when npm, started in the real folder `from`, takes `npmDir` as its package folder: the nearest folder upward with a package.json or a node_modules. */
function npmFinds(from: string, npmDir: string): boolean {
  for (let dir = from; ; dir = path.dirname(dir)) {
    if (dir === npmDir) return true;
    if (existsSync(path.join(dir, 'package.json')) || existsSync(path.join(dir, 'node_modules'))) return false;
    if (path.dirname(dir) === dir) return false;
  }
}

/**
 * The npm command line `npm <args>` for the app's npm folder, written for the
 * folder the command ran in (BB-082): `npm <args>` when npm started in `cwd`
 * finds that folder by itself (cwd is admin/ or a plain folder below it),
 * else `npm --prefix <the folder, relative to cwd> <args>`. So the line runs
 * as printed, where it was printed: `npm --prefix admin ...` at the app root
 * of a stack app, `npm ...` in admin/. Every next line that runs npm in the
 * app uses its install directory; dependency reinstallation uses a directory
 * change so npm still discovers workspace members (BB-224).
 *
 * The app includes the real install directory when admin/ is a link (BB-194).
 * A `cwd` that cannot be resolved, or lies outside both folders, counts as the
 * app root, so the relative folder is made of `..` and the npm folder's own name
 * only and needs no quoting.
 */
export function npmLine(project: Project, cwd: string, args: string): string {
  const folder = npmFolderFrom(project, cwd);
  return folder === null ? `npm ${args}` : `npm --prefix ${folder} ${args}`;
}

/** For commands whose behavior depends on npm discovering the app's workspace from the working directory. What ownInstall gives in place of a command stays as it is. */
export function fromNpmDir(project: Project, cwd: string, command: string): string {
  const folder = command === ADMIN_LINKED_NEXT ? null : npmFolderFrom(project, cwd);
  return folder === null ? command : `cd ${folder} && ${command}`;
}

/** Where a message says to run a line that fromNpmDir gave: nothing where the line itself goes to the npm folder. */
export function whereRun(project: Project, cwd: string): string {
  return npmFolderFrom(project, cwd) === null ? ` in ${npmFolderName(project)}` : '';
}

/** Where forma runs, for the lines it prints: the app, and the folder the command ran in (forma mcp: the app root). */
export interface RunsIn {
  project: Project;
  cwd: string;
}

/**
 * The folder of the esbuild that the app's build loads (BB-294), installed or
 * not: Node's own lookup from the real folder of the installed
 * @getforma/build, so the copy that npm or pnpm keeps for it. Only inside the
 * app's node_modules: else, and where @getforma/build is not there, the one on
 * top. `of`: that of another package of Forma's.
 */
export function esbuildFolder(npmDir: string, of = 'build'): string {
  const modules = path.join(npmDir, 'node_modules');
  try {
    const top = realpathSync.native(modules);
    for (let dir = realpathSync.native(path.join(modules, '@getforma', of)); isInsideRel(path.relative(top, dir)); dir = path.dirname(dir)) {
      const copy = path.join(dir, 'node_modules', 'esbuild');
      if (existsSync(path.join(copy, 'package.json'))) return path.join(modules, path.relative(top, copy));
    }
  } catch { /* No @getforma/build. */ }
  return path.join(modules, 'esbuild');
}

/**
 * The lockfile that npm reads, where it was made on another platform (BB-271):
 * esbuild's entry lists the package with its program for this machine, the
 * lockfile holds no such package, and it is not installed. npm 10 writes such
 * a file, and neither its npm ci nor its npm install adds the package.
 */
function foreignLock(npmDir: string): string | null {
  const program = `node_modules/@esbuild/${process.platform}-${process.arch}`;
  const { packages } = (npmLock(npmDir) ?? { packages: {} }) as { packages: Record<string, { optionalDependencies?: Record<string, unknown> } | null> };
  const esbuild = esbuildFolder(npmDir);
  if (packages[path.relative(npmDir, esbuild).split(path.sep).join('/')]?.optionalDependencies?.[program.slice('node_modules/'.length)] === undefined) return null;
  if (Object.keys(packages).some((key) => key.endsWith(program))) return null;
  if ([path.join(esbuild, '..', '..'), esbuild].some((folder) => existsSync(path.join(folder, program)))) return null;
  return isFile(path.join(npmDir, 'npm-shrinkwrap.json')) ? 'npm-shrinkwrap.json' : 'package-lock.json';
}

/**
 * BB-289, BB-292: a command that installs in the app's npm folder, for a line
 * that forma prints. Through a linked node_modules, or a linked scope folder in
 * it, an install changes the other folder, so the links go first. Where admin/
 * itself is another checkout's there is no command: words stand in for it. Every
 * such line comes through here; a list of them only with its first.
 */
export function ownInstall(npmDir: string, command: string): string {
  if (adminLinked(npmDir)) return ADMIN_LINKED_NEXT;
  const links = moduleLinks(npmDir);
  return links.length === 0 ? command : `${unlinkCommand(links)} && ${command}`;
}

/** What the message beside such a line says of the links, between `before` and `after`; empty where there is none. */
export function linkNote(npmDir: string, before = '', after = ''): string {
  if (adminLinked(npmDir)) return `${before}${ADMIN_LINKED}${after}`;
  const links = moduleLinks(npmDir);
  return links.length === 0 ? '' : `${before}${linksNote(links, isAdmin(npmDir))}${after}`;
}

/** How a message says to run such a line: `how`, after what it says of the links; where there is no command, only that. */
export function installHow(npmDir: string, how: string): string {
  return adminLinked(npmDir) ? ADMIN_LINKED : `${linkNote(npmDir, '', '; ')}${how}`;
}

/**
 * The command that installs the app's packages again, for its npm folder, by
 * whoever installed them (BB-276), with the flag for dev dependencies where
 * they are left out, and `why` for a message's end. yarn 1, pnpm 11 and later
 * believe their record of the last install unless they are told to look at the
 * files: pnpm's flag is for a `gone` package beside that record (BB-284).
 */
export function restoreCommand(npmDir: string, env: NodeJS.ProcessEnv = process.env, gone = true): { line: string; why: string } {
  const by = packageManager(npmDir);
  const flags = includeDev(npmDir, env);
  if (by === 'npm') return { line: `npm ${npmInstallVerb(npmDir)}${flags}`, why: leftOut(flags) };
  const yarn1 = by === 'yarn' && isYarn1(npmDir);
  const dev = !flags.includes('=dev') ? '' : by === 'pnpm' ? ' --prod=false' : yarn1 ? ' --production=false' : '';
  // With a link that ownInstall removes go the packages behind it, or the record too.
  const [link] = moduleLinks(npmDir);
  const look = yarn1 ? ' --check-files' : by === 'pnpm' && (gone || link !== undefined) && link !== 'node_modules' && existsSync(path.join(npmDir, 'node_modules', '.modules.yaml')) ? ' --force' : '';
  return { line: `${by} install${look}${dev}`, why: dev === '' ? '' : ` (${by} can leave out dev dependencies)` };
}

/** A command that installs in the app's npm folder, for the folder the command ran in: npm finds the other by a flag, pnpm and yarn from inside it. */
export function installerLine(project: Project, cwd: string, install: string): string {
  const command = ownInstall(project.npmDir, install);
  return command.startsWith('npm ') ? npmLine(project, cwd, command.slice('npm '.length)) : fromNpmDir(project, cwd, command);
}

/**
 * The lines that bring the app its CLI where forma runs: `add`, or without one
 * the app's own install. After an install with Plug'n'Play neither does, so its
 * step stands in or follows (BB-282).
 */
export function installLines(project: Project, cwd: string, add?: string): string[] {
  const step = plugAndPlayStep(project, add === undefined);
  if (add !== undefined) return [installerLine(project, cwd, add), ...(step === null ? [] : [step])];
  return [step ?? installerLine(project, cwd, restoreCommand(project.npmDir).line)];
}

/**
 * The line that installs the app's packages again, as package.json and the
 * lockfile give them (BB-272): `line` for the npm folder itself, `next` as it
 * runs where forma runs, `run` as a message says it, with the folder where
 * `next` changes to it, and `why` for the message's end. Without `at` forma
 * runs in the npm folder. `cause` is what the message says before the line: an
 * npm lockfile of another platform, which npm 11 completes with its versions
 * kept, or a link (BB-289, BB-292). `says` puts it before how the line is run,
 * which it leaves out where there is no line. `gone`: a package is missing or broken, not only of another version.
 * `instead`: a command that installs more than that, in place of the app's own install (FORMA-684).
 */
export function reinstallLine(
  npmDir: string,
  at?: RunsIn,
  env: NodeJS.ProcessEnv = process.env,
  gone = true,
  instead?: string,
): { line: string; next: string; run: string; why: string; cause: string; says: (how: string) => string } {
  const restore = restoreCommand(npmDir, env, gone);
  const foreign = instead === undefined && packageManager(npmDir) === 'npm' ? foreignLock(npmDir) : null;
  const line = ownInstall(npmDir, instead ?? (foreign === null ? restore.line : `npx -y npm@11 install${includeDev(npmDir, env)}`));
  const next = at === undefined ? line : fromNpmDir(at.project, at.cwd, line);
  const cause = `${foreign === null ? '' : `${foreign} was made on another platform and has no @esbuild package for this machine; `}${linkNote(npmDir, '', '; ')}`;
  return {
    line,
    next,
    run: next === line ? line : `${line} in ${npmFolderName(at!.project)}`,
    why: restore.why,
    cause,
    says: (how) => (line === ADMIN_LINKED_NEXT ? ADMIN_LINKED : `${cause}${how}`),
  };
}

/** The app's npm folder as a message names it. */
export function npmFolderName(project: Project): string {
  return project.mode === 'stack' ? 'admin/' : 'the app root';
}

/**
 * The app's own CLI as a command line for the folder the command ran in
 * (BB-171). In an admin/ that is another checkout's it would run for that
 * one, so from outside that folder it starts by its path (BB-292).
 */
export function npxLine(project: Project, cwd: string, args: string): string {
  // From inside the real folder it is `..` alone.
  const folder = npmFolderFrom(project, cwd);
  if (folder?.endsWith('admin') && adminLinked(project.npmDir)) return `node ${folder}/node_modules/@getforma/cli/bin/forma.js ${args}`;
  return fromNpmDir(project, cwd, `npx --offline --no-install @getforma/cli ${args}`);
}

/**
 * The line that runs forma again, for an answer that gives one (BB-314): the
 * app's own CLI, or where the app has none yet, this one as npx brings it. That
 * needs no install, and finds the app from `cwd` by itself.
 */
export function againLine(project: Project, cwd: string, args: string, version?: string): string {
  const own = isFile(path.join(project.npmDir, 'node_modules', '@getforma', 'cli', 'bin', 'forma.js')) || installedAbove(project.npmDir, 'cli');
  return own ? npxLine(project, cwd, args) : npxCli(args, version);
}

/** The app's npm folder from `cwd`, for npmLine and npxLine; null when npm finds it by itself. */
function npmFolderFrom(project: Project, cwd: string): string | null {
  let from = project.root;
  let npmDir = project.npmDir;
  try {
    const real = realpathSync.native(cwd);
    if (isInsideRel(path.relative(project.root, real))) from = real;
    // Use the physical frontend only from inside it. From the backend, admin/
    // remains the install path, including when the frontend is a sibling.
    const frontend = realpathSync.native(npmDir);
    if (isInsideRel(path.relative(frontend, real))) {
      from = real;
      npmDir = frontend;
    }
  } catch {
    // Keep the logical install path when a folder cannot be resolved.
  }
  if (npmFinds(from, npmDir)) return null;
  const rel = path.relative(from, npmDir).split(path.sep).join('/');
  return rel === '' ? '.' : rel;
}

/**
 * Real path of `target` relative to the real directory `base`, resolving one
 * segment at a time as the operating system would: every existing prefix goes
 * through realpathSync.native before the next segment (so `link/..` is the
 * parent of the link's target, not `base`), and segments below a missing
 * directory are joined as written (nothing there can be a link).
 */
function realpathAllowMissing(base: string, target: string): string {
  let current: string;
  let rest: string;
  if (path.isAbsolute(target)) {
    const { root } = path.parse(target);
    current = realpathSync.native(root);
    rest = target.slice(root.length);
  } else {
    current = base;
    rest = target;
  }
  const segments = rest.split(/[\\/]+/);
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i];
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      current = path.dirname(current);
      continue;
    }
    const next = path.join(current, segment);
    let exists = false;
    try {
      exists = entryExists(next);
      if (exists) current = realpathSync.native(next);
    } catch (err) {
      // No entry could be looked for at `next` (a folder forma may not enter,
      // a name too long), or `next` exists and its real path does not (a link
      // on the way). Where a read or a write would land is not provable, and
      // the errno says why.
      const code = (err as NodeJS.ErrnoException).code;
      throw isDenial(code) && deniedOutside(base, current, segments.slice(i), exists)
        ? outsideRefusal(target)
        : unresolvedRefusal(target, code);
    }
    if (!exists) current = next;
  }
  return current;
}

/**
 * Why the containment check refused a path (BB-029). Only 'outside' is a path
 * that resolved; the others are a path whose real path the system would not
 * give:
 * - 'dangling-link': a link on the way whose target is missing (ENOENT, ENOTDIR);
 * - 'link-loop': a link loop, or more links in a row than the system follows
 *   (both are ELOOP, and the system does not say which);
 * - 'denied': a folder on the way, inside the root, may not be entered,
 *   through a link or with no link at all (EACCES, EPERM); a denial met when
 *   the path has already left the root is 'outside' (deniedOutside);
 * - 'unresolved': any other errno.
 */
export type ContainmentWhy = 'outside' | 'dangling-link' | 'link-loop' | 'denied' | 'unresolved';

/**
 * containedPath's refusal, with the reason it was thrown for. A caller that
 * turns the refusal into a line of its own reads `why` and never guesses the
 * reason again from the path (BB-029: a second resolve of the whole path
 * called a missing file below an outside folder "a dangling link").
 */
export class ContainmentRefusal extends CliRefusal {
  readonly why: ContainmentWhy;
  /** For 'unresolved': the errno as a token (`ENAMETOOLONG`), or 'error'. A caller with a line of its own for such a path names it (BB-038). */
  readonly errno?: string;

  constructor(code: 'CLI-002' | 'CLI-019', why: ContainmentWhy, message: string, errno?: string) {
    super(code, message, code === 'CLI-002' ? [] : undefined);
    this.why = why;
    if (errno !== undefined) this.errno = errno;
  }
}

/** A path that goes through a link, as the end of a sentence about it: `goes through a dangling link`. */
const LINK_REASON: Record<'dangling-link' | 'link-loop', string> = {
  'dangling-link': 'goes through a dangling link',
  'link-loop': 'goes through a link loop, or too many links in a row',
};

/** A path a permission stopped the system from resolving; one sentence for every caller. */
export const PATH_DENIED_REASON = 'permission was denied on its path';

const isDenial = (code: string | undefined): boolean => code === 'EACCES' || code === 'EPERM';

function outsideRefusal(target: string): ContainmentRefusal {
  // The target is the caller's text: echoed exactly, quoted when it is not plain (BB-043, BB-049).
  return new ContainmentRefusal('CLI-002', 'outside', `Path is outside the app root: ${quoteArg(target, PATH_ECHO_CAP)}`);
}

function unresolvedRefusal(target: string, code: string | undefined): ContainmentRefusal {
  // The target is the caller's text: echoed exactly, quoted when it is not plain (BB-043, BB-049).
  const shown = quoteArg(target, PATH_ECHO_CAP);
  if (code === 'ENOENT' || code === 'ENOTDIR') return new ContainmentRefusal('CLI-002', 'dangling-link', `Path ${LINK_REASON['dangling-link']}: ${shown}`);
  if (code === 'ELOOP') return new ContainmentRefusal('CLI-002', 'link-loop', `Path ${LINK_REASON['link-loop']}: ${shown}`);
  // D62(c): a read that fails on a permission is the environment, CLI-019.
  if (isDenial(code)) return new ContainmentRefusal('CLI-019', 'denied', `forma cannot follow the path ${shown}: ${PATH_DENIED_REASON}`);
  const errno = typeof code === 'string' && /^E[A-Z0-9_]{1,30}$/.test(code) ? code : 'error';
  return new ContainmentRefusal('CLI-002', 'unresolved', `Path could not be resolved (${errno}): ${shown}`, errno);
}

/** True when the real path `real` is not `realRoot` and not below it. */
function outsideRoot(realRoot: string, real: string): boolean {
  const rel = path.relative(realRoot, real);
  return rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel);
}

/**
 * Whether a permission denied the path when it had already left the root
 * (BB-029): outside wins once it is known, so such a path is "outside"
 * (CLI-002) and never "denied" (CLI-019, whose next line says to fix a
 * permission; the run after that fix would refuse the path as outside).
 * `from` is the real folder the walk stood in, and `rest` the segments not
 * resolved yet; the denial came at `rest[0]`. The path has left the root:
 * - as resolved so far: `from` is outside the root, or `rest[0]` is a link
 *   (`viaLink`) and, followed by hand, it is denied in a folder outside;
 * - as written: `rest`, joined to `from` as it stands, ends outside.
 */
function deniedOutside(realRoot: string, from: string, rest: string[], viaLink: boolean): boolean {
  if (outsideRoot(realRoot, from) || outsideRoot(realRoot, path.join(from, ...rest))) return true;
  const at = viaLink ? denialPoint(from, rest[0]) : null;
  return at !== null && outsideRoot(realRoot, at);
}

/** More links than any system follows in one path (Linux 40, macOS 32). */
const MAX_LINK_HOPS = 64;

/**
 * The folder in which the system denies the entry `name` of the real folder
 * `from`, found by following its links by hand; null when no denial is met
 * that way. realpath gives the errno and not the place.
 */
function denialPoint(from: string, name: string): string | null {
  let current = from;
  const pending = [name];
  let hops = 0;
  while (pending.length > 0) {
    const segment = pending.shift()!;
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      current = path.dirname(current);
      continue;
    }
    const next = path.join(current, segment);
    try {
      if (!lstatSync(next).isSymbolicLink()) {
        // Its real name, so a link written in another case compares with the root.
        current = realpathSync.native(next);
        continue;
      }
      if (++hops > MAX_LINK_HOPS) return null;
      let to = readlinkSync(next);
      if (path.isAbsolute(to)) {
        const { root } = path.parse(to);
        current = root;
        to = to.slice(root.length);
      }
      pending.unshift(...to.split(/[\\/]+/));
    } catch (err) {
      return isDenial((err as NodeJS.ErrnoException).code) ? current : null;
    }
  }
  return null;
}

/**
 * The refusal for an installed package whose real path, `real`, is outside
 * `npmDir/node_modules`: it is not loaded (CLI-002, plan §10 A1). A pnpm
 * workspace keeps every package in its root's node_modules/.pnpm, so there
 * the refusal names pnpm and what works (BB-115).
 */
export function outsideModulesRefusal(npmDir: string, name: string, real: string): CliRefusal {
  if (!real.split(path.sep).includes('.pnpm')) return new CliRefusal('CLI-002', `${name} resolves outside the app's node_modules; it is not loaded`, []);
  const stack = path.basename(npmDir) === 'admin' && isStackRoot(path.dirname(npmDir));
  const install = ownInstall(npmDir, 'pnpm install --config.confirmModulesPurge=false');
  const then = `in pnpm-workspace.yaml (the path from that file), then run ${install}`;
  return new CliRefusal(
    'CLI-002',
    `pnpm keeps ${name} outside ${stack ? 'admin/node_modules' : "the app's node_modules"}; forma does not load it from there${linkNote(npmDir, '; ')}`,
    ['forma verify build', install === ADMIN_LINKED_NEXT ? install : `Or, for forma check: set virtualStoreDir${stack ? ': admin/node_modules/.pnpm' : " to the app's node_modules/.pnpm"} ${then}`],
  );
}

/**
 * What a containment refusal says of the path, after its name: `is outside
 * the app root`, `goes through a dangling link`. For a caller's own line
 * about a path it did not read (a page's entry, a log).
 */
export function containmentReason(why: ContainmentWhy): string {
  if (why === 'outside') return 'is outside the app root';
  if (why === 'denied') return `was not resolved: ${PATH_DENIED_REASON}`;
  return why === 'unresolved' ? 'could not be resolved' : LINK_REASON[why];
}

/**
 * True when there is an entry at `p`. Only ENOENT and ENOTDIR say there is
 * none. Any other errno is thrown, and is not "missing" (BB-029): a folder
 * forma may not enter (EACCES, EPERM) hides what is below it, links
 * included, so the path is refused as denied (CLI-019), and the rest (a name
 * too long, an I/O error) as unresolved, as realpath's own errnos are. Read
 * as "missing", such a path was joined as written and passed the check, and
 * the caller's read then failed with a raw errno or with no reason at all.
 */
function entryExists(p: string): boolean {
  try {
    lstatSync(p);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return false;
    throw err;
  }
}

/**
 * Resolves `target` (relative to `root` unless absolute) and returns its real
 * path if it lies inside `root`; otherwise refuses with a ContainmentRefusal
 * that carries the reason. Both sides go through realpathSync.native, so a
 * symlink or junction that points out of the root is refused (CLI-002), and
 * so is a link that does not resolve (CLI-002). A path a permission stops
 * the system from resolving, through a link or not, is refused CLI-019 when
 * the denial is met inside the root, and CLI-002 as outside when the path
 * had already left it (deniedOutside).
 */
export function containedPath(root: string, target: string): string {
  const realRoot = realpathSync.native(root);
  const real = realpathAllowMissing(realRoot, target);
  if (outsideRoot(realRoot, real)) throw outsideRefusal(target);
  return real;
}

/**
 * The file `file` names from the first of `bases` where it is a file whose
 * real path is inside `root`; null when there is none. For a relative path
 * some other tool printed from a folder it does not name. Given as joined, or
 * as its real path when only that is under the root (a link that leads in).
 */
export function fileInside(root: string, bases: readonly string[], file: string): string | null {
  for (const base of bases) {
    try {
      const joined = path.resolve(base, file);
      const realRoot = realpathSync.native(root);
      const real = realpathSync.native(joined);
      if (!outsideRoot(realRoot, real) && isFile(real)) return outsideRoot(root, joined) ? real : joined;
    } catch {
      // Not there, or not to be resolved: the next base.
    }
  }
  return null;
}

/**
 * A Rust path as rustc and file!() name it, from the cargo workspace root
 * (BB-098): looked for from the app root, then from each folder above it.
 * Found nowhere inside the app: from the app root.
 */
export function rustFile(root: string, file: string): string {
  if (path.isAbsolute(file)) return file;
  return fileInside(root, ancestors(root), file) ?? path.resolve(root, file);
}

/**
 * Why a bounded read returned no text (BB-002). 'dangling-link', 'link-loop'
 * and 'denied' are the containment check's (BB-029): readRegular never gives
 * them.
 */
export type NotRead = 'missing' | 'outside' | 'dangling-link' | 'link-loop' | 'denied' | 'not-file' | 'too-large' | 'unreadable';

export type BoundedRead = { ok: true; text: string } | { ok: false; why: NotRead };

/** A bounded read that keeps the file's bytes as they are (readRegularBytes). */
export type BoundedBytes = { ok: true; bytes: Buffer } | { ok: false; why: NotRead };

// O_NONBLOCK makes opening a FIFO return at once instead of waiting for a
// writer; Windows has no such flag and no FIFOs to open.
const OPEN_FLAGS = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0);

/**
 * The UTF-8 text of `file` when it is a regular file of at most `cap` bytes.
 * The file is opened once and checked through its descriptor, so a FIFO, a
 * device or a file that grows past the cap is never read whole and never
 * blocks. No containment: see readContained. `extraFlags` adds open flags (the
 * safe read's O_NOFOLLOW: a link at the last segment is then 'unreadable').
 */
export function readRegular(file: string, cap: number, extraFlags = 0): BoundedRead {
  const read = readRegularBytes(file, cap, extraFlags);
  return read.ok ? { ok: true, text: read.bytes.toString('utf8') } : read;
}

/** readRegular before the decode: the file's bytes, for a caller that writes them back (the safe read, BB-032 and BB-050). */
export function readRegularBytes(file: string, cap: number, extraFlags = 0): BoundedBytes {
  let fd: number;
  try {
    fd = openSync(file, OPEN_FLAGS | extraFlags);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return { ok: false, why: 'missing' };
    // ENXIO: a socket; anything else (EACCES, ELOOP) is unreadable.
    return { ok: false, why: code === 'ENXIO' ? 'not-file' : 'unreadable' };
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) return { ok: false, why: 'not-file' };
    if (st.size > cap) return { ok: false, why: 'too-large' };
    // Sized from the file, not the cap (a 16 MiB cap would otherwise cost
    // 16 MiB for a 2 KiB Cargo.lock); one byte over, so a full read ends on
    // n === 0. A file that grew after the fstat gets more room, never past
    // the cap.
    let buf = Buffer.alloc(st.size + 1);
    let got = 0;
    for (;;) {
      if (got === buf.length) {
        const bigger = Buffer.alloc(Math.min(cap + 1, Math.max(buf.length * 2, 4096)));
        buf.copy(bigger, 0, 0, got);
        buf = bigger;
      }
      const n = readSync(fd, buf, got, buf.length - got, null);
      if (n === 0) break;
      got += n;
      if (got > cap) return { ok: false, why: 'too-large' };
    }
    return { ok: true, bytes: buf.subarray(0, got) };
  } catch {
    return { ok: false, why: 'unreadable' };
  } finally {
    closeSync(fd);
  }
}

/**
 * True when a permission stops forma from opening `file` to read it (EACCES,
 * EPERM). The file is opened and closed, and nothing of it is read; a FIFO
 * does not block the open. A missing file is false.
 */
export function deniedToRead(file: string): boolean {
  try {
    closeSync(openSync(file, OPEN_FLAGS));
    return false;
  } catch (err) {
    return isDenial((err as NodeJS.ErrnoException).code);
  }
}

/**
 * readRegular for a file the CLI reads on its own account (build.ts,
 * Cargo.lock): its real path must lie inside `root` (plan §4). A path the
 * containment check refuses is not read, and `why` is the check's own reason
 * (BB-029): 'outside' only for a path that resolved to a place outside.
 */
export function readContained(root: string, file: string, cap: number): BoundedRead {
  let real: string;
  try {
    real = containedPath(root, file);
  } catch (err) {
    if (err instanceof ContainmentRefusal) return { ok: false, why: err.why === 'unresolved' ? 'unreadable' : err.why };
    throw err;
  }
  return readRegular(real, cap);
}

/**
 * The most of a JSON or config file the CLI reads on its own account
 * (BB-026): a package.json, Cargo.toml. npm's own are a few KB.
 */
export const CONFIG_FILE_CAP = 4 * 1024 * 1024;

export type JsonRead = { ok: true; value: unknown } | { ok: false; why: NotRead | 'not-json'; error?: string };

/**
 * The parsed JSON of `file` (a leading BOM dropped, as parseJson does), read
 * through readRegular: only when it is a regular file of at most `cap` bytes.
 * Every JSON file the CLI reads under the app or its node_modules comes
 * through here (BB-026), so a FIFO, a device or a huge file at a package.json
 * is "not read" with a reason, never a hang. No containment: see readContained.
 */
export function readJsonFile(file: string, cap: number = CONFIG_FILE_CAP): JsonRead {
  const read = readRegular(file, cap);
  if (!read.ok) return read;
  try {
    return { ok: true, value: parseJson(read.text) };
  } catch (err) {
    return { ok: false, why: 'not-json', error: err instanceof Error ? err.message.split('\n')[0] : 'it is not JSON' };
  }
}

const NOT_READ_REASON: Record<Exclude<NotRead, 'missing'>, string> = {
  outside: 'its real path is outside the app root',
  'dangling-link': `its path ${LINK_REASON['dangling-link']}`,
  'link-loop': `its path ${LINK_REASON['link-loop']}`,
  denied: PATH_DENIED_REASON,
  'not-file': 'it is not a regular file',
  'too-large': 'it is larger than the CLI reads',
  unreadable: 'it could not be read',
};

/** Why a file that exists was not read, as the end of a sentence: `it is not a regular file`. */
export function notReadReason(why: Exclude<NotRead, 'missing'>): string {
  return NOT_READ_REASON[why];
}

/** The info line for a file the CLI did not read: `<label> was not read: <why>`. */
export function notReadInfo(label: string, why: Exclude<NotRead, 'missing'>): string {
  return `${label} was not read: ${NOT_READ_REASON[why]}`;
}

/**
 * The info line for an app whose own package.json (admin/package.json in a
 * stack app) is there and is not a JSON object the CLI can read (BB-059), or
 * null: `admin/package.json was not read: it is not valid JSON`.
 */
export function appPackageInfo(project: Project): string | null {
  const label = project.mode === 'stack' ? 'admin/package.json' : 'package.json';
  const read = readJsonFile(path.join(project.npmDir, 'package.json'));
  if (!read.ok) {
    if (read.why === 'missing') return null;
    return read.why === 'not-json' ? `${label} was not read: it is not valid JSON` : notReadInfo(label, read.why);
  }
  const isObject = read.value !== null && typeof read.value === 'object' && !Array.isArray(read.value);
  return isObject ? null : `${label} was not read: it is not a JSON object`;
}

/** True when `file` exists and is not a regular file (a FIFO, device, socket or directory). Never opens it. */
export function existsNotRegular(file: string): boolean {
  try {
    return !statSync(file).isFile();
  } catch {
    return false;
  }
}

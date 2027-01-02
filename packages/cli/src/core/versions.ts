// The version gate (plan §4, versions.ts; §5 CLI-001).
//
// Reads the installed Forma npm packages under the app's npm directory (admin/ in
// stack mode, the root in TS-only mode) and, in stack mode, the forma-server and
// forma-ir versions in Cargo.lock. Every one must share this CLI's major.minor;
// otherwise the answer is CLI-001 (exit 3) with the exact install line of the
// CLI that matches. The shell door also re-executes the app's own installed CLI
// when it is a different version (planReexec / runReexec); the MCP door turns
// that off.

import { spawn } from 'node:child_process';
import { existsSync, lstatSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CARGO_LOCK_CAP, readToml, type TomlValue } from './cargo.js';
import { parseJson } from './json.js';
import { brokenInstall, CliRefusal } from './codes.js';
import { ADMIN_LINKED, ADMIN_LINKED_NEXT, adminLinked } from './install-links.js';
import { INSTALL_RECORDS, plugAndPlay } from './install-recovery.js';
import { lookUp } from './npm-lock.js';
import { appPackageInfo, CONFIG_FILE_CAP, containedPath, declaresPackage, fromNpmDir, includeDev, INSIDE_STACK_INFO, installHow, leftOut, linkNote, notReadInfo, npmFolderName, npmLock, ownInstall, readContained, readJsonFile, reinstallLine, serverNear, stackAround, whereRun, type Project, type RunsIn } from './project.js';
import { cap, isInsideRel, projectText, quote, showInvisibleLine, stripKeepSpaces } from './render.js';
import { cargoRangeAdmitsVersion, npmAdmits, rangeAdmitsMinor, STRICT_SEMVER } from './semver-range.js';
export { olderVersion, STRICT_SEMVER } from './semver-range.js';

/** Forma minor → the exact @getforma/cli release that serves it. */
export const COMPAT: Readonly<Record<string, string>> = Object.freeze({ '3.2': '3.2.8' });

/** The first next line for an app below the oldest minor the CLI serves. */
export const UPGRADE_GUIDE_LINE =
  'Upgrade the app to Forma 3.2 first: https://github.com/getforma-dev/forma/blob/v3.2.0/docs/UPGRADING-3.2.md';

export const LIST_VERSIONS_LINE = 'npm view @getforma/cli versions';

/** Cap on a version that is not strict semver, as the doors show it. */
export const VERSION_CAP = 40;

/** The CLI-001 and forma-info/1 fields that quote project text. */
export const VERSION_UNTRUSTED_FIELDS: readonly string[] = Object.freeze(['versions.*', 'message']);

/**
 * A version read from the project as the `versions` fields show it: strict
 * semver as is, anything else stripped and capped. Its spaces are kept, so
 * ' 3.2.0' is not folded into a token that reads as a plain version (BB-043).
 */
export function shownVersion(version: string): string {
  return STRICT_SEMVER.test(version) ? version : cap(stripKeepSpaces(version), VERSION_CAP);
}

/** What a sentence says after a version that is not strict semver. */
export const UNREADABLE_VERSION_NOTE = '(not a version forma can read)';

/**
 * A version read from the project as a sentence shows it (BB-043): the one
 * helper for every message, info line and refusal that names an installed
 * version. A strict semver stays bare. Anything else is unreadable, and the
 * sentence says so: the version as it is (its spaces kept, each invisible
 * character named, capped), quoted unless it is a plain token, so it cannot
 * end the line or pose as a next line, and then the note. ' 3.2.0' and
 * 'v3.2.0' are not Forma 3.2; without the note the refusal read "has
 * @getforma/core 3.2.0; this CLI writes the Forma 3.2.x rules".
 */
export function versionInText(version: string): string {
  return STRICT_SEMVER.test(version) ? version : `${quote(cap(showInvisibleLine(version), VERSION_CAP))} ${UNREADABLE_VERSION_NOTE}`;
}

/** The major.minor of a version read from the project; null unless it is strict semver. */
export function projectMinor(version: string): string | null {
  return STRICT_SEMVER.test(version) ? majorMinor(version) : null;
}

/** Set on a re-executed child so it never re-executes again. */
export const REEXEC_ENV = 'FORMA_CLI_REEXEC';

const REQUIRED = ['core', 'build'] as const;
const OPTIONAL = ['compiler', 'router'] as const;
const CRATES = [
  ['forma-server', 'forma_server'],
  ['forma-ir', 'forma_ir'],
] as const;

export interface Versions {
  cli: string;
  core: string;
  build: string;
  compiler?: string;
  router?: string;
  forma_server?: string;
  forma_ir?: string;
}

export interface Mismatch {
  /** npm package (`@getforma/core`) or crate (`forma-server`). */
  name: string;
  version: string;
}

export interface VersionReport {
  versions: Versions;
  match: boolean;
  mismatched: Mismatch[];
  /** Empty when the versions match. */
  next: string[];
  /** One line saying what differs; empty when the versions match. */
  message: string;
  /** Its end: how `next` is run. */
  how?: string;
  /** Info lines: a Cargo.lock that exists but was not read (BB-002). */
  info?: string[];
}

/** The most of Cargo.lock the CLI reads (BB-002): cargo.ts's, which reads it too (BB-206). */
export { CARGO_LOCK_CAP };

/** A JSON object file, through the bounded read (BB-026); null when it is missing, not read or not an object. */
function readJson(file: string): Record<string, unknown> | null {
  const read = readJsonFile(file);
  return read.ok && read.value !== null && typeof read.value === 'object' ? (read.value as Record<string, unknown>) : null;
}

function isFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

/** The directory of this CLI's own package.json, found from this module's file; refused where it is gone, as under an open session of forma mcp (BB-331). */
export function ownPackageDir(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (;;) {
    const pkg = readJson(path.join(dir, 'package.json'));
    if (pkg?.name === '@getforma/cli') return dir;
    const parent = path.dirname(dir);
    if (parent === dir) throw brokenInstall();
    dir = parent;
  }
}

let running: string | undefined;

/** The version of the CLI that runs. Read once: a session of forma mcp can outlive its package, or see another put in its place. */
export function ownVersion(): string {
  if (running === undefined) {
    const pkg = readJson(path.join(ownPackageDir(), 'package.json'));
    if (typeof pkg?.version !== 'string') throw new Error('@getforma/cli package.json has no version');
    running = pkg.version;
  }
  return running;
}

/** This CLI as npx brings it: for an app that has none of its own, and where there is no app. */
export function npxCli(args: string, version: string = ownVersion()): string {
  return `npx -y @getforma/cli@${version} ${args}`;
}

/** `3.2.0` → `3.2`; `3.3.0-dev.1` → `3.3`; anything else → null. */
export function majorMinor(version: string): string | null {
  const m = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:[-+].*)?$/.exec(version.trim());
  return m ? `${m[1]}.${m[2]}` : null;
}

export function compareMinor(a: string, b: string): number {
  const [am, an] = a.split('.').map(Number);
  const [bm, bn] = b.split('.').map(Number);
  return am !== bm ? am - bm : an - bn;
}

/** A `[[package]]` header line (spaces and a trailing comment allowed), and no other table's. */
const PACKAGE_TABLE = /^\[\[\s*package\s*\]\]\s*(?:#.*)?$/;

/**
 * Every `[[package]]` name and version in a Cargo.lock, by line: a package
 * starts at `[[package]]`, and its `name = "…"` and `version = "…"` lines
 * follow. Any other table (`[[patch.unused]]`, which cargo writes for an
 * unused [patch] entry, `[metadata]`) is not a package, and its name and
 * version keys are not read (BB-055). Nor is the app's own package, `own`: the
 * one of that name with no `source` (BB-175).
 */
export function parseCargoLock(text: string, own?: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  let name: string | null = null;
  let version: string | null = null;
  let source = false;
  let inPackage = false;
  const flush = () => {
    if (name !== null && version !== null && (source || name !== own)) out.set(name, [...(out.get(name) ?? []), version]);
    name = null;
    version = null;
    source = false;
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('[')) {
      flush();
      inPackage = PACKAGE_TABLE.test(line);
      continue;
    }
    if (!inPackage) continue;
    const m = /^(name|version|source)\s*=\s*"([^"]*)"\s*$/.exec(line);
    if (m) {
      if (m[1] === 'name') name = m[2];
      else if (m[1] === 'source') source = true;
      else version = m[2];
    }
  }
  flush();
  return out;
}

/** The next lines for an app whose Forma minor is `appMinor`; one of them installs, in its npm folder, or `at` where forma runs (BB-313). */
export function nextLinesFor(appMinor: string | null, npmDir: string, at?: RunsIn): string[] {
  if (adminLinked(npmDir)) return [ADMIN_LINKED_NEXT];
  if (appMinor === null) return [LIST_VERSIONS_LINE];
  const pin = (version: string) => {
    const line = ownInstall(npmDir, addCli(npmDir, version));
    return at === undefined ? line : fromNpmDir(at.project, at.cwd, line);
  };
  const served = Object.keys(COMPAT).sort(compareMinor);
  if (compareMinor(appMinor, served[0]) < 0) return [UPGRADE_GUIDE_LINE, pin(COMPAT[served[0]])];
  const exact = COMPAT[appMinor];
  return exact !== undefined ? [pin(exact)] : [LIST_VERSIONS_LINE, pin(`<the newest ${appMinor}.x it lists>`)];
}

/** The crates of one Forma release, in the order cargo can move them: each pins the next one exactly. */
export const RELEASE_CRATES = ['forma-server', 'forma-ir', 'forma-ir-derive'] as const;

/** The packages of one side as a sentence names them, by version: `3.2.0 (@getforma/core, @getforma/build) and 3.1.0 (@getforma/router)`. */
function sideInText(side: readonly Mismatch[]): string {
  const names = new Map<string, string[]>();
  for (const { name, version } of side) names.set(version, [...(names.get(version) ?? []), name]);
  return [...names].map(([version, of]) => `${versionInText(version)} (${of.join(', ')})`).join(' and ');
}

/**
 * Cargo can move a crate to the exact version in the suggested update only
 * when the manifest requirement admits it, including its prerelease suffix.
 */
function pinnedCrates(project: Project, targetVersion: string): string[] {
  const read = readContained(project.root, path.join(project.root, 'Cargo.toml'), CONFIG_FILE_CAP);
  const found = new Set<string>();
  const tables: TomlValue[] = [read.ok ? readToml(read.text) : null];
  for (const table of tables) {
    if (typeof table !== 'object' || table === null) continue;
    for (const [key, value] of Object.entries(table)) {
      tables.push(value);
      const { package: crate = key, version } = typeof value === 'object' && value !== null && !Array.isArray(value) ? value : { version: value };
      if (typeof crate !== 'string' || !(RELEASE_CRATES as readonly string[]).includes(crate) || typeof version !== 'string') continue;
      if (!cargoRangeAdmitsVersion(version, targetVersion)) found.add(crate);
    }
  }
  return RELEASE_CRATES.filter((name) => found.has(name));
}

/**
 * The answer for an app whose own packages are at different Forma minors, as
 * read; null when they agree (BB-116). No CLI can match such an app, so no
 * line names another one: an npm side that is apart, or behind the CLI, is
 * brought to the CLI's minor; else Cargo.lock is brought to npm's version,
 * after the crates that Cargo.toml pins elsewhere. With no crate read (BB-211),
 * an npm package ahead of the CLI is answered by the CLI for its minor.
 */
function disagreement(project: Project, npm: readonly Mismatch[], crates: readonly Mismatch[], cliVersion: string, cwd: string): { next: string[]; message: string; how: string } | null {
  const minors = new Set([...npm, ...crates].flatMap(({ version }) => projectMinor(version) ?? []));
  if (minors.size < 2) return null;
  const cliMinor = majorMinor(cliVersion) ?? '';
  if (crates.length === 0 && [...minors].some((minor) => compareMinor(minor, cliMinor) > 0)) return null;
  const npmMinor = projectMinor(npm[0].version);
  const npmIsOff = npmMinor === null || npm.some(({ version }) => projectMinor(version) !== npmMinor) || compareMinor(npmMinor, cliMinor) < 0;
  const off = npmIsOff ? npm.filter(({ version }) => projectMinor(version) !== cliMinor) : crates.filter(({ version }) => projectMinor(version) !== npmMinor);
  const lines = npmIsOff
    ? [fromNpmDir(project, cwd, ownInstall(project.npmDir, addCommand(project.npmDir, '', off.map(({ name }) => `${name}@${cliMinor}`).join(' '))))]
    : [...new Set(off.map(({ name }) => `cargo update -p ${name} --precise ${npm[0].version}`))];
  // When Cargo.lock predates a manifest edit, Cargo can first select the stable
  // release even on a --precise prerelease update. Resolve the manifest before
  // applying the ordered precise updates (BB-223).
  if (!npmIsOff && /^\d+\.\d+\.\d+-/.test(npm[0].version)) lines.unshift('cargo update --workspace');
  const oldest = Object.keys(COMPAT).sort(compareMinor)[0];
  const old = off.some(({ version }) => compareMinor(projectMinor(version) ?? oldest, oldest) < 0);
  // An npm side below the oldest Forma served, beside crates, gets as nextLinesFor gives it the CLI for where its line takes it:
  // this one. With no crate, that line is the CLI that is answering, and changes nothing (BB-211).
  if (old && npmIsOff && crates.length > 0) lines.push(fromNpmDir(project, cwd, addCli(project.npmDir, cliVersion)));
  const pinned = npmIsOff ? [] : pinnedCrates(project, npm[0].version);
  const pins = pinned.length ? [`Set ${pinned.join(' and ')} to ${npm[0].version} in Cargo.toml (in the app root)`] : [];
  // In an admin/ that is another checkout's, cargo takes that one for the workspace (BB-292).
  const linked = adminLinked(project.npmDir);
  const run = `run the next lines${whereRun(project, cwd)}`;
  const how = npmIsOff ? installHow(project.npmDir, run) : linked ? 'run the next lines in the app root' : run;
  return {
    next: npmIsOff && linked ? [ADMIN_LINKED_NEXT] : [...pins, ...(old ? [UPGRADE_GUIDE_LINE] : []), ...lines],
    message: `Forma versions differ: npm has ${sideInText(npm)}${crates.length > 0 ? ` and Cargo.lock has ${sideInText(crates)}` : ''}; this CLI (${cliVersion}) is for Forma ${cliMinor}.x; ${how}`,
    how,
  };
}

/** npm's rule for a package name, scoped or not: only such a name is looked for above the app. */
const NPM_NAME = /^(?:@[a-z0-9~][\w.~-]*\/)?[a-z0-9~][\w.~-]*$/i;
/** The most dependencies of the app's package.json looked for. */
const WORKSPACE_DEPS = 1024;

/**
 * BB-195: a dependency of the app's package.json that is a package of the
 * workspace above it, by name: a link in the node_modules of a folder above
 * the app into that folder, as npm and yarn link their members. Null when
 * there is none. Links only: nothing above the app is read.
 */
export function workspaceDependency(npmDir: string): string | null {
  const read = readJsonFile(path.join(npmDir, 'package.json'));
  const pkg = read.ok && read.value !== null && typeof read.value === 'object' ? (read.value as Record<string, unknown>) : null;
  const names = new Set<string>();
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    const deps = pkg?.[field];
    if (deps !== null && typeof deps === 'object' && !Array.isArray(deps)) for (const name of Object.keys(deps)) if (NPM_NAME.test(name)) names.add(name);
  }
  const wanted = [...names].slice(0, WORKSPACE_DEPS);
  for (let dir = path.dirname(npmDir), below = npmDir; dir !== below; below = dir, dir = path.dirname(dir)) {
    for (const name of wanted) {
      const at = path.join(dir, 'node_modules', name);
      try {
        if (!lstatSync(at).isSymbolicLink()) continue;
        const rel = path.relative(realpathSync.native(dir), realpathSync.native(at));
        if (isInsideRel(rel) && rel.split(path.sep)[0] !== 'node_modules') return name;
      } catch {
        // Not there, or a link that leads nowhere: no package of the workspace.
      }
    }
  }
  return null;
}

/** The hoisted-workspace refusal's line (BB-114), as npm's arguments. */
export const NO_WORKSPACES = 'install --no-workspaces';

/**
 * BB-196: the hoisted-workspace refusal's next lines (npm's arguments) when
 * @getforma/core or build is not in `npmDir`'s node_modules but above it, as
 * the version gate reads it: none when the app depends on a package of the
 * workspace (BB-195). Null when Forma is not hoisted, or npm did not install
 * the app: pnpm and yarn install in the folder that has their lockfile.
 */
export function hoistedNext(npmDir: string): string[] | null {
  const hoisted = REQUIRED.some((name) => !existsSync(path.join(npmDir, 'node_modules', '@getforma', name, 'package.json')) && installedAbove(npmDir, name));
  return !hoisted || packageManager(npmDir) !== 'npm' ? null : workspaceDependency(npmDir) === null ? [`${NO_WORKSPACES}${includeDev(npmDir)}`] : [];
}

/** Whether `@getforma/<name>` is in a node_modules folder above `npmDir`. Existence only: nothing there is read. */
export function installedAbove(npmDir: string, name: string): boolean {
  for (let dir = path.dirname(npmDir), below = npmDir; dir !== below; below = dir, dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, 'node_modules', '@getforma', name))) return true;
  }
  return false;
}

/**
 * Who installed the app's packages: pnpm or yarn by its lockfile in the npm
 * folder, pnpm also by its store behind @getforma/core, since a workspace has
 * the lockfile above; else npm. Where npm's lockfile is there too, one of them
 * is a stray: the record in node_modules decides, and without one it is yarn
 * where its Plug'n'Play has the packages (BB-312), else npm.
 */
export function packageManager(npmDir: string): 'npm' | 'pnpm' | 'yarn' {
  let core = '';
  try {
    core = realpathSync.native(path.join(npmDir, 'node_modules', '@getforma', 'core'));
  } catch {
    // Not installed, or a link that leads nowhere.
  }
  if (core.split(path.sep).includes('.pnpm')) return 'pnpm';
  if (plugAndPlay(npmDir)) return 'yarn';
  const left = (by: keyof typeof INSTALL_RECORDS) => INSTALL_RECORDS[by].some((name) => existsSync(path.join(npmDir, 'node_modules', name)));
  const npm = ['package-lock.json', 'npm-shrinkwrap.json'].some((name) => isFile(path.join(npmDir, name)));
  if (npm && left('npm')) return 'npm';
  if (isFile(path.join(npmDir, 'pnpm-lock.yaml')) && (!npm || left('pnpm'))) return 'pnpm';
  return isFile(path.join(npmDir, 'yarn.lock')) && (!npm || left('yarn')) ? 'yarn' : 'npm';
}

/** Whether the app's packages were ever installed: a lockfile beside its package.json says so, or a record in a node_modules there or above. Of a record only the existence is looked at. */
function everInstalled(npmDir: string): boolean {
  if (packageManager(npmDir) !== 'npm' || npmLock(npmDir) !== null) return true;
  for (let dir = npmDir, below = ''; dir !== below; below = dir, dir = path.dirname(dir)) {
    if (Object.values(INSTALL_RECORDS).flat().some((name) => existsSync(path.join(dir, 'node_modules', name)))) return true;
  }
  return false;
}

/**
 * BB-282: the step for an app that yarn installed with Plug'n'Play, which
 * leaves no node_modules, so that no install brings what forma reads; null for
 * any other app. .pnp.cjs stands in the npm folder, or at the workspace's root
 * beside yarn.lock. Existence only: nothing above the app is read. `alone`: no
 * line before it has removed the links that go before an install (BB-292).
 */
export function plugAndPlayStep(project: Project, alone = true): string | null {
  const has = (dir: string, ...names: string[]) => names.some((name) => isFile(path.join(dir, name)));
  const { npmDir } = project;
  // A finished install in node_modules, or a lockfile of npm's or pnpm's and none of yarn's beside it: .pnp.cjs is a stray. In an admin/ that is another checkout's nothing is to be installed (BB-292).
  const stray = has(path.join(npmDir, 'node_modules'), ...Object.values(INSTALL_RECORDS).flat()) || has(npmDir, 'package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml');
  if (adminLinked(npmDir) || (stray && !plugAndPlay(npmDir))) return null;
  const folder = npmFolderName(project);
  if (has(npmDir, '.pnp.cjs')) return `Set nodeLinker: node-modules in ${project.mode === 'stack' ? folder : ''}.yarnrc.yml, then run ${alone ? ownInstall(npmDir, 'yarn install') : 'yarn install'} in ${folder}`;
  for (let dir = npmDir, below = ''; dir !== below; below = dir, dir = path.dirname(dir)) {
    if (!has(dir, 'yarn.lock')) continue;
    return has(dir, '.pnp.cjs') ? "Set nodeLinker: node-modules in the .yarnrc.yml beside the workspace's yarn.lock, then run yarn install there" : null;
  }
  return null;
}

/**
 * Whether yarn 1 is the yarn that runs in the app: its commands take flags that
 * later ones refuse. Its lockfile alone does not say so (BB-281): an app keeps
 * it until the first install of a later yarn, and npm writes that form too.
 */
export function isYarn1(npmDir: string): boolean {
  const pinned = readJson(path.join(npmDir, 'package.json'))?.packageManager;
  if (typeof pinned === 'string' && /^yarn@(?![01]\.)/.test(pinned)) return false;
  if (plugAndPlay(npmDir) || ['.yarnrc.yml', 'node_modules/.yarn-state.yml'].some((name) => existsSync(path.join(npmDir, name)))) return false;
  const lock = readContained(npmDir, path.join(npmDir, 'yarn.lock'), CARGO_LOCK_CAP);
  return lock.ok && lock.text.includes('# yarn lockfile v1');
}

/**
 * The command that adds packages to the app, for its npm folder, by whoever
 * installed it (BB-252, BB-276): `kind` is ` -D`, ` -D -E`, or empty where each
 * stays in the group it is in. `alone`: for a folder of an npm workspace by
 * itself. At the root of a workspace pnpm and yarn 1 refuse to add without a
 * flag of their own.
 */
export function addCommand(npmDir: string, kind: '' | ' -D' | ' -D -E', packages: string, alone = false, env: NodeJS.ProcessEnv = process.env): string {
  const by = packageManager(npmDir);
  const dev = includeDev(npmDir, env);
  if (by === 'npm') return `npm i${kind} ${packages}${alone ? ' --no-workspaces' : ''}${dev}`;
  if (by === 'pnpm') return `pnpm add${kind}${isFile(path.join(npmDir, 'pnpm-workspace.yaml')) ? ' -w' : ''} ${packages}`;
  if (!isYarn1(npmDir)) return `yarn add${kind} ${packages}`;
  const root = readJson(path.join(npmDir, 'package.json'))?.workspaces !== undefined;
  return `yarn add${kind}${root ? ' -W' : ''} ${packages}${dev.includes('=dev') ? ' --production=false' : ''}`;
}

/** The command that pins the app's CLI. */
export function addCli(npmDir: string, version: string, alone = false): string {
  return addCommand(npmDir, ' -D -E', `@getforma/cli@${version}`, alone);
}

/**
 * Whether `file` is in a folder above the app's `root`: with a Cargo.toml there,
 * cargo may take the app for a member of its workspace, and use a Cargo.lock
 * there. Existence only: nothing there is read.
 */
export function fileAbove(root: string, file: 'Cargo.toml'): boolean {
  for (let dir = path.dirname(root), below = root; dir !== below; below = dir, dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, file))) return true;
  }
  return false;
}

type NpmLock = 'npm-shrinkwrap.json' | 'package-lock.json';

function field(value: unknown, key: string): unknown {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>)[key] : undefined;
}

function dependencyRange(name: string, requested: string): string {
  const prefix = `npm:${name}@`;
  return requested.startsWith(prefix) ? requested.slice(prefix.length) : requested;
}

/** npm ci requires live declarations to agree with the actual resolutions. */
export function lockAccepts(doc: unknown, name: string, requested: string): boolean {
  const packages = field(doc, 'packages');
  const entry = field(packages, `node_modules/${name}`);
  // A linked package, such as one of the app's own workspace, has no version there.
  if (field(entry, 'link') !== true) {
    const version = lockedVersion(doc, name);
    const spec = dependencyRange(name, requested);
    if (version !== null) {
      const fits = npmAdmits(spec, version);
      if (fits !== null) return fits;
    }
    // A registry range still needs a real version to compare.
    if (rangeAdmitsMinor(spec, '0.0') !== null) return false;
  }
  // A modern lock records the original request for a tag, tarball, or link.
  const root = field(packages, '');
  const saved = ['devDependencies', 'optionalDependencies', 'dependencies', 'peerDependencies'].map((group) => field(field(root, group), name)).find((range) => range !== undefined);
  return requested === saved && entry !== undefined;
}

/** The file whose install repairs every mismatched npm dependency without changing
 * the declarations. A lock is authoritative. Without one, the declared range
 * must allow the requested minor and exclude the installed one. */
export function staleInstall(project: Project, mismatched: readonly Mismatch[], cliMinor: string): NpmLock | 'package.json' | null {
  if (!mismatched.length || !mismatched.every(({ name, version }) => {
    const installed = projectMinor(version);
    return name.startsWith('@getforma/') && installed !== null && compareMinor(installed, cliMinor) < 0;
  })) return null;

  const read = readContained(project.root, path.join(project.npmDir, 'package.json'), CONFIG_FILE_CAP);
  if (!read.ok) return null;
  let pkg: unknown;
  try { pkg = parseJson(read.text); } catch { return null; }
  const declared = new Map<string, string>();
  // npm resolves duplicates using the development range, then the optional range.
  for (const group of ['dependencies', 'optionalDependencies', 'devDependencies']) {
    const values = field(pkg, group);
    if (values === undefined) continue;
    if (!values || typeof values !== 'object' || Array.isArray(values)) return null;
    for (const [name, spec] of Object.entries(values)) {
      if (typeof spec !== 'string') return null;
      declared.set(name, spec);
    }
  }

  for (const source of packageManager(project.npmDir) === 'npm' ? (['npm-shrinkwrap.json', 'package-lock.json'] as const) : []) {
    const lock = readContained(project.root, path.join(project.npmDir, source), CARGO_LOCK_CAP);
    if (!lock.ok) {
      if (lock.why === 'missing') continue;
      return null;
    }
    let doc: unknown;
    try { doc = parseJson(lock.text); } catch { return null; }
    if (!mismatched.every(({ name }) => projectMinor(lockedVersion(doc, name) ?? '') === cliMinor)) return null;
    for (const [name, requested] of declared) if (!lockAccepts(doc, name, requested)) return null;
    return source;
  }

  const stale = mismatched.every(({ name, version }) => {
    const requested = declared.get(name);
    if (requested === undefined) return false;
    const spec = dependencyRange(name, requested);
    return rangeAdmitsMinor(spec, cliMinor)?.admits === true && rangeAdmitsMinor(spec, projectMinor(version)!)?.admits === false;
  });
  return stale ? 'package.json' : null;
}

/**
 * The npm folder's package-lock.json as a reader of the version it gives a
 * package (null when it gives none); null when there is no lock that parses.
 */
export function lockedVersions(project: Project, source: NpmLock = 'package-lock.json'): ((name: string) => string | null) | null {
  const read = readContained(project.root, path.join(project.npmDir, source), CARGO_LOCK_CAP);
  if (!read.ok) return null;
  let doc: unknown;
  try {
    doc = parseJson(read.text);
  } catch {
    return null;
  }
  return (name) => lockedVersion(doc, name);
}

/** Lockfile versions 2 and 3 name each package by its path; version 1 by its name. */
function lockedVersion(doc: unknown, name: string): string | null {
  const locked = field(field(field(doc, 'packages'), `node_modules/${name}`), 'version') ?? field(field(field(doc, 'dependencies'), name), 'version');
  return typeof locked === 'string' ? locked : null;
}


/** The packages the CLI gates or loads, whose package.json's named files are looked for (BB-210). */
const NAMED_FILES_OF = ['@getforma/core', '@getforma/build', '@getforma/compiler', 'typescript'] as const;

/** Of those, the ones an app's own code imports, whose exports' types conditions TypeScript reads (BB-210). */
const APP_IMPORTS: ReadonlySet<string> = new Set(['@getforma/core', '@getforma/build']);

/**
 * BB-210: the first file that a package the CLI gates or loads names in its
 * package.json (types, typings, main or an exports target) and that is not
 * there, as [package, file]; null when each one is. npm writes a package.json
 * before the files it names, so a missing one is an install npm never finished.
 */
function unfinishedInstall(npmDir: string): [string, string] | null {
  for (const name of NAMED_FILES_OF) {
    const dir = path.join(npmDir, 'node_modules', name);
    const read = readJsonFile(path.join(dir, 'package.json'));
    if (!read.ok || read.value === null || typeof read.value !== 'object') continue;
    const pkg = read.value as Record<string, unknown>;
    const named: string[] = [];
    // Within exports, a types condition is looked for in a package the app's
    // own code imports: TypeScript reads a subpath's types condition
    // (@getforma/core/http) and no other file for it. The compiler and
    // typescript the CLI loads at run time, where no types condition is read.
    const typesRead = APP_IMPORTS.has(name);
    const collect = (value: unknown): void => {
      if (typeof value === 'string') named.push(value);
      else if (value !== null && typeof value === 'object') for (const [key, inner] of Object.entries(value)) if (typesRead || key !== 'types') collect(inner);
    };
    collect([pkg.types, pkg.typings, pkg.main]);
    collect(pkg.exports);
    for (const file of named) {
      // A subpath pattern names no one file; a name out of the package is not looked for.
      const at = path.resolve(dir, file);
      if (file.includes('*') || !isInsideRel(path.relative(dir, at))) continue;
      try {
        statSync(at);
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === 'ENOENT' || code === 'ENOTDIR') return [name, file];
      }
    }
  }
  return null;
}

/** The info line for crate versions that were not compared (BB-166). */
const LOCK_NOT_COMPARED = "Cargo.lock's crate versions were not compared: with a Cargo.toml in a folder above the app, cargo may use another Cargo.lock";

/**
 * Reads the installed versions and compares them with `cliVersion`. Refuses with
 * CLI-003 when @getforma/core or @getforma/build is not installed. Refusal
 * commands are runnable from cwd; callers without a launch folder use npmDir.
 * With `partial`, an install that is not whole is no refusal: what is there is
 * compared, and @getforma/core is (forma agents, BB-246).
 */
export function readVersions(project: Project, cliVersion: string = ownVersion(), cwd: string = project.npmDir, partial = false): VersionReport {
  const where = npmFolderName(project);
  const versions: Partial<Versions> = { cli: cliVersion };
  // What each version said, for the match; `versions` holds them as shown.
  const raw: Partial<Record<keyof Versions, string>> = {};
  const info: string[] = [];
  // A package.json that exists but is not a regular file, is over the cap or
  // cannot be opened is not read (BB-026), and the answer says so.
  const notRead = new Map<string, string>();
  for (const name of [...REQUIRED, ...OPTIONAL]) {
    const read = readJsonFile(path.join(project.npmDir, 'node_modules', '@getforma', name, 'package.json'));
    if (!read.ok) {
      if (read.why !== 'missing' && read.why !== 'not-json') {
        notRead.set(name, notReadInfo(`${project.mode === 'stack' ? 'admin/' : ''}node_modules/@getforma/${name}/package.json`, read.why));
      }
      continue;
    }
    const pkg = read.value !== null && typeof read.value === 'object' ? (read.value as Record<string, unknown>) : null;
    if (typeof pkg?.version === 'string') {
      raw[name] = pkg.version;
      versions[name] = shownVersion(pkg.version);
    }
  }
  // BB-059: the app's own package.json, when it is there and is not a JSON
  // object the CLI can read. Nothing here needs it, but what reads it later
  // (the build script, npm, Node's resolver) does, and check and info said
  // nothing about it.
  const appPackage = appPackageInfo(project);
  if (appPackage !== null) info.push(appPackage);
  if (stackAround(project) !== null) info.push(INSIDE_STACK_INFO);
  const server = serverNear(project);
  if (server !== null) info.push(server.line);
  // Past the refusals below it is beside packages in node_modules, so a stray (BB-312).
  if (isFile(path.join(project.npmDir, '.pnp.cjs'))) info.push(`${project.mode === 'stack' ? 'admin/' : ''}.pnp.cjs is left from yarn's Plug'n'Play: esbuild looks for packages by it, not in node_modules, and the build fails. Delete it`);
  const missing = partial ? [] : REQUIRED.filter((name) => versions[name] === undefined);
  const unfinished = partial || missing.length > 0 ? null : unfinishedInstall(project.npmDir);
  const step = missing.length > 0 || unfinished !== null ? plugAndPlayStep(project) : null;
  if (step !== null) {
    throw new CliRefusal(
      'CLI-003',
      `forma reads ${project.mode === 'stack' ? 'admin/node_modules' : "the app root's node_modules"} only, and yarn installed this app with Plug'n'Play, which keeps its packages elsewhere; ${installHow(project.npmDir, 'follow the next line')}`,
      [step],
      { dir: project.npmDir, untrusted_fields: ['dir'] },
    );
  }
  if (missing.length > 0) {
    const what = missing.some((n) => notRead.has(n))
      ? missing.map((n) => notRead.get(n) ?? `missing @getforma/${n}`).join('; ')
      : `missing ${missing.map((n) => `@getforma/${n}`).join(', ')}`;
    if (adminLinked(project.npmDir)) {
      throw new CliRefusal('CLI-003', `Forma is not installed in ${where}: ${what}; ${ADMIN_LINKED}`, [ADMIN_LINKED_NEXT], { dir: project.npmDir, untrusted_fields: ['dir'] });
    }
    const dev = includeDev(project.npmDir);
    const why = leftOut(dev);
    const by = packageManager(project.npmDir);
    const hoisted = by === 'npm' && notRead.size === 0 && missing.some((n) => installedAbove(project.npmDir, n));
    const member = hoisted ? workspaceDependency(project.npmDir) : null;
    // BB-252: no install brings a package that package.json does not declare. Where there was none yet, the install comes first.
    const declares = (n: string) => declaresPackage(path.join(project.npmDir, 'package.json'), (name) => name === `@getforma/${n}`);
    const undeclared = notRead.size > 0 || member !== null || !everInstalled(project.npmDir) ? [] : missing.filter((n) => declares(n) === false);
    if (undeclared.length > 0) {
      const core = raw.core ?? '';
      // A minor alone takes no prerelease.
      const version = STRICT_SEMVER.test(core) && /^[\d.]+-/.test(core) ? core : (projectMinor(core) ?? majorMinor(cliVersion));
      const add = addCommand(project.npmDir, ' -D', undeclared.map((n) => `@getforma/${n}@${version}`).join(' '), hoisted);
      const names = (list: readonly string[]) => list.map((n) => `@getforma/${n}`).join(', ');
      const them = undeclared.length > 1 ? 'them' : 'it';
      throw new CliRefusal(
        'CLI-003',
        `Forma is not installed in ${where}: missing ${names(missing)}, and ${project.mode === 'stack' ? 'admin/' : ''}package.json does not declare ${undeclared.length < missing.length ? names(undeclared) : them}; a shared package or a monorepo root is no app of its own: run forma in the app's folder, or add ${them} with the next line${by === 'npm' ? why : ''}${linkNote(project.npmDir, '; ')}`,
        [fromNpmDir(project, cwd, ownInstall(project.npmDir, add))],
        { dir: project.npmDir, untrusted_fields: ['dir'] },
      );
    }
    // BB-114: hoisted to a node_modules above (an npm or yarn workspace), so
    // `npm ci` would change nothing. --no-workspaces installs the folder by
    // itself; --install-strategy=nested keeps the places the lock names.
    if (hoisted) {
      const [above, own] = project.mode === 'stack' ? ['admin/', 'admin/node_modules'] : ['the app root', "the app root's node_modules"];
      const install = ownInstall(project.npmDir, `npm ${NO_WORKSPACES}${dev}`);
      const line = fromNpmDir(project, cwd, install);
      const from = line === install ? `in ${where}` : 'from this directory';
      // BB-195: --no-workspaces would look for a package of the workspace in the registry (E404, or a stranger's).
      throw new CliRefusal(
        'CLI-003',
        member === null
          ? `Forma is installed in node_modules above ${above} (a workspace that hoists packages); forma reads ${own} only; run the next line ${from}, and again after each install at the workspace's root${why}${linkNote(project.npmDir, '; ')}`
          : `Forma is installed in node_modules above ${above} (a workspace that hoists packages), and ${where} depends on ${projectText(member, 120)}, a package of this workspace, so it cannot be installed on its own; forma ${cliVersion} reads Forma's packages from ${own} only`,
        member === null ? [line] : [],
        { dir: project.npmDir, untrusted_fields: ['dir'] },
      );
    }
    const install = reinstallLine(project.npmDir, { project, cwd });
    throw new CliRefusal('CLI-003', `Forma is not installed in ${where}: ${what}; ${install.says(`run ${install.line} in ${where}${install.why}`)}`, [install.next], {
      dir: project.npmDir,
      untrusted_fields: ['dir'],
    });
  }
  if (unfinished !== null) {
    const install = reinstallLine(project.npmDir, { project, cwd });
    throw new CliRefusal(
      'CLI-003',
      `${unfinished[0]} has no ${projectText(unfinished[1], 120)}, a file its package.json names: the install was not finished; ${install.says(`run ${install.line} in ${where}${install.why}`)}`,
      [install.next],
      { dir: project.npmDir, untrusted_fields: ['dir'] },
    );
  }
  for (const name of OPTIONAL) {
    const line = notRead.get(name);
    if (line !== undefined) info.push(`${line}; its version is unread`);
  }
  const mismatched: Mismatch[] = [];
  // The minor of the first mismatch picks the next lines; only a strict semver has one.
  let firstMinor: string | null = null;
  // Each mismatch as the message names it, from the version as it was read:
  // an unreadable one is quoted and called unreadable (versionInText).
  const named: string[] = [];
  const mismatch = (name: string, version: string) => {
    if (mismatched.length === 0) firstMinor = projectMinor(version);
    mismatched.push({ name, version: shownVersion(version) });
    named.push(`${name} ${versionInText(version)}`);
  };
  const cliMinor = majorMinor(cliVersion);
  // Each side's packages as read; npm's first is @getforma/core.
  const npm: Mismatch[] = [];
  const locked: Mismatch[] = [];
  for (const name of [...REQUIRED, ...OPTIONAL]) {
    const v = raw[name];
    if (v === undefined) continue;
    npm.push({ name: `@getforma/${name}`, version: v });
    if (projectMinor(v) !== cliMinor) mismatch(`@getforma/${name}`, v);
  }
  if (project.mode === 'stack') {
    // Contained, regular-file only and capped (BB-002): a link out of the root
    // is foreign data, and a FIFO or device must not hang or fill memory.
    const read = readContained(project.root, path.join(project.root, 'Cargo.lock'), CARGO_LOCK_CAP);
    const lock = read.ok ? read.text : null;
    if (!read.ok && read.why !== 'missing') info.push(`${notReadInfo('Cargo.lock', read.why)}; the crate versions are unread`);
    const cargo = readContained(project.root, path.join(project.root, 'Cargo.toml'), CONFIG_FILE_CAP);
    const doc = cargo.ok ? readToml(cargo.text) : null;
    // BB-166: cargo reads the Cargo.lock of the workspace's root, and may never read the app's own.
    const compared = doc?.workspace !== undefined || !fileAbove(project.root, 'Cargo.toml');
    if (!compared) info.push(LOCK_NOT_COMPARED);
    if (lock !== null) {
      const own = doc?.package;
      const crates = parseCargoLock(lock, typeof own === 'object' && own !== null && !Array.isArray(own) && typeof own.name === 'string' ? own.name : undefined);
      if (compared) for (const name of RELEASE_CRATES) for (const version of crates.get(name) ?? []) locked.push({ name, version });
      for (const [crate, key] of CRATES) {
        const found = crates.get(crate);
        if (!found) continue;
        versions[key] = shownVersion(found[0]);
        if (!compared) continue;
        for (const v of found) {
          if (projectMinor(v) !== cliMinor) {
            mismatch(crate, v);
            break;
          }
        }
      }
    }
  }
  const full = versions as Versions;
  const extra = info.length > 0 ? { info } : {};
  if (mismatched.length === 0) return { versions: full, match: true, mismatched, next: [], message: '', ...extra };
  const list = named.join(', ');
  const stale = cliMinor !== null ? staleInstall(project, mismatched, cliMinor) : null;
  if (stale) {
    const install = reinstallLine(project.npmDir, { project, cwd }, process.env, false);
    const how = install.says(`run ${install.line} in ${where}`);
    const message = `Installed ${list} ${named.length > 1 ? 'are' : 'is'} older than what ${stale} in ${where} gives (Forma ${cliMinor}.x): the install is stale; ${how}`;
    return { versions: full, match: false, mismatched, next: [install.next], message, how, ...extra };
  }
  const apart = disagreement(project, npm, locked, cliVersion, cwd);
  if (apart) return { versions: full, match: false, mismatched, ...apart, ...extra };
  const how = installHow(project.npmDir, `run the next line${whereRun(project, cwd)}`);
  return {
    versions: full,
    match: false,
    mismatched,
    next: nextLinesFor(firstMinor, project.npmDir, { project, cwd }),
    message: `Installed ${list} does not match this CLI (${cliVersion}, for Forma ${cliMinor}.x); ${how}`,
    how,
    ...extra,
  };
}

/** Refuses with CLI-001 when the report does not match. */
export function assertVersionsMatch(report: VersionReport): void {
  if (!report.match) {
    throw new CliRefusal('CLI-001', report.message, report.next, { versions: report.versions, untrusted_fields: [...VERSION_UNTRUSTED_FIELDS] });
  }
}

/** Clears the bad pair below: the last @babel/traverse that @getforma/compiler 3.2.0 reads right. */
const BABEL_NEXT = 'npm install --save-dev --save-exact @babel/traverse@7.29.15';
/** The same for an app that declares @babel/traverse itself: npm's scoped override pins the compiler's copy and leaves the app's own (BB-216). */
const BABEL_NEXT_SCOPED = 'npm pkg set "overrides.@getforma/compiler.@babel/traverse=7.29.15" && npm install';
/** The same where pnpm or yarn installed: a dependency of the app's own may leave the compiler's as it is, so these pin it there. pnpm's is a sentence: no one command does it in both pnpm 10 and pnpm 12. Before 10.6, pnpm does not read overrides there. */
const BABEL_NEXT_PNPM =
  "Add overrides: { '@babel/traverse': 7.29.15 } to the workspace's pnpm-workspace.yaml (in no pnpm workspace: to one beside package.json; make the file if there is none), then run pnpm install --no-frozen-lockfile (pnpm 10.6 or later)";
const BABEL_INSTALL_PNPM = 'pnpm install --no-frozen-lockfile';
const BABEL_NEXT_YARN = 'npm pkg set resolutions.@babel/traverse=7.29.15 && yarn install --no-immutable';

/** The compiler for an app of Forma 3.2.0 that reads every Babel 7, as an install asks for it. */
export const COMPILER_REPAIR = '@getforma/compiler@3.2.1';

/** Any 3.2.0 of @getforma/compiler: its release candidates misread Babel as it does. */
const COMPILER_320 = /^3\.2\.0(?:-[0-9A-Za-z.-]{1,40})?$/;

/**
 * The version of the @babel/traverse that @getforma/compiler 3.2.0 (`compiler`:
 * that version as installed, a release candidate too, BB-283) loads,
 * found as Node finds it: from the compiler's real path (pnpm keeps it in
 * node_modules/.pnpm), in the node_modules of each folder above, up to the
 * npm folder's own (its real path, where that is a link). Nothing outside that
 * one is read. `pnpm`: the compiler is in pnpm's store, whose lockfile a
 * workspace keeps in a folder above. Null when there is no such compiler, or
 * no such version can be read.
 */
function compilerBabel(project: Project): { version: string; compiler: string; pnpm: boolean } | null {
  try {
    const top = realpathSync.native(path.join(project.npmDir, 'node_modules'));
    let dir = containedPath(top, path.join(top, '@getforma', 'compiler'));
    const compiler = readJson(containedPath(top, path.join(dir, 'package.json')))?.version;
    if (typeof compiler !== 'string' || !COMPILER_320.test(compiler)) return null;
    const pnpm = path.relative(top, dir).split(path.sep).includes('.pnpm');
    for (; ; dir = path.dirname(dir)) {
      const modules = dir === top ? top : path.join(dir, 'node_modules');
      const babel = readJsonFile(containedPath(top, path.join(modules, '@babel', 'traverse', 'package.json')));
      if (!babel.ok && babel.why === 'missing' && dir !== top) continue;
      const version = babel.ok ? (babel.value as { version?: unknown } | null)?.version : null;
      return typeof version === 'string' ? { version, compiler, pnpm } : null;
    }
  } catch {
    // Not there, or it leads out of the npm folder's node_modules.
    return null;
  }
}

/**
 * What to say of a @babel/traverse that @getforma/compiler 3.2.0 misreads, and
 * the next line, or null for any other pair (BB-121): from 7.29.16 on, Babel 7
 * calls every import reassigned, so the compiler no longer knows its own
 * `mount` and refuses every page with BUILD-611. `again` ends the sentence for
 * a command that is to be run again. The line is for the folder forma ran in
 * (BB-313); pnpm's, a sentence, names its own.
 */
export function babelMisread(project: Project, again?: string, cwd: string = project.npmDir): { message: string; next: string } | null {
  const babel = compilerBabel(project);
  const release = babel && /^7\.(\d{1,9})\.(\d{1,9})$/.exec(babel.version);
  if (!release || Number(release[1]) < 29 || (Number(release[1]) === 29 && Number(release[2]) < 16)) return null;
  const pnpm = babel.pnpm || isFile(path.join(project.npmDir, 'pnpm-lock.yaml'));
  const pkg = readJson(path.join(project.npmDir, 'package.json'));
  const declared = ['dependencies', 'devDependencies', 'overrides'].some((field) => {
    const deps = pkg?.[field];
    return deps !== null && typeof deps === 'object' && Object.hasOwn(deps, '@babel/traverse');
  });
  const where = npmFolderName(project);
  const next = pnpm
    ? adminLinked(project.npmDir) ? ADMIN_LINKED_NEXT : BABEL_NEXT_PNPM.replace(BABEL_INSTALL_PNPM, (install) => `${ownInstall(project.npmDir, install)} in ${where}`)
    : fromNpmDir(project, cwd, ownInstall(project.npmDir, isFile(path.join(project.npmDir, 'yarn.lock')) ? BABEL_NEXT_YARN : `${declared ? BABEL_NEXT_SCOPED : BABEL_NEXT}${includeDev(project.npmDir)}`));
  const how = `${pnpm ? `follow the next line in ${where}` : `run the next line${whereRun(project, cwd)}`}${again === undefined ? '' : `, then ${again} again`}`;
  return {
    message: `@babel/traverse ${babel.version} does not work with @getforma/compiler ${babel.compiler}: it refuses pages that are right (BUILD-611); ${installHow(project.npmDir, how)}`,
    next,
  };
}

/** Whether Node finds a package from a folder: in its node_modules, or in that of a folder above. Existence only. */
function finds(from: string, name: string): boolean {
  if (existsSync(path.join(from, 'node_modules', name, 'package.json'))) return true;
  const above = path.dirname(from);
  return above !== from && finds(above, name);
}

/**
 * FORMA-684: what the installed @getforma/compiler or @getforma/build asks for
 * and Node does not find from there, so that the package does not load: the
 * reason, for a message. Null where nothing is missing, or neither is there.
 * npm install leaves an app so that started with the lockfile of create-app
 * 3.2.0's minimal or native-router: the packages are gone from the lockfile too.
 * npm install again would bring a Babel that compiler 3.2.0 misreads, so
 * `command` is then the one that helps. A lockfile that still has them is whole:
 * an install that was cut short, which the app's own install mends.
 */
export function lostPackage(npmDir: string, env: NodeJS.ProcessEnv = process.env): { why: string; command?: string } | null {
  for (const of of ['@getforma/compiler', '@getforma/build']) {
    let dir: string;
    try {
      dir = realpathSync.native(path.join(npmDir, 'node_modules', of));
    } catch {
      continue; // Not installed.
    }
    const pkg = readJson(path.join(dir, 'package.json'));
    const name = Object.keys((pkg?.dependencies ?? {}) as Record<string, unknown>).find((asked) => NPM_NAME.test(asked) && !finds(dir, asked));
    if (name === undefined) continue;
    const gone = `${projectText(name, 120)}, which ${of} needs, is gone`;
    const lock = npmLock(npmDir) as { packages: Record<string, unknown> } | null;
    const damaged = of === '@getforma/compiler' && pkg?.version === '3.2.0' && packageManager(npmDir) === 'npm' && lock !== null && lookUp(lock.packages, `node_modules/${of}`, name) === null;
    return damaged
      ? { why: `${gone}: npm install does that with a 3.2.0 starter`, command: addCommand(npmDir, ' -D -E', COMPILER_REPAIR, false, env) }
      : { why: `${gone} from node_modules` };
  }
  return null;
}

export interface ReexecPlan {
  /** Real path of the app's own CLI launcher. */
  bin: string;
  version: string;
}

export interface ReexecOptions {
  /** Off for the MCP door, which never re-executes another CLI. */
  enabled: boolean;
  env: NodeJS.ProcessEnv;
  /** This CLI's own package directory; defaults to ownPackageDir(). */
  selfDir?: string;
  /** This CLI's own version; defaults to ownVersion(). */
  selfVersion?: string;
}

/**
 * The app's own installed @getforma/cli, if the shell door should hand over to
 * it: re-execution is enabled, this process is not already a re-executed child,
 * the app's CLI is a different version, and it is not this very package.
 */
export function planReexec(project: Project, opts: ReexecOptions): ReexecPlan | null {
  if (!opts.enabled || opts.env[REEXEC_ENV]) return null;
  const dir = path.join(project.npmDir, 'node_modules', '@getforma', 'cli');
  const pkg = readJson(path.join(dir, 'package.json'));
  if (pkg?.name !== '@getforma/cli' || typeof pkg.version !== 'string') return null;
  if (pkg.version === (opts.selfVersion ?? ownVersion())) return null;
  let realDir: string;
  let realSelf: string;
  try {
    realDir = realpathSync.native(dir);
    realSelf = realpathSync.native(opts.selfDir ?? ownPackageDir());
  } catch {
    return null;
  }
  if (realDir === realSelf) return null;
  const binField = pkg.bin;
  const rel =
    typeof binField === 'string'
      ? binField
      : binField !== null && typeof binField === 'object' && typeof (binField as Record<string, unknown>).forma === 'string'
        ? ((binField as Record<string, unknown>).forma as string)
        : 'bin/forma.js';
  let bin: string;
  try {
    bin = realpathSync.native(path.resolve(realDir, rel));
  } catch {
    return null;
  }
  const inside = path.relative(realDir, bin);
  if (inside === '..' || inside.startsWith(`..${path.sep}`) || path.isAbsolute(inside) || !isFile(bin)) return null;
  return { bin, version: pkg.version };
}

/** The signals that stop a command: the app's CLI gets each one the typed forma does. */
const STOPS: readonly NodeJS.Signals[] = ['SIGINT', 'SIGTERM', 'SIGHUP'];

/**
 * Runs in the app's CLI, whatever its version, before its own code: it stops,
 * as a SIGTERM stops it, once the forma that was typed is gone and the channel
 * between them closes. The channel keeps neither running.
 */
const WATCHES_TYPED = "if (process.channel) { process.on('disconnect', () => process.kill(process.pid, 'SIGTERM')); process.channel.unref(); }";

/**
 * Runs the app's CLI with the same arguments and gives its exit status; dies
 * of the signal it died of (BB-149). On POSIX it is in a session of its own,
 * so that a Ctrl-C reaches it once, from here, and not from the terminal too.
 */
export function runReexec(plan: ReexecPlan, argv: string[], env: NodeJS.ProcessEnv, cwd: string): Promise<number> {
  // The app's CLI could not be started: the launch folder went between this
  // CLI's start and the spawn (BB-031's race), or node itself cannot be run.
  // The environment (CLI-003), never an uncoded failure.
  const notStarted = (err: unknown) => {
    const errno = (err as NodeJS.ErrnoException).code;
    return new CliRefusal(
      'CLI-003',
      `the app's own forma CLI could not be started${typeof errno === 'string' ? ` (${errno})` : ''}; the working folder may no longer exist`,
      ['cd into the app folder, then re-run the command'],
    );
  };
  try {
    statSync(cwd);
  } catch (err) {
    throw notStarted(err);
  }
  const posix = process.platform !== 'win32';
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(WATCHES_TYPED)}`, plan.bin, ...argv], {
      cwd,
      stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
      env: { ...env, [REEXEC_ENV]: '1' },
      detached: posix,
    });
    // On Windows the console tells the app's CLI itself; here it is only outlived.
    const stop = (signal: NodeJS.Signals) => void (posix && child.kill(signal));
    for (const signal of STOPS) process.on(signal, stop);
    const over = () => {
      for (const signal of STOPS) process.off(signal, stop);
    };
    child.on('error', (err) => {
      over();
      reject(notStarted(err));
    });
    child.on('exit', (code, signal) => {
      over();
      if (signal !== null) process.kill(process.pid, signal);
      resolve(code ?? 1);
    });
  });
}

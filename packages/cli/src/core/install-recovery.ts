import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ADMIN_LINKED, ADMIN_LINKED_NEXT, adminLinked, isOutside, linksNote, moduleLinks, unlinkCommand } from './install-links.js';

function fileExists(file: string): boolean {
  return statSync(file, { throwIfNoEntry: false })?.isFile() === true;
}

// A nested package can belong to a workspace installation or to an independent
// npm installation in the member. npm records the exact installed paths in
// node_modules/.package-lock.json. Public locks also record those paths.
function readNpmJson(file: string, cap: number): { version?: unknown; packages?: Record<string, { version?: unknown }> } | null {
  let fd: number | undefined;
  try {
    if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) return null;
    fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    const st = fstatSync(fd);
    if (!st.isFile() || st.size === 0 || st.size > cap) return null;
    const bytes = Buffer.alloc(st.size);
    for (let offset = 0; offset < bytes.length;) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (!count) return null;
      offset += count;
    }
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function npmInstallOwner(target: string, linked: boolean): string | null {
  const pkg = path.join(target, 'node_modules', '@getforma', 'cli');
  // Behind a link is the version that another project installed.
  const installed = linked ? undefined : readNpmJson(path.join(pkg, 'package.json'), 1024 * 1024)?.version;
  const lockCap = 16 * 1024 * 1024;
  let owner: string | undefined;
  let recorded = false;
  // Only inspect fixed npm metadata on the package's own physical ancestor
  // chain. Never use a path from the lock or follow a linked node_modules.
  for (let dir = target, depth = 0; depth < 32 && dir !== path.dirname(dir); dir = path.dirname(dir), depth++) {
    if (!lstatSync(path.join(dir, 'package.json'), { throwIfNoEntry: false })?.isFile()) continue;
    const key = path.relative(dir, pkg).split(path.sep).join('/');
    const modules = path.join(dir, 'node_modules');
    const hidden = lstatSync(modules, { throwIfNoEntry: false })?.isDirectory()
      ? readNpmJson(path.join(modules, '.package-lock.json'), lockCap)?.packages?.[key] : null;
    const shrinkwrap = path.join(dir, 'npm-shrinkwrap.json');
    const lock = fileExists(shrinkwrap) ? shrinkwrap : path.join(dir, 'package-lock.json');
    const packages = readNpmJson(lock, lockCap)?.packages;
    if (!hidden && !packages?.[key]) continue;
    recorded = true;
    // npm ci restores the public lock. A former workspace install may have
    // recorded this very path with a different version of the CLI.
    const record = packages ? packages[key] : hidden;
    if (!record || (typeof installed === 'string' && record.version !== installed)) continue;
    if (dir === target && hidden && (!installed || hidden.version === installed)) return dir;
    if (owner) return null;
    owner = dir;
  }
  return owner ?? (recorded ? null : target);
}

/** What each leaves in node_modules when an install has ended; of yarn, yarn 1 and the later ones. */
export const INSTALL_RECORDS = { npm: ['.package-lock.json'], pnpm: ['.modules.yaml'], yarn: ['.yarn-integrity', '.yarn-state.yml'] } as const;

/**
 * BB-312: whether `dir` is an app that yarn installed with Plug'n'Play: its
 * .pnp.cjs stands beside its yarn.lock, and no install in node_modules has
 * ended since. Another lockfile says nothing there: every starter has npm's.
 */
export function plugAndPlay(dir: string): boolean {
  const has = (name: string) => fileExists(path.join(dir, name));
  return has('.pnp.cjs') && has('yarn.lock') && !Object.values(INSTALL_RECORDS).flat().some(name => has(`node_modules/${name}`));
}

// As packageManager in versions.ts: beside npm's lockfile one of pnpm or yarn is
// a stray, unless the record in node_modules is theirs.
function otherInstaller(dir: string): 'pnpm' | 'yarn' | null {
  if (plugAndPlay(dir)) return 'yarn';
  const has = (...names: string[]) => names.some(name => fileExists(path.join(dir, name)));
  const npm = has('package-lock.json', 'npm-shrinkwrap.json');
  if (npm && has('node_modules/.package-lock.json')) return null;
  if (has('pnpm-lock.yaml') && (!npm || has('node_modules/.modules.yaml'))) return 'pnpm';
  return has('yarn.lock') && (!npm || has('node_modules/.yarn-integrity', 'node_modules/.yarn-state.yml')) ? 'yarn' : null;
}

// As isYarn1 in versions.ts: a later yarn refuses the flags of yarn 1, and its
// app can still have a lockfile of yarn 1.
function isYarn1(dir: string): boolean {
  if (plugAndPlay(dir) || ['.yarnrc.yml', 'node_modules/.yarn-state.yml'].some(name => fileExists(path.join(dir, name)))) return false;
  let pinned: unknown;
  try {
    pinned = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')).packageManager;
  } catch {
    // Not JSON: it names no yarn.
  }
  if (typeof pinned === 'string' && /^yarn@(?![01]\.)/.test(pinned)) return false;
  return readFileSync(path.join(dir, 'yarn.lock'), 'utf8').includes('# yarn lockfile v1');
}

// A long-running check or MCP server moves the process to the app's npm
// directory. Its recovery line is still pasted in the original shell.
let launchDirectory: string | undefined;
try {
  launchDirectory = process.cwd();
} catch {
  // A launcher can start with a directory that has already disappeared.
}

// The npm folder whose node_modules has the package at `pkg`, a real path, as
// the working directory or the launch path leads to it. Node gives the real
// path alone: where a folder on the way is a link, that is in another checkout,
// which no line may change (BB-292).
function startedFrom(pkg: string): string | null {
  const folders: string[] = [];
  if (launchDirectory) {
    for (let dir = launchDirectory, below = ''; dir !== below; below = dir, dir = path.dirname(dir)) folders.push(dir, path.join(dir, 'admin'));
  }
  if (process.argv[1]) folders.push(path.resolve(process.argv[1], '../../../../..'));
  return folders.find(dir => realPath(path.join(dir, 'node_modules', '@getforma', 'cli')) === pkg) ?? null;
}

function realPath(file: string): string {
  try {
    return realpathSync.native(file);
  } catch {
    return file;
  }
}

const BROKEN = "part of @getforma/cli's install is missing or broken";

// This runs even if every other file in the CLI is missing. The built CLI uses
// it for a dependency or a worker that could only be loaded later.
export function installRecovery(moduleURL: string | URL): { message: string; next: string[] } {
  const fallback = {
    message: `${BROKEN}; run npm ci --include=dev in the folder whose node_modules holds it`,
    next: ['npm ci --include=dev'],
  };
  try {
    // Both the launcher and installed dist chunks sit one directory below the package.
    const modules = path.resolve(path.dirname(fileURLToPath(moduleURL)), '../../..');
    // pnpm keeps the package in its store, below the folder that it installed (BB-276).
    const store = modules.indexOf(path.join(path.sep, 'node_modules', '.pnpm') + path.sep);
    let local = store < 0 ? path.dirname(modules) : modules.slice(0, store);
    const pkg = realPath(path.resolve(path.dirname(fileURLToPath(moduleURL)), '..'));
    const app = startedFrom(pkg);
    if (app !== null && adminLinked(app)) return { message: `${BROKEN}; ${ADMIN_LINKED}`, next: [ADMIN_LINKED_NEXT] };
    // A copy that is neither in the app nor in a project around it is another one's, behind a link: the app gets its own.
    const home = app === null ? null : realPath(app);
    const linked = home !== null && isOutside(home, pkg) && isOutside(local, home);
    if (linked) local = home;
    else if (path.basename(modules) !== 'node_modules') return fallback;
    if (!fileExists(path.join(local, 'package.json'))) return fallback;
    const other = store >= 0 && !linked ? 'pnpm' : otherInstaller(local);
    const target = other === null ? npmInstallOwner(local, linked) : local;
    if (!target) return {
      message: "npm's installation records disagree about which project should restore this copy of @getforma/cli",
      next: ['Check which npm project should own this CLI and use its intended lockfile to restore the dependencies'],
    };
    if (!launchDirectory) return fallback;
    const cwd = realpathSync.native(launchDirectory);
    let folder = path.relative(cwd, target).split(path.sep).join('/') || '.';
    if (folder.startsWith('-')) folder = './' + folder;
    return recoveryIn(target, folder, other, local);
  } catch {
    return fallback;
  }
}

function recoveryIn(target: string, folder: string, other: 'pnpm' | 'yarn' | null, local: string): { message: string; next: string[] } {
  const locked = ['package-lock.json', 'npm-shrinkwrap.json'].some(name => fileExists(path.join(target, name)));
  // The command is shared by POSIX shells and Windows terminals. Never embed
  // absolute paths or a name that could be interpreted by either shell.
  const portable = !path.isAbsolute(folder) && /^[\p{L}\p{M}\p{N} ._/'(),+-]+$/u.test(folder);
  // npm accepts the real relative path as a prefix. A linked frontend's
  // logical alias can resolve file: dependencies against the wrong folder.
  // Each step runs from the original shell, including Windows PowerShell 5.1.
  const prefix = !portable || folder === '.' ? '.' : `"${folder}"`;
  const npm = `npm --prefix ${prefix}`;
  const next = [];
  if (!portable) next.push(`Open the ${other === null ? 'npm ' : ''}project that owns this install in your terminal`);
  // Through such links the lines below would change another folder (BB-289, BB-292, as ownInstall in project.ts).
  const links = [...new Set([target, local])].flatMap(dir => {
    const from = [prefix === '.' ? '' : folder, path.relative(target, dir).split(path.sep).join('/')].filter(Boolean);
    return moduleLinks(dir).map(link => [...from, link].join('/'));
  });
  if (links.length === 1 && links[0].endsWith('node_modules')) next.push(`node -e "fs.unlinkSync(process.argv[1])" "${links[0]}"`);
  else if (links.length) next.push(unlinkCommand(links));
  const message = `${BROKEN}; ${links.length ? linksNote(links, false, 'the next lines give this app') : `reinstall the dependencies of the ${other === null ? 'npm ' : ''}project that owns it`}`;
  if (other !== null) {
    // Else the install takes node_modules away, and the CLI with it.
    if (plugAndPlay(target)) next.push("Set nodeLinker: node-modules in that project's .yarnrc.yml");
    // Without these pnpm and yarn 1 do not look for a file that is missing in a package.
    const flags = other === 'pnpm' ? ' --force --prod=false' : isYarn1(target) ? ' --check-files --production=false' : '';
    next.push(`${other} ${other === 'pnpm' ? '--dir' : '--cwd'} ${prefix} install${flags}`);
    return { message, next };
  }
  if (!locked) next.push(`${npm} install --package-lock-only --package-lock=true --include=dev`);
  next.push(`${npm} ci --include=dev`);
  return { message, next };
}

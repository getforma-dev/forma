import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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

function npmInstallOwner(target: string): string | null {
  const pkg = path.join(target, 'node_modules', '@getforma', 'cli');
  const installed = readNpmJson(path.join(pkg, 'package.json'), 1024 * 1024)?.version;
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

// As packageManager in versions.ts: beside npm's lockfile one of pnpm or yarn is
// a stray, unless the record in node_modules is theirs.
function otherInstaller(dir: string): 'pnpm' | 'yarn' | null {
  const has = (...names: string[]) => names.some(name => fileExists(path.join(dir, name)));
  const npm = has('package-lock.json', 'npm-shrinkwrap.json');
  if (npm && has('node_modules/.package-lock.json')) return null;
  if (has('pnpm-lock.yaml') && (!npm || has('node_modules/.modules.yaml'))) return 'pnpm';
  return has('yarn.lock') && (!npm || has('node_modules/.yarn-integrity', 'node_modules/.yarn-state.yml')) ? 'yarn' : null;
}

// As isYarn1 in versions.ts: a later yarn refuses the flags of yarn 1, and its
// app can still have a lockfile of yarn 1.
function isYarn1(dir: string): boolean {
  if (['.yarnrc.yml', 'node_modules/.yarn-state.yml'].some(name => fileExists(path.join(dir, name)))) return false;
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

// This runs even if every other file in the CLI is missing. The built CLI uses
// it for a dependency or a worker that could only be loaded later.
export function installRecovery(moduleURL: string | URL): { message: string; next: string[] } {
  const fallback = {
    message: "part of @getforma/cli's install is missing or broken; run npm ci --include=dev in the folder whose node_modules holds it",
    next: ['npm ci --include=dev'],
  };
  try {
    // Both the launcher and installed dist chunks sit one directory below the package.
    const modules = path.resolve(path.dirname(fileURLToPath(moduleURL)), '../../..');
    // pnpm keeps the package in its store, below the folder that it installed (BB-276).
    const store = modules.indexOf(path.join(path.sep, 'node_modules', '.pnpm') + path.sep);
    const local = store < 0 ? path.dirname(modules) : modules.slice(0, store);
    if (path.basename(modules) !== 'node_modules' || !fileExists(path.join(local, 'package.json'))) return fallback;
    const other = store >= 0 ? 'pnpm' : otherInstaller(local);
    const target = other === null ? npmInstallOwner(local) : local;
    if (!target) return {
      message: "npm's installation records disagree about which project should restore this copy of @getforma/cli",
      next: ['Check which npm project should own this CLI and use its intended lockfile to restore the dependencies'],
    };
    if (!launchDirectory) return fallback;
    const cwd = realpathSync.native(launchDirectory);
    let folder = path.relative(cwd, target).split(path.sep).join('/') || '.';
    if (folder.startsWith('-')) folder = './' + folder;
    return recoveryIn(target, folder, other);
  } catch {
    return fallback;
  }
}

function recoveryIn(target: string, folder: string, other: 'pnpm' | 'yarn' | null): { message: string; next: string[] } {
  const locked = ['package-lock.json', 'npm-shrinkwrap.json'].some(name => fileExists(path.join(target, name)));
  const message = "part of @getforma/cli's install is missing or broken; reinstall the dependencies of the npm project that owns it";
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
  // Through a linked node_modules the lines below would write into another folder (BB-289, as ownInstall in project.ts).
  const modules = path.join(target, 'node_modules');
  if (lstatSync(modules, { throwIfNoEntry: false })?.isSymbolicLink()) {
    next.push(`node -e "fs.unlinkSync(process.argv[1])" ${prefix === '.' ? '"node_modules"' : `"${folder}/node_modules"`}`);
  }
  if (other !== null) {
    // Without these pnpm and yarn 1 do not look for a file that is missing in a package.
    const flags = other === 'pnpm' ? ' --force --prod=false' : isYarn1(target) ? ' --check-files --production=false' : '';
    next.push(`${other} ${other === 'pnpm' ? '--dir' : '--cwd'} ${prefix} install${flags}`);
    return { message: message.replace('npm project', 'project'), next };
  }
  if (!locked) next.push(`${npm} install --package-lock-only --package-lock=true --include=dev`);
  next.push(`${npm} ci --include=dev`);
  return { message, next };
}

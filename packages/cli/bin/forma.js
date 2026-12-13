#!/usr/bin/env node
// The forma launcher. Client configs and install lines name this path
// (bin/forma.js); the CLI itself is dist/cli.js. Line endings stay LF on every
// checkout (.gitattributes): a CRLF shebang line breaks `env` on Unix (FORMA-164).
//
// A CLI that cannot be loaded (an npm ci that was killed) is CLI-003 (BB-158),
// in the form of src/core/refusal.ts, which cannot be imported here; on a Node
// older than the package's engines it says that instead (BB-180).
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

function fileExists(file) {
  return statSync(file, { throwIfNoEntry: false })?.isFile() === true;
}

// A nested package can belong to a workspace installation or to an independent
// npm installation in the member. npm records the exact installed paths in
// node_modules/.package-lock.json. Public locks also record those paths.
function readNpmJson(file, cap) {
  let fd;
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

function npmInstallOwner(target) {
  const pkg = path.join(target, 'node_modules', '@getforma', 'cli');
  const installed = readNpmJson(path.join(pkg, 'package.json'), 1024 * 1024)?.version;
  const lockCap = 16 * 1024 * 1024;
  let owner;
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

// A long-running check or MCP server moves the process to the app's npm
// directory. Its recovery line is still pasted in the original shell.
let launchDirectory;
try {
  launchDirectory = process.cwd();
} catch {
  // A launcher can start with a directory that has already disappeared.
}

// This runs even if every other file in the CLI is missing. The built CLI uses
// it for a dependency or a worker that could only be loaded later.
export function installRecovery(moduleURL) {
  const fallback = {
    message: "part of @getforma/cli's install is missing or broken; run npm ci in the folder whose node_modules holds it",
    next: ['npm ci'],
  };
  try {
    // Both the launcher and installed dist chunks sit one directory below the package.
    const modules = path.resolve(path.dirname(fileURLToPath(moduleURL)), '../../..');
    const local = path.dirname(modules);
    if (path.basename(modules) !== 'node_modules' || !fileExists(path.join(local, 'package.json'))) return fallback;
    const target = npmInstallOwner(local);
    if (!target) return {
      message: "npm's installation records disagree about which project should restore this copy of @getforma/cli",
      next: ['Check which npm project should own this CLI and use its intended lockfile to restore the dependencies'],
    };
    if (!launchDirectory) return fallback;
    const cwd = realpathSync.native(launchDirectory);
    let folder = path.relative(cwd, target).split(path.sep).join('/') || '.';
    if (folder.startsWith('-')) folder = './' + folder;
    return recoveryIn(target, folder);
  } catch {
    return fallback;
  }
}

function recoveryIn(target, folder) {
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
  if (!portable) next.push('Open the npm project that owns this install in your terminal');
  if (!locked) next.push(`${npm} install --package-lock-only --package-lock=true --include=dev`);
  next.push(`${npm} ci --include=dev`);
  return { message, next };
}

// Under --preserve-symlinks-main, import.meta.url names npm's .bin link.
// Resolve the actual launcher before looking up dist. A bundled chunk or an
// import of the recovery helper must never start a command.
function mainLauncher() {
  if (import.meta.main === false) return null;
  try {
    const file = realpathSync.native(fileURLToPath(import.meta.url));
    if (path.basename(file) !== 'forma.js' || path.basename(path.dirname(file)) !== 'bin') return null;
    // Node versions before import.meta.main compare the invoked file instead.
    if (import.meta.main !== true && realpathSync.native(process.argv[1]) !== file) return null;
    return pathToFileURL(file);
  } catch {
    return null;
  }
}

const launcher = mainLauncher();
if (launcher) {
  const args = process.argv.slice(2);
  let run;
  try {
    ({ run } = await import(new URL('../dist/cli.js', launcher).href));
  } catch {
    // Whatever the reason, it names this machine's folders: it is not shown.
  }

  if (typeof run === 'function') {
    process.exitCode = await run(args);
  } else {
    const code = 'CLI-003';
    const meaning = 'No app, or no install';
    // The package's engines (BB-180): on an older Node the install is whole and npm ci changes nothing.
    const node = process.versions.node;
    const old = Number(node.split('.')[0]) < 22;
    const { message, next } = old
      ? { message: `@getforma/cli needs Node.js 22 or later; this is Node.js ${node}`, next: ['Install Node.js 22 or later, then run the command again'] }
      : installRecovery(launcher);
    const json = args.some((arg) => arg === '--json' || arg.startsWith('--json='));
    const out = json ? process.stdout : process.stderr;
    // A reader that has gone changes nothing.
    out.on('error', () => {});
    out.write(json ? `${JSON.stringify({ schema: 'forma-refusal/1', ok: false, code, meaning, message, next })}\n` : `forma: ${code} ${meaning}: ${message}\n${next.map(line => `next: ${line}\n`).join('')}`);
    process.exitCode = 3;
  }
}

// The links in an app through which an install would change another folder
// (BB-289, BB-292), as a git worktree has them that shares another checkout's
// packages. Every line that installs asks here: the commands' (project.ts) and
// the launcher's (install-recovery.ts), which is built into one file, so this
// module imports nothing of the CLI.

import { lstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

/** On Windows a junction too. */
function isLink(file: string): boolean {
  try {
    return lstatSync(file).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * The links that go before an install in the npm folder, by their paths from
 * it: node_modules itself, else each scope folder in it. Behind such a link
 * npm renames and removes packages, and pnpm and yarn write. A link to one
 * package (npm link) is none of them: no installer writes through it.
 */
export function moduleLinks(npmDir: string): string[] {
  const modules = path.join(npmDir, 'node_modules');
  if (isLink(modules)) return ['node_modules'];
  let names: string[] = [];
  try {
    names = readdirSync(modules);
  } catch {
    // Nothing is installed.
  }
  // npm takes any folder that starts with @ for a scope.
  return names.filter((name) => name.startsWith('@') && isLink(path.join(modules, name))).sort().map((name) => `node_modules/${name}`);
}

/** A path as it can stand in a line for any shell, inside a JavaScript string, and in a message: each other character is escaped as JavaScript has it. */
const plain = (file: string) => file.replace(/[^\p{L}\p{M}\p{N} _@.,/~+-]/gu, (c) => c.split('').map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`).join(''));

/** The command that removes `links`, paths from where it runs: the links themselves, never what they point to. On a real folder it fails. */
export function unlinkCommand(links: readonly string[]): string {
  const quoted = links.map((link) => `'${plain(link)}'`);
  return `node -e "${quoted.length === 1 ? `fs.unlinkSync(${quoted[0]})` : `[${quoted.join(', ')}].forEach((link) => fs.unlinkSync(link))`}"`;
}

/** What a message says of `links`, paths from the npm folder; `admin` where that is admin/. */
export function linksNote(links: readonly string[], admin: boolean, gives = 'the next line gives this app'): string {
  const names = links.map((link, i) => (i === 0 ? `${admin ? 'admin/' : ''}${plain(link)}` : plain(path.posix.basename(link))));
  const last = names.pop();
  const are = names.length === 0 ? `${last} is a link to another folder` : `${names.join(', ')} and ${last} are links to other folders`;
  return `${are}, and ${gives} an install of its own`;
}

/** Whether `dir` is neither `root` nor below it; both are real paths. */
export function isOutside(root: string, dir: string): boolean {
  const rel = path.relative(root, dir);
  return rel.split(path.sep)[0] === '..' || path.isAbsolute(rel);
}

function hasCargoToml(dir: string): boolean {
  try {
    return statSync(path.join(dir, 'Cargo.toml')).isFile();
  } catch {
    return false;
  }
}

/** Whether `npmDir` has the place of a Stack app's npm folder: admin/, beside a Cargo.toml. */
export function isAdmin(npmDir: string): boolean {
  return path.basename(npmDir) === 'admin' && hasCargoToml(path.dirname(npmDir));
}

/**
 * Whether a Stack app's admin/ is a link to another checkout's, which no line
 * may change (BB-292): what it leads to stands in an app of its own, beside a
 * Cargo.toml. A frontend/ beside the app's backend/ (BB-194) is the app's own,
 * also where the Cargo.toml of a workspace is above both.
 */
export function adminLinked(npmDir: string): boolean {
  if (!isLink(npmDir) || !isAdmin(npmDir)) return false;
  try {
    const root = realpathSync.native(path.dirname(npmDir));
    const real = realpathSync.native(npmDir);
    const holder = path.dirname(real);
    return isOutside(root, real) && isOutside(holder, root) && hasCargoToml(holder);
  } catch {
    // It leads nowhere.
    return false;
  }
}

/** What a message says of such an admin/, and the next step there, in words. */
export const ADMIN_LINKED = 'admin/ is a link to another folder, and an install there would change that folder, not this app';
export const ADMIN_LINKED_NEXT = "Replace the link admin/ with a folder of the app's own, or run forma in the checkout that it leads to";

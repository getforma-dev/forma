// Packages that node_modules holds as links: npm's way to install a local one
// (`npm i ../../packages/fmt`, `npm link`, a workspace's member).
//
// What is outside the app root is not read for findings, and an info line says
// so (D58.2, D71f). A linked package gets one line, whatever number of its
// files is imported, in the same words from the lint and the types layer, so an
// answer has it once (BB-242). A package whose real path has a node_modules
// segment is an installed one (hoisted, or in a store): it gets none.
//
// Only links are followed outside the root: no file is read there.

import { existsSync, readdirSync, realpathSync, type Dirent } from 'node:fs';
import path from 'node:path';
import type { Project } from './project.js';
import { projectPath, projectText } from './render.js';

/** The real path of a file, or null when it cannot be resolved (missing, a dangling link). */
export function realOrNull(file: string): string | null {
  try {
    return realpathSync.native(file);
  } catch {
    return null;
  }
}

/** Whether a path has a node_modules segment. */
export function inNodeModules(file: string): boolean {
  return file.split(/[\\/]/).includes('node_modules');
}

function entries(dir: string): Dirent[] {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

/** The names of the packages that a node_modules folder holds as links. */
function linksIn(modules: string): string[] {
  return entries(modules).flatMap((e) => {
    if (e.isSymbolicLink()) return [e.name];
    const scoped = e.name.startsWith('@') ? entries(path.join(modules, e.name)) : [];
    return scoped.filter((s) => s.isSymbolicLink()).map((s) => `${e.name}/${s.name}`);
  });
}

export interface LinkedPackages {
  /** The real folder of the package that an import from the folder `dir` names, in the nearest node_modules that has it; null when none has. */
  folder(dir: string, name: string): string | null;
  /**
   * The info line for the package that holds `real`, a real path outside the
   * app root: a file, or the package's own folder. Null when no package holds
   * it; `byName` says that one does, since a package's name led there.
   */
  unread(real: string, byName: boolean): string | null;
}

/** The packages of an app, looked up once each for the life of this object: one run of a layer. */
export function linkedPackages(project: Pick<Project, 'root' | 'npmDir'>): LinkedPackages {
  const above = new Map<string, string[]>();
  /** The node_modules folders that an import from `dir` is looked for in, nearest first. */
  const modulesFrom = (dir: string): string[] => {
    let found = above.get(dir);
    if (found === undefined) {
      const own = path.join(dir, 'node_modules');
      const up = path.dirname(dir);
      found = [...(existsSync(own) ? [own] : []), ...(up === dir ? [] : modulesFrom(up))];
      above.set(dir, found);
    }
    return found;
  };
  const reals = new Map<string, string | null>();
  const realOf = (at: string): string | null => {
    if (!reals.has(at)) reals.set(at, realOrNull(at));
    return reals.get(at)!;
  };
  let named: Map<string, string> | undefined;
  /** The names of the app's linked packages, by real folder: read only for an app that imports from outside its root. */
  const names = (): Map<string, string> => {
    if (named === undefined) {
      named = new Map();
      for (const modules of modulesFrom(project.npmDir)) {
        for (const name of linksIn(modules)) {
          const real = realOf(path.join(modules, name));
          if (real !== null && !named.has(real)) named.set(real, name);
        }
      }
    }
    return named;
  };
  return {
    folder(dir, name) {
      for (const modules of modulesFrom(dir)) {
        const real = realOf(path.join(modules, name));
        if (real !== null) return real;
      }
      return null;
    },
    unread(real, byName) {
      const line = (shown: string) => `package ${shown} was not checked: its real path is outside the app root`;
      let own: string | null = null;
      for (let at = real, below = ''; at !== below; below = at, at = path.dirname(at)) {
        const name = names().get(at);
        if (name !== undefined) return line(projectText(name));
        if (byName && own === null && existsSync(path.join(at, 'package.json'))) own = at;
      }
      // Linked from another place, such as the node_modules of a linked package: named by its folder.
      return byName ? line(projectPath(own ?? path.dirname(real), { root: project.root })) : null;
    },
  };
}

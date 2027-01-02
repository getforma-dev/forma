// Whether a lockfile of npm's is complete (BB-263): npm ci installs only from
// one that holds, at a version that fits, all that its packages need. The
// app's own package.json is compared in project.ts.
//
// Only what is certain counts. The peers of a package that is not a folder of
// the app, bundled and shrinkwrapped packages, and a request that is no plain
// range (a tag, a git, file or npm: spec) are left out, so a lockfile that npm accepts is never called incomplete. npm looks at
// what package.json leads to, and of a package linked from a folder of the app
// (a workspace's member too) only at what that package asks for itself.

import { readdirSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { npmAdmits } from './semver-range.js';

type Fields = Record<string, unknown>;

const record = (value: unknown): Fields => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Fields) : {});
type Admits = typeof npmAdmits;
const isRange = (spec: unknown, admits: Admits): spec is string => typeof spec === 'string' && admits(spec, '0.0.0') !== null;

/** npmAdmits that keeps its answers: the packages of a lockfile ask for the same few ranges again and again. */
function keptAdmits(): Admits {
  const kept = new Map<string, boolean | null>();
  return (spec, version) => {
    const key = `${version} ${spec}`;
    let answer = kept.get(key);
    if (answer === undefined) kept.set(key, (answer = npmAdmits(spec, version)));
    return answer;
  };
}

/** The key of the locked package that `from` gets for `name`: the nearest node_modules, from its own upwards. */
export function lookUp(packages: Fields, from: string, name: string): string | null {
  for (let at = from; ; at = at.slice(0, Math.max(0, at.lastIndexOf('/')))) {
    const key = `${at === '' ? '' : `${at}/`}node_modules/${name}`;
    if (Object.hasOwn(packages, key)) return key;
    if (at === '') return null;
  }
}

/** Every package name that package.json's `overrides` names at any depth, with its range where a plain name-to-range entry is all there is on it, else null. */
function overridesOf(overrides: unknown, admits: Admits): Map<string, string | null> {
  const found = new Map<string, string | null>();
  const walk = (level: Fields, top: boolean): void => {
    for (const [key, value] of Object.entries(level)) {
      if (key === '.') continue;
      const name = key.replace(/(?<=.)@.*$/, '');
      const plain = top && name === key && isRange(value, admits) && !['', '*'].includes(value.trim());
      found.set(name, plain && !found.has(name) ? value : null);
      walk(record(value), false);
    }
  };
  walk(record(overrides), true);
  return found;
}

/**
 * Whether `packages`, the entries of a lockfile, lack something for certain:
 * a dependency of one of them at a version in its range, a dependency or a
 * required peer that a package linked from a folder of the app declares now, or the version that a
 * plain override asks for. `declared` names what package.json asks for, and
 * `manifest` gives the package.json of a linked folder, null when not read.
 */
export function lockIncomplete(packages: Fields, declared: readonly string[], overrides: unknown, manifest: (folder: string) => unknown): boolean {
  const admits = keptAdmits();
  const overridden = overridesOf(overrides, admits);
  /** Whether npm refuses the locked package at `key` for `range`. */
  const misfits = (key: string, range: string): boolean => {
    const { version, name, link } = record(packages[key]);
    // An entry with a name is an alias's.
    return typeof version === 'string' && name === undefined && link !== true && admits(range, version) === false;
  };
  const seen = new Set<string>();
  const queue: string[] = [];
  const visit = (key: string): void => {
    const { link, inBundle } = record(packages[key]);
    if (seen.has(key) || link === true || inBundle === true) return;
    seen.add(key);
    queue.push(key);
  };
  /** Whether the lockfile lacks what `pkg` at `key` asks for, `anyVersion` or one in the range; what it holds is given to `found`. */
  const lacks = (key: string, pkg: Fields, needs: Fields, found: (key: string) => void, anyVersion = false, inside: readonly string[] = []): boolean => {
    const bundled = pkg.bundleDependencies ?? pkg.bundledDependencies;
    return Object.entries(needs).some(([need, range]) => {
      if (bundled === true || (Array.isArray(bundled) && bundled.includes(need))) return false;
      const at = lookUp(packages, key, need);
      if (at !== null) found(at);
      if (!isRange(range, admits) || record(pkg.acceptDependencies)[need] !== undefined) return false;
      // What a shrinkwrap leads to is all below the package that brings it: one further up is another's.
      return at === null || (inside.length > 0 && !inside.some((folder) => at.startsWith(folder))) || (!anyVersion && record(packages[at]).inBundle !== true && !overridden.has(need) && misfits(at, range));
    });
  };

  for (const entry of Object.values(packages).map(record)) {
    // npm looks at no package linked from outside its own folder.
    if (entry.link !== true || typeof entry.resolved !== 'string' || entry.resolved.startsWith('../')) continue;
    const pkg = record(manifest(entry.resolved));
    // A peer that the lockfile names for the folder is settled there, also when it lacks it: npm was told to (legacy-peer-deps, force).
    const settled = record(record(packages[entry.resolved]).peerDependencies);
    const peers = Object.entries(record(pkg.peerDependencies)).filter(([name, range]) => record(record(pkg.peerDependenciesMeta)[name]).optional !== true && settled[name] !== range);
    if (lacks(entry.resolved, pkg, { ...Object.fromEntries(peers), ...record(pkg.dependencies), ...record(pkg.optionalDependencies), ...record(pkg.devDependencies) }, () => {})) return true;
  }
  for (const name of declared) {
    const at = lookUp(packages, '', name);
    if (at !== null) visit(at);
  }
  /** The folders of the packages that bring a shrinkwrap. */
  const wraps: string[] = [];
  for (const key of queue) {
    const pkg = record(packages[key]);
    const needs = { ...record(pkg.dependencies), ...record(pkg.optionalDependencies) };
    // What a package with a shrinkwrap asks for itself npm takes from the shrinkwrap, whatever the lockfile holds.
    if (pkg.hasShrinkwrap === true) {
      wraps.push(`${key}/`);
      lacks(key, pkg, needs, visit, true);
      continue;
    }
    // Neither the overrides nor the ranges reach what it wraps, but npm misses an entry there.
    const around = wraps.filter((folder) => key.startsWith(folder));
    const wrapped = around.length > 0;
    const override = overridden.get(key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length));
    if (typeof override === 'string' && !wrapped && misfits(key, override)) return true;
    for (const peer of Object.keys(record(pkg.peerDependencies))) {
      const at = lookUp(packages, key, peer);
      if (at !== null) visit(at);
    }
    if (lacks(key, pkg, needs, visit, wrapped, around)) return true;
  }
  return false;
}

/** The folders in the app's npm folder that one pattern of `workspaces` names, for a plain name and for `dir/*`; none for any other pattern. */
function memberFolders(npmDir: string, pattern: string): string[] {
  const names = pattern.replace(/^(?:\.\/+)+/, '').replace(/\/+$/, '').split('/');
  const all = names.at(-1) === '*';
  if (all) names.pop();
  if (names.some((name) => name === '' || name === '.' || name === '..' || name === 'node_modules' || /[*?{}()[\]!\\]/.test(name))) return [];
  const folder = names.join('/');
  try {
    // A link on the way, or a name that the disk writes in another way, is not known to be what npm finds.
    if (realpathSync.native(path.join(npmDir, folder)) !== path.join(realpathSync.native(npmDir), folder)) return [];
    const found = all
      ? readdirSync(path.join(npmDir, folder), { withFileTypes: true }).flatMap((entry) =>
          entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules' ? [folder === '' ? entry.name : `${folder}/${entry.name}`] : [])
      : [folder];
    return found.filter((member) => statSync(path.join(npmDir, member, 'package.json'), { throwIfNoEntry: false })?.isFile() === true);
  } catch {
    return [];
  }
}

/**
 * Whether the lockfile has no entry for a folder that package.json's
 * `workspaces` makes a member of the workspace (BB-286). A pattern that takes
 * folders away leaves all of it unknown.
 */
export function lacksMember(packages: Fields, npmDir: string, workspaces: unknown): boolean {
  const patterns: unknown = Array.isArray(workspaces) ? workspaces : record(workspaces).packages;
  if (!Array.isArray(patterns) || !patterns.every((pattern) => typeof pattern === 'string' && !pattern.startsWith('!'))) return false;
  const locked = new Set(Object.keys(packages).map((key) => key.normalize()));
  return patterns.some((pattern) => memberFolders(npmDir, pattern).some((folder) => !locked.has(folder.normalize())));
}

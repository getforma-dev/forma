// The version-matched knowledge bundle (plan §6), read side. The bundle is
// written by scripts/bundle-knowledge.mjs into knowledge/<forma version>/ of this
// package: diagnostics.json (step K.2's JSON at the tag), pairs/<CODE>/{fail,pass}/
// (the compiler's conformance pairs, copied whole), docs/ (src/core/docs.ts)
// and manifest.json.
//
// Which bundle: the installed @getforma/core version of the app that contains the
// working directory; outside any app, the newest bundle for this CLI's own
// Forma minor. An app whose versions do not match this CLI refuses with CLI-001.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { CliRefusal } from './codes.js';
import { findProject } from './project.js';
import { assertVersionsMatch, majorMinor, ownPackageDir, readVersions } from './versions.js';
import { parseJson } from './json.js';

export interface DiagnosticRow {
  code: string;
  family: string;
  title: string;
  why: string;
  fix: string;
  /** The documented example, as plain text lines (FORMA_E_* codes; FORMA-388, D52). */
  example?: string;
  strict?: boolean;
  anchor: string;
  docs_url: string;
}

export interface DiagnosticsDoc {
  schema: string;
  forma_version: string;
  source_ref: string;
  source_sha: string;
  codes: DiagnosticRow[];
}

export interface Bundle {
  /** The Forma version the bundle was generated from (`3.2.0`). */
  version: string;
  /** Path of knowledge/<version>/. */
  dir: string;
  /** The same folder relative to the package, `/`-separated (`knowledge/3.2.0`); what answers show. */
  rel: string;
  diagnostics: DiagnosticsDoc;
}

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

/** knowledge/ under this package. */
export function knowledgeRoot(): string {
  return path.join(ownPackageDir(), 'knowledge');
}

function isFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

/** The bundled versions, newest first. */
export function bundledVersions(root: string = knowledgeRoot()): string[] {
  let names: string[];
  try {
    names = readdirSync(root);
  } catch {
    return [];
  }
  const key = (v: string) => (SEMVER.exec(v) ?? []).slice(1).map(Number);
  return names
    .filter((name) => SEMVER.test(name) && isFile(path.join(root, name, 'diagnostics.json')))
    .sort((a, b) => {
      const [x, y] = [key(a), key(b)];
      for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return y[i] - x[i];
      return 0;
    });
}

/**
 * The bundle version for `wanted`: the exact one when bundled, else the newest
 * bundled version of the same major.minor; null when there is none.
 */
export function pickBundle(wanted: string, available: readonly string[]): string | null {
  if (available.includes(wanted)) return wanted;
  const minor = majorMinor(wanted);
  return available.find((v) => majorMinor(v) === minor) ?? null;
}

/** The Forma version whose knowledge answers in `cwd`. */
export function knowledgeVersionFor(cwd: string, cliVersion: string): string {
  let project;
  try {
    project = findProject(cwd);
  } catch (err) {
    if (err instanceof CliRefusal && err.code === 'CLI-003') return `${majorMinor(cliVersion)}.0`;
    throw err;
  }
  const report = readVersions(project, cliVersion, cwd);
  assertVersionsMatch(report);
  return report.versions.core;
}

/** Loads the bundle that serves `version`. */
export function loadBundle(version: string, root: string = knowledgeRoot()): Bundle {
  const picked = pickBundle(version, bundledVersions(root));
  if (picked === null) throw new Error(`this CLI ships no knowledge for Forma ${version} (looked in ${root})`);
  const dir = path.join(root, picked);
  const diagnostics = parseJson(readFileSync(path.join(dir, 'diagnostics.json'), 'utf8')) as DiagnosticsDoc;
  return { version: picked, dir, rel: `knowledge/${picked}`, diagnostics };
}

/** The codes of the bundle that serves `version` (BB-190); null when this CLI ships none for it. */
export function bundleCodes(version: string): ReadonlySet<string> | null {
  try {
    return new Set(loadBundle(version).diagnostics.codes.map((r) => r.code));
  } catch {
    return null;
  }
}

/** Every file under `dir`, as sorted `/`-separated relative paths; [] when it does not exist. */
export function filesUnder(dir: string): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    for (const name of readdirSync(path.join(dir, rel))) {
      const child = rel ? `${rel}/${name}` : name;
      if (statSync(path.join(dir, child)).isDirectory()) walk(child);
      else out.push(child);
    }
  };
  try {
    walk('');
  } catch {
    return [];
  }
  return out.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

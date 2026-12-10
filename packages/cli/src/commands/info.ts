// `forma info`: where the app is, which mode, which Forma versions are
// installed and whether they match this CLI (step 1.1); and the app's shape
// (step 1.7, plan §5): its pages with route, the mode build.ts declares and the
// mode the last build left in admin/dist/manifest.json, entry and Rust props
// struct, and its navigation groups with owners and outlets. A page declared
// SSR that the last build left in browser mode is flagged CLI-007.
//
// Nothing runs: build.ts is parsed (entries.ts), the manifest is read as JSON
// and the Rust is scanned as text (rust-scan.ts). What cannot be read is
// 'unknown' or 'missing', never a guess.

import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { CliRefusal, CODES, EXIT } from '../core/codes.js';
import type { CommandSpec } from '../core/commands.js';
import { readBuildConfig, type BuildConfig } from '../core/entries.js';
import { containedPath, findProject, type Project, type ProjectMode } from '../core/project.js';
import { cap, displayPath, MESSAGE_CAP, quote, renderMessage, stripUnsafe, UNTRUSTED_BANNER, type PathContext } from '../core/render.js';
import { pageStruct, routeRegistered, scanRust, type RustField, type RustScan } from '../core/rust-scan.js';
import { readVersions, type Versions } from '../core/versions.js';

export type DeclaredMode = 'ssr' | 'browser';
export type BuiltMode = 'ssr' | 'browser' | 'missing';

export interface InfoRustStruct {
  name: string;
  /** Root-relative file that declares it; null when the scan did not find the declaration. */
  file: string | null;
  line: number | null;
  fields: RustField[] | 'unknown';
}

export interface InfoPage {
  /** The page name: the entry's outfile without `.js`. */
  name: string;
  /** The first build.ts route that serves the page, or null. */
  route: string | null;
  /** From build.ts: ssr for an SSR build's entry without `ssr: false`. */
  mode_declared: DeclaredMode;
  /** From admin/dist/manifest.json: its route's mode (browser when it has no IR), or missing. */
  mode_built: BuiltMode;
  /** The browser entry, root-relative. */
  entry: string;
  /** The `#[derive(PageProps)]` struct the page binds; null when none is bound; 'unknown' when the scan cannot tell. */
  rust_struct: InfoRustStruct | null | 'unknown';
  /** Whether src/main.rs registers the route; null when the page has no route. */
  rust_route: boolean | null | 'unknown';
  /** CLI-007 when declared ssr and built browser. */
  flag: 'CLI-007' | null;
}

export interface InfoOutlet {
  owner: string;
  outlet: string;
  route: string;
}

export interface InfoNavigationGroup {
  id: string;
  owners: string[];
  /** From the manifest's per-route navigation; 'unknown' without a manifest that lists the group. */
  outlets: InfoOutlet[] | 'unknown';
}

export interface InfoData {
  schema: 'forma-info/1';
  root: string;
  mode: ProjectMode;
  versions: Versions;
  match: boolean;
  /** Present only when the versions do not match. */
  code?: 'CLI-001';
  message?: string;
  next: string[];
  /** The fields below are present when the app has a build.ts. */
  pages?: InfoPage[];
  navigation_groups?: InfoNavigationGroup[];
  /** What could not be read (build.ts keys, the manifest, Rust files). */
  info?: string[];
  untrusted_fields?: string[];
}

/** The fields of a forma-info/1 answer that quote project text. */
export const INFO_UNTRUSTED_FIELDS: readonly string[] = Object.freeze([
  'pages[].name',
  'pages[].route',
  'pages[].entry',
  'pages[].rust_struct',
  'navigation_groups[]',
  'info[]',
]);

/** Most pages, fields per struct and owners per group an answer carries. */
export const INFO_CAPS = Object.freeze({ pages: 200, fields: 64, owners: 64 });
/** Largest manifest read; the IR it embeds can be large. */
export const MANIFEST_CAP = 64 * 1024 * 1024;

const input = z.object({}).strict();

const LABELS: ReadonlyArray<[keyof Versions, string]> = [
  ['cli', 'cli'],
  ['core', 'core'],
  ['build', 'build'],
  ['compiler', 'compiler'],
  ['router', 'router'],
  ['forma_server', 'forma-server'],
  ['forma_ir', 'forma-ir'],
];

const name = (text: string) => cap(stripUnsafe(text), 80);
const value = (text: string) => cap(stripUnsafe(text), MESSAGE_CAP);

interface ManifestRoute {
  mode: BuiltMode;
  navigation: { group: string; owner: string; outlet: string | null } | null;
}

interface Manifest {
  routes: Map<string, ManifestRoute> | null;
  info: string[];
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Reads admin/dist/manifest.json (outputDir 'dist' beside build.ts); routes is null when there is none. */
export function readManifest(project: Project, ctx: PathContext): Manifest {
  const file = path.join(project.npmDir, 'dist', 'manifest.json');
  const shown = displayPath(file, ctx);
  let real: string;
  try {
    real = containedPath(project.root, file);
  } catch (err) {
    if (!(err instanceof CliRefusal)) throw err;
    return { routes: null, info: [`${shown} is outside the app root; built modes were not read`] };
  }
  let text: string;
  try {
    const st = statSync(real);
    if (!st.isFile()) return { routes: null, info: [] };
    if (st.size > MANIFEST_CAP) return { routes: null, info: [`${shown} is larger than the CLI reads; built modes were not read`] };
    text = readFileSync(real, 'utf8');
  } catch {
    return { routes: null, info: [] };
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { routes: null, info: [`${shown} is not valid JSON; built modes were not read`] };
  }
  if (!isRecord(json) || !isRecord(json.routes)) return { routes: null, info: [`${shown} has no routes object; built modes were not read`] };
  const routes = new Map<string, ManifestRoute>();
  for (const [route, r] of Object.entries(json.routes)) {
    if (!isRecord(r)) continue;
    // A route is server-rendered only with mode "ssr" and its IR (REPORT-0.2 §4).
    const mode: BuiltMode = r.mode === 'ssr' && r.ir !== undefined && r.ir !== null ? 'ssr' : 'browser';
    const nav = r.navigation;
    const navigation =
      isRecord(nav) && typeof nav.group === 'string' && typeof nav.owner === 'string'
        ? { group: nav.group, owner: nav.owner, outlet: typeof nav.outlet === 'string' ? nav.outlet : null }
        : null;
    routes.set(route, { mode, navigation });
  }
  return { routes, info: [] };
}

/** The SSR build line for CLI-007: the app's build:ssr script when it has one. */
export function ssrBuildLine(project: Project): string {
  try {
    const pkg: unknown = JSON.parse(readFileSync(path.join(project.npmDir, 'package.json'), 'utf8'));
    if (isRecord(pkg) && isRecord(pkg.scripts) && typeof pkg.scripts['build:ssr'] === 'string') {
      return project.mode === 'stack' ? 'npm --prefix admin run build:ssr (the SSR build)' : 'npm run build:ssr (the SSR build)';
    }
  } catch {
    // No readable package.json: the generic line.
  }
  return CODES['CLI-007'].next ?? 'Run the SSR build';
}

function structFor(scan: RustScan | null, page: string, ctx: PathContext): InfoPage['rust_struct'] {
  if (!scan) return null;
  const found = pageStruct(scan, page);
  if (found === null || found === 'unknown') return found;
  return {
    name: name(found.name),
    file: found.file === null ? null : displayPath(found.file, ctx),
    line: found.line,
    fields:
      found.fields === 'unknown'
        ? 'unknown'
        : found.fields.slice(0, INFO_CAPS.fields).map((f) => {
            const field: RustField = { name: name(f.name), type: value(f.type) };
            if (f.rename !== undefined) field.rename = name(f.rename);
            return field;
          }),
  };
}

/** The pages and navigation groups of a build.ts, with built modes and Rust facts. */
export function appShape(
  config: BuildConfig,
  manifest: Manifest,
  scan: RustScan | null,
  ctx: PathContext,
): { pages: InfoPage[]; navigation_groups: InfoNavigationGroup[] } {
  const base = path.dirname(config.file);
  const routeOf = (page: string): string | null => {
    for (const [route, pagesOfRoute] of Object.entries(config.routes)) if (pagesOfRoute.includes(page)) return route;
    return null;
  };
  const pages: InfoPage[] = config.entryPoints.slice(0, INFO_CAPS.pages).map((e) => {
    const route = routeOf(e.page);
    const declared: DeclaredMode = config.ssrMode !== 'off' && e.ssr ? 'ssr' : 'browser';
    const built: BuiltMode = manifest.routes && route !== null ? (manifest.routes.get(route)?.mode ?? 'missing') : 'missing';
    return {
      name: name(e.page),
      route: route === null ? null : value(route),
      mode_declared: declared,
      mode_built: built,
      entry: displayPath(path.resolve(base, e.entry), ctx),
      rust_struct: structFor(scan, e.page, ctx),
      rust_route: !scan || route === null ? null : routeRegistered(scan, route),
      flag: declared === 'ssr' && built === 'browser' ? 'CLI-007' : null,
    };
  });
  const navigation_groups = config.navigationGroups.map((g) => {
    let outlets: InfoOutlet[] | 'unknown' = 'unknown';
    if (manifest.routes) {
      const listed = [...manifest.routes.entries()].filter(([, r]) => r.navigation?.group === g.id);
      if (listed.length > 0) {
        outlets = listed
          .filter(([, r]) => r.navigation?.outlet !== null)
          .map(([route, r]) => ({ owner: name(r.navigation?.owner ?? ''), outlet: name(r.navigation?.outlet ?? ''), route: value(route) }));
      }
    }
    return { id: name(g.id), owners: g.owners.slice(0, INFO_CAPS.owners).map(name), outlets };
  });
  return { pages, navigation_groups };
}

export const infoCommand: CommandSpec<typeof input, InfoData> = {
  name: 'info',
  summary: 'Show the app root, mode and Forma versions, and its pages, modes, Rust props structs and navigation groups',
  mcpTool: 'info',
  input,
  caps: { writes: false, execs: false },
  run(_input, ctx) {
    const project = findProject(ctx.cwd);
    const report = readVersions(project, ctx.cliVersion);
    const data: InfoData = {
      schema: 'forma-info/1',
      root: project.root,
      mode: project.mode,
      versions: report.versions,
      match: report.match,
      next: [...report.next],
    };
    if (!report.match) {
      data.code = 'CLI-001';
      data.message = report.message;
    }
    const config = readBuildConfig(project);
    if (config) {
      const pathCtx: PathContext = { root: project.root };
      const info: string[] = [];
      for (const key of config.unread) info.push(`build.ts: ${key} is not a literal info can read without running build.ts; it was skipped`);
      const manifest = readManifest(project, pathCtx);
      info.push(...manifest.info);
      const scan = project.mode === 'stack' ? scanRust(project.root) : null;
      if (scan) for (const line of scan.unknown) info.push(`rust: ${line}`);
      const shape = appShape(config, manifest, scan, pathCtx);
      data.pages = shape.pages;
      data.navigation_groups = shape.navigation_groups;
      data.info = info.map((line) => renderMessage(line, pathCtx));
      data.untrusted_fields = [...INFO_UNTRUSTED_FIELDS];
      if (shape.pages.some((p) => p.flag === 'CLI-007')) data.next.push(ssrBuildLine(project));
    }
    return { exit: report.match ? EXIT.ok : CODES['CLI-001'].exit, data };
  },
  text(data) {
    const versions = LABELS.filter(([key]) => data.versions[key] !== undefined)
      .map(([key, label]) => `${label} ${data.versions[key]}`)
      .join(', ');
    const lines: string[] = [];
    if (data.pages) lines.push(UNTRUSTED_BANNER);
    lines.push(`${data.mode === 'stack' ? 'Forma Stack app' : 'Forma TypeScript-only app'} at ${data.root}`, `versions: ${versions}`);
    if (data.match) {
      lines.push('match: yes');
    } else {
      lines.push(`match: no (CLI-001 ${CODES['CLI-001'].meaning}): ${data.message}`);
    }
    if (data.pages) {
      lines.push(`pages: ${data.pages.length}`);
      for (const p of data.pages) {
        const rust =
          p.rust_struct === null
            ? 'none'
            : p.rust_struct === 'unknown'
              ? 'unknown'
              : `${quote(p.rust_struct.name)} ${
                  p.rust_struct.fields === 'unknown'
                    ? '{unknown}'
                    : `{${p.rust_struct.fields.map((f) => `${quote(f.name)}: ${quote(f.type)}`).join(', ')}}`
                }${p.rust_struct.file ? ` (${quote(p.rust_struct.file)}:${p.rust_struct.line})` : ''}`;
        const route = p.route === null ? 'no route' : `route ${quote(p.route)}`;
        const layout = (data.navigation_groups ?? []).some((g) => g.outlets !== 'unknown' && g.outlets.some((o) => o.route === p.route && o.owner === p.name));
        const served =
          p.rust_route === null || p.rust_route === true
            ? ''
            : p.rust_route === 'unknown'
              ? ', route in main.rs unknown'
              : layout
                ? ', a layout owner (not an HTTP route)'
                : ', route not in main.rs';
        lines.push(
          `  ${quote(p.name)}: ${route}, declared ${p.mode_declared}, built ${p.mode_built}, entry ${quote(p.entry)}, rust ${rust}${served}`,
        );
      }
      for (const g of data.navigation_groups ?? []) {
        const outlets =
          g.outlets === 'unknown'
            ? 'outlets unknown (no built manifest lists the group)'
            : `outlets ${g.outlets.length ? g.outlets.map((o) => `${quote(o.owner)}:${quote(o.outlet)}`).join(', ') : 'none'}`;
        lines.push(`navigation group ${quote(g.id)}: owners ${g.owners.map(quote).join(', ')}; ${outlets}`);
      }
      for (const p of data.pages.filter((page) => page.flag === 'CLI-007')) {
        lines.push(`flag: CLI-007 (${CODES['CLI-007'].meaning}): page ${quote(p.name)} is declared ssr but the last build left it in browser mode`);
      }
      for (const line of data.info ?? []) lines.push(`info: ${line}`);
    }
    for (const line of data.next) lines.push(`next: ${line}`);
    return lines.join('\n');
  },
};

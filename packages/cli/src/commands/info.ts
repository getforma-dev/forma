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

import path from 'node:path';
import { z } from 'zod';
import { CODES, EXIT } from '../core/codes.js';
import type { CommandSpec } from '../core/commands.js';
import { pastTheEnd } from '../core/cursor.js';
import { distLink, manifestFile } from '../core/build-report.js';
import { callsInfo, pagesUnread, readBuildConfig, repeatedOutfile, unreadInfo, type BuildConfig } from '../core/entries.js';
import { containedPath, ContainmentRefusal, findProject, notReadInfo, npmLine, readJsonFile, readRegular, type Project, type ProjectMode } from '../core/project.js';
import { ANSWER_CAP, cap, capInfo, displayPath, MESSAGE_CAP, projectPath, projectText, quote, renderMessage, stripKeepSpaces, stripUnsafe, toJson, UNTRUSTED_BANNER, type PathContext } from '../core/render.js';
import { oldRouter } from '../core/router-release.js';
import { pageStruct, readInPart, routeRegistered, routeShape, scanRust, type RustField, type RustScan } from '../core/rust-scan.js';
import { babelMisread, readVersions, VERSION_UNTRUSTED_FIELDS, type Versions } from '../core/versions.js';
import { parseJson } from '../core/json.js';

export type DeclaredMode = 'ssr' | 'browser';
export type BuiltMode = 'ssr' | 'browser' | 'missing' | 'unknown';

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
  /** The first build.ts route that serves the page, or null; of routes that could not be read, the built manifest's, or 'unknown'. */
  route: string | null;
  /** Every build.ts route that serves the page, `route` first (at most INFO_CAPS.routes); absent when there is one or none (BB-134). */
  routes?: string[];
  /** From build.ts: ssr for an SSR build's entry without `ssr: false`. */
  mode_declared: DeclaredMode;
  /** From admin/dist/manifest.json: its route's mode (browser when it has no IR), or missing; unknown when the route is. */
  mode_built: BuiltMode;
  /** The browser entry, root-relative. */
  entry: string;
  /** The `#[derive(PageProps)]` struct the page binds; null when none is bound; 'unknown' when the scan cannot tell. */
  rust_struct: InfoRustStruct | null | 'unknown';
  /** Whether the Rust sources register every route of the page: false when one is not, unknown when one may be; null when the page has no route (BB-215). */
  rust_route: boolean | null | 'unknown';
  /** The routes of `routes` that the Rust sources do not register; absent when none is named (none, one route, or all cut) (BB-215). */
  rust_unrouted?: string[];
  /** CLI-007 when declared ssr and built browser. */
  flag: 'CLI-007' | null;
  /**
   * Present (true) when the page is a navigation layout owner, which is never an
   * HTTP route (REPORT-0.2 §4): the manifest lists it as the owner of an outlet.
   * When no manifest lists its group (before a build), it is the owner whose
   * own entry declares the outlet (`data-forma-outlet`), the fact the build
   * writes into the manifest, whatever src/main.rs routes (BB-170); an owner
   * without one is a page, as it is after the build (FORMA-397). Only
   * when no owner's entry of the group shows an outlet (after a build: no
   * owner of the group has one in the manifest, BB-182) is every owner main.rs
   * does not route called one. Absent otherwise.
   */
  layout_owner?: true;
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
  /** How many pages build.ts declares; `pages` holds at most INFO_CAPS.pages of them from `cursor`. */
  pages_total?: number;
  /** Present (true) when build.ts may declare pages that info could not read without running it (BB-105). */
  pages_unread?: true;
  /** True when anything was left out: pages past this answer, groups, outlets, owners, fields or info lines. */
  truncated?: boolean;
  /** Present when more pages follow: run `forma info --cursor <cursor>`. */
  cursor?: number;
  navigation_groups?: InfoNavigationGroup[];
  /** What could not be read (build.ts keys, the manifest, Rust files). */
  info?: string[];
  untrusted_fields?: string[];
}

/** The fields of a forma-info/1 answer that quote project text. */
export const INFO_UNTRUSTED_FIELDS: readonly string[] = Object.freeze([
  'root',
  'pages[].name',
  'pages[].route',
  'pages[].routes',
  'pages[].rust_unrouted',
  'pages[].entry',
  'pages[].rust_struct',
  'navigation_groups[]',
  'info[]',
  ...VERSION_UNTRUSTED_FIELDS,
]);

/** Most pages, routes per page, fields per struct, owners and outlets per group, groups and info lines an answer carries. */
export const INFO_CAPS = Object.freeze({ pages: 200, routes: 64, fields: 64, owners: 64, outlets: 64, groups: 32, info: 16 });
/** Largest manifest read; the IR it embeds can be large. */
export const MANIFEST_CAP = 64 * 1024 * 1024;

const input = z
  .object({
    cursor: z.number().int().min(0).optional().describe('Show pages from this position (a truncated answer names it)'),
  })
  .strict();

/** The next line for the pages after a cut answer; built from a number only. */
export const INFO_MORE = (cursor: number) => `forma info --cursor ${Number.isSafeInteger(cursor) && cursor >= 0 ? cursor : 0}`;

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
/** A name inside an info line. */
const shownName = (text: string) => projectText(name(text));
const value = (text: string) => cap(stripUnsafe(text), MESSAGE_CAP);

interface ManifestRoute {
  mode: BuiltMode;
  navigation: { group: string; owner: string; outlet: string | null } | null;
  /** The page it serves, as far as the manifest says. */
  page: string | null;
}

interface Manifest {
  routes: Map<string, ManifestRoute> | null;
  info: string[];
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Reads the build's manifest, <npm dir>/<outputDir or dist>/manifest.json: the
 * folder verify reads too (BB-033, build-report.ts manifestFile). routes is
 * null when there is none.
 */
export function readManifest(project: Project, ctx: PathContext, config: BuildConfig | null = null): Manifest {
  const file = manifestFile(project, config);
  const shown = projectPath(file, ctx);
  let real: string;
  try {
    real = containedPath(project.root, file);
  } catch (err) {
    if (!(err instanceof ContainmentRefusal)) throw err;
    // The check's own reason (BB-029): only a path that resolves to a place
    // outside the root is "outside"; a link that leads nowhere, in a circle
    // or through a folder forma may not enter is named as that. The reason is
    // never worked out again from the path: one more resolve of the whole
    // path cannot tell a missing file below a link from a dangling link.
    if (err.why === 'outside') return { routes: null, info: [`${shown} is outside the app root; built modes were not read`] };
    return { routes: null, info: [`${notReadInfo(shown, err.why === 'unresolved' ? 'unreadable' : err.why)}; built modes were not read`] };
  }
  // One descriptor, regular files only, capped (BB-026): nothing between a stat and the read.
  const read = readRegular(real, MANIFEST_CAP);
  // BB-029: a manifest that exists and was not read is named with its reason; only a missing one is silent.
  if (!read.ok) return { routes: null, info: read.why === 'missing' ? [] : [`${notReadInfo(shown, read.why)}; built modes were not read`] };
  const text = read.text;
  let json: unknown;
  try {
    json = parseJson(text);
  } catch {
    return { routes: null, info: [`${shown} is not valid JSON; built modes were not read`] };
  }
  if (!isRecord(json) || !isRecord(json.routes)) return { routes: null, info: [`${shown} has no routes object; built modes were not read`] };
  const routes = new Map<string, ManifestRoute>();
  /** A built file -> its name before the hash, `home.js` or `home.ir`. */
  const names = new Map(isRecord(json.aliases) ? Object.entries(json.aliases).map(([alias, built]) => [built, alias]) : []);
  const pageOf = (built: unknown): string | null => (typeof built === 'string' ? path.posix.basename(names.get(built) ?? built).replace(/\.(js|ir)$/, '') : null);
  for (const [route, r] of Object.entries(json.routes)) {
    if (!isRecord(r)) continue;
    // A route is server-rendered only with mode "ssr" and its IR (REPORT-0.2 §4).
    const mode: BuiltMode = r.mode === 'ssr' && r.ir !== undefined && r.ir !== null ? 'ssr' : 'browser';
    const nav = r.navigation;
    const navigation =
      isRecord(nav) && typeof nav.group === 'string' && typeof nav.owner === 'string'
        ? { group: nav.group, owner: nav.owner, outlet: typeof nav.outlet === 'string' ? nav.outlet : null }
        : null;
    // A route serves the page its first script names; a static page has its IR alone (packages/build manifest.ts).
    const page = navigation?.owner ?? pageOf(r.ir) ?? pageOf(Array.isArray(r.js) ? r.js[0] : null);
    routes.set(route, { mode, navigation, page });
  }
  return { routes, info: [] };
}

/**
 * The SSR build line for CLI-007: the app's build:ssr script when it has one,
 * written for `cwd`, the folder the command ran in (BB-082).
 */
export function ssrBuildLine(project: Project, cwd: string): string {
  try {
    const read = readJsonFile(path.join(project.npmDir, 'package.json'));
    const pkg: unknown = read.ok ? read.value : null;
    if (isRecord(pkg) && isRecord(pkg.scripts) && typeof pkg.scripts['build:ssr'] === 'string') {
      return npmLine(project, cwd, 'run build:ssr');
    }
  } catch {
    // No readable package.json: the generic line.
  }
  return CODES['CLI-007'].next ?? 'Run the SSR build';
}

/** Whether build.ts may hold routes that were not read. */
function routesUnread(config: BuildConfig): boolean {
  return config.unread.includes('routes') || config.unread.includes('build call');
}

function structFor(scan: RustScan | null, config: BuildConfig, page: string, ctx: PathContext, cut: string[]): InfoPage['rust_struct'] {
  if (!scan) return null;
  // A bind at a route binds the route's page: the first its js names (BB-104; packages/build manifest.ts).
  const found = pageStruct(scan, page, Object.keys(config.routes).filter((route) => config.routes[route][0] === page));
  // One at a route that build.ts may hold, but that was not read there, may be this page's.
  if (found === null && routesUnread(config)) {
    const read = new Set(Object.keys(config.routes).map(routeShape));
    if (scan.binds.some((b) => b.page?.startsWith('/') && !read.has(routeShape(b.page)))) return 'unknown';
  }
  if (found === null || found === 'unknown') return found;
  if (found.fields !== 'unknown' && found.fields.length > INFO_CAPS.fields) {
    cut.push(`page ${shownName(page)}: ${found.fields.length - INFO_CAPS.fields} of ${found.fields.length} Rust fields of ${shownName(found.name)} were left out (at most ${INFO_CAPS.fields})`);
  }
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

/** The most of an entry read for its outlet. */
const ENTRY_CAP = 1_048_576;
/** An outlet as an owner declares it: one literal `data-forma-outlet="name"` (the compiler takes no other form). */
const OUTLET = /\bdata-forma-outlet\s*=\s*(?:"[^"\n]+"|'[^'\n]+')/;

/**
 * Whether the entry file itself declares a navigation outlet (FORMA-397):
 * what makes its page a layout owner once built, read before the build. False
 * when the file is not inside the root, is not a regular file under the cap,
 * or holds no outlet (one in a module it imports is not looked for).
 */
function declaresOutlet(entry: string, root: string): boolean {
  try {
    const read = readRegular(containedPath(root, entry), ENTRY_CAP);
    return read.ok && OUTLET.test(read.text);
  } catch {
    return false;
  }
}

/** The line a cut of routes adds when some of the routes it left out are not in main.rs (BB-215); none when none is. */
const unservedLeftOut = (page: string, count: number): string[] => (count > 0 ? [`page ${shownName(page)}: ${count} of the routes left out are not in main.rs`] : []);

/** The pages and navigation groups of a build.ts, with built modes and Rust facts. */
export function appShape(
  config: BuildConfig,
  manifest: Manifest,
  scan: RustScan | null,
  ctx: PathContext,
): { pages: InfoPage[]; navigation_groups: InfoNavigationGroup[]; cut: string[] } {
  const cut: string[] = [];
  const base = path.dirname(config.file);
  const routesOf = (page: string): string[] => {
    const declared = Object.keys(config.routes).filter((route) => config.routes[route].includes(page));
    if (declared.length || !routesUnread(config)) return declared;
    for (const [route, r] of manifest.routes ?? []) if (r.page === page) return [route];
    return ['unknown'];
  };
  const listedGroups = new Set<string>();
  const outletOwners = new Set<string>();
  const outletGroups = new Set<string>();
  if (manifest.routes) {
    for (const [route, r] of manifest.routes) {
      if (!r.navigation) continue;
      listedGroups.add(r.navigation.group);
      if (r.navigation.outlet !== null) {
        outletOwners.add(`${r.navigation.owner}\u0000${route}`);
        outletGroups.add(r.navigation.group);
      }
    }
  }
  // Two entries with one outfile are no two pages (BB-127): the first is listed.
  const entries = config.entryPoints.filter((e, i, all) => all.findIndex((first) => first.outfile === e.outfile) === i);
  // Before a build (FORMA-397): the owners of a group whose own entry declares
  // an outlet, read once per group and only when a page needs it.
  const entryOf = new Map(entries.map((e) => [e.page, path.resolve(base, e.entry)]));
  const sourceLayouts = new Map<string, Set<string>>();
  const layoutsIn = (g: BuildConfig['navigationGroups'][number]): Set<string> => {
    let found = sourceLayouts.get(g.id);
    if (!found) {
      found = new Set(g.owners.filter((owner) => entryOf.has(owner) && declaresOutlet(entryOf.get(owner) as string, ctx.root)));
      sourceLayouts.set(g.id, found);
    }
    return found;
  };
  const pages: InfoPage[] = entries.map((e) => {
    const routes = routesOf(e.page);
    const route = routes[0] ?? null;
    // main.rs is asked about every route (BB-215); the layout rule below keeps the first one's answer.
    const answers = !scan || route === null ? [] : routes.map((r) => (r === 'unknown' ? ('unknown' as const) : routeRegistered(scan, r)));
    const unrouted = routes.filter((_, i) => answers[i] === false);
    const rustRoute = answers.length === 0 ? null : unrouted.length ? false : answers.includes('unknown') ? 'unknown' : true;
    const shownUnrouted = routes.slice(0, INFO_CAPS.routes).filter((_, i) => answers[i] === false);
    if (routes.length > INFO_CAPS.routes) {
      cut.push(`page ${shownName(e.page)}: ${routes.length - INFO_CAPS.routes} of ${routes.length} routes were left out (at most ${INFO_CAPS.routes})`);
      cut.push(...unservedLeftOut(e.page, unrouted.length - shownUnrouted.length));
    }
    const groups = config.navigationGroups.filter((g) => g.owners.includes(e.page));
    // A layout owner is never an HTTP route. The built manifest says so through
    // its outlet. Before a build the same fact is in the owner's entry: one
    // that declares the outlet is the layout, whatever the scan says of main.rs
    // (BB-170), and an owner main.rs does not route is a page whose route is
    // missing when another owner of its group declares it. Only when no entry
    // of the group shows an outlet (it is in a module an entry imports, or the
    // entries cannot be read) is the unrouted owner still taken for the layout.
    // After a build, a group whose owners have no outlet in the manifest is one whose layout lost it (BB-182).
    const unbuilt = groups.length > 0 && groups.every((g) => !listedGroups.has(g.id));
    const noOutlet = (g: BuildConfig['navigationGroups'][number]): boolean => (listedGroups.has(g.id) ? !outletGroups.has(g.id) : layoutsIn(g).size === 0);
    const layout =
      (route !== null && outletOwners.has(`${e.page}\u0000${route}`)) ||
      (unbuilt && groups.some((g) => layoutsIn(g).has(e.page))) ||
      (groups.length > 0 && answers[0] === false && groups.every(noOutlet));
    const declared: DeclaredMode = config.ssrMode !== 'off' && e.ssr ? 'ssr' : 'browser';
    const built: BuiltMode = route === 'unknown' ? 'unknown' : manifest.routes && route !== null ? (manifest.routes.get(route)?.mode ?? 'missing') : 'missing';
    return {
      name: name(e.page),
      route: route === null ? null : value(route),
      ...(routes.length > 1 ? { routes: routes.slice(0, INFO_CAPS.routes).map(value) } : {}),
      mode_declared: declared,
      mode_built: built,
      entry: displayPath(path.resolve(base, e.entry), ctx),
      rust_struct: structFor(scan, config, e.page, ctx, cut),
      rust_route: rustRoute,
      ...(routes.length > 1 && shownUnrouted.length ? { rust_unrouted: shownUnrouted.map(value) } : {}),
      flag: declared === 'ssr' && built === 'browser' ? 'CLI-007' : null,
      ...(layout ? { layout_owner: true as const } : {}),
    };
  });
  if (config.navigationGroups.length > INFO_CAPS.groups) {
    cut.push(`${config.navigationGroups.length - INFO_CAPS.groups} of ${config.navigationGroups.length} navigation groups were left out (at most ${INFO_CAPS.groups})`);
  }
  const navigation_groups = config.navigationGroups.slice(0, INFO_CAPS.groups).map((g) => {
    let outlets: InfoOutlet[] | 'unknown' = 'unknown';
    if (manifest.routes) {
      const listed = [...manifest.routes.entries()].filter(([, r]) => r.navigation?.group === g.id);
      if (listed.length > 0) {
        const all = listed.filter(([, r]) => r.navigation?.outlet !== null);
        if (all.length > INFO_CAPS.outlets) cut.push(`navigation group ${shownName(g.id)}: ${all.length - INFO_CAPS.outlets} of ${all.length} outlets were left out (at most ${INFO_CAPS.outlets})`);
        outlets = all
          .slice(0, INFO_CAPS.outlets)
          .map(([route, r]) => ({ owner: name(r.navigation?.owner ?? ''), outlet: name(r.navigation?.outlet ?? ''), route: value(route) }));
      }
    }
    if (g.owners.length > INFO_CAPS.owners) cut.push(`navigation group ${shownName(g.id)}: ${g.owners.length - INFO_CAPS.owners} of ${g.owners.length} owners were left out (at most ${INFO_CAPS.owners})`);
    return { id: name(g.id), owners: g.owners.slice(0, INFO_CAPS.owners).map(name), outlets };
  });
  return { pages, navigation_groups, cut };
}

export const infoCommand: CommandSpec<typeof input, InfoData> = {
  name: 'info',
  summary: 'Show the app root, mode and Forma versions, and its pages, modes, Rust props structs and navigation groups',
  mcpTool: 'info',
  input,
  caps: { writes: false, execs: false },
  run(args, ctx) {
    const project = findProject(ctx.cwd);
    const report = readVersions(project, ctx.cliVersion, ctx.cwd);
    const data: InfoData = {
      schema: 'forma-info/1',
      // The root is a directory name the user chose: stripped, still absolute
      // (plan §5), and never folded or trimmed: `my  app` folded is `my app`,
      // another folder (BB-048).
      root: stripKeepSpaces(project.root),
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
    const router = oldRouter(project, report, ctx.cwd);
    const info: string[] = [...(report.info ?? []), ...(router ? [router.line] : [])];
    if (!config && info.length) data.info = info.map((line) => cap(line, MESSAGE_CAP));
    if (config) {
      const pathCtx: PathContext = { root: project.root };
      if (config.notRead) info.push(config.notRead);
      info.push(...callsInfo(config, project.root), ...unreadInfo(config, 'info'));
      for (const r of config.repeated ?? []) info.push(`${projectPath(config.file, pathCtx)}:${r.line}:${r.column}: ${repeatedOutfile(r.outfile)}`);
      const manifest = readManifest(project, pathCtx, config);
      info.push(...manifest.info);
      const scan = project.mode === 'stack' ? scanRust(project.root) : null;
      // The built modes above are the build's folder; the server serves the one it embeds (BB-033).
      const link = scan ? distLink(project, config, scan) : null;
      // A file whose scan stopped at its work budget (D69(a)) is said first: a file like that can fill the info lines by itself.
      if (link && link.state !== 'differs') info.unshift(...(link.partial ?? []).map((file) => readInPart(projectPath(file, pathCtx))));
      if (scan) for (const line of scan.unknown) info.push(`rust: ${line}`);
      if (link?.state === 'differs') {
        info.push(`build.ts writes ${projectPath(link.built, pathCtx)}, but ${projectPath(link.file, pathCtx)} embeds ${projectPath(link.embedded, pathCtx)}: the server serves that folder, not this build`);
      }
      const shape = appShape(config, manifest, scan, pathCtx);
      // D45: a flag never fails info; it adds the next line and the exit stays 0.
      const next = shape.pages.some((p) => p.flag === 'CLI-007') ? [ssrBuildLine(project, ctx.cwd)] : [];
      if (config.notRead || config.parseError || pagesUnread(config).length) data.pages_unread = true;
      // BB-121: the compiler refuses every server-rendered page of this app.
      const misread = shape.pages.some((p) => p.mode_declared === 'ssr') ? babelMisread(project, undefined, ctx.cwd) : null;
      if (misread !== null) {
        info.unshift(misread.message);
        data.next.unshift(misread.next);
      }
      fitInfo(data, shape, info.map((line) => renderMessage(line, pathCtx)), next, args.cursor ?? 0);
    }
    return { exit: report.match ? EXIT.ok : CODES['CLI-001'].exit, data };
  },
  text: infoText,
};

function fieldsCut(p: InfoPage, keep: number): InfoPage {
  if (p.rust_struct === null || p.rust_struct === 'unknown' || p.rust_struct.fields === 'unknown') return p;
  return { ...p, rust_struct: { ...p.rust_struct, fields: p.rust_struct.fields.slice(0, keep) } };
}

/**
 * Fills the shape into `data` within ANSWER_CAP for both the JSON and the text
 * form (plan §10), like check: at most INFO_CAPS.pages pages from `cursor`, then
 * fewer pages, then fewer navigation groups, then fewer fields, then fewer
 * routes of the one page left. Every cut sets `truncated` and says what was left out in an info line;
 * more pages give `cursor` and a `forma info --cursor` next line.
 */
export function fitInfo(
  data: InfoData,
  shape: { pages: InfoPage[]; navigation_groups: InfoNavigationGroup[]; cut: string[] },
  info: string[],
  flagNext: string[],
  cursor: number,
): void {
  const total = shape.pages.length;
  const start = Math.min(Number.isSafeInteger(cursor) && cursor >= 0 ? cursor : 0, total);
  // BB-021: a cursor past the end is an empty page that says so, never "pages 3-2".
  const past = pastTheEnd(Number.isSafeInteger(cursor) ? cursor : 0, total, 'page', 'info');
  const baseNext = [...data.next];
  let pages = shape.pages.slice(start, start + INFO_CAPS.pages);
  let groups = shape.navigation_groups;
  let fields: number | null = null;
  let routes: number | null = null;
  const fieldTotal = (p: InfoPage | undefined) =>
    p && p.rust_struct !== null && p.rust_struct !== 'unknown' && p.rust_struct.fields !== 'unknown' ? p.rust_struct.fields.length : 0;
  const routeTotal = (p: InfoPage | undefined) => p?.routes?.length ?? 0;
  for (;;) {
    const cutPages = fields === null ? pages : pages.map((p) => fieldsCut(p, fields ?? 0));
    const shown =
      routes === null
        ? cutPages
        : cutPages.map((p) => {
            const kept = p.routes?.slice(0, routes ?? 0);
            const named = (p.rust_unrouted ?? []).filter((r) => kept?.includes(r));
            const page: InfoPage = { ...p, routes: kept };
            // Absent when none is left to name, as when there are none (BB-215).
            if (named.length) page.rust_unrouted = named;
            else delete page.rust_unrouted;
            return page;
          });
    const end = start + shown.length;
    const lines = [...shape.cut];
    const groupsLeft = shape.navigation_groups.length - groups.length;
    if (groupsLeft > 0) lines.push(`${groupsLeft} of ${shape.navigation_groups.length} navigation groups shown here were left out to keep the answer within ${ANSWER_CAP} characters`);
    if (fields !== null) lines.push(`page ${shownName(pages[0]?.name ?? '')}: ${fieldTotal(pages[0]) - fields} of ${fieldTotal(pages[0])} Rust fields were left out to keep the answer within ${ANSWER_CAP} characters`);
    if (routes !== null) {
      const dropped = (pages[0]?.rust_unrouted?.length ?? 0) - (shown[0]?.rust_unrouted?.length ?? 0);
      lines.push(`page ${shownName(pages[0]?.name ?? '')}: ${routeTotal(pages[0]) - routes} of ${routeTotal(pages[0])} routes were left out to keep the answer within ${ANSWER_CAP} characters`);
      lines.push(...unservedLeftOut(pages[0]?.name ?? '', dropped));
    }
    if (past) lines.push(past);
    else if (end < total || start > 0) lines.push(`showing pages ${total === 0 ? 0 : start + 1}-${end} of ${total}${end < total ? `; the rest with ${INFO_MORE(end)}` : ''}`);
    const infoCut = lines.length + info.length > INFO_CAPS.info;
    const all = capInfo([...lines, ...info], INFO_CAPS.info);
    data.pages = shown;
    data.pages_total = total;
    data.navigation_groups = groups;
    data.info = all.map((line) => cap(line, MESSAGE_CAP));
    data.untrusted_fields = [...INFO_UNTRUSTED_FIELDS];
    data.truncated = shape.cut.length > 0 || groupsLeft > 0 || fields !== null || routes !== null || infoCut || end < total;
    if (end < total) data.cursor = end;
    else delete data.cursor;
    data.next = [...baseNext, ...flagNext, ...(end < total ? [INFO_MORE(end)] : [])];
    if (toJson(data).length <= ANSWER_CAP && infoText(data).length <= ANSWER_CAP) return;
    if (pages.length > 1) pages = pages.slice(0, -1);
    else if (groups.length > 0) groups = groups.slice(0, -1);
    else if ((fields ?? fieldTotal(pages[0])) > 0) fields = (fields ?? fieldTotal(pages[0])) - 1;
    else if ((routes ?? routeTotal(pages[0])) > 1) routes = (routes ?? routeTotal(pages[0])) - 1;
    else return;
  }
}

/** The text form of a forma-info/1 answer; it starts with the untrusted banner when it quotes project text. */
export function infoText(data: InfoData): string {
  const versions = LABELS.filter(([key]) => data.versions[key] !== undefined)
    .map(([key, label]) => `${label} ${quote(data.versions[key] ?? '')}`)
    .join(', ');
  const lines: string[] = [];
  if (data.pages) lines.push(UNTRUSTED_BANNER);
  lines.push(`${data.mode === 'stack' ? 'Forma Stack app' : 'Forma TypeScript-only app'} at ${quote(stripKeepSpaces(data.root))}`, `versions: ${versions}`);
  if (data.match) {
    lines.push('match: yes');
  } else {
    lines.push(`match: no (CLI-001 ${CODES['CLI-001'].meaning}): ${stripUnsafe(data.message ?? '')}`);
  }
  if (data.pages) {
    const total = data.pages_total ?? data.pages.length;
    const read = !data.pages_unread ? `${total}` : total === 0 ? 'unknown' : `${total} read; build.ts may declare more`;
    lines.push(`pages: ${read}${data.pages.length < total ? ` (showing ${data.pages.length})` : ''}`);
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
      const route = p.route === null ? 'no route' : p.routes ? `routes ${p.routes.map(quote).join(', ')}` : `route ${quote(p.route)}`;
      const built = (data.navigation_groups ?? []).some((g) => g.outlets !== 'unknown' && g.outlets.some((o) => o.route === p.route && o.owner === p.name));
      // The layout rule asks main.rs about the first route only (BB-215).
      const firstUnserved = p.rust_route === false && (!p.routes || (p.route !== null && (p.rust_unrouted ?? []).includes(p.route)));
      // What is known to be a layout is said first: the note on the route is for pages (BB-170).
      const served = built
        ? ', a layout owner (not an HTTP route)'
        : p.layout_owner
          ? `, layout (not a route): ${firstUnserved ? 'a navigation owner main.rs does not route' : 'its entry declares the navigation outlet'}`
          : p.rust_route === null || p.rust_route === true
            ? ''
            : p.rust_route === 'unknown'
              ? ', route in main.rs unknown'
              : p.rust_unrouted?.length
                ? p.rust_unrouted.map((r) => `, route ${quote(r)} not in main.rs`).join('')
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
}

// `forma add page` (plan §5, step 6.1): the edits that add one server-rendered
// page to a create-app@3.2.0 app, as recipes/add-page does by hand.
//
// - admin/src/<name>/app.tsx: the page, its props type and one mount (and,
//   with --island, one island registered with activateIslands);
// - admin/build.ts: the three keys, entryPoints, routes and ssrEntryPoints;
// - src/main.rs: the #[derive(PageProps)] struct (props-map.ts, F9's emitter
//   under D31), the AppState handle, the bind before pages.finalize(), the
//   AppState literal, the route and the handler.
//
// Two main.rs shapes are covered, both from the 3.2.0 templates: minimal's,
// where a page's route mode is read from the manifest and a Browser route
// gets the shell (`Option<PageHandle<…>>`), and native-router's, where every
// owner is bound (`PageHandle<…>`) and the new page is a standalone page
// outside the navigation layout. A page inside a router layout (native-router
// with --layout, or the dashboard's browser router) is CLI-012. Every edit
// site is a unique anchor (anchors.ts), and every name the code stands on is
// imported (rust-names.ts); a miss is CLI-004 with the whole page as its
// snippet, each part with its place: no part of it was written. Which shape
// src/main.rs has is read from its code (mainShape): one that holds some of
// minimal's marks and not all, or none of them in an app that may build a
// page for the browser, is CLI-004 with minimal's shape as the snippet.

import { lstatSync } from 'node:fs';
import path from 'node:path';
import { parseExpression } from '@babel/parser';
import { CliRefusal, UsageError } from '../core/codes.js';
import { dependsOn } from '../core/crates.js';
import { entriesUnknown, pagesUnread, type BuildConfig } from '../core/entries.js';
import { projectPath, projectText } from '../core/render.js';
import { routeRegistered, routeShape, scanRust } from '../core/rust-scan.js';
import { majorMinor, ownVersion } from '../core/versions.js';
import { ANCHORS, blockEnd, entryIndent, entryPlace, indentOf, itemStart, matches, type Anchor, type AnchorMiss, type Block, type RustSource, type Source } from './anchors.js';
import type { Door } from './door.js';
import { editedFile, lineStarts, newFile, type Edit, type FileChange } from './diff.js';
import { activateLine, isIslandName, islandLines, islandUse, isTakenByJavaScript } from './island-source.js';
import { planProps, rustDefault, tsDefault, type PropField } from './props-map.js';
import { itemNames, notImported, outsideLocalImports, useNames, usedAsValue } from './rust-names.js';
import { isCrlf, readSource, refuseUnparsed, rustSource, tsSource } from './source.js';

export interface PageRequest {
  name: string;
  route: string;
  props?: string;
  island?: string;
  /** Put the page inside the app's router layout: not covered (CLI-012). */
  layout?: boolean;
}

export type MainShape = 'route-mode' | 'bound';

export interface PagePlan {
  shape: MainShape;
  changes: FileChange[];
  /** What to say of them. */
  info: string[];
}

const NAME = /^[a-z][a-z0-9_]*$/;
const ROUTE = /^(\/[A-Za-z0-9][A-Za-z0-9._~-]*)+$/;
/** Rust keywords and the names the templates' main.rs already gives a meaning. */
const RESERVED_NAMES = new Set([
  'as', 'async', 'await', 'box', 'break', 'const', 'continue', 'crate', 'do', 'dyn', 'else', 'enum', 'extern', 'false',
  'final', 'fn', 'for', 'gen', 'if', 'impl', 'in', 'let', 'loop', 'macro', 'match', 'mod', 'move', 'mut', 'priv', 'pub',
  'ref', 'return', 'self', 'static', 'struct', 'super', 'trait', 'true', 'try', 'type', 'typeof', 'unsafe', 'unsized',
  'use', 'virtual', 'where', 'while', 'yield', 'abstract', 'become', 'override', 'union', 'macro_rules', 'raw', 'safe',
  'main', 'favicon', 'render', 'branch', 'state', 'app', 'pages', 'manifest', 'navigation', 'shell', 'assets', 'listener',
  'port', 'route', 'ctx', 'rendered', 'page', 'error', 'errors',
]);
/** What a refusal of a page inside a router layout, or of a browser page, says to read next (CLI-012). */
export const ADD_LAYOUT = 'forma docs recipes/add-layout';
export const BROWSER_PAGE = 'forma docs recipes/browser-page';

export function pascal(name: string): string {
  return name.split('_').filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join('');
}

function title(name: string): string {
  return name.split('_').filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join(' ');
}

export function validateRequest(req: PageRequest, door: Door): void {
  const { help } = door;
  const [route, island] = [door.arg('route'), door.arg('island')];
  if (!NAME.test(req.name) || req.name.length > 40) {
    throw new UsageError('the page name must be lowercase ASCII letters, digits and _, starting with a letter (at most 40 characters)', help);
  }
  if (RESERVED_NAMES.has(req.name)) throw new UsageError(`the page name ${req.name} is a Rust keyword or a name src/main.rs already uses; pick another`, help);
  if (isTakenByJavaScript(pascal(req.name))) throw new UsageError(`the page name ${req.name} gives a component named ${pascal(req.name)}, which is JavaScript's own name and no component to the build; pick another`, help);
  if (!ROUTE.test(req.route) || req.route.length > 100) {
    const message = `${route} must be a path such as /settings: segments of letters, digits, ".", "_", "~" and "-", no parameters, no trailing slash, not "/"`;
    const detail = req.route.startsWith('/') || /[^\x00-\x7f]/.test(req.route)
      ? '. Use up to 100 ASCII characters and start each segment with a letter or digit.'
      : '';
    throw new UsageError(message + detail, help);
  }
  if (req.island !== undefined) {
    if (!isIslandName(req.island)) {
      const detail = req.island.length > 41 || /[^\x00-\x7f]/.test(req.island)
        ? '. Use up to 41 ASCII letters and digits, starting with an uppercase letter.'
        : '';
      throw new UsageError(`${island} must be a PascalCase component name such as Toggle${detail}`, help);
    }
    if (isTakenByJavaScript(req.island)) throw new UsageError(`${island} ${req.island} is JavaScript's own name, and no component to the build; pick another`, help);
    if (req.island === pascal(req.name)) throw new UsageError(`${island} ${req.island} has the page component's own name; pick another`, help);
  }
}

/** The page file. */
export function pageSource(name: string, fields: readonly PropField[], island: string | undefined): string {
  const component = pascal(name);
  const propsType = `${component}Props`;
  const imports = island ? 'h, mount, activateIslands, createSignal' : 'h, mount';
  // A page with no props has no props type and no parameter, as the templates' About page.
  const param = fields.length ? `props: ${propsType}` : '';
  const lines = [`import { ${imports} } from '@getforma/core';`, ''];
  if (fields.length) lines.push(`type ${propsType} = { ${fields.map((f) => `${f.name}: ${f.ts}`).join('; ')} };`, '');
  if (island) lines.push(...islandLines(island), '');
  lines.push(`function ${component}(${param}) {`, '  return (', '    <main class="page">', `      <h1>${title(name)}</h1>`);
  for (const f of fields) {
    lines.push(f.ts === 'boolean' ? `      <p>${f.name}: {props.${f.name} ? 'yes' : 'no'}</p>` : `      <p>${f.name}: {props.${f.name}}</p>`);
  }
  if (island) lines.push(`      ${islandUse(island)}`);
  lines.push('    </main>', '  );', '}', '');
  if (island) lines.push(activateLine(island, { awaited: true }));
  const defaults = fields.length ? `{ ${fields.map((f) => `${f.name}: ${tsDefault(f)}`).join(', ')} }` : '';
  lines.push(`mount(() => ${component}(${defaults}), '#app');`);
  return `${lines.join('\n')}\n`;
}

function errorArm(indent: string): string[] {
  return [
    `${indent}Err(error) => {`,
    `${indent}    tracing::error!(code = error.code(), route = error.route(), "{error}");`,
    `${indent}    (`,
    `${indent}        StatusCode::INTERNAL_SERVER_ERROR,`,
    `${indent}        [`,
    `${indent}            (header::CACHE_CONTROL, "no-store"),`,
    `${indent}            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),`,
    `${indent}        ],`,
    `${indent}        "Internal Server Error",`,
    `${indent}    )`,
    `${indent}        .into_response()`,
    `${indent}}`,
  ];
}

interface RustParts {
  struct: string[];
  field: string;
  bind: string[];
  literal: string;
  route: string;
  handler: string[];
}

function rustParts(shape: MainShape, name: string, route: string, fields: readonly PropField[], rustStruct: string): RustParts {
  const props = `${pascal(name)}Props`;
  const value = fields.length ? `${props} { ${fields.map((f) => `${f.ident}: ${rustDefault(f)}`).join(', ')} }` : `${props} {}`;
  const loop = ['        for error in errors {', '            eprintln!("{error}");', '        }', '        std::process::exit(1);'];
  if (shape === 'route-mode') {
    return {
      struct: rustStruct.split('\n'),
      field: `${name}: Option<PageHandle<${props}>>,`,
      bind: [
        `    let ${name}_page = match manifest.route(${JSON.stringify(route)}).map(|route| route.mode) {`,
        `        Some(RouteMode::Ssr) => Some(pages.bind::<${props}>(${JSON.stringify(name)}).unwrap_or_else(|errors| {`,
        ...loop.map((l) => `    ${l}`),
        '        })),',
        '        Some(RouteMode::Browser) => None,',
        '        None => {',
        `            eprintln!(${JSON.stringify(`missing declared route ${route}`)});`,
        '            std::process::exit(1);',
        '        }',
        '    };',
      ],
      literal: `${name}: ${name}_page,`,
      route: `.route(${JSON.stringify(route)}, get(${name}))`,
      handler: [
        `async fn ${name}(State(state): State<Arc<AppState>>) -> Response {`,
        `    let route = ${JSON.stringify(route)};`,
        '    // Route mode is fixed at startup; an SSR failure never selects a shell.',
        `    let ctx = RenderCtx::new().with_title(${JSON.stringify(title(name))});`,
        `    let rendered = match &state.${name} {`,
        `        Some(page) => page.render(&${value}, &ctx),`,
        '        None => render_browser_shell(',
        '            &PageConfig {',
        `                title: ${JSON.stringify(title(name))},`,
        '                route_pattern: route,',
        '                manifest: &state.manifest,',
        '                config_json: None,',
        '                body_class: None,',
        '                personality_css: None,',
        '                body_prefix: None,',
        '            },',
        '            &ctx,',
        '        ),',
        '    };',
        '    match rendered {',
        '        Ok(page) => page.into_response(),',
        ...errorArm('        '),
        '    }',
        '}',
      ],
    };
  }
  return {
    struct: rustStruct.split('\n'),
    field: `${name}: PageHandle<${props}>,`,
    bind: [`    let ${name}_page = pages.bind::<${props}>(${JSON.stringify(name)}).unwrap_or_else(|errors| {`, ...loop, '    });'],
    literal: `${name}: ${name}_page,`,
    route: `.route(${JSON.stringify(route)}, get(${name}))`,
    handler: [
      `async fn ${name}(State(state): State<Arc<AppState>>) -> Response {`,
      '    // A standalone page, outside the navigation layout: a whole document.',
      `    let ctx = RenderCtx::new().with_title(${JSON.stringify(title(name))});`,
      `    match state.${name}.render(&${value}, &ctx) {`,
      '        Ok(page) => page.into_response(),',
      ...errorArm('        '),
      '    }',
      '}',
    ],
  };
}

/** A miss, and what to say of it where the anchor's own words would not be true. */
type Miss = AnchorMiss & { say?: string };

class Sites {
  readonly misses: Miss[] = [];
  constructor(private readonly source: Source) {}

  /** The one line the anchor matches, or -1 (recorded as a miss). */
  one(anchor: Anchor, where: string): number {
    const found = matches(this.source, anchor);
    if (found.length === 1) return found[0]!;
    this.misses.push({ file: anchor.file, anchor: anchor.shown, found: found.length, where });
    return -1;
  }

  /** The block the anchor opens, or null (a miss). */
  block(anchor: Anchor, where: string): Block | null {
    const start = this.one(anchor, where);
    if (start === -1) return null;
    const end = blockEnd(this.source, start);
    if (end === -1) {
      this.misses.push({ file: anchor.file, anchor: `${anchor.shown} (no closing line at its indentation)`, found: 1, where });
      return null;
    }
    return { start, end };
  }
}

/** One part of the page, to place by hand, and what to know of it. */
interface Part {
  file: string;
  where: string;
  note?: string;
  lines: readonly string[];
}

/**
 * CLI-004: why (the first line that was not found, unless `why` says it), and
 * every part of the page, since none was written. `command` prints all of it,
 * for an answer that cuts it.
 */
function anchorRefusal(misses: readonly Miss[], parts: readonly Part[], door: Door, why: string | null, command: () => string): CliRefusal {
  const first = misses[0]!;
  const others = misses.length > 1 ? ` (and ${misses.length - 1} more site${misses.length > 2 ? 's' : ''})` : '';
  const how = first.found === 0 ? 'matches no line' : first.found === 1 ? 'has no closing line at its indentation' : `matches ${first.found} lines`;
  const imported = /^use (.*);$/.exec(first.anchor)?.[1];
  const what = why ?? `${first.say ?? (imported === undefined ? `${first.file}: the anchor "${first.anchor}" ${how}` : `${first.file} does not import ${imported}, which the code of the page stands on`)}${others}`;
  const err = new CliRefusal('CLI-004', `${what}; the generator wrote nothing`, [door.place], {
    sites: misses.map(({ say: _say, ...site }) => site),
    snippet: parts.map((p) => [`// ${p.file}, ${p.where}:`, ...(p.note ? [`// ${p.note}`] : []), ...p.lines].join('\n')).join('\n\n'),
  });
  err.cutNext = [door.whole(command())];
  return err;
}

/** Where each part of a page goes, for a person placing it by hand. */
const WHERE = {
  entryPoints: 'inside entryPoints: [ ... ]',
  routes: 'inside routes: { ... }',
  ssrEntryPoints: 'inside ssrEntryPoints: { ... }',
  imports: 'at the top, with the other use lines',
  field: 'inside struct AppState { ... }',
  bind: 'before pages.finalize()',
  literal: 'inside the Arc::new(AppState { ... }) literal',
  route: 'in the Router, beside the other .route lines',
  handler: 'a new handler function, beside the others',
};

/** A css list of build.ts that a refusal may hold, which says nothing of project text: plain names, in either quotes. */
const PLAIN_LIST = `\\[(?:(?:'[\\w.-]{1,40}'|"[\\w.-]{1,40}")(?:, )?){0,4}\\]`;
const PLAIN_CSS = new RegExp(`\\bcss: (${PLAIN_LIST})`);

/**
 * The marks of a src/main.rs that reads each page's mode from the manifest, as
 * minimal's does: all that the code of such a page stands on. A path counts
 * too, where the name is not imported (rust-names.ts asks for the import).
 * The bind reads the local `manifest`, so its mark counts only in the fn that
 * holds pages.finalize(), where the bind goes (`inFinalize`); the other marks
 * stand for items and imports, which the handler reads at the file's level.
 */
const ROUTE_MODE_MARKS: readonly { shown: string; where: string; test: RegExp; inFinalize?: true }[] = [
  { shown: 'Option<PageHandle<', where: WHERE.field, test: /\bOption<\s*(?:\w+::)*PageHandle</ },
  { shown: 'manifest.route(', where: WHERE.bind, test: /(?<![:.\w])manifest\s*\.route\(/, inFinalize: true },
  { shown: 'RouteMode::', where: WHERE.bind, test: /\bRouteMode::/ },
  { shown: 'PageConfig {', where: WHERE.handler, test: /\bPageConfig\s*\{/ },
  { shown: 'render_browser_shell(', where: WHERE.handler, test: /\brender_browser_shell\(/ },
  { shown: 'state.manifest', where: WHERE.handler, test: /\bstate\.manifest\b/ },
];

/**
 * The shape of src/main.rs, by its code: route-mode where it has every mark;
 * bound where build.ts plainly turns ssr on, so that every page is Rust's.
 * Otherwise a page may be the browser's, in a form forma does not know: the
 * marks missing, and why the page is not written.
 */
function mainShape(source: RustSource, config: BuildConfig): { shape: MainShape; missing: typeof ROUTE_MODE_MARKS; why: string | null } {
  const code = source.code.join('\n');
  const fn = finalizeFn(source);
  // No such fn is its own miss (planPage).
  const body = fn === null ? code : source.code.slice(fn.start, fn.end + 1).join('\n');
  const missing = ROUTE_MODE_MARKS.filter((mark) => !mark.test.test(mark.inFinalize ? body : code));
  if (missing.length === 0) return { shape: 'route-mode', missing, why: null };
  if (config.ssrMode === 'on' && !config.unread.includes('build call')) return { shape: 'bound', missing: [], why: null };
  const where = missing[0]!.inFinalize ? `the fn that holds ${ANCHORS.finalize.shown}` : 'its code';
  const why =
    missing.length < ROUTE_MODE_MARKS.length
      ? `src/main.rs decides for each route whether Rust or the browser renders it, in a form forma does not know (${where} has no "${missing[0]!.shown}")`
      : 'admin/build.ts may leave a page to the browser (it does not plainly turn ssr on), and src/main.rs does not say per route whether Rust or the browser renders it in a form forma knows';
  return { shape: 'route-mode', missing, why };
}

/** A line of code that starts a fn item, its attributes on the same line or not. */
const FN_LINE = /^\s*(?:#\[[^\]]*\]\s*)*(?:pub(?:\([^)]*\))?\s+)?(?:const\s+)?(?:async\s+)?(?:unsafe\s+)?(?:extern\s+"[^"]*"\s+)?fn\s/;

/**
 * The fn that holds the one pages.finalize() line, which the bind goes before:
 * the nearest fn line above it, less indented, whose block reaches it. Null
 * where there is no one such line (that miss is CLI-004) or no such fn.
 */
function finalizeFn(source: RustSource): Block | null {
  const found = matches(source, ANCHORS.finalize);
  if (found.length !== 1) return null;
  const at = found[0]!;
  const indent = indentOf(source.code[at]!).length;
  for (let i = at - 1; i >= 0; i--) {
    const line = source.code[i]!;
    if (indentOf(line).length >= indent || !FN_LINE.test(line)) continue;
    const end = blockEnd(source, i);
    if (end >= at) return { start: i, end };
  }
  return null;
}

/**
 * Whether the bind, put in before pages.finalize(), is in scope at a line: one
 * below it, in the block that holds it, and not inside a fn item of that block,
 * which sees no local of the fn around it.
 */
function inBindScope(source: RustSource, finalize: number, line: number): boolean {
  if (line <= finalize) return false;
  const indent = indentOf(source.code[finalize]!).length;
  for (let i = finalize + 1; i <= line; i++) {
    const code = source.code[i]!;
    if (code.trim() === '') continue;
    if (indentOf(code).length < indent || (i < line && FN_LINE.test(code))) return false;
  }
  return true;
}

/** What the code of a page stands on, by the path that src/main.rs imports it by; and what that of a page whose mode is the manifest's does too. */
const PAGE_IMPORTS = [
  'forma_ir::PageProps',
  'forma_server::PageHandle',
  'forma_server::RenderCtx',
  'std::sync::Arc',
  'axum::extract::State',
  'axum::http::header',
  'axum::http::StatusCode',
  'axum::response::IntoResponse',
  'axum::response::Response',
  'axum::routing::get',
];
const ROUTE_MODE_IMPORTS = ['forma_server::PageConfig', 'forma_server::RouteMode', 'forma_server::render_browser_shell'];

/** The css of the last entry of build.ts's routes, as it is written there; null where that entry does not say it. `entries` is the text between the braces. */
function lastCss(entries: string): string | null {
  const text = `({${entries}\n})`;
  try {
    // Babel's own node types are loose where this only looks at shapes.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const last = (parseExpression(text, { plugins: ['typescript'] }) as any).properties.at(-1);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const css = last.value.properties.find((p: any) => p.type === 'ObjectProperty' && !p.computed && (p.key.name ?? p.key.value) === 'css').value;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const written = (node: any): string => text.slice(node.start, node.end);
    const shown = css.type === 'ArrayExpression' ? `[${css.elements.map(written).join(', ')}]` : written(css);
    return shown.includes('\n') ? null : shown;
  } catch {
    return null;
  }
}

/** Refuses a name or route the app already uses (exit 2, usage); `main` and `build` are code without its comments. */
function collisions(root: string, req: PageRequest, main: string, build: string, config: BuildConfig, stateBlock: string, sites: readonly number[], door: Door): string[] {
  const props = `${pascal(req.name)}Props`;
  const imports = useNames(main, sites);
  const imported = imports.get(req.name);
  const item = itemNames(main).get(req.name);
  // As axum compares two routes, and forma info (BB-142, BB-164).
  const shape = routeShape(req.route);
  const scan = scanRust(root);
  const registered = routeRegistered(scan, req.route);
  const routed = registered === true ? scan.routes.find((r) => r.path !== null && routeShape(r.path) === shape) : undefined;
  // What build.ts gives in a form that is not read is looked for in its text.
  const routesUnread = config.unread.includes('routes') || config.unread.includes('build call');
  const declared = Object.keys(config.routes).some((route) => routeShape(route) === shape) || (routesUnread && [`'${req.route}'`, `"${req.route}"`].some((quoted) => build.includes(quoted)));
  // A route expressed as a Rust constant may be occupied even when it has no literal match.
  if (existsSafe(root, `admin/src/${req.name}`)) {
    const needsRoute = registered !== false || routesUnread || declared;
    throw new CliRefusal('CLI-018', `admin/src/${req.name}/ already exists. Forma left it unchanged. Check that the route is unused before retrying.`, [door.otherName(needsRoute)]);
  }
  const named =
    config.entryPoints.some((e) => e.page === req.name) ||
    Object.hasOwn(config.ssrEntryPoints, req.name) ||
    ((pagesUnread(config).length > 0 || entriesUnknown(config) !== null) && new RegExp(`(['"/])${req.name}(\\.js)?['"]|^\\s*${req.name}\\s*:`, 'm').test(build));
  const nameChecks: [boolean, string][] = [
    [new RegExp(`\\bstruct ${props}\\b`).test(main), `src/main.rs already declares struct ${props}`],
    [imports.has(props), `src/main.rs already imports ${props}`],
    [new RegExp(`\\bfn ${req.name}\\s*[<(]`).test(main), `src/main.rs already has a fn ${req.name}`],
    [imported !== undefined, `the page name ${req.name} clashes with ${req.name}, which src/main.rs imports (${projectText(imported ?? '', 120)})`],
    [item !== undefined, `the page name ${req.name} clashes with the item ${projectText(item ?? '', 80)} in src/main.rs`],
    // The route's `get(<name>)` would serve a local of that name, not the page.
    [usedAsValue(outsideLocalImports(main, req.name, sites), req.name), `src/main.rs already uses the name ${req.name}`],
    [new RegExp(`\\b${req.name}_page\\b`).test(main), `src/main.rs already uses ${req.name}_page`],
    [new RegExp(`^\\s*${req.name}\\s*:`, 'm').test(stateBlock), `AppState already has a field ${req.name}`],
    [named, `admin/build.ts already names ${req.name}`],
  ];
  const nameConflict = nameChecks.find(([hit]) => hit)?.[1];
  const routeConflict = routed
    ? `${projectPath(routed.file, { root })} already routes ${req.route}`
    : declared ? `admin/build.ts already declares ${req.route}` : undefined;
  if (nameConflict || routeConflict) {
    const route = door.arg('route');
    const routeAdvice = routeConflict ? `set ${route} to an unused path` : `check that ${route} is unused`;
    const advice = nameConflict ? `pick another page name and ${routeAdvice}` : routeAdvice;
    const reason = [nameConflict, routeConflict].filter(Boolean).join('. ');
    throw new UsageError(`${reason}; ${advice}`, door.help);
  }
  return registered === 'unknown' ? [`Check that ${req.route} is unused. Forma could not rule out a matching Rust route.`] : [];
}

/**
 * The plan for one page of the Forma Stack app at `root`, whose build.ts reads
 * as `config`. Reads only; refuses CLI-012 for a layout page, CLI-018 when the
 * page folder exists, CLI-004 on an anchor miss, CLI-021 for a file it cannot
 * edit, a usage error on a name or route already in use.
 */
export function planPage(root: string, config: BuildConfig | null, req: PageRequest, door: Door, command: () => string): PagePlan {
  validateRequest(req, door);
  const buildRel = 'admin/build.ts';
  const mainRel = 'src/main.rs';
  const build = readSource(root, buildRel);
  const main = readSource(root, mainRel);
  if (build === null || main === null || config === null) {
    throw new CliRefusal('CLI-003', `${door.subject('page')} needs ${build === null || config === null ? buildRel : mainRel}, as create-app makes it`, ['forma docs recipes/add-page']);
  }
  refuseUnparsed(config);
  const buildSource = tsSource(build.text);
  const mainSource = rustSource(main.text);
  if (req.layout) {
    const navigation = /(^|[^A-Za-z])navigationGroups\s*:/m.test(buildSource.code.join('\n'));
    throw new CliRefusal('CLI-012', `a page inside a router layout (its navigation group's owners, navigation.ts and the branch in main.rs) is not generated${navigation ? '' : '; this app has no navigationGroups'}`, [ADD_LAYOUT]);
  }
  if (config.ssrMode === 'off' && !config.unread.includes('build call')) {
    throw new CliRefusal('CLI-012', 'this app renders its pages in the browser (admin/build.ts turns no ssr on); forma add page makes one that Rust renders', [BROWSER_PAGE]);
  }
  const code = mainSource.code.join('\n');
  const { shape, missing, why } = mainShape(mainSource, config);

  const component = pascal(req.name);
  const pageRel = `admin/src/${req.name}/app.tsx`;
  const props = planProps(req.props, `${component}Props`, `${pageRel} ${component}Props`, door);
  const parts = rustParts(shape, req.name, req.route, props.fields, props.rustStruct);
  const entryLine = `{ entry: 'src/${req.name}/app.tsx', outfile: '${req.name}.js' },`;
  const ssrLine = `${req.name}: 'src/${req.name}/app.tsx',`;

  // main.rs sites.
  const m = new Sites(mainSource);
  m.misses.push(...missing.map((mark) => ({ file: mainRel, anchor: mark.shown, found: 0, where: mark.where })));
  const uses = notImported(code, [...PAGE_IMPORTS, ...(shape === 'route-mode' ? ROUTE_MODE_IMPORTS : [])]).map((name) => `use ${name};`);
  m.misses.push(...uses.map((use) => ({ file: mainRel, anchor: use, found: 0, where: WHERE.imports })));
  const state = m.block(ANCHORS.appState, WHERE.field);
  const finalize = m.one(ANCHORS.finalize, WHERE.bind);
  const literal = m.block(ANCHORS.stateLiteral, WHERE.literal);
  // The bind declares <name>_page before pages.finalize(), and the literal reads it.
  if (finalize !== -1 && finalizeFn(mainSource) === null) {
    m.misses.push({ file: mainRel, anchor: `fn that holds ${ANCHORS.finalize.shown}`, found: 0, where: WHERE.bind, say: `${mainRel}: forma finds no fn line above ${ANCHORS.finalize.shown} whose block holds it` });
  }
  if (finalize !== -1 && literal !== null && !inBindScope(mainSource, finalize, literal.start)) {
    m.misses.push({
      file: mainRel,
      anchor: ANCHORS.stateLiteral.shown,
      found: 1,
      where: WHERE.literal,
      say: `${mainRel}: the anchor "${ANCHORS.stateLiteral.shown}" is not below ${ANCHORS.finalize.shown} in the same block, where ${req.name}_page is in scope`,
    });
  }
  const favicon = m.one(ANCHORS.favicon, WHERE.route);
  const faviconFn = m.one(ANCHORS.faviconFn, WHERE.handler);
  // build.ts sites.
  const b = new Sites(buildSource);
  const entries = b.block(ANCHORS.entryPoints, WHERE.entryPoints);
  const routes = b.block(ANCHORS.routes, WHERE.routes);
  const ssr = b.block(ANCHORS.ssrEntryPoints, WHERE.ssrEntryPoints);

  const stateBlock = state === null ? '' : mainSource.code.slice(state.start, state.end + 1).join('\n');
  const starts = lineStarts(code);
  const sites = [finalize, favicon, faviconFn, state?.start].flatMap((line) => line === undefined || line < 0 ? [] : [starts[line]!]);
  const info = collisions(root, req, code, buildSource.code.join('\n'), config, stateBlock, sites, door);

  const lastRoute = routes === null ? '' : (buildSource.code.slice(routes.start + 1, routes.end).filter((l) => l.trim() !== '').at(-1) ?? '');
  const quote = /^\s*"/.test(lastRoute) ? '"' : "'";
  // The build takes no route without its css: the last one's, or none.
  const css = routes === null ? null : lastCss(buildSource.code.slice(routes.start + 1, routes.end).join('\n'));
  const routeLine = (list: string) => `${quote}${req.route}${quote}: { js: ['${req.name}'], css: ${list} },`;
  const page = pageSource(req.name, props.fields, req.island);

  const misses = [...m.misses, ...b.misses];
  if (misses.length) {
    // The snippet holds no project text: the last route's css where it is plain names, else the first such list, and it says so.
    const ownCss = css !== null && new RegExp(`^${PLAIN_LIST}$`).test(css) ? css : null;
    const plainCss = ownCss ?? PLAIN_CSS.exec(buildSource.code.join('\n'))?.[1] ?? null;
    const cssNote =
      plainCss === null
        ? `forma read no css in ${buildRel} that it can repeat, so ${req.route} has css: [], which is no stylesheet: put its css there`
        : ownCss === null
          ? `forma does not repeat the css of ${buildRel}'s last route here, so ${req.route} has css: ${plainCss}, the first list of plain names in ${buildRel}: change it if this page needs another`
          : undefined;
    throw anchorRefusal(
      misses,
      [
        { file: pageRel, where: 'a new file', lines: page.trimEnd().split('\n') },
        { file: buildRel, where: WHERE.entryPoints, lines: [`    ${entryLine}`] },
        { file: buildRel, where: WHERE.routes, ...(cssNote ? { note: cssNote } : {}), lines: [`    ${routeLine(plainCss ?? '[]')}`] },
        { file: buildRel, where: WHERE.ssrEntryPoints, lines: [`    ${ssrLine}`] },
        // PAGE_IMPORTS' other crates are in every template's Cargo.toml; the dashboard's has no forma-ir (BB-245).
        ...(dependsOn(root, 'forma-ir') === false
          ? [{ file: 'Cargo.toml', where: 'which has no forma-ir, a crate that the code below uses: add it with this command, in the app root', lines: [`cargo add forma-ir@^${majorMinor(ownVersion())}.0`] }]
          : []),
        ...(uses.length === 0 ? [] : [{ file: mainRel, where: WHERE.imports, lines: uses }]),
        { file: mainRel, where: 'above struct AppState', lines: parts.struct },
        { file: mainRel, where: WHERE.field, lines: [`    ${parts.field}`] },
        { file: mainRel, where: WHERE.bind, lines: parts.bind },
        { file: mainRel, where: WHERE.literal, lines: [`        ${parts.literal}`] },
        { file: mainRel, where: WHERE.route, lines: [`        ${parts.route}`] },
        { file: mainRel, where: WHERE.handler, lines: parts.handler },
      ],
      door,
      why,
      command,
    );
  }

  const indentAt = (source: Source, i: number) => indentOf(source.lines[i]!);
  const entryIn = (source: Source, block: Block, line: string): Insertion => ({ at: entryPlace(source, block), lines: [`${entryIndent(source, block)}${line}`] });
  const stateAt = itemStart(mainSource, state!.start);
  const structAt = stateAt > 0 && mainSource.lines[stateAt - 1]!.trim() === '' ? stateAt - 1 : stateAt;
  const mainIns: Insertion[] = [
    { at: structAt, lines: parts.struct },
    entryIn(mainSource, state!, parts.field),
    { at: finalize, lines: parts.bind.map((l) => `${indentAt(mainSource, finalize)}${l.slice(4)}`) },
    entryIn(mainSource, literal!, parts.literal),
    { at: favicon, lines: [`${indentAt(mainSource, favicon)}${parts.route}`] },
    { at: itemStart(mainSource, faviconFn), lines: [...parts.handler, ''] },
  ];
  const buildIns: Insertion[] = [entryIn(buildSource, entries!, entryLine), entryIn(buildSource, routes!, routeLine(css ?? '[]')), entryIn(buildSource, ssr!, ssrLine)];
  if (css === null) info.push(`${buildRel}'s last route does not say its css in a form forma reads, so ${req.route} has css: [], which is no stylesheet: put its css there`);
  return {
    shape,
    info,
    changes: [
      newFile(pageRel, page),
      editedFile(buildRel, build, insert(build.text, buildIns)),
      editedFile(mainRel, main, insert(main.text, mainIns)),
    ],
  };
}

/** Whole lines put in before a 0-based line of a file. */
interface Insertion {
  at: number;
  lines: readonly string[];
}

/** The insertions as edits, their lines ended as the file's own are: a CRLF file gets CRLF lines. */
function insert(text: string, insertions: readonly Insertion[]): Edit[] {
  const starts = lineStarts(text);
  const eol = isCrlf(text) ? '\r\n' : '\n';
  return insertions.map(({ at, lines }) => ({ start: starts[at]!, end: starts[at]!, text: lines.map((l) => `${l}${eol}`).join('') }));
}

function existsSafe(root: string, rel: string): boolean {
  try {
    lstatSync(path.join(root, ...rel.split('/')));
    return true;
  } catch {
    return false;
  }
}

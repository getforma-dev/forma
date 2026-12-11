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
// site is a unique anchor (anchors.ts); a miss is CLI-004 with the whole page
// as its snippet, each part with its place: no part of it was written.

import { lstatSync } from 'node:fs';
import path from 'node:path';
import { CliRefusal, UsageError } from '../core/codes.js';
import { entriesUnknown, pagesUnread, type BuildConfig } from '../core/entries.js';
import { projectPath, projectText } from '../core/render.js';
import { routeRegistered, routeShape, scanRust } from '../core/rust-scan.js';
import { ANCHORS, blockEnd, entryIndent, entryPlace, indentOf, itemStart, matches, type Anchor, type AnchorMiss, type Block, type Source } from './anchors.js';
import type { Door } from './door.js';
import { editedFile, lineStarts, newFile, type Edit, type FileChange } from './diff.js';
import { activateLine, isIslandName, islandLines, islandUse } from './island-source.js';
import { planProps, rustDefault, tsDefault, type PropField } from './props-map.js';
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
    throw new UsageError('the page name must be lowercase letters, digits and _, starting with a letter (at most 40)', help);
  }
  if (RESERVED_NAMES.has(req.name)) throw new UsageError(`the page name ${req.name} is a Rust keyword or a name src/main.rs already uses; pick another`, help);
  if (!ROUTE.test(req.route) || req.route.length > 100) {
    throw new UsageError(`${route} must be a path such as /settings: segments of letters, digits, ".", "_", "~" and "-", no parameters, no trailing slash, not "/"`, help);
  }
  if (req.island !== undefined) {
    if (!isIslandName(req.island)) throw new UsageError(`${island} must be a PascalCase component name such as Toggle`, help);
    if (req.island === pascal(req.name)) throw new UsageError(`${island} ${req.island} has the page component's own name; pick another`, help);
  }
}

/**
 * The names the `use` declarations of a Rust source bring into scope: each
 * leaf of a use tree, an `as` alias instead of its path, a `self` leaf as the
 * module it names. `as _` and globs bring no name.
 */
export function useNames(source: string): Map<string, string> {
  const names = new Map<string, string>();
  const statements = source.match(/^[ \t]*(?:pub(?:\([^)\n]*\))?\s+)?use\s+[^;]*;/gm) ?? [];
  for (const statement of statements) {
    const shown = statement.trim().replace(/\s+/g, ' ');
    const body = statement.replace(/\/\/[^\n]*/g, '').replace(/^\s*(?:pub(?:\([^)]*\))?\s+)?use\s+/, '');
    const tokens = body.match(/(?:r#)?[A-Za-z_][A-Za-z0-9_]*|::|[{},*]/g) ?? [];
    const prefixes: (string | undefined)[] = [];
    let last: string | undefined;
    let pending = false;
    const emit = (name: string | undefined) => {
      if (name !== undefined && name !== '_' && !names.has(name.replace(/^r#/, ''))) names.set(name.replace(/^r#/, ''), shown);
    };
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i]!;
      if (t === '::' || t === '*') {
        pending = false;
      } else if (t === '{') {
        prefixes.push(last);
        last = undefined;
        pending = false;
      } else if (t === ',' || t === '}') {
        if (pending) emit(last);
        pending = false;
        last = undefined;
        if (t === '}') prefixes.pop();
      } else if (t === 'as') {
        emit(tokens[i + 1]);
        i++;
        pending = false;
      } else {
        last = t === 'self' ? prefixes.at(-1) : t;
        pending = true;
      }
    }
    if (pending) emit(last);
  }
  return names;
}

/** The items src/main.rs declares at any depth (fn, const, static, struct, enum, type, mod, trait, union, macro), by name. */
function itemNames(source: string): Map<string, string> {
  const names = new Map<string, string>();
  const items = /\b(fn|const|static|struct|enum|type|mod|trait|union)\s+(?:mut\s+)?((?:r#)?[A-Za-z_][A-Za-z0-9_]*)|\bmacro_rules!\s*([A-Za-z_][A-Za-z0-9_]*)/g;
  for (const m of source.matchAll(items)) {
    const name = (m[2] ?? m[3]!).replace(/^r#/, '');
    if (!names.has(name)) names.set(name, m[3] !== undefined ? `macro_rules! ${name}` : `${m[1]} ${name}`);
  }
  return names;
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

class Sites {
  readonly misses: AnchorMiss[] = [];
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

/** One part of the page, to place by hand. */
interface Part {
  file: string;
  where: string;
  lines: readonly string[];
}

/** CLI-004: the lines that were not found, and every part of the page, since none was written. */
function anchorRefusal(misses: readonly AnchorMiss[], parts: readonly Part[], door: Door): CliRefusal {
  const first = misses[0]!;
  const others = misses.length > 1 ? ` (and ${misses.length - 1} more site${misses.length > 2 ? 's' : ''})` : '';
  const how = first.found === 0 ? 'matches no line' : first.found === 1 ? 'has no closing line at its indentation' : `matches ${first.found} lines`;
  return new CliRefusal('CLI-004', `${first.file}: the anchor "${first.anchor}" ${how}${others}; the generator wrote nothing`, [door.place], {
    sites: misses,
    snippet: parts.map((p) => [`// ${p.file}, ${p.where}:`, ...p.lines].join('\n')).join('\n\n'),
  });
}

/** Where each part of a page goes, for a person placing it by hand. */
const WHERE = {
  entryPoints: 'inside entryPoints: [ ... ]',
  routes: 'inside routes: { ... }',
  ssrEntryPoints: 'inside ssrEntryPoints: { ... }',
  propsImport: 'at the top, with the other use lines',
  field: 'inside struct AppState { ... }',
  bind: 'before pages.finalize()',
  literal: 'inside the Arc::new(AppState { ... }) literal',
  route: 'in the Router, beside the other .route lines',
  handler: 'a new handler function, beside the others',
};

/** A route's css list, as build.ts may give it and forma repeats it: plain names. */
const ROUTE_CSS = /\bcss: \[\s*(?:'[\w./-]+'|"[\w./-]+")?(?:,\s*(?:'[\w./-]+'|"[\w./-]+"))*\s*\]/;

/** What src/main.rs has when its pages take their mode from the manifest, as minimal's do: all that the code of such a page stands on. */
const ROUTE_MODE_CODE = [
  /\bOption<PageHandle</,
  /(?<![:.\w])manifest\.route\(/,
  /(?<!:)\bRouteMode::/,
  /(?<!:)\bPageConfig \{/,
  /(?<!:)\brender_browser_shell\(/,
  /\bstate\.manifest\b/,
];

/** Refuses a name or route the app already uses (exit 2, usage); `main` and `build` are code without its comments. */
function collisions(root: string, req: PageRequest, main: string, build: string, config: BuildConfig, stateBlock: string, door: Door): void {
  const props = `${pascal(req.name)}Props`;
  const imported = useNames(main).get(req.name);
  const item = itemNames(main).get(req.name);
  // As axum compares two routes, and forma info (BB-142, BB-164).
  const shape = routeShape(req.route);
  const scan = scanRust(root);
  const routed = routeRegistered(scan, req.route) === true ? scan.routes.find((r) => r.path !== null && routeShape(r.path) === shape) : undefined;
  // What build.ts gives in a form that is not read is looked for in its text.
  const routesUnread = config.unread.includes('routes') || config.unread.includes('build call');
  const declared = Object.keys(config.routes).some((route) => routeShape(route) === shape) || (routesUnread && [`'${req.route}'`, `"${req.route}"`].some((quoted) => build.includes(quoted)));
  const named =
    config.entryPoints.some((e) => e.page === req.name) ||
    Object.hasOwn(config.ssrEntryPoints, req.name) ||
    ((pagesUnread(config).length > 0 || entriesUnknown(config) !== null) && new RegExp(`(['"/])${req.name}(\\.js)?['"]|^\\s*${req.name}\\s*:`, 'm').test(build));
  const checks: [boolean, string][] = [
    [new RegExp(`\\bstruct ${props}\\b`).test(main), `src/main.rs already declares struct ${props}`],
    [new RegExp(`\\bfn ${req.name}\\s*[<(]`).test(main), `src/main.rs already has a fn ${req.name}`],
    [imported !== undefined, `the page name ${req.name} clashes with ${req.name}, which src/main.rs imports (${projectText(imported ?? '', 120)})`],
    [item !== undefined, `the page name ${req.name} clashes with the item ${projectText(item ?? '', 80)} in src/main.rs`],
    [new RegExp(`\\b${req.name}_page\\b`).test(main), `src/main.rs already uses ${req.name}_page`],
    [new RegExp(`^\\s*${req.name}\\s*:`, 'm').test(stateBlock), `AppState already has a field ${req.name}`],
    [routed !== undefined, `${routed === undefined ? '' : projectPath(routed.file, { root })} already routes ${req.route}`],
    [declared, `admin/build.ts already declares ${req.route}`],
    [named, `admin/build.ts already names ${req.name}`],
  ];
  for (const [hit, message] of checks) if (hit) throw new UsageError(`${message}; pick another page name or ${door.arg('route')}`, door.help);
}

/**
 * The plan for one page of the Forma Stack app at `root`, whose build.ts reads
 * as `config`. Reads only; refuses CLI-012 for a layout page, CLI-018 when the
 * page folder exists, CLI-004 on an anchor miss, CLI-021 for a file it cannot
 * edit, a usage error on a name or route already in use.
 */
export function planPage(root: string, config: BuildConfig | null, req: PageRequest, door: Door): PagePlan {
  validateRequest(req, door);
  const buildRel = 'admin/build.ts';
  const mainRel = 'src/main.rs';
  const build = readSource(root, buildRel);
  const main = readSource(root, mainRel);
  if (build === null || main === null || config === null) {
    throw new CliRefusal('CLI-003', `${door.subject('page')} needs ${build === null || config === null ? buildRel : mainRel}, as create-app makes it`, ['forma docs recipes/add-page']);
  }
  refuseUnparsed(config);
  const buildSource = tsSource(build);
  const mainSource = rustSource(main);
  if (req.layout) {
    const navigation = /(^|[^A-Za-z])navigationGroups\s*:/m.test(buildSource.code.join('\n'));
    throw new CliRefusal('CLI-012', `a page inside a router layout (its navigation group's owners, navigation.ts and the branch in main.rs) is not generated${navigation ? '' : '; this app has no navigationGroups'}`, [ADD_LAYOUT]);
  }
  if (config.ssrMode === 'off' && !config.unread.includes('build call')) {
    throw new CliRefusal('CLI-012', 'this app renders its pages in the browser (admin/build.ts turns no ssr on); forma add page makes one that Rust renders', [BROWSER_PAGE]);
  }
  const code = mainSource.code.join('\n');
  const shape: MainShape = ROUTE_MODE_CODE.every((part) => part.test(code)) ? 'route-mode' : 'bound';

  const component = pascal(req.name);
  const pageRel = `admin/src/${req.name}/app.tsx`;
  const props = planProps(req.props, `${component}Props`, `${pageRel} ${component}Props`, door);
  const parts = rustParts(shape, req.name, req.route, props.fields, props.rustStruct);
  const entryLine = `{ entry: 'src/${req.name}/app.tsx', outfile: '${req.name}.js' },`;
  const ssrLine = `${req.name}: 'src/${req.name}/app.tsx',`;

  const propsImported = /\bforma_ir\b/.test(useNames(code).get('PageProps') ?? '');

  // main.rs sites.
  const m = new Sites(mainSource);
  if (!propsImported) m.one(ANCHORS.propsImport, WHERE.propsImport);
  const state = m.block(ANCHORS.appState, WHERE.field);
  const finalize = m.one(ANCHORS.finalize, WHERE.bind);
  const literal = m.block(ANCHORS.stateLiteral, WHERE.literal);
  const favicon = m.one(ANCHORS.favicon, WHERE.route);
  const faviconFn = m.one(ANCHORS.faviconFn, WHERE.handler);
  // build.ts sites.
  const b = new Sites(buildSource);
  const entries = b.block(ANCHORS.entryPoints, WHERE.entryPoints);
  const routes = b.block(ANCHORS.routes, WHERE.routes);
  const ssr = b.block(ANCHORS.ssrEntryPoints, WHERE.ssrEntryPoints);

  if (existsSafe(root, `admin/src/${req.name}`)) {
    throw new CliRefusal('CLI-018', `admin/src/${req.name}/ already exists; forma add page creates a new page folder and left it as it was`, [door.otherName(req.route)]);
  }
  const stateBlock = state === null ? '' : mainSource.code.slice(state.start, state.end + 1).join('\n');
  collisions(root, req, code, buildSource.code.join('\n'), config, stateBlock, door);

  const buildLines = buildSource.code.filter((l) => l.trim() !== '');
  const lastRoute = routes === null ? '' : (buildSource.code.slice(routes.start + 1, routes.end).filter((l) => l.trim() !== '').at(-1) ?? '');
  // The build takes no route without its css: the last route's, or where there is no place for one, the first that build.ts gives.
  const css = (routes === null ? buildLines : [lastRoute]).flatMap((l) => ROUTE_CSS.exec(l)?.[0] ?? [])[0] ?? 'css: []';
  const quote = /^\s*"/.test(lastRoute) ? '"' : "'";
  const routeLine = `${quote}${req.route}${quote}: { js: ['${req.name}'], ${css} },`;
  const page = pageSource(req.name, props.fields, req.island);

  const misses = [...m.misses, ...b.misses];
  if (misses.length) {
    throw anchorRefusal(
      misses,
      [
        { file: pageRel, where: 'a new file', lines: page.trimEnd().split('\n') },
        { file: buildRel, where: WHERE.entryPoints, lines: [`    ${entryLine}`] },
        { file: buildRel, where: WHERE.routes, lines: [`    ${routeLine}`] },
        { file: buildRel, where: WHERE.ssrEntryPoints, lines: [`    ${ssrLine}`] },
        ...(propsImported ? [] : [{ file: mainRel, where: WHERE.propsImport, lines: ['use forma_ir::PageProps;'] }]),
        { file: mainRel, where: 'above struct AppState', lines: parts.struct },
        { file: mainRel, where: WHERE.field, lines: [`    ${parts.field}`] },
        { file: mainRel, where: WHERE.bind, lines: parts.bind },
        { file: mainRel, where: WHERE.literal, lines: [`        ${parts.literal}`] },
        { file: mainRel, where: WHERE.route, lines: [`        ${parts.route}`] },
        { file: mainRel, where: WHERE.handler, lines: parts.handler },
      ],
      door,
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
  const buildIns: Insertion[] = [entryIn(buildSource, entries!, entryLine), entryIn(buildSource, routes!, routeLine), entryIn(buildSource, ssr!, ssrLine)];
  return {
    shape,
    changes: [
      newFile(pageRel, page),
      editedFile(buildRel, build, insert(build, buildIns)),
      editedFile(mainRel, main, insert(main, mainIns)),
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

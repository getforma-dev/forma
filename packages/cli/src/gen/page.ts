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
// site is a unique anchor (anchors.ts); a miss is CLI-004 with the snippet.

import { lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { CliRefusal, UsageError } from '../core/codes.js';
import { readSafe, safeTarget } from '../core/safe-write.js';
import { ANCHORS, blockEnd, entryIndent, indentOf, matches, type Anchor, type AnchorMiss } from './anchors.js';
import { applyInsertions, unifiedDiff, type FileChange, type Insertion } from './diff.js';
import { planProps, rustDefault, tsDefault, type PropField } from './props-map.js';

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
  diff: string;
}

const NAME = /^[a-z][a-z0-9_]*$/;
const ROUTE = /^(\/[A-Za-z0-9][A-Za-z0-9._~-]*)+$/;
const ISLAND = /^[A-Z][A-Za-z0-9]*$/;
/** Rust keywords and the names the templates' main.rs already gives a meaning. */
const RESERVED_NAMES = new Set([
  'as', 'async', 'await', 'box', 'break', 'const', 'continue', 'crate', 'do', 'dyn', 'else', 'enum', 'extern', 'false',
  'final', 'fn', 'for', 'gen', 'if', 'impl', 'in', 'let', 'loop', 'macro', 'match', 'mod', 'move', 'mut', 'priv', 'pub',
  'ref', 'return', 'self', 'static', 'struct', 'super', 'trait', 'true', 'try', 'type', 'typeof', 'unsafe', 'unsized',
  'use', 'virtual', 'where', 'while', 'yield', 'abstract', 'become', 'override', 'union', 'macro_rules', 'raw', 'safe',
  'main', 'favicon', 'render', 'branch', 'state', 'app', 'pages', 'manifest', 'navigation', 'shell', 'assets', 'listener',
  'port', 'route', 'ctx', 'rendered', 'page', 'error', 'errors',
]);
const HELP = ['forma add page --help'];
/** The most of src/main.rs or admin/build.ts the generator reads. */
export const SOURCE_CAP = 1024 * 1024;
const ADD_LAYOUT = 'forma docs recipes/add-layout';
const BROWSER_PAGE = 'forma docs recipes/browser-page';

export function pascal(name: string): string {
  return name.split('_').filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join('');
}

function title(name: string): string {
  return name.split('_').filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join(' ');
}

export function validateRequest(req: PageRequest): void {
  if (!NAME.test(req.name) || req.name.length > 40) {
    throw new UsageError('the page name must be lowercase letters, digits and _, starting with a letter (at most 40)', HELP);
  }
  if (RESERVED_NAMES.has(req.name)) throw new UsageError(`the page name ${req.name} is a Rust keyword or a name src/main.rs already uses; pick another`, HELP);
  if (!ROUTE.test(req.route) || req.route.length > 100) {
    throw new UsageError('--route must be a path such as /settings: segments of letters, digits, ".", "_", "~" and "-", no parameters, no trailing slash, not "/"', HELP);
  }
  if (req.island !== undefined) {
    if (!ISLAND.test(req.island) || req.island.length > 40) throw new UsageError('--island must be a PascalCase component name such as Toggle', HELP);
    if (req.island === pascal(req.name)) throw new UsageError(`--island ${req.island} has the page component's own name; pick another`, HELP);
  }
}

function dependsOnRouter(root: string): boolean {
  // readSafe follows no link (CLI-017 on one); a missing or unreadable file is no dependency.
  const text = readSafe(root, 'admin/package.json');
  if (typeof text !== 'string') return false;
  try {
    const pkg = JSON.parse(text) as Record<string, Record<string, string> | undefined>;
    return ['dependencies', 'devDependencies'].some((f) => pkg[f] !== undefined && Object.hasOwn(pkg[f]!, '@getforma/router'));
  } catch {
    return false;
  }
}

/** readSafe with a size cap: a file over SOURCE_CAP is CLI-004 (it is not read, so no anchor can be placed). */
function readCapped(root: string, rel: string): string | null {
  const abs = safeTarget(root, rel);
  let size: number;
  try {
    size = lstatSync(abs).size;
  } catch {
    return null;
  }
  if (size > SOURCE_CAP) {
    throw new CliRefusal('CLI-004', `${rel} is larger than 1 MiB (${size} bytes); forma add page reads at most 1 MiB of it, found no anchor and wrote nothing`, [
      'Add the page by hand: forma docs recipes/add-page',
    ]);
  }
  const text = readSafe(root, rel);
  return typeof text === 'string' ? text : null;
}

/** Whether a text uses CRLF line endings (most of its line breaks are CRLF). */
export function isCrlf(text: string): boolean {
  const crlf = text.match(/\r\n/g)?.length ?? 0;
  return crlf > 0 && crlf * 2 >= (text.match(/\n/g)?.length ?? 0);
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
  if (island) {
    lines.push(
      `type ${island}Props = { open: boolean };`,
      '',
      `function ${island}(props: ${island}Props) {`,
      '  const [open, setOpen] = createSignal(props.open);',
      '  return (',
      `    <section aria-label="${island}">`,
      `      <button onClick={() => setOpen(!open())}>${island}</button>`,
      "      <p>{() => (open() ? 'Open' : 'Closed')}</p>",
      '    </section>',
      '  );',
      '}',
      '',
    );
  }
  lines.push(`function ${component}(${param}) {`, '  return (', '    <main class="page">', `      <h1>${title(name)}</h1>`);
  for (const f of fields) {
    lines.push(f.ts === 'boolean' ? `      <p>${f.name}: {props.${f.name} ? 'yes' : 'no'}</p>` : `      <p>${f.name}: {props.${f.name}}</p>`);
  }
  if (island) lines.push(`      <${island} open={false} />`);
  lines.push('    </main>', '  );', '}', '');
  if (island) lines.push(`await activateIslands({ ${island} });`);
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
  constructor(private readonly lines: readonly string[]) {}

  /** The one line the anchor matches, or -1 (recorded as a miss with its snippet). */
  one(anchor: Anchor, where: string, snippet: readonly string[]): number {
    const found = matches(this.lines, anchor);
    if (found.length === 1) return found[0]!;
    this.misses.push({ file: anchor.file, anchor: anchor.shown, found: found.length, where, snippet: snippet.join('\n') });
    return -1;
  }

  /** The closing line of the block the anchor opens, or -1 (a miss). */
  end(anchor: Anchor, where: string, snippet: readonly string[]): { start: number; end: number } | null {
    const start = this.one(anchor, where, snippet);
    if (start === -1) return null;
    const end = blockEnd(this.lines, start);
    if (end === -1) {
      this.misses.push({ file: anchor.file, anchor: `${anchor.shown} (no closing line at its indentation)`, found: 1, where, snippet: snippet.join('\n') });
      return null;
    }
    return { start, end };
  }
}

function snippetText(misses: readonly AnchorMiss[]): string {
  return misses.map((m) => `// ${m.file}, ${m.where}:\n${m.snippet}`).join('\n\n');
}

function anchorRefusal(misses: readonly AnchorMiss[]): CliRefusal {
  const first = misses[0]!;
  const others = misses.length > 1 ? ` (and ${misses.length - 1} more site${misses.length > 2 ? 's' : ''})` : '';
  const how = first.found === 0 ? 'matches no line' : first.found === 1 ? 'has no closing line at its indentation' : `matches ${first.found} lines`;
  return new CliRefusal(
    'CLI-004',
    `${first.file}: the anchor "${first.anchor}" ${how}${others}; the generator wrote nothing`,
    ['Place the printed snippet by hand, then run forma check and forma verify full'],
    { sites: misses.map(({ file, anchor, found, where }) => ({ file, anchor, found, where })), snippet: snippetText(misses) },
  );
}

/** Refuses a name or route the app already uses (exit 2, usage). */
function collisions(req: PageRequest, main: string, build: string, stateBlock: string): void {
  const props = `${pascal(req.name)}Props`;
  const checks: [boolean, string][] = [
    [new RegExp(`\\bstruct ${props}\\b`).test(main), `src/main.rs already declares struct ${props}`],
    [new RegExp(`\\bfn ${req.name}\\s*[<(]`).test(main), `src/main.rs already has a fn ${req.name}`],
    [useNames(main).has(req.name), `the page name ${req.name} clashes with ${req.name}, which src/main.rs imports (${useNames(main).get(req.name)})`],
    [itemNames(main).has(req.name), `the page name ${req.name} clashes with the item ${itemNames(main).get(req.name)} in src/main.rs`],
    [new RegExp(`\\b${req.name}_page\\b`).test(main), `src/main.rs already uses ${req.name}_page`],
    [new RegExp(`^\\s*${req.name}\\s*:`, 'm').test(stateBlock), `AppState already has a field ${req.name}`],
    [main.includes(`.route(${JSON.stringify(req.route)},`), `src/main.rs already routes ${req.route}`],
    [build.includes(`'${req.route}'`) || build.includes(`"${req.route}"`), `admin/build.ts already declares ${req.route}`],
    [new RegExp(`(['"/])${req.name}(\\.js)?['"]`).test(build) || new RegExp(`^\\s*${req.name}\\s*:`, 'm').test(build), `admin/build.ts already names ${req.name}`],
  ];
  for (const [hit, message] of checks) if (hit) throw new UsageError(`${message}; pick another page name or --route`, HELP);
}

/**
 * The plan for one page: every change, and their diff. Reads only; refuses
 * CLI-012 for a layout page, CLI-018 when the page folder exists, CLI-004 on
 * an anchor miss, a usage error on a name or route already in use.
 */
export function planPage(root: string, req: PageRequest): PagePlan {
  validateRequest(req);
  const buildRel = 'admin/build.ts';
  const mainRel = 'src/main.rs';
  const build = readCapped(root, buildRel);
  const main = readCapped(root, mainRel);
  if (build === null || main === null) {
    throw new CliRefusal('CLI-003', `forma add page needs ${build === null ? buildRel : mainRel}, as create-app makes it`);
  }
  const buildLines = build.replace(/\n$/, '').split('\n');
  const mainLines = main.replace(/\n$/, '').split('\n');
  const navigation = /(^|[^A-Za-z])navigationGroups\s*:/m.test(build);
  if (req.layout) {
    throw new CliRefusal('CLI-012', `a page inside a router layout (its navigation group's owners, navigation.ts and the branch in main.rs) is not generated${navigation ? '' : '; this app has no navigationGroups'}`, [ADD_LAYOUT]);
  }
  if (matches(buildLines, ANCHORS.ssrEntryPoints).length === 0 && dependsOnRouter(root)) {
    throw new CliRefusal('CLI-012', 'this app renders its pages in the browser inside one router layout (no ssrEntryPoints); a page there is a router child, not a generated server page', [BROWSER_PAGE]);
  }
  const shape: MainShape = /Option<PageHandle</.test(main) ? 'route-mode' : 'bound';

  const component = pascal(req.name);
  const pageRel = `admin/src/${req.name}/app.tsx`;
  const props = planProps(req.props, `${component}Props`, `${pageRel} ${component}Props`);
  const parts = rustParts(shape, req.name, req.route, props.fields, props.rustStruct);
  const entryLine = `{ entry: 'src/${req.name}/app.tsx', outfile: '${req.name}.js' },`;
  const ssrLine = `${req.name}: 'src/${req.name}/app.tsx',`;

  // main.rs sites.
  const m = new Sites(mainLines);
  m.one(ANCHORS.propsImport, 'at the top, with the other use lines', ['use forma_ir::PageProps;']);
  const state = m.end(ANCHORS.appState, 'the props struct before struct AppState, and the field inside it', [...parts.struct, '', `    ${parts.field}`]);
  const finalize = m.one(ANCHORS.finalize, 'before pages.finalize()', parts.bind);
  const literal = m.end(ANCHORS.stateLiteral, 'inside the Arc::new(AppState { ... }) literal', [`        ${parts.literal}`]);
  const favicon = m.one(ANCHORS.favicon, 'in the Router, beside the other .route lines', [`        ${parts.route}`]);
  const faviconFn = m.one(ANCHORS.faviconFn, 'a new handler function, beside the others', parts.handler);
  // build.ts sites.
  const b = new Sites(buildLines);
  const entries = b.end(ANCHORS.entryPoints, 'inside entryPoints: [ ... ]', [`    ${entryLine}`]);
  const routes = b.end(ANCHORS.routes, 'inside routes: { ... }', [`    '${req.route}': { js: ['${req.name}'], css: [...] },`]);
  const ssr = b.end(ANCHORS.ssrEntryPoints, 'inside ssrEntryPoints: { ... }', [`    ${ssrLine}`]);
  const misses = [...m.misses, ...b.misses];
  if (misses.length) throw anchorRefusal(misses);

  if (existsSafe(root, `admin/src/${req.name}`)) {
    throw new CliRefusal('CLI-018', `admin/src/${req.name}/ already exists; forma add page creates a new page folder and left it as it was`, [
      `Pick another page name: forma add page <name> --route ${req.route}`,
    ]);
  }
  collisions(req, main, build, mainLines.slice(state!.start, state!.end + 1).join('\n'));

  const at = (lines: readonly string[], i: number) => indentOf(lines[i]!);
  const structAt = state!.start > 0 && mainLines[state!.start - 1]!.trim() === '' ? state!.start - 1 : state!.start;
  const mainIns: Insertion[] = [
    { at: structAt, lines: parts.struct },
    { at: state!.end, lines: [`${entryIndent(mainLines, state!.start, state!.end)}${parts.field}`] },
    { at: finalize, lines: parts.bind.map((l) => `${at(mainLines, finalize)}${l.slice(4)}`) },
    { at: literal!.end, lines: [`${entryIndent(mainLines, literal!.start, literal!.end)}${parts.literal}`] },
    { at: favicon, lines: [`${at(mainLines, favicon)}${parts.route}`] },
    { at: faviconFn, lines: [...parts.handler, ''] },
  ];
  const lastRoute = buildLines.slice(routes!.start + 1, routes!.end).filter((l) => l.trim() !== '').at(-1) ?? '';
  const css = /css: \[[^\]]*\]/.exec(lastRoute)?.[0];
  const quote = /^\s*"/.test(lastRoute) ? '"' : "'";
  const routeLine = `${quote}${req.route}${quote}: { js: ['${req.name}']${css ? `, ${css}` : ''} },`;
  const buildIns: Insertion[] = [
    { at: entries!.end, lines: [`${entryIndent(buildLines, entries!.start, entries!.end)}${entryLine}`] },
    { at: routes!.end, lines: [`${entryIndent(buildLines, routes!.start, routes!.end)}${routeLine}`] },
    { at: ssr!.end, lines: [`${entryIndent(buildLines, ssr!.start, ssr!.end)}${ssrLine}`] },
  ];
  const changes: FileChange[] = [
    { path: pageRel, before: null, after: pageSource(req.name, props.fields, req.island) },
    { path: buildRel, before: build, after: applyInsertions(build, withEol(buildIns, isCrlf(build))) },
    { path: mainRel, before: main, after: applyInsertions(main, withEol(mainIns, isCrlf(main))) },
  ];
  return { shape, changes, diff: changes.map(unifiedDiff).join('') };
}

/** The inserted lines end as the file's own lines do: a CRLF file gets CRLF lines. */
function withEol(insertions: readonly Insertion[], crlf: boolean): Insertion[] {
  return crlf ? insertions.map((ins) => ({ at: ins.at, lines: ins.lines.map((l) => `${l}\r`) })) : [...insertions];
}

function existsSafe(root: string, rel: string): boolean {
  try {
    lstatSync(path.join(root, ...rel.split('/')));
    return true;
  } catch {
    return false;
  }
}

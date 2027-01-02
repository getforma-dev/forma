// The app's pages as admin/build.ts declares them (plan §4, entries.ts). The
// file is parsed with @babel/parser and read statically; it is never run, so
// nothing in it executes (plan §10 A1, A2).
//
// What is read: the `build({...})` call (the one imported from
// @getforma/build; of several, see pickCall), its `ssr`, `entryPoints`, `ssrEntryPoints`,
// `navigationGroups` and `routes`, and a literal `outputDir`, `formaAlias` and
// `diagnosticsJson`. Values may be literals, top-level `const` bindings to
// literals, and spreads; a conditional (`...(isSsr ? { ssrEntryPoints: {...} }
// : {})`, minimal's shape) is read as the branch that makes pages
// server-rendered, the build `verify full` runs (BB-106). A list or object that the file changes after it is
// declared is no literal (BB-105). What cannot be read statically is named in
// `unread`.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { parse } from '@babel/parser';
import { changesIn, propertyKey, type Changes, type Node } from './build-changes.js';
import { notReadInfo, readContained, type Project } from './project.js';
import { isInsideRel, projectPath, projectText } from './render.js';
import { embedDirs, embedReport, scanRust } from './rust-scan.js';
import { table } from './table.js';

export interface BuildEntryPoint {
  /** As written in build.ts, relative to the build.ts directory. */
  entry: string;
  outfile: string;
  /** The page name: the outfile without `.js`, as @getforma/build names it. */
  page: string;
  /** `false` when the entry declares `ssr: false`. */
  ssr: boolean;
  /** Where build.ts gives `isolated: true`, when the entry has it. */
  isolated?: { line: number; column: number };
}

export interface NavigationGroup {
  id: string;
  owners: string[];
}

/** One entry of cssEntries: a style sheet that the build makes. */
export interface CssEntry {
  outfile: string;
  /** The files that it is made of, as written; null for one that build.ts computes (BB-323). */
  input: Array<string | null>;
  /** Tailwind makes another sheet, of the first file alone and of what that one @imports. */
  tailwind: boolean;
}

export interface BuildConfig {
  /** Absolute path of the build.ts that was read. */
  file: string;
  /** on: `ssr: true`; off: absent or `ssr: false`; conditional: any other value (read as on). */
  ssrMode: 'on' | 'off' | 'conditional';
  entryPoints: BuildEntryPoint[];
  /** Page name to SSR entry. Keyed by project text: no prototype (table.ts). */
  ssrEntryPoints: Record<string, string>;
  navigationGroups: NavigationGroup[];
  /** The client files that the navigation groups give as literal strings, each with its place in build.ts (BB-169). */
  navigationClients?: Array<{ client: string; line: number; column: number }>;
  /** The A2UI catalogs build.ts names (FORMA-504), as written there, and where it gives them; 'unread' when it may name some that were not read. */
  catalogs?: { files: string[]; line: number; column: number } | 'unread';
  /** Route keys and the page names each serves. Keyed by project text: no prototype (table.ts). */
  routes: Record<string, string[]>;
  /** The style sheets that the build makes; absent where build.ts does not write their names out (CHECK-104). */
  cssEntries?: CssEntry[];
  /** `codeSplitting`, by which no file of a page has the name of one of cssEntries; absent where it was not read. */
  codeSplitting?: boolean;
  /** For each page, the style sheets that the css lists of its routes name; absent where `routes` was not read whole (BB-307). Keyed by project text: no prototype (table.ts). */
  linked?: Record<string, string[]>;
  /** Set when routes name what nothing in build.ts makes (BB-324), which the build refuses: each name, and where build.ts gives it. Only where entryPoints, cssEntries and routes are all written out. */
  unmade?: Array<{ route: string; list: 'js' | 'css'; name: string; line: number; column: number }>;
  /** Keys (or `build call`) that could not be read statically. */
  unread: string[];
  /** With a list or object unread because a call is given it and may change it (BB-105): the line of the first such call. */
  givenAt?: number;
  /** `outputDir` when it is a literal string (the build's default is `dist`). */
  outputDir?: string;
  /** Set when build.ts does not say for certain which folder it writes: `outputDir`, or its default, is then a guess. */
  outputUnknown?: true;
  /** With outputUnknown, the one folder in the npm directory that the server embeds (absolute), when there is one: the better guess. */
  embeddedOutput?: string;
  /** With outputUnknown, when only a call that is given the options makes it so (givenAt): the literal outputDir they are written with, if any. */
  handed?: { outputDir?: string };
  /** `formaAlias` when it is a literal string: what the build resolves a bare `formajs` import to (its 3.x migration bridge). */
  formaAlias?: string;
  /** Set when build.ts gives a `formaAlias` that was not read: where `formajs` leads is not known. */
  formaAliasUnknown?: true;
  /** `diagnosticsJson` when it is a literal string: where the build writes its diagnostics report. */
  diagnosticsJson?: string;
  /** With diagnosticsJson unread, the files it may be: each literal string in its value. */
  diagnosticsMaybe?: string[];
  /**
   * Set when build.ts exists but was not read (BB-002): its real path is
   * outside the root, it is not a regular file, or it is larger than
   * BUILD_FILE_CAP. The info line says which; the config is otherwise empty.
   */
  notRead?: string;
  /** Where and why build.ts does not parse (then `unread` holds PARSE_FAILURE). */
  parseError?: { line: number; column: number; message: string };
  /** Set when entries repeat the outfile of one before them (BB-127), which the build refuses: the outfile of each, and where build.ts gives it. */
  repeated?: Array<{ outfile: string; line: number; column: number }>;
  /** Set when build.ts calls build() more than once (BB-107): how often, the line of the call this is, and the folders the other calls write. */
  calls?: { count: number; line: number; others: string[] };
  /** Where build.ts names its entries: the `entryPoints` key, else the build call (for CHECK-103). */
  entriesAt?: { line: number; column: number };
}

/** The `unread` key of a build.ts that does not parse. */
export const PARSE_FAILURE = 'build.ts (does not parse)';

/** The `unread` key of a build() call that holds no entryPoints, which the build refuses: no page list was read (BB-165). */
const NO_ENTRY_POINTS = 'entryPoints (not found)';

/** The `unread` keys that hold the entries: when one is unread, the SSR entries are not known. */
const ENTRY_KEYS = ['build call', 'entryPoints', 'entryPoints[]', 'ssrEntryPoints'];

/** The `unread` keys that hold the pages themselves: when one is unread, a page was not found. */
const PAGE_KEYS = ['build call', 'entryPoints', 'entryPoints[]', NO_ENTRY_POINTS];

/** One page the compiler layer checks: its SSR entry and whether it owns navigation. */
export interface SsrEntry {
  page: string;
  /** Absolute path of the SSR entry (ssrEntryPoints[page], else the entry). */
  entry: string;
  /** Absolute path of the browser entry. */
  client: string;
  navigationOwner: boolean;
}

const UNKNOWN: unique symbol = Symbol('unknown');
type Value = string | number | boolean | null | Value[] | { [key: string]: Value } | typeof UNKNOWN;

interface Scope {
  /** What the constants at the top of the file are given: read by initOf alone. */
  consts: Map<string, Node>;
  /** The literals the file changes (build-changes.ts): what they say is not what they hold. */
  changes: Changes;
  resolving: Set<string>;
  /** The calls that may have changed a literal which was therefore not read. */
  calls: Set<Node>;
}

function isObject(v: Value): v is { [key: string]: Value } {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * BB-051: object literals the reader could not read whole. An unknown spread,
 * a computed key it cannot name, or a computed method may set any key, so
 * every key written before it is no longer known; a key written after the last
 * such member is (later keys win). The value is the set of keys that are still
 * known. An object that is not here was read whole.
 */
const OPEN = new WeakMap<object, Set<string>>();

/** The literal that each object was read from. */
const LITERAL = new WeakMap<object, Node>();

/** Whether `key` of `obj` is what build.ts gives it: set (or left out) for certain, not possibly overridden by a member the reader dropped. */
function known(obj: { [key: string]: Value }, key: string): boolean {
  const sure = OPEN.get(obj);
  return sure === undefined || sure.has(key);
}

/** `__proto__: value` or `"__proto__": value`: not computed, not shorthand, not a method. JavaScript makes `value` the prototype. */
function namesPrototype(prop: Node): boolean {
  if (prop.type !== 'ObjectProperty' || prop.computed || prop.shorthand) return false;
  return (prop.key?.type === 'Identifier' && prop.key.name === '__proto__') || (prop.key?.type === 'StringLiteral' && prop.key.value === '__proto__');
}

/** Whether a value gives pages server rendering: build options that turn it on, or the entries themselves (`key` is ssrEntryPoints). */
function rendersPages(v: Value, key: string | undefined): boolean {
  if (!isObject(v)) return false;
  if (key === 'ssrEntryPoints') return Object.keys(v).length > 0;
  return ('ssr' in v && v.ssr !== false && v.ssr !== null) || (v.ssrEntryPoints !== undefined && rendersPages(v.ssrEntryPoints, 'ssrEntryPoints'));
}

/** Whether two values are the same, for certain. */
function same(a: Value, b: Value): boolean {
  if (a === UNKNOWN || b === UNKNOWN) return false;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => same(v, b[i]));
  if (!isObject(a) || !isObject(b)) return a === b;
  const keys = Object.keys(a);
  return !OPEN.has(a) && !OPEN.has(b) && keys.length === Object.keys(b).length && keys.every((k) => k in b && same(a[k], b[k]));
}

/**
 * What a conditional gives whichever branch build.ts takes, as far as that is
 * known (BB-106): the one branch that makes pages server-rendered, the build
 * `verify full` runs; else what the two have in common.
 */
function either(a: Value, b: Value, key: string | undefined): Value {
  if (a === UNKNOWN || b === UNKNOWN) return UNKNOWN;
  const pages = rendersPages(a, key);
  if (pages !== rendersPages(b, key)) return pages ? a : b;
  return same(a, b) ? a : UNKNOWN;
}

/** What the constant at the top of the file that a name stands for is given; undefined where it stands for another, or a nearer one of the same name (BB-326). */
function initOf(name: Node, scope: Scope): Node {
  return scope.changes.nearer.has(name) ? undefined : scope.consts.get(name.name);
}

/** A literal that is not read, because build.ts may change it. */
function notRead(literal: Node, scope: Scope): Value {
  const call = scope.changes.givenTo.get(literal);
  if (call) scope.calls.add(call);
  return UNKNOWN;
}

/** Evaluates a literal-shaped expression; anything else is UNKNOWN. `key` is the option it is the value of, when there is one. */
function evaluate(node: Node, scope: Scope, key?: string): Value {
  if (!node) return UNKNOWN;
  switch (node.type) {
    case 'StringLiteral':
    case 'NumericLiteral':
    case 'BooleanLiteral':
      return node.value;
    case 'NullLiteral':
      return null;
    case 'TemplateLiteral':
      return node.expressions.length === 0 ? node.quasis.map((q: Node) => q.value.cooked ?? '').join('') : UNKNOWN;
    case 'TSAsExpression':
    case 'TSSatisfiesExpression':
    case 'TSNonNullExpression':
    case 'TSTypeAssertion':
    case 'ParenthesizedExpression':
      return evaluate(node.expression, scope, key);
    case 'ConditionalExpression':
      return either(evaluate(node.consequent, scope, key), evaluate(node.alternate, scope, key), key);
    case 'Identifier': {
      const init = initOf(node, scope);
      // Nothing, as null is: nothing is spread, and no option is given.
      if (!init && node.name === 'undefined') return null;
      if (!init || scope.resolving.has(node.name)) return UNKNOWN;
      scope.resolving.add(node.name);
      try {
        return evaluate(init, scope, key);
      } finally {
        scope.resolving.delete(node.name);
      }
    }
    case 'ArrayExpression': {
      if (scope.changes.changed.has(node)) return notRead(node, scope);
      const out: Value[] = [];
      for (const el of node.elements) {
        if (!el) continue;
        if (el.type === 'SpreadElement') {
          const spread = evaluate(el.argument, scope);
          if (!Array.isArray(spread)) return UNKNOWN;
          out.push(...spread);
        } else out.push(evaluate(el, scope));
      }
      return out;
    }
    case 'ObjectExpression': {
      // Of the build's options, the keys that build.ts changes are not known; any other object it changes is not read (BB-105).
      const changed = scope.changes.changed.get(node);
      if (changed === null || (changed && !scope.changes.options.has(node))) return notRead(node, scope);
      // Keyed by build.ts's own text: no prototype, so a key named `__proto__` is a key (BB-070).
      const out: { [key: string]: Value } = table<Value>();
      // The keys known for certain once a member was dropped (BB-051); null while every member was read.
      let sure: Set<string> | null = null;
      let inherits = false;
      const set = (name: string, value: Value) => {
        out[name] = value;
        sure?.add(name);
      };
      for (const prop of node.properties) {
        if (prop.type === 'SpreadElement') {
          const spread = evaluateSpread(prop.argument, scope, out);
          if (spread === null) continue; // `...null` adds nothing
          if (!isObject(spread)) {
            sure = new Set();
            continue;
          }
          const inner = OPEN.get(spread);
          if (inner) sure = new Set();
          for (const [key, value] of Object.entries(spread)) {
            out[key] = value;
            if (!inner || inner.has(key)) sure?.add(key);
          }
          continue;
        }
        // Written plainly, `__proto__: base` names the object's prototype in
        // JavaScript and is no key of it. The reader sets no prototype and
        // follows none (BB-070): unless it is null, what the object inherits
        // is a member the reader dropped.
        if (namesPrototype(prop)) {
          if (evaluate(prop.value, scope) !== null) inherits = true;
          continue;
        }
        const name = propertyKey(prop);
        if (name === null) sure = new Set();
        // A method or accessor has a value the reader cannot read; its key is known.
        else set(name, prop.type === 'ObjectProperty' ? evaluate(prop.value, scope, name) : UNKNOWN);
      }
      for (const name of changed ?? []) set(name, UNKNOWN);
      // An inherited member never stands in for a key the object has: every key read stays known.
      if (inherits && !sure) sure = new Set(Object.keys(out));
      if (sure) OPEN.set(out, sure);
      LITERAL.set(out, node);
      return out;
    }
    default:
      return UNKNOWN;
  }
}

/**
 * A spread inside the build call's options. `cond ? {...} : {...}`, and `cond
 * && {...}`, which spreads the right side or nothing, are read as `either`
 * reads a conditional; where both or neither branch makes pages
 * server-rendered, by itself or over the options `before` it, each option
 * that differs is UNKNOWN, and the rest is read.
 * Any other form (`a || b`, `a ?? b`, a call, an import) is UNKNOWN, and the
 * object that spreads it is marked in OPEN.
 */
function evaluateSpread(node: Node, scope: Scope, before: { [key: string]: Value }): Value {
  let n = node;
  while (n && (n.type === 'ParenthesizedExpression' || n.type === 'TSAsExpression')) n = n.expression;
  if (n?.type === 'ConditionalExpression') return spreadEither(evaluateSpread(n.consequent, scope, before), evaluateSpread(n.alternate, scope, before), before);
  if (n?.type === 'LogicalExpression' && n.operator === '&&') return spreadEither(evaluateSpread(n.right, scope, before), null, before);
  return evaluate(n, scope);
}

/** The spread of one of two values: `either` of them, or an object of every option of both, with those that differ UNKNOWN. */
function spreadEither(a: Value, b: Value, before: { [key: string]: Value }): Value {
  const x: Value = a ?? table<Value>();
  const y: Value = b ?? table<Value>();
  if (!isObject(x) || !isObject(y) || OPEN.has(x) || OPEN.has(y)) return UNKNOWN;
  const one = either(x, y, undefined);
  if (one !== UNKNOWN) return one;
  // By themselves both do, or neither: over the options before the spread, one may (an empty branch after `ssr: true`).
  const pages = (v: Value) => rendersPages({ ...before, ...(v as object) }, undefined);
  if (pages(x) !== pages(y)) return pages(x) ? x : y;
  const out: { [key: string]: Value } = table<Value>();
  for (const name of Object.keys(x).concat(Object.keys(y))) out[name] = name in x && name in y && same(x[name], y[name]) ? x[name] : UNKNOWN;
  return out;
}

/** Every node below `root`, depth first, without Babel's traverse. */
function* walk(root: Node): Generator<Node> {
  const stack: Node[] = [root];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node.type !== 'string') continue;
    yield node;
    for (const key of Object.keys(node)) {
      if (key === 'loc' || key === 'start' || key === 'end' || key === 'leadingComments' || key === 'trailingComments') continue;
      const child = node[key];
      if (Array.isArray(child)) {
        for (let i = child.length - 1; i >= 0; i--) if (child[i] && typeof child[i].type === 'string') stack.push(child[i]);
      } else if (child && typeof child.type === 'string') stack.push(child);
    }
  }
}

/** The string values of an object, and whether that is all of it (no other value, no member the reader dropped). */
function stringRecord(v: Value): { record: Record<string, string>; whole: boolean } | null {
  if (!isObject(v)) return null;
  const record = table<string>();
  let whole = !OPEN.has(v);
  for (const [k, val] of Object.entries(v)) {
    if (typeof val === 'string') record[k] = val;
    else whole = false;
  }
  return { record, whole };
}

function startOf(node: Node): { line: number; column: number } | undefined {
  const start = node?.loc?.start;
  return start ? { line: start.line, column: start.column + 1 } : undefined;
}

/** Where build.ts gives an object's `key`, else where it writes the object. */
function valueAt(object: object, key: string): { line: number; column: number } {
  const literal = LITERAL.get(object);
  const prop = literal?.properties.find((p: Node) => p.type === 'ObjectProperty' && propertyKey(p) === key);
  return startOf(prop?.value ?? literal) ?? { line: 0, column: 0 };
}

/** Where build.ts gives an item of an object's list: at the item, where the list is written out there, else at the list. */
function itemAt(object: object, key: string, index: number): { line: number; column: number } {
  let list: Node = LITERAL.get(object)?.properties.find((p: Node) => p.type === 'ObjectProperty' && propertyKey(p) === key)?.value;
  while (list?.expression) list = list.expression;
  const items: Node[] = list?.type === 'ArrayExpression' ? list.elements : [];
  return (items.every((item) => item && item.type !== 'SpreadElement') ? startOf(items[index]) : undefined) ?? valueAt(object, key);
}

/** The `entryPoints` key of the build options, when they are an object literal (or a const bound to one). */
function entryPointsKey(options: Node, scope: Scope): Node {
  let node = options;
  for (let hops = 0; node && hops < 8; hops++) {
    if (node.type === 'Identifier') node = initOf(node, scope);
    else if (node.type === 'ParenthesizedExpression' || node.type === 'TSAsExpression' || node.type === 'TSSatisfiesExpression') node = node.expression;
    else break;
  }
  if (node?.type !== 'ObjectExpression') return null;
  const prop = node.properties.find((p: Node) => p.type === 'ObjectProperty' && propertyKey(p) === 'entryPoints');
  return prop?.key ?? null;
}

function emptyConfig(file: string): BuildConfig {
  return {
    file,
    ssrMode: 'off',
    entryPoints: [],
    ssrEntryPoints: table<string>(),
    navigationGroups: [],
    routes: table<string[]>(),
    unread: [],
  };
}

/** The folder a call writes (build.ts stands in the npm directory), or null when its outputDir was not read. */
function writes(config: BuildConfig): string | null {
  if (config.outputUnknown) return null;
  return path.resolve(path.dirname(config.file), config.outputDir ?? 'dist');
}

/**
 * The one of several build() calls the CLI reads (BB-107): the one whose
 * output folder the server embeds; when none or several are, the first (of
 * those) that has server-rendered pages, else the first.
 *
 * Until a call is known to be the one embedded, one that was not read whole
 * may be it. It is the one read when the server embeds a folder of the
 * frontend that no other call writes; else its pages are named as not read.
 */
function pickCall(calls: BuildConfig[], embedded: string[]): BuildConfig {
  const first = (of: BuildConfig[]) => of.find((c) => ssrEntries(c).length > 0) ?? of.find((c) => pagesUnread(c).length > 0) ?? of[0];
  const served = calls.filter((c) => {
    const dir = writes(c);
    return dir !== null && embedded.some((e) => path.relative(e, dir) === '');
  });
  if (served.length) return first(served);
  const base = path.dirname(calls[0].file);
  const unknown = calls.filter((c) => c.outputUnknown);
  const picked = first(unknown.length && embedded.some((e) => isInsideRel(path.relative(base, e))) ? unknown : calls);
  const unread = calls.find((c) => pagesUnread(c).length > 0);
  if (unread && unread !== picked && !picked.unread.includes('build call')) {
    picked.unread.push('build call');
    picked.entriesAt = unread.entriesAt;
  }
  return picked;
}

/**
 * Reads a build.ts source. `file` is used only to say where it came from.
 * `embedded` gives the folders the app's server embeds (absolute); it is
 * asked only when build.ts calls build() more than once.
 */
export function parseBuildConfig(source: string, file: string, embedded: () => string[] = () => []): BuildConfig {
  const config = emptyConfig(file);
  let ast: Node;
  try {
    ast = parse(source, { sourceType: 'module', plugins: ['typescript', 'topLevelAwait'] });
  } catch (err) {
    config.unread.push(PARSE_FAILURE);
    config.outputUnknown = true;
    const loc = (err as { loc?: { line?: unknown; column?: unknown } }).loc;
    const raw = err instanceof Error ? err.message : String(err);
    config.parseError = {
      line: typeof loc?.line === 'number' ? loc.line : 0,
      column: typeof loc?.column === 'number' ? loc.column + 1 : 0,
      message: raw.replace(/\s*\(\d+:\d+\)\s*$/, '').split('\n')[0],
    };
    return config;
  }
  const consts = new Map<string, Node>();
  const buildNames = new Set<string>();
  const namespaces = new Set<string>();
  for (const stmt of ast.program.body) {
    if (stmt.type === 'ImportDeclaration' && stmt.source.value === '@getforma/build') {
      for (const spec of stmt.specifiers) {
        if (spec.type === 'ImportSpecifier' && (spec.imported.name ?? spec.imported.value) === 'build') buildNames.add(spec.local.name);
        if (spec.type === 'ImportNamespaceSpecifier' || spec.type === 'ImportDefaultSpecifier') namespaces.add(spec.local.name);
      }
    }
    const decl = stmt.type === 'ExportNamedDeclaration' ? stmt.declaration : stmt;
    if (decl?.type === 'VariableDeclaration' && decl.kind === 'const') {
      for (const d of decl.declarations) if (d.id?.type === 'Identifier' && d.init) consts.set(d.id.name, d.init);
    }
  }
  if (buildNames.size === 0 && namespaces.size === 0) buildNames.add('build');

  const isBuild = (node: Node): boolean => {
    if (node.type !== 'CallExpression') return false;
    const callee = node.callee;
    const named = callee.type === 'Identifier' && buildNames.has(callee.name);
    const member =
      callee.type === 'MemberExpression' &&
      callee.object.type === 'Identifier' &&
      namespaces.has(callee.object.name) &&
      callee.property.type === 'Identifier' &&
      callee.property.name === 'build';
    return (named || member) && Boolean(node.arguments[0]);
  };
  const calls: Node[] = [];
  const reports: string[] = [];
  for (const node of walk(ast.program)) {
    if (isBuild(node)) calls.push(node);
    if (node.type === 'ObjectProperty' && propertyKey(node) === 'diagnosticsJson') for (const v of walk(node.value)) if (v.type === 'StringLiteral') reports.push(v.value);
  }
  if (calls.length === 0) {
    config.unread.push('build call');
    config.outputUnknown = true;
    return config;
  }
  // In the order of the file.
  calls.sort((a, b) => a.start - b.start);
  const changes = changesIn(ast.program, isBuild);
  const read = calls.map((call) => {
    const scope = changes && { consts, changes, resolving: new Set<string>(), calls: new Set<Node>() };
    const c = readCall(call, scope, file);
    const handed = c.outputUnknown && scope ? handedOutput(call.arguments[0], scope) : null;
    if (handed) c.handed = handed;
    return c;
  });
  for (const c of read) if (c.unread.includes('diagnosticsJson')) c.diagnosticsMaybe = reports;
  if (read.length === 1) return read[0];
  const picked = pickCall(read, embedded());
  const others = read.filter((c) => c !== picked).flatMap((c) => writes(c) ?? []);
  picked.calls = { count: read.length, line: startOf(calls[read.indexOf(picked)])?.line ?? 0, others };
  return picked;
}

/** The outputDir of options as they are written, before a call that is given them may change them (BuildConfig.handed); null when it is not known then either. */
function handedOutput(options: Node, scope: Scope): { outputDir?: string } | null {
  const { changed, givenTo } = scope.changes;
  const written = { ...scope.changes, changed: new Map([...changed].filter(([literal]) => !givenTo.has(literal))) };
  const value = evaluate(options, { ...scope, changes: written, calls: new Set() });
  if (!isObject(value) || !known(value, 'outputDir')) return null;
  if (value.outputDir === undefined) return {};
  return typeof value.outputDir === 'string' ? { outputDir: value.outputDir } : null;
}

/** One build() call, as a config; without a scope (what build.ts changes was not worked out), nothing of it is read. */
function readCall(call: Node, scope: Scope | null, file: string): BuildConfig {
  const config = emptyConfig(file);
  const options = call.arguments[0];
  config.entriesAt = startOf((scope && entryPointsKey(options, scope)) ?? call);
  const value = scope ? evaluate(options, scope) : UNKNOWN;
  for (const given of scope?.calls ?? []) config.givenAt = Math.min(config.givenAt ?? Infinity, startOf(given)?.line ?? Infinity);
  if (!isObject(value)) {
    config.unread.push('build call');
    config.catalogs = 'unread';
    config.outputUnknown = true;
    return config;
  }

  // BB-051: a member of the options the reader dropped may hold (or override)
  // any key. Without the pages for certain, the call itself is unread; with
  // them, each other key it may have changed is named.
  const pagesKnown = known(value, 'entryPoints');
  const { catalogs } = value;
  if (Array.isArray(catalogs) && known(value, 'catalogs') && catalogs.every((file) => typeof file === 'string')) {
    config.catalogs = { files: catalogs, ...valueAt(value, 'catalogs') };
  } else if ((catalogs !== undefined && catalogs !== null) || !known(value, 'catalogs')) config.catalogs = 'unread';
  if (!pagesKnown) config.unread.push('build call');
  const dropped = (key: string) => pagesKnown && !known(value, key);
  const unreadOnce = (key: string) => {
    if (!config.unread.includes(key)) config.unread.push(key);
  };

  const ssr = value.ssr;
  // An ssr flag that may be overridden is read as on, like any value that is not a literal.
  if (!known(value, 'ssr')) config.ssrMode = 'conditional';
  else if (ssr === true) config.ssrMode = 'on';
  else if (ssr === undefined || ssr === false) config.ssrMode = 'off';
  else config.ssrMode = 'conditional';

  const entries = value.entryPoints;
  if (Array.isArray(entries)) {
    for (const e of entries) {
      if (!isObject(e) || typeof e.entry !== 'string' || typeof e.outfile !== 'string' || !known(e, 'entry') || !known(e, 'outfile')) {
        config.unread.push('entryPoints[]');
        continue;
      }
      config.entryPoints.push({
        entry: e.entry,
        outfile: e.outfile,
        page: path.posix.basename(e.outfile.replace(/\\/g, '/'), '.js'),
        ssr: e.ssr !== false,
        ...(e.isolated === true && known(e, 'isolated') ? { isolated: valueAt(e, 'isolated') } : {}),
      });
      if (config.entryPoints.slice(0, -1).some((before) => before.outfile === e.outfile)) {
        (config.repeated ??= []).push({ outfile: e.outfile, ...valueAt(e, 'outfile') });
      }
    }
  } else if (entries !== undefined) config.unread.push('entryPoints');
  else if (pagesKnown) config.unread.push(NO_ENTRY_POINTS);

  if (value.ssrEntryPoints !== undefined) {
    const rec = stringRecord(value.ssrEntryPoints);
    if (rec) config.ssrEntryPoints = rec.record;
    // A value that is not a string, or a member the reader dropped: the table is not all there.
    if (!rec?.whole) config.unread.push('ssrEntryPoints');
  }
  if (dropped('ssrEntryPoints')) unreadOnce('ssrEntryPoints');

  const groups = value.navigationGroups;
  if (Array.isArray(groups)) {
    for (const g of groups) {
      if (!isObject(g) || !Array.isArray(g.owners) || !known(g, 'owners')) {
        config.unread.push('navigationGroups[]');
        continue;
      }
      const owners = g.owners.filter((o): o is string => typeof o === 'string');
      // An owner that is not a literal string is dropped, and said so.
      if (owners.length !== g.owners.length) config.unread.push('navigationGroups[]');
      config.navigationGroups.push({ id: typeof g.id === 'string' ? g.id : '', owners });
      if (typeof g.client === 'string' && known(g, 'client')) (config.navigationClients ??= []).push({ client: g.client, ...valueAt(g, 'client') });
    }
  } else if (groups !== undefined) config.unread.push('navigationGroups');
  if (dropped('navigationGroups')) unreadOnce('navigationGroups');

  if (typeof value.outputDir === 'string') config.outputDir = value.outputDir;
  // Not a literal: the commands fall back to a guess, and say so (BB-033).
  else if (value.outputDir !== undefined) config.unread.push('outputDir');
  if (!known(value, 'outputDir') || value.outputDir === UNKNOWN) config.outputUnknown = true;
  // What the build's esbuild is given for a bare `formajs` import: check's bundle of the pages gives it the same (bundle.ts).
  if (typeof value.formaAlias === 'string' && known(value, 'formaAlias')) config.formaAlias = value.formaAlias;
  else if (value.formaAlias !== undefined || dropped('formaAlias')) config.formaAliasUnknown = true;
  if (typeof value.diagnosticsJson === 'string') config.diagnosticsJson = value.diagnosticsJson;
  else if (value.diagnosticsJson !== undefined) config.unread.push('diagnosticsJson');

  const made = ([value.cssEntries ?? []].flat() as Value[]).map((e): CssEntry | null => {
    if (!isObject(e) || !known(e, 'outfile') || typeof e.outfile !== 'string') return null;
    const input = known(e, 'input') ? [e.input].flat().map((file) => (typeof file === 'string' ? file : null)) : [null];
    // Where it is not known whether Tailwind makes another sheet of them, neither is what the sheet holds.
    return known(e, 'tailwind') && e.tailwind !== UNKNOWN ? { outfile: e.outfile, input, tailwind: !!e.tailwind } : { outfile: e.outfile, input: [...input, null], tailwind: false };
  });
  if (known(value, 'cssEntries') && made.every((e) => e !== null)) config.cssEntries = made;
  if (known(value, 'codeSplitting') && value.codeSplitting !== UNKNOWN) config.codeSplitting = !!value.codeSplitting;

  const routes = value.routes;
  const linked = table<string[]>();
  let listsRead = isObject(routes);
  if (isObject(routes)) {
    if (OPEN.has(routes)) unreadOnce('routes');
    for (const [route, r] of Object.entries(routes)) {
      const js = isObject(r) && Array.isArray(r.js) ? r.js : null;
      const pages = js === null ? [] : js.filter((j): j is string => typeof j === 'string');
      config.routes[route] = pages;
      // A route that is not an object literal, or whose js is there and is not a list of literal strings.
      const whole = isObject(r) && known(r, 'js') && (r.js === undefined || (js !== null && pages.length === js.length));
      if (!whole) unreadOnce('routes');
      const css = isObject(r) && known(r, 'css') ? r.css : null;
      if (Array.isArray(css) && css.every((name): name is string => typeof name === 'string')) for (const page of pages) (linked[page] ??= []).push(...css);
      else listsRead = false;
    }
  } else if (routes !== undefined) config.unread.push('routes');
  if (dropped('routes')) unreadOnce('routes');
  // Given, and not read: a member that was dropped is named above, by the keys that every build has.
  if (config.catalogs === 'unread' && catalogs !== undefined) config.unread.push('catalogs');
  if (listsRead && known(value, 'routes') && !config.unread.includes('routes')) config.linked = linked;

  if (config.linked && config.cssEntries && pagesUnread(config).length === 0) {
    const made = { js: config.entryPoints.map(({ page }) => page), css: config.cssEntries.map(({ outfile }) => path.posix.basename(outfile, '.css')) };
    const unmade = Object.entries(routes as Record<string, Record<'js' | 'css', string[]>>).flatMap(([route, lists]) =>
      (['js', 'css'] as const).flatMap((list) => (lists[list] ?? []).flatMap((name, i) => (made[list].includes(name) ? [] : { route, list, name, ...itemAt(lists, list, i) }))),
    );
    if (unmade.length > 0) config.unmade = unmade;
  }

  return config;
}

/** Where build.ts lives: admin/ in a stack app, the package directory in TS-only mode. */
export function buildFilePath(project: Project): string {
  return path.join(project.npmDir, 'build.ts');
}

/** The most of build.ts the CLI reads (BB-002); the templates' are under 1 KB. */
export const BUILD_FILE_CAP = 1_048_576;

/**
 * Reads the app's build.ts, or returns null when it has none. A build.ts that
 * resolves outside the app root, is not a regular file or is over
 * BUILD_FILE_CAP is not read: the config is empty and `notRead` says why.
 */
export function readBuildConfig(project: Project): BuildConfig | null {
  const file = buildFilePath(project);
  const read = readContained(project.root, file, BUILD_FILE_CAP);
  let config: BuildConfig;
  if (read.ok) config = parseBuildConfig(read.text, file, () => embeddedFolders(project));
  else if (read.why === 'missing') return null;
  else config = { ...emptyConfig(file), outputUnknown: true, notRead: notReadInfo(project.mode === 'stack' ? 'admin/build.ts' : 'build.ts', read.why) };
  const folders = config.outputUnknown ? frontendEmbeds(project) : [];
  if (folders.length === 1) config.embeddedOutput = folders[0];
  // No server says where it looks: the folder the options name is the guess.
  if (project.mode === 'ts-only' && config.handed?.outputDir !== undefined) config.outputDir = config.handed.outputDir;
  return config;
}

/** The folders that the app's server embeds (absolute, each once), as far as the Rust sources say: one outside the npm directory counts too. */
function embeddedFolders(project: Project): string[] {
  if (project.mode !== 'stack') return [];
  return [...new Set(embedDirs(project.root, embedReport(scanRust(project.root)).folders).map((e) => path.resolve(e.dir)))];
}

/** Those inside the npm directory, the frontend's own. */
function frontendEmbeds(project: Project): string[] {
  return embeddedFolders(project).filter((dir) => dir !== project.npmDir && isInsideRel(path.relative(project.npmDir, dir)));
}

/**
 * The SSR entries @getforma/build would hand to formaSsrPlugin: in SSR mode,
 * every entry without `ssr: false`, through ssrEntryPoints[page] when set;
 * navigation owners are the pages any navigation group lists.
 */
export function ssrEntries(config: BuildConfig): SsrEntry[] {
  if (config.ssrMode === 'off') return [];
  const base = path.dirname(config.file);
  const owners = new Set(config.navigationGroups.flatMap((g) => g.owners));
  return config.entryPoints
    .filter((e) => e.ssr)
    .map((e) => ({
      page: e.page,
      entry: path.resolve(base, config.ssrEntryPoints[e.page] ?? e.entry),
      client: path.resolve(base, e.entry),
      navigationOwner: owners.has(e.page),
    }));
}

/**
 * One info line per key of build.ts that `who` (check, info) could not read
 * statically; a parse failure names Babel's line:col and message.
 */
export function unreadInfo(config: BuildConfig, who: string): string[] {
  const lines = config.unread.map((key) => {
    if (key === PARSE_FAILURE) {
      const e = config.parseError;
      const at = e && e.line > 0 ? ` at ${e.line}:${e.column}` : '';
      return `${PARSE_FAILURE}${at}${e?.message ? `: ${projectText(e.message)}` : ''}; ${who} skipped its entries`;
    }
    if (key === NO_ENTRY_POINTS) return `build.ts: no entryPoints was found in its build() call, so ${who} cannot say what its pages are`;
    return `build.ts: ${key} is not a literal ${who} can read without running build.ts; it was skipped`;
  });
  return [...lines, ...(config.unread.length ? givenInfo(config) : [])];
}

/** The info line for a call that may change a list or object it is given (BB-105), for info, check and verify. */
export function givenInfo(config: BuildConfig): string[] {
  return config.givenAt ? [`the call at line ${config.givenAt} of build.ts is given a list or object that it may change: give it a copy (structuredClone) to have that read`] : [];
}

/** The info line that says which of several build() calls was read (BB-107), for info, check and verify; none for one call. */
export function callsInfo(config: BuildConfig, root: string): string[] {
  if (!config.calls) return [];
  const dir = writes(config);
  const which = dir === null ? `at line ${config.calls.line}` : `that writes ${projectPath(dir, { root })}`;
  return [`build.ts calls build() ${config.calls.count} times; forma reads the one ${which}`];
}

/** The build's refusal of an outfile that two entries give (BB-127), in its own words. */
export function repeatedOutfile(outfile: string): string {
  const shown = projectText(outfile);
  return `entryPoints: duplicate outfile ${shown.startsWith('"') ? shown : `'${shown}'`}`;
}

/** The entries a navigation group owns and build.ts marks `isolated`, which the build refuses: the group is one script. */
export function isolatedOwners(config: BuildConfig): Array<{ page: string; line: number; column: number; message: string }> {
  return config.entryPoints.flatMap(({ page, isolated }) => {
    const group = isolated && config.navigationGroups.find((g) => g.owners.includes(page));
    if (!group) return [];
    return [{ page, ...isolated, message: `navigationGroups: owner ${page} cannot be isolated: group ${group.id} is bundled as one script; remove isolated, or put the page outside the group` }];
  });
}

/** The pages whose outfile two entries give (BB-127): which entry is the page's is not known. */
export function repeatedPages(config: BuildConfig): Set<string> {
  const outfiles = new Set(config.repeated?.map((r) => r.outfile));
  return new Set(config.entryPoints.filter((e) => outfiles.has(e.outfile)).map((e) => e.page));
}

const NO_ENTRY_POINTS_REASON = 'no entryPoints was found in the build() call of build.ts';

/**
 * Why the SSR entries of build.ts are not known without running it (BB-016),
 * or null when they were read (an empty list then means there are none).
 */
export function entriesUnknown(config: BuildConfig): string | null {
  if (config.unread.includes(PARSE_FAILURE)) return 'build.ts does not parse';
  if (config.unread.includes(NO_ENTRY_POINTS)) return NO_ENTRY_POINTS_REASON;
  if (config.ssrMode === 'off' && !config.unread.includes('build call')) return null;
  const keys = config.unread.filter((k) => ENTRY_KEYS.includes(k));
  if (!keys.length) return null;
  return `build.ts names its entries in a form the check cannot read without running it (${[...new Set(keys)].join(', ')})`;
}

/**
 * The unread keys that hold pages (D62b, CHECK-103): not empty when build.ts
 * parses but check could not find every page without running it. A build.ts
 * that does not parse is not this case: nothing in it was read.
 */
export function pagesUnread(config: BuildConfig): string[] {
  if (config.unread.includes(PARSE_FAILURE)) return [];
  return [...new Set(config.unread.filter((k) => PAGE_KEYS.includes(k)))];
}

/**
 * Whether the build writes the style sheets of a page over one of cssEntries
 * (CHECK-104): their outfiles are one file, however build.ts writes its name, and
 * in whatever letter case where the disk does not tell one from the other, which
 * it says of build.ts itself (BB-320).
 */
export function isPageSheet(config: BuildConfig, outfile: string, page: string): boolean {
  const [own, css] = [path.posix.normalize(outfile.replace(/\\/g, '/')), `${page}.css`];
  return own === css || (own.toLowerCase() === css.toLowerCase() && existsSync(path.join(path.dirname(config.file), path.basename(config.file).toUpperCase())));
}

/** Whether the build may write the style sheets of a page over one of cssEntries, as far as build.ts was read. */
export const mayReplaceSheet = (config: BuildConfig): boolean =>
  !config.codeSplitting && (config.cssEntries?.some(({ outfile }) => config.entryPoints.some(({ page }) => isPageSheet(config, outfile, page))) ?? true);

/** CHECK-103's message: why the pages of `unread` (pagesUnread) were not found, and what the real build does not say of them either (BB-306). */
export function pagesNotFound(unread: string[]): string {
  const start = 'check could not find the pages statically:', run = 'forma verify build runs the real build';
  return unread.includes(NO_ENTRY_POINTS)
    ? `${start} ${NO_ENTRY_POINTS_REASON}, so no page was checked; ${run}`
    : `${start} build.ts names its entries in a form it cannot read without running build.ts (${unread.join(', ')}), so these pages were not checked; ${run}, but does not check the style sheets that they import (CHECK-104)`;
}

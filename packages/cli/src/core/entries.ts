// The app's pages as admin/build.ts declares them (plan §4, entries.ts). The
// file is parsed with @babel/parser and read statically; it is never run, so
// nothing in it executes (plan §10 A1, A2).
//
// What is read: the `build({...})` call (the one imported from
// @getforma/build; of several, see pickCall), its `ssr`, `entryPoints`, `ssrEntryPoints`,
// `navigationGroups` and `routes`, and a literal `outputDir` and
// `diagnosticsJson`. Values may be literals, top-level `const` bindings to
// literals, and spreads; a conditional (`...(isSsr ? { ssrEntryPoints: {...} }
// : {})`, minimal's shape) is read as the branch that makes pages
// server-rendered, the build `verify full` runs (BB-106). A list or object that the file changes after it is
// declared is no literal (BB-105). What cannot be read statically is named in
// `unread`.

import path from 'node:path';
import { parse } from '@babel/parser';
import { notReadInfo, readContained, type Project } from './project.js';
import { displayPath } from './render.js';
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
}

export interface NavigationGroup {
  id: string;
  owners: string[];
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
  /** Route keys and the page names each serves. Keyed by project text: no prototype (table.ts). */
  routes: Record<string, string[]>;
  /** Keys (or `build call`) that could not be read statically. */
  unread: string[];
  /** `outputDir` when it is a literal string (the build's default is `dist`). */
  outputDir?: string;
  /** `diagnosticsJson` when it is a literal string: where the build writes its diagnostics report. */
  diagnosticsJson?: string;
  /**
   * Set when build.ts exists but was not read (BB-002): its real path is
   * outside the root, it is not a regular file, or it is larger than
   * BUILD_FILE_CAP. The info line says which; the config is otherwise empty.
   */
  notRead?: string;
  /** Where and why build.ts does not parse (then `unread` holds PARSE_FAILURE). */
  parseError?: { line: number; column: number; message: string };
  /** Set when build.ts calls build() more than once (BB-107): how often, the line of the call this is, and the folders the other calls write. */
  calls?: { count: number; line: number; others: string[] };
  /** Where build.ts names its entries: the `entryPoints` key, else the build call (for CHECK-103). */
  entriesAt?: { line: number; column: number };
}

/** The `unread` key of a build.ts that does not parse. */
export const PARSE_FAILURE = 'build.ts (does not parse)';

/** The `unread` keys that hold the entries: when one is unread, the SSR entries are not known. */
const ENTRY_KEYS = ['build call', 'entryPoints', 'entryPoints[]', 'ssrEntryPoints'];

/** The `unread` keys that hold the pages themselves: when one is unread, a page was not found. */
const PAGE_KEYS = ['build call', 'entryPoints', 'entryPoints[]'];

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

// Babel's node types are not a dependency here; the walker reads plain objects.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = any;

interface Scope {
  consts: Map<string, Node>;
  /** The names whose list or object the file changes (changedNames): what their declaration says is not what they hold. */
  changed: Set<string>;
  resolving: Set<string>;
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

/** Whether `key` of `obj` is what build.ts gives it: set (or left out) for certain, not possibly overridden by a member the reader dropped. */
function known(obj: { [key: string]: Value }, key: string): boolean {
  const sure = OPEN.get(obj);
  return sure === undefined || sure.has(key);
}

function propertyKey(prop: Node): string | null {
  if (prop.computed) return prop.key?.type === 'StringLiteral' ? prop.key.value : null;
  if (prop.key?.type === 'Identifier') return prop.key.name;
  if (prop.key?.type === 'StringLiteral') return prop.key.value;
  if (prop.key?.type === 'NumericLiteral') return String(prop.key.value);
  return null;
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
      const init = scope.consts.get(node.name);
      // Nothing, as null is: nothing is spread, and no option is given.
      if (!init && node.name === 'undefined') return null;
      if (!init || scope.resolving.has(node.name)) return UNKNOWN;
      scope.resolving.add(node.name);
      try {
        const value = evaluate(init, scope, key);
        return typeof value === 'object' && value !== null && scope.changed.has(node.name) ? UNKNOWN : value;
      } finally {
        scope.resolving.delete(node.name);
      }
    }
    case 'ArrayExpression': {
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
          const spread = evaluateSpread(prop.argument, scope);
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
      // An inherited member never stands in for a key the object has: every key read stays known.
      if (inherits && !sure) sure = new Set(Object.keys(out));
      if (sure) OPEN.set(out, sure);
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
 * server-rendered, each option that differs is UNKNOWN, and the rest is read.
 * Any other form (`a || b`, `a ?? b`, a call, an import) is UNKNOWN, and the
 * object that spreads it is marked in OPEN.
 */
function evaluateSpread(node: Node, scope: Scope): Value {
  let n = node;
  while (n && (n.type === 'ParenthesizedExpression' || n.type === 'TSAsExpression')) n = n.expression;
  if (n?.type === 'ConditionalExpression') return spreadEither(evaluateSpread(n.consequent, scope), evaluateSpread(n.alternate, scope));
  if (n?.type === 'LogicalExpression' && n.operator === '&&') return spreadEither(evaluateSpread(n.right, scope), null);
  return evaluate(n, scope);
}

/** The spread of one of two values: `either` of them, or an object of every option of both, with those that differ UNKNOWN. */
function spreadEither(a: Value, b: Value): Value {
  const x: Value = a ?? table<Value>();
  const y: Value = b ?? table<Value>();
  if (!isObject(x) || !isObject(y) || OPEN.has(x) || OPEN.has(y)) return UNKNOWN;
  const one = either(x, y, undefined);
  if (one !== UNKNOWN) return one;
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

/** The array methods that change the array they are called on. */
const CHANGES_ARRAY = new Set(['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin']);
/** The globals whose functions only read what they are given, but for the Object functions below. */
const READS_ONLY = new Set(['console', 'JSON', 'Object', 'Array']);
const CHANGES_OBJECT = new Set(['assign', 'defineProperty', 'defineProperties', 'setPrototypeOf']);
/** How far a chain (`a.b().c[0]`) is followed back to the name it starts from. */
const CHAIN_CAP = 64;

/**
 * The name an expression reaches into: `routes` for `routes['/'].js`, and, with
 * `calls`, for `routes.map(..)` and `Object.entries(routes)[0]` too. Null for
 * any other expression.
 */
function rootName(node: Node, calls: boolean): string | null {
  let n = node;
  for (let hops = 0; n && hops < CHAIN_CAP; hops++) {
    if (n.type === 'Identifier') return n.name;
    if (n.type === 'MemberExpression' || n.type === 'OptionalMemberExpression') n = n.object;
    else if (n.type === 'ParenthesizedExpression' || n.type.startsWith('TS')) n = n.expression;
    else if (calls && (n.type === 'CallExpression' || n.type === 'OptionalCallExpression')) {
      const of = n.callee.object;
      n = of?.type === 'Identifier' && READS_ONLY.has(of.name) ? n.arguments[0] : of;
    } else return null;
  }
  return null;
}

/** The names a pattern binds, and a literal's own values name: every identifier in it, but for its keys and what its functions hold. */
function* namesIn(node: Node): Generator<string> {
  const stack: Node[] = [node];
  while (stack.length) {
    const n = stack.pop();
    if (n?.type === 'Identifier') yield n.name;
    else if (n?.type === 'ObjectExpression' || n?.type === 'ObjectPattern') stack.push(...n.properties);
    else if (n?.type === 'ArrayExpression' || n?.type === 'ArrayPattern') stack.push(...n.elements);
    else if (n?.type === 'ObjectProperty') stack.push(n.value);
    else if (n?.type === 'SpreadElement' || n?.type === 'RestElement') stack.push(n.argument);
    else if (n?.type === 'AssignmentPattern') stack.push(n.left);
    else if (n) {
      const name = rootName(n, true);
      if (name !== null) yield name;
    }
  }
}

/**
 * The names whose list or object the file changes, anywhere in it (BB-105):
 * an assignment to a member, an update or a delete of one, a method that
 * changes an array, or a call that is given the value and may change it. A
 * name that stands for a part of another's value (`const list = entryPoints`,
 * `for (const e of entryPoints)`, `entryPoints.forEach((e) => ..)`) changes
 * that one too. Names are not told apart by scope: one more name read as
 * changed costs a page that is named as not read, one fewer a false answer.
 */
function changedNames(program: Node, isBuild: (call: Node) => boolean): Set<string> {
  const changed = new Set<string>();
  /** name -> the lists of names whose values it may be a part of. */
  const parts = new Map<string, Array<string[]>>();
  const change = (node: Node) => {
    const name = rootName(node, true);
    if (name !== null) changed.add(name);
  };
  const part = (pattern: Node, of: Iterable<string>) => {
    const wholes = [...of];
    if (!wholes.length) return;
    for (const name of namesIn(pattern)) {
      const known = parts.get(name);
      if (known) known.push(wholes);
      else parts.set(name, [wholes]);
    }
  };
  const member = (node: Node) => {
    let n = node;
    while (n && (n.type === 'ParenthesizedExpression' || n.type.startsWith('TS'))) n = n.expression;
    if (n?.type === 'MemberExpression' || n?.type === 'OptionalMemberExpression') change(n.object);
  };
  for (const node of walk(program)) {
    if (node.type === 'AssignmentExpression') {
      member(node.left);
      if (node.left.type === 'Identifier') part(node.left, namesIn(node.right));
    } else if (node.type === 'UpdateExpression' || (node.type === 'UnaryExpression' && node.operator === 'delete')) member(node.argument);
    else if (node.type === 'VariableDeclarator') part(node.id, namesIn(node.init));
    else if (node.type === 'ForOfStatement') {
      const left = node.left.type === 'VariableDeclaration' ? node.left.declarations[0]?.id : node.left;
      part(left, namesIn(node.right));
    } else if ((node.type === 'CallExpression' || node.type === 'OptionalCallExpression') && !isBuild(node)) {
      const of = node.callee.object;
      const method = of ? (node.callee.property?.name ?? node.callee.property?.value) : undefined;
      const global = of?.type === 'Identifier' && READS_ONLY.has(of.name);
      if (CHANGES_ARRAY.has(method)) change(of);
      // What it is given: a name, or a part of one's value. console.log and JSON.stringify only read it.
      if (!global || CHANGES_OBJECT.has(method)) {
        for (const arg of node.arguments) {
          const name = rootName(arg, false);
          if (name !== null) changed.add(name);
        }
      }
      // A callback's parameters are parts of what the method is called on.
      if (of) {
        for (const arg of node.arguments) {
          if (arg.type === 'ArrowFunctionExpression' || arg.type === 'FunctionExpression') for (const param of arg.params) part(param, namesIn(of));
        }
      }
    }
  }
  // A Set is walked with what is added to it on the way.
  const taken = new Set<string[]>();
  for (const name of changed) {
    for (const wholes of parts.get(name) ?? []) {
      if (taken.has(wholes)) continue;
      taken.add(wholes);
      for (const whole of wholes) changed.add(whole);
    }
  }
  return changed;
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

/** The `entryPoints` key of the build options, when they are an object literal (or a const bound to one). */
function entryPointsKey(options: Node, scope: Scope): Node {
  let node = options;
  for (let hops = 0; node && hops < 8; hops++) {
    if (node.type === 'Identifier') node = scope.consts.get(node.name);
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
  if (config.unread.includes('outputDir') || config.unread.includes('build call')) return null;
  return path.resolve(path.dirname(config.file), config.outputDir ?? 'dist');
}

/**
 * The one of several build() calls the CLI reads (BB-107): the one whose
 * output folder the server embeds; when none or several are, the first (of
 * those) that has server-rendered pages, else the first.
 */
function pickCall(calls: BuildConfig[], embedded: string[]): BuildConfig {
  const served = calls.filter((c) => {
    const dir = writes(c);
    return dir !== null && embedded.some((e) => path.relative(e, dir) === '');
  });
  const from = served.length ? served : calls;
  return from.find((c) => ssrEntries(c).length > 0) ?? from[0];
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
    ast = parse(source, { sourceType: 'module', plugins: ['typescript', 'jsx', 'topLevelAwait'], errorRecovery: true });
  } catch (err) {
    config.unread.push(PARSE_FAILURE);
    const loc = (err as { loc?: { line?: unknown; column?: unknown } }).loc;
    const raw = err instanceof Error ? err.message : String(err);
    config.parseError = {
      line: typeof loc?.line === 'number' ? loc.line : 0,
      column: typeof loc?.column === 'number' ? loc.column + 1 : 0,
      message: raw.replace(/\s*\(\d+:\d+\)\s*$/, '').split('\n')[0],
    };
    return config;
  }
  const scope: Scope = { consts: new Map(), changed: new Set(), resolving: new Set() };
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
      for (const d of decl.declarations) if (d.id?.type === 'Identifier' && d.init) scope.consts.set(d.id.name, d.init);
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
  scope.changed = changedNames(ast.program, isBuild);

  const calls: Node[] = [];
  for (const node of walk(ast.program)) if (isBuild(node)) calls.push(node);
  if (calls.length === 0) {
    config.unread.push('build call');
    return config;
  }
  // In the order of the file.
  calls.sort((a, b) => a.start - b.start);
  const read = calls.map((call) => readCall(call, scope, file));
  if (read.length === 1) return read[0];
  const picked = pickCall(read, embedded());
  const others = read.filter((c) => c !== picked).flatMap((c) => writes(c) ?? []);
  picked.calls = { count: read.length, line: startOf(calls[read.indexOf(picked)])?.line ?? 0, others };
  return picked;
}

/** One build() call, as a config. */
function readCall(call: Node, scope: Scope, file: string): BuildConfig {
  const config = emptyConfig(file);
  const options = call.arguments[0];
  config.entriesAt = startOf(entryPointsKey(options, scope) ?? call);
  const value = evaluate(options, scope);
  if (!isObject(value)) {
    config.unread.push('build call');
    return config;
  }

  // BB-051: a member of the options the reader dropped may hold (or override)
  // any key. Without the pages for certain, the call itself is unread; with
  // them, each other key it may have changed is named.
  const pagesKnown = known(value, 'entryPoints');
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
      });
    }
  } else if (entries !== undefined) config.unread.push('entryPoints');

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
    }
  } else if (groups !== undefined) config.unread.push('navigationGroups');
  if (dropped('navigationGroups')) unreadOnce('navigationGroups');

  if (typeof value.outputDir === 'string') config.outputDir = value.outputDir;
  // Not a literal: the commands fall back to dist, and say so (BB-033).
  else if (value.outputDir !== undefined) config.unread.push('outputDir');
  if (typeof value.diagnosticsJson === 'string') config.diagnosticsJson = value.diagnosticsJson;
  else if (value.diagnosticsJson !== undefined) config.unread.push('diagnosticsJson');

  const routes = value.routes;
  if (isObject(routes)) {
    if (OPEN.has(routes)) unreadOnce('routes');
    for (const [route, r] of Object.entries(routes)) {
      const js = isObject(r) && Array.isArray(r.js) ? r.js : null;
      const pages = js === null ? [] : js.filter((j): j is string => typeof j === 'string');
      config.routes[route] = pages;
      // A route that is not an object literal, or whose js is there and is not a list of literal strings.
      const whole = isObject(r) && known(r, 'js') && (r.js === undefined || (js !== null && pages.length === js.length));
      if (!whole) unreadOnce('routes');
    }
  } else if (routes !== undefined) config.unread.push('routes');
  if (dropped('routes')) unreadOnce('routes');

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
  if (read.ok) return parseBuildConfig(read.text, file, () => (project.mode === 'stack' ? embedDirs(project.root, embedReport(scanRust(project.root)).folders).map((e) => e.dir) : []));
  if (read.why === 'missing') return null;
  const label = project.mode === 'stack' ? 'admin/build.ts' : 'build.ts';
  return { ...emptyConfig(file), notRead: notReadInfo(label, read.why) };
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
  return config.unread.map((key) => {
    if (key === PARSE_FAILURE) {
      const e = config.parseError;
      const at = e && e.line > 0 ? ` at ${e.line}:${e.column}` : '';
      return `${PARSE_FAILURE}${at}${e?.message ? `: ${e.message}` : ''}; ${who} skipped its entries`;
    }
    return `build.ts: ${key} is not a literal ${who} can read without running build.ts; it was skipped`;
  });
}

/** The info line that says which of several build() calls was read (BB-107), for info, check and verify; none for one call. */
export function callsInfo(config: BuildConfig, root: string): string[] {
  if (!config.calls) return [];
  const dir = writes(config);
  const which = dir === null ? `at line ${config.calls.line}` : `that writes ${displayPath(dir, { root })}`;
  return [`build.ts calls build() ${config.calls.count} times; forma reads the one ${which}`];
}

/**
 * Why the SSR entries of build.ts are not known without running it (BB-016),
 * or null when they were read (an empty list then means there are none).
 */
export function entriesUnknown(config: BuildConfig): string | null {
  if (config.unread.includes(PARSE_FAILURE)) return 'build.ts does not parse';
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

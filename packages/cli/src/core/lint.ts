// The lint layer of `forma check` (plan §4 lint.ts, steps 1.4; D44).
//
// CHECK-101: a provably mutable getter read once in a reactive position. The
// rule is BUILD-304's (packages/compiler/src/reactive-reads.ts, D44), ported
// here because the 3.2.0 compiler an app installs does not have it:
// - only a provably mutable getter is judged: a createSignal getter whose
//   setter is bound in the same destructuring, or a createMemo/createComputed
//   getter whose callback directly calls such a getter; the creator must be a
//   constant, non-type named import from @getforma/core (or formajs), the
//   binding `const` and never reassigned;
// - only a direct, argument-less call is reported, as an intrinsic element's
//   child or a non-event attribute value (on*, ref, key and children are
//   exempt), or the same through core's h();
// - only in a run-once position: a component (a capitalised function
//   declaration or const function, or an anonymous default export), the
//   callback of core's mount(), or module scope;
// - never a helper call, a function child, a setter-less signal or an imported
//   getter. Anything not proved is left alone: no false positives.
// The reference walks with @babel/traverse; this port uses only
// @babel/parser (already pinned) and a small conservative scope resolver: a
// name assigned anywhere in a file is never treated as constant.
// It runs on every entry build.ts declares (SSR and ssr:false) and on every
// module of the app that they import, however they name it: what the app's
// build bundles from inside the app root (BB-243, app-imports.ts), so an import
// that the build drops is not followed (BB-249). When the app's compiler
// already reports BUILD-304 (it exports analyzeReactiveReadsFrom, 3.3+),
// CHECK-101 is skipped with one info line, so nothing is reported twice.
//
// CHECK-102: an entry that calls core's mount(), built in SSR mode, missing
// from an ssrEntryPoints table that lists the app's other server-rendered
// pages (the minimal and native-router template shape). Reported as a note:
// @getforma/build 3.2 falls back to the entry file itself for a page without
// a key, so the page still compiles; the table the template keeps is what is
// out of step.
//
// CHECK-001 on a browser page: its entry, or a file that a module of it imports
// by a relative path, is not there (BB-126, BB-169); or a module of it imports,
// in whatever way, a file that the build has no loader for, wherever that is
// (BB-184, BB-257); or it imports JSON that is not strict JSON, which the
// installed esbuild judges, as it does a package.json of the app that the build
// reads (BB-265, BB-266). A server-rendered page's is the compiler layer's to find,
// but for what a package's name leads to. On build.ts: a navigation group's
// client file that is not there (BB-169).
//
// CHECK-103 (D62b): build.ts parses, but its entries are not a plain literal,
// so the check could not find the pages without running it (plan §10 A1: it
// never runs build.ts). A note, located where build.ts names its entries: an
// answer with no other finding says nothing about pages nobody read, and
// forma verify build runs the real build.

import { existsSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { parse, type ParserPlugin } from '@babel/parser';
import { appImports, BUILD_EXTENSIONS, filesTried, folderListings, isFile, jsonError, RELATIVE, type AppImports, type Listed, type NotStrict, type Unused } from './app-imports.js';
import { catalogListProblems, catalogSources, isWritten } from './catalogs.js';
import { BUNDLE_FAILURE, missingEntry } from './compiler.js';
import { BUILD_FILE_CAP, isolatedOwners, pagesNotFound, pagesUnread, repeatedOutfile, type BuildConfig } from './entries.js';
import { inNodeModules, linkedPackages, realOrNull } from './linked-packages.js';
import { containedPath, containmentReason, ContainmentRefusal, existsNotRegular, notReadInfo, readRegular, type NotRead, type Project } from './project.js';
import { versionInText } from './versions.js';
import { isInsideRel, lintBoundInfo, morePatternsInfo, notRegularEntryInfo, patternInfo, projectPath, projectText, skippedEntryInfo, type CatalogueEntry, type LayerState, type PathContext, type RawDiagnostic } from './render.js';

export const REACTIVE_READ = 'CHECK-101';
export const MISSING_SSR_ENTRY = 'CHECK-102';
export const PAGES_NOT_FOUND = 'CHECK-103';

export const LINT_CATALOGUE: Readonly<Record<string, CatalogueEntry>> = Object.freeze({
  [REACTIVE_READ]: {
    title: 'Signal read once in a reactive position',
    why: 'A component runs once, so a signal or memo that can change, called directly as a JSX child or a non-event attribute value, is read a single time while the tree is built: the page shows its first value and the DOM never updates when it changes. A signal can change when its setter is kept (const [count, setCount] = createSignal(0)); a memo can change when its function reads such a signal. The 3.2 compiler does not report this; BUILD-304 does from 3.3.',
    fix: 'Read the signal in a function, which core re-runs: {() => count()} for a child, class={() => cls()} for a non-event attribute. When nothing ever sets the signal, drop its setter instead: const [count] = createSignal(0). For an intentional one-time read, render the value the signal starts from (the prop or the literal).',
  },
  [MISSING_SSR_ENTRY]: {
    title: 'Mounted page missing from ssrEntryPoints',
    why: 'build.ts lists the server-rendered pages in ssrEntryPoints (page name to SSR entry), and this page is built in SSR mode and calls mount(), but has no key there. @getforma/build 3.2 then compiles the entry file itself as the SSR entry, so the page still builds; the list the template keeps of its server-rendered pages is out of step with entryPoints.',
    fix: "Add the page to ssrEntryPoints in build.ts (page: 'src/<page>/app.tsx'; in the minimal template, inside the --ssr spread), or mark its entry ssr: false if the page is meant to render in the browser.",
  },
  [PAGES_NOT_FOUND]: {
    title: 'Pages not found without running build.ts',
    why: 'forma check reads build.ts without running it, to find the pages it checks. If parsing fails, the build configuration has a syntax error. When it parses but uses dynamic entries or its build() call has no entryPoints, the check could not find those pages statically.',
    fix: 'Fix a syntax error at the reported location and rerun forma check. For a valid dynamic configuration, run forma verify build to check every page, or write entryPoints as a literal array of { entry, outfile } objects with string values.',
  },
});

const CORE_SOURCES = new Set(['@getforma/core', 'formajs']);
const MEMO_CREATORS = new Set(['createMemo', 'createComputed']);
const NOT_REACTIVE_ATTRIBUTES = new Set(['ref', 'key', 'children']);
const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs']);
const NODE_MODULES = /[\\/]node_modules[\\/]/;
/** The reference's bound on one entry's module graph. */
const MAX_GRAPH_FILES = 5000;
const SKIP_KEYS = new Set(['loc', 'start', 'end', 'extra', 'comments', 'leadingComments', 'trailingComments', 'innerComments', 'range', 'tokens']);
const FUNCTION_TYPES = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression', 'ObjectMethod', 'ClassMethod', 'ClassPrivateMethod']);
const WRAPPERS = new Set(['TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'ParenthesizedExpression']);

// Babel's node types are not a dependency here; the walker reads plain objects.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = any;

/** A name's declaration, as far as the proofs need it. */
interface Decl {
  kind: 'import' | 'var' | 'other';
  /** The identifier that declares the name. */
  id: Node;
  declarator?: Node;
  declKind?: string;
  specifier?: Node;
  importDecl?: Node;
}

/** One finding, located in the authored source (1-based line and column). */
export interface ReactiveReadFinding {
  line: number;
  column: number;
  name: string;
  kind: 'signal' | 'memo';
  position: { kind: 'child' } | { kind: 'attribute'; name: string };
}

/** An import the build must resolve, or it fails, where it is written. */
interface RequiredImport {
  specifier: string;
  line: number;
  column: number;
  /** It has import attributes (`with { type: 'text' }`), which choose how the build loads the file (BB-184). */
  attributes?: boolean;
  /** The `type` they give, where it is all that they give and is written out. */
  type?: string;
  /** The code handles its failure: the build lets it name a file that is not there. */
  handled?: boolean;
  /** The file uses none of its names as a value: the build drops it, unless tsconfig.json keeps it (BB-249). */
  unused?: Unused;
}

/** An import by a pattern, and the text that it starts with. */
interface PatternImport {
  line: number;
  column: number;
  start: string;
}

interface FileAnalysis {
  findings: ReactiveReadFinding[];
  /** What this file imports or re-exports at runtime: each specifier that the build does not drop. */
  imports: string[];
  /** Those of them that the build must resolve, or it fails (BB-169), and the unused ones; none of a file that was not read. */
  required?: RequiredImport[];
  /** Where it imports by a pattern, for which the build takes every file that matches (BB-287). */
  patterns?: PatternImport[];
  /** Where core's mount() is called, if anywhere. */
  mount: { line: number; column: number } | null;
  /** Where this parser stopped on the file (BB-073): it has no findings because it was not read, not because it is clean. */
  parseError?: { line: number; column: number };
  /** It was read with more syntax than the build takes for its extension: `parseError` is where that begins. */
  widened?: boolean;
}

function isFunction(node: Node): boolean {
  return !!node && FUNCTION_TYPES.has(node.type);
}

function children(node: Node): Node[] {
  const out: Node[] = [];
  for (const key of Object.keys(node)) {
    if (SKIP_KEYS.has(key)) continue;
    const child = node[key];
    if (Array.isArray(child)) {
      for (const c of child) if (c && typeof c.type === 'string') out.push(c);
    } else if (child && typeof child.type === 'string') out.push(child);
  }
  return out;
}

/** Every node below `root` (itself included), depth first in source order; `enter` false skips a subtree. */
function walk(root: Node, visit: (node: Node) => boolean | void): void {
  const stack: Node[] = [root];
  while (stack.length) {
    const node = stack.pop();
    if (visit(node) === false) continue;
    const kids = children(node);
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }
}

function patternIds(p: Node, out: Node[]): Node[] {
  if (!p) return out;
  switch (p.type) {
    case 'Identifier':
      out.push(p);
      break;
    case 'ObjectPattern':
      for (const prop of p.properties) patternIds(prop.type === 'RestElement' ? prop.argument : prop.value, out);
      break;
    case 'ArrayPattern':
      for (const el of p.elements) patternIds(el, out);
      break;
    case 'AssignmentPattern':
      patternIds(p.left, out);
      break;
    case 'RestElement':
      patternIds(p.argument, out);
      break;
    case 'TSParameterProperty':
      patternIds(p.parameter, out);
      break;
    default:
      break;
  }
  return out;
}

function importedName(spec: Node): string {
  return spec.imported?.type === 'Identifier' ? spec.imported.name : spec.imported?.value;
}

function unwrap(node: Node): Node {
  let n = node;
  while (n && WRAPPERS.has(n.type)) n = n.expression;
  return n;
}

/** The scope analysis of one parsed file. */
class FileScope {
  readonly parents = new Map<Node, Node>();
  private readonly declsCache = new Map<Node, Map<string, Decl>>();
  private readonly kindCache = new Map<Decl, 'signal' | 'memo' | undefined>();
  /** Names assigned anywhere in the file: never treated as constant (conservative). */
  readonly reassigned = new Set<string>();

  constructor(program: Node) {
    walk(program, (node) => {
      for (const c of children(node)) this.parents.set(c, node);
      if (node.type === 'AssignmentExpression') for (const id of patternIds(node.left, [])) this.reassigned.add(id.name);
      else if (node.type === 'UpdateExpression' && node.argument?.type === 'Identifier') this.reassigned.add(node.argument.name);
      else if ((node.type === 'ForInStatement' || node.type === 'ForOfStatement') && node.left?.type !== 'VariableDeclaration') {
        for (const id of patternIds(node.left, [])) this.reassigned.add(id.name);
      }
    });
  }

  private static declareStatement(stmt: Node, map: Map<string, Decl>): void {
    const set = (name: string, decl: Decl) => {
      if (!map.has(name)) map.set(name, decl);
    };
    switch (stmt?.type) {
      case 'ImportDeclaration':
        for (const spec of stmt.specifiers) set(spec.local.name, { kind: 'import', id: spec.local, specifier: spec, importDecl: stmt });
        break;
      case 'ExportNamedDeclaration':
        if (stmt.declaration) FileScope.declareStatement(stmt.declaration, map);
        break;
      case 'ExportDefaultDeclaration':
        if (stmt.declaration?.id && (stmt.declaration.type === 'FunctionDeclaration' || stmt.declaration.type === 'ClassDeclaration')) {
          set(stmt.declaration.id.name, { kind: 'other', id: stmt.declaration.id });
        }
        break;
      case 'VariableDeclaration':
        for (const d of stmt.declarations) {
          for (const id of patternIds(d.id, [])) set(id.name, { kind: 'var', id, declarator: d, declKind: stmt.kind });
        }
        break;
      case 'FunctionDeclaration':
      case 'TSDeclareFunction':
      case 'ClassDeclaration':
      case 'TSEnumDeclaration':
      case 'TSImportEqualsDeclaration':
        if (stmt.id?.type === 'Identifier') set(stmt.id.name, { kind: 'other', id: stmt.id });
        break;
      case 'TSModuleDeclaration':
        if (stmt.id?.type === 'Identifier') set(stmt.id.name, { kind: 'other', id: stmt.id });
        break;
      default:
        break;
    }
  }

  /** `var` declarations below `root`, not inside nested functions. */
  private static hoistVars(root: Node, map: Map<string, Decl>): void {
    walk(root, (node) => {
      if (node !== root && isFunction(node)) return false;
      if (node.type === 'VariableDeclaration' && node.kind === 'var') FileScope.declareStatement(node, map);
      return true;
    });
  }

  /** The names a scope node declares; null when the node opens no scope. */
  private declarations(node: Node): Map<string, Decl> | null {
    const cached = this.declsCache.get(node);
    if (cached) return cached;
    let map: Map<string, Decl> | null = new Map();
    switch (node.type) {
      case 'Program':
        for (const stmt of node.body) FileScope.declareStatement(stmt, map);
        FileScope.hoistVars(node, map);
        break;
      case 'BlockStatement':
      case 'StaticBlock':
      case 'TSModuleBlock':
        for (const stmt of node.body) FileScope.declareStatement(stmt, map);
        break;
      case 'SwitchStatement':
        for (const c of node.cases) for (const stmt of c.consequent) FileScope.declareStatement(stmt, map);
        break;
      case 'TSEnumDeclaration':
        for (const { id } of node.members) map.set(id.name ?? id.value, { kind: 'other', id });
        break;
      case 'ForStatement':
        FileScope.declareStatement(node.init, map);
        break;
      case 'ForInStatement':
      case 'ForOfStatement':
        FileScope.declareStatement(node.left, map);
        break;
      case 'CatchClause':
        for (const id of patternIds(node.param, [])) if (!map.has(id.name)) map.set(id.name, { kind: 'other', id });
        break;
      default:
        if (isFunction(node)) {
          for (const p of node.params) for (const id of patternIds(p, [])) if (!map.has(id.name)) map.set(id.name, { kind: 'other', id });
          if (node.type === 'FunctionExpression' && node.id && !map.has(node.id.name)) map.set(node.id.name, { kind: 'other', id: node.id });
          if (node.body) FileScope.hoistVars(node.body, map);
        } else if (node.type === 'ClassExpression' && node.id) {
          map.set(node.id.name, { kind: 'other', id: node.id });
        } else {
          map = null;
        }
    }
    if (map) this.declsCache.set(node, map);
    return map;
  }

  /** The declaration `name` refers to at `from`, or null (a global or unknown). */
  resolve(name: string, from: Node): Decl | null {
    for (let cur = from, inner: Node; cur; inner = cur, cur = this.parents.get(cur)) {
      // A method's computed name, and what a switch tests, are outside the scope of the node.
      if (inner && (cur.key === inner || cur.discriminant === inner)) continue;
      const decls = this.declarations(cur);
      const found = decls?.get(name);
      if (found) return found;
    }
    return null;
  }

  /** The core export a callee names, when it is a constant, non-type named import from core. */
  coreImport(callee: Node, from: Node): string | undefined {
    if (callee?.type !== 'Identifier') return undefined;
    const d = this.resolve(callee.name, from);
    if (!d || d.kind !== 'import' || this.reassigned.has(callee.name)) return undefined;
    if (d.specifier.type !== 'ImportSpecifier' || d.specifier.importKind === 'type') return undefined;
    if (d.importDecl.importKind === 'type' || !CORE_SOURCES.has(d.importDecl.source.value)) return undefined;
    return importedName(d.specifier);
  }

  /** The creator call a `const`, never-reassigned binding is declared by, with its core export name. */
  private creatorOf(d: Decl | null): { declarator: Node; creator: string } | undefined {
    if (!d || d.kind !== 'var' || d.declKind !== 'const' || this.reassigned.has(d.id.name)) return undefined;
    const declarator = d.declarator;
    if (!declarator?.init) return undefined;
    const init = unwrap(declarator.init);
    if (init?.type !== 'CallExpression') return undefined;
    const creator = this.coreImport(init.callee, init);
    return creator ? { declarator, creator } : undefined;
  }

  /** `const [x, setX] = createSignal(…)`: the setter bound to a name in the same destructuring (D44). */
  private isMutableSignal(d: Decl | null): boolean {
    const found = this.creatorOf(d);
    if (!found || found.creator !== 'createSignal') return false;
    const id = found.declarator.id;
    return id?.type === 'ArrayPattern' && id.elements[0] === d!.id && id.elements[1]?.type === 'Identifier';
  }

  /** The memo's callback directly calls a mutable signal getter (not in a function nested inside it). */
  private memoReadsMutableSignal(declarator: Node): boolean {
    const init = unwrap(declarator.init);
    if (init?.type !== 'CallExpression') return false;
    const callback = init.arguments[0];
    if (!callback || (callback.type !== 'ArrowFunctionExpression' && callback.type !== 'FunctionExpression')) return false;
    const reads = (call: Node) => call.callee?.type === 'Identifier' && this.isMutableSignal(this.resolve(call.callee.name, call));
    const body = callback.body;
    if (body.type === 'CallExpression' && reads(body)) return true;
    let found = false;
    for (const child of children(body)) {
      walk(child, (node) => {
        if (found || isFunction(node)) return false;
        if (node.type === 'CallExpression' && reads(node)) found = true;
        return !found;
      });
      if (found) break;
    }
    return found;
  }

  /** 'signal' or 'memo' when the binding is provably a mutable core getter (D44). */
  getterKind(d: Decl | null): 'signal' | 'memo' | undefined {
    if (!d) return undefined;
    if (this.kindCache.has(d)) return this.kindCache.get(d);
    let kind: 'signal' | 'memo' | undefined;
    if (this.isMutableSignal(d)) kind = 'signal';
    else {
      const found = this.creatorOf(d);
      if (found && MEMO_CREATORS.has(found.creator) && found.declarator.id === d.id && this.memoReadsMutableSignal(found.declarator)) kind = 'memo';
    }
    this.kindCache.set(d, kind);
    return kind;
  }

  /** `h('tag', …)` with core's `h` and a literal intrinsic tag. */
  isIntrinsicHCall(node: Node): boolean {
    return node?.type === 'CallExpression' && node.arguments[0]?.type === 'StringLiteral' && this.coreImport(node.callee, node) === 'h';
  }

  /** Where the read sits: a child, a named attribute, or nowhere reactive. */
  reactivePosition(read: Node): ReactiveReadFinding['position'] | undefined {
    let node = read;
    while (this.parents.get(node) && WRAPPERS.has(this.parents.get(node).type)) node = this.parents.get(node);
    const parent = this.parents.get(node);
    if (!parent) return undefined;

    if (parent.type === 'JSXExpressionContainer') {
      const holder = this.parents.get(parent);
      if (holder?.type === 'JSXFragment') return { kind: 'child' };
      if (holder?.type === 'JSXElement') return isIntrinsicJsxName(holder.openingElement.name) ? { kind: 'child' } : undefined;
      if (holder?.type === 'JSXAttribute') {
        const element = this.parents.get(holder);
        if (element?.type !== 'JSXOpeningElement' || !isIntrinsicJsxName(element.name)) return undefined;
        const name = attributeName(holder.name);
        return isReactiveAttributeName(name) ? { kind: 'attribute', name } : undefined;
      }
      return undefined;
    }

    // h('p', props, …children): a child is an argument after the props.
    if (this.isIntrinsicHCall(parent)) {
      return parent.arguments.indexOf(node) >= 2 ? { kind: 'child' } : undefined;
    }
    // h('p', { class: cls() }, …): a value of the literal props object.
    if (parent.type === 'ObjectProperty' && parent.value === node) {
      const props = this.parents.get(parent);
      const call = props ? this.parents.get(props) : null;
      if (props?.type !== 'ObjectExpression' || !this.isIntrinsicHCall(call) || call.arguments[1] !== props) return undefined;
      const name = propertyName(parent);
      return name !== undefined && isReactiveAttributeName(name) ? { kind: 'attribute', name } : undefined;
    }
    return undefined;
  }

  /** A function the run-once model covers: a component, or core's mount callback. */
  private runsOnce(fn: Node): boolean {
    const parent = this.parents.get(fn);
    if (fn.type === 'FunctionDeclaration') {
      if (fn.id) return /^[A-Z]/.test(fn.id.name);
      return parent?.type === 'ExportDefaultDeclaration';
    }
    if (fn.type !== 'ArrowFunctionExpression' && fn.type !== 'FunctionExpression') return false;
    if (parent?.type === 'ExportDefaultDeclaration') return true;
    if (parent?.type === 'VariableDeclarator' && parent.init === fn && parent.id?.type === 'Identifier') {
      const declaration = this.parents.get(parent);
      return declaration?.type === 'VariableDeclaration' && declaration.kind === 'const' && /^[A-Z]/.test(parent.id.name);
    }
    if (parent?.type === 'CallExpression' && parent.arguments[0] === fn) return this.coreImport(parent.callee, parent) === 'mount';
    return false;
  }

  /** Whether an import() handles its own failure (a try, a .catch, a .then with two functions): the build then lets it fail. */
  failureHandled(node: Node): boolean {
    for (let at = node, parent = this.parents.get(at); parent; at = parent, parent = this.parents.get(at)) {
      if (parent.type === 'TryStatement' && parent.block === at) return true;
      if (parent.type !== 'CallExpression' || parent.callee !== at || at.type !== 'MemberExpression') continue;
      const method = at.property?.name;
      if (method === 'catch' || (method === 'then' && parent.arguments.length > 1)) return true;
    }
    return false;
  }

  /** Whether a call stands in a branch that the build may drop: its test is of literals and of what the build sets (`if (false)`, `process.env.NODE_ENV`). */
  mayBeDropped(node: Node): boolean {
    for (let at = node, parent = this.parents.get(at); parent; at = parent, parent = this.parents.get(at)) {
      const test = parent.type === 'LogicalExpression' ? parent.left : parent.type === 'IfStatement' || parent.type === 'ConditionalExpression' ? parent.test : null;
      if (test && test !== at && this.setByBuild(test)) return true;
    }
    return false;
  }

  private setByBuild(test: Node): boolean {
    let set = true;
    walk(test, (node) => {
      if (!set || node.type === 'MetaProperty') return false;
      if (node.type === 'MemberExpression' && !node.computed) {
        if (!this.setByBuild(node.object)) set = false;
        return false;
      }
      if (node.type === 'Identifier' && node.name !== 'process' && !/^__\w+__$/.test(node.name)) {
        const d = this.resolve(node.name, node);
        if (d?.declKind !== 'const' || d.declarator.id !== d.id || !/Literal$/.test(d.declarator.init?.type)) set = false;
      } else if (node.type === 'CallExpression' || node.type === 'ThisExpression') set = false;
      return set;
    });
    return set;
  }

  everyEnclosingFunctionRunsOnce(read: Node): boolean {
    for (let cur = this.parents.get(read); cur; cur = this.parents.get(cur)) {
      if (isFunction(cur) && !this.runsOnce(cur)) return false;
    }
    return true;
  }
}

const TYPE_KEYS = new Set(['typeAnnotation', 'typeParameters', 'typeArguments', 'superTypeParameters', 'superTypeArguments', 'returnType', 'implements']);
/** What holds no use of an import: types, and declarations with no code. */
const NO_VALUES = new Set(['ImportDeclaration', 'TSInterfaceDeclaration', 'TSTypeAliasDeclaration', 'TSDeclareFunction', 'TSDeclareMethod', 'TSIndexSignature', 'PrivateName', 'JSXNamespacedName']);

/** The names that a node stands for: its own, and those that the build's JSX calls (`jsxFactory`, `jsxFragment`). */
function namesOf(node: Node): string[] {
  if (node.type === 'Identifier' || node.type === 'JSXIdentifier') return [node.name];
  return node.type === 'JSXElement' ? ['h'] : node.type === 'JSXFragment' ? ['h', 'Fragment'] : [];
}

/** The import specifiers whose names a file uses as values: not in a type, not as a property's name, not a name of an inner scope. */
function usedImports(program: Node, scope: FileScope): Set<Node> {
  const used = new Set<Node>();
  const stack: Node[] = [program];
  while (stack.length > 0) {
    const node = stack.pop();
    if (Array.isArray(node)) for (const n of node) stack.push(n);
    if (typeof node?.type !== 'string' || NO_VALUES.has(node.type) || node.declare) continue;
    if (node.exportKind === 'type' || node.importKind === 'type' || (node.type === 'ExportNamedDeclaration' && node.source)) continue;
    for (const name of namesOf(node)) {
      if (scope.resolve(name, program)?.kind !== 'import') continue;
      const decl = scope.resolve(name, node);
      if (decl?.kind === 'import') used.add(decl.specifier);
    }
    const element = node.type === 'JSXOpeningElement' || node.type === 'JSXClosingElement';
    for (const key of Object.keys(node)) {
      const label =
        (!node.computed && (['property', 'key', 'label', 'exported'].includes(key) || (key === 'name' && (node.type === 'JSXAttribute' || (element && isIntrinsicJsxName(node.name)))))) ||
        (key === 'id' && (node.type === 'TSEnumMember' || node.type === 'TSModuleDeclaration')) ||
        (key === 'right' && node.type === 'TSQualifiedName');
      if (!label && !SKIP_KEYS.has(key) && !TYPE_KEYS.has(key)) stack.push(node[key]);
    }
  }
  return used;
}

function isIntrinsicJsxName(name: Node): boolean {
  return name?.type === 'JSXIdentifier' && /^[a-z]/.test(name.name);
}

function attributeName(name: Node): string {
  return name.type === 'JSXIdentifier' ? name.name : `${name.namespace.name}:${name.name.name}`;
}

function isReactiveAttributeName(name: string): boolean {
  return !/^on/i.test(name) && !NOT_REACTIVE_ATTRIBUTES.has(name);
}

function propertyName(node: Node): string | undefined {
  if (node.computed) return undefined;
  if (node.key?.type === 'Identifier') return node.key.name;
  if (node.key?.type === 'StringLiteral') return node.key.value;
  return undefined;
}

/** The value of an object's one property, when that is `name`. */
function only(object: Node | undefined, name: string): Node | undefined {
  const [property, ...more] = object?.properties ?? [];
  return property && more.length === 0 && !property.computed && propertyName(property) === name ? property.value : undefined;
}

/** The `type` of an import's attributes, or of the `with` of an import(), where it is their only one. */
function typeGiven(attributes: Node[] | undefined): string | undefined {
  const value = only({ properties: attributes }, 'type');
  return value?.type === 'StringLiteral' ? value.value : undefined;
}

/** The text that a string is known to start with, and whether that is all of it. */
function knownStart(node: Node): { text: string; whole: boolean } {
  const at = unwrap(node);
  if (at?.type === 'StringLiteral') return { text: at.value, whole: true };
  const joined = at?.type === 'BinaryExpression' && at.operator === '+';
  const parts: Node[] = joined ? [at.left, at.right] : at?.type === 'TemplateLiteral' ? at.quasis.flatMap((q: Node, i: number) => [q, ...at.expressions.slice(i, i + 1)]) : [];
  let text = '';
  for (const part of parts) {
    const start = part.type === 'TemplateElement' ? { text: part.value.cooked ?? '', whole: true } : knownStart(part);
    text += start.text;
    if (!start.whole) return { text, whole: false };
  }
  return { text, whole: parts.length > 0 };
}

/** What esbuild takes for patterns of files in what an import() or a require() is given, by their starts: each has ./ or ../ in front and is not known in full. */
function patternStarts(node: Node): string[] {
  const at = unwrap(node);
  if (at?.type === 'ConditionalExpression') return [...patternStarts(at.consequent), ...patternStarts(at.alternate)];
  const { text, whole } = knownStart(at);
  return !whole && /^\.\.?\//.test(text) ? [text] : [];
}

/** The syntax that the build's loader takes for a file's extension, beyond JavaScript's own (transformLoader, compiler.ts). */
function parserPlugins(filename: string): ParserPlugin[] {
  const ext = path.extname(filename).toLowerCase();
  if (ext === '.js' || ext === '.mjs' || ext === '.cjs') return [];
  if (ext === '.jsx') return ['jsx'];
  return ext === '.ts' || ext === '.mts' || ext === '.cts' ? ['typescript'] : ['typescript', 'jsx'];
}

/** One file: its CHECK-101 findings, its relative imports and its mount() call. */
export function analyzeFile(source: string, filename: string): FileAnalysis {
  const read = (plugins: ParserPlugin[]): Node => parse(source, { sourceType: 'module', plugins, errorRecovery: false });
  // In TypeScript, esbuild drops an import none of whose names is used as a value, however it names the module (BB-249).
  const script = /\.[cm]?jsx?$/i.test(filename);
  let ast: Node | null = null;
  let parseError: FileAnalysis['parseError'];
  try {
    ast = read(parserPlugins(filename));
  } catch (err) {
    // A syntax error is the compiler's or TypeScript's to report, with its own
    // position. Where neither reads the file (a browser entry, BB-073), the
    // layer's caller needs to know this one was not read: findings stay empty.
    const loc = (err as { loc?: { line?: unknown; column?: unknown } } | null)?.loc;
    parseError = { line: Number(loc?.line) || 1, column: (Number(loc?.column) || 0) + 1 };
    // A script with JSX or types in it, which the build refuses (BB-267), is read all the same, for what it imports.
    try {
      if (script) ast = read(['typescript', 'jsx']);
    } catch { /* Another syntax error. */ }
  }
  if (ast === null) return { findings: [], imports: [], mount: null, parseError };
  const program: Node = ast.program;
  const scope = new FileScope(program);
  const findings: ReactiveReadFinding[] = [];
  const imports: string[] = [];
  let mount: FileAnalysis['mount'] = null;
  const required: RequiredImport[] = [];
  const patterns: NonNullable<FileAnalysis['patterns']> = [];
  /** The module of an import() or a require(), which the build looks for unless it drops the call. */
  const called = (call: Node, arg: Node) => {
    const value = arg?.type === 'TemplateLiteral' && arg.expressions.length === 0 ? arg.quasis[0].value.cooked : arg?.type === 'StringLiteral' ? arg.value : null;
    const options = call.options ?? call.arguments?.[1];
    if (typeof value !== 'string') {
      // In a branch that is not taken as well: esbuild expands a pattern before it drops the code.
      if (arg?.loc && (!options || options.type === 'ObjectExpression')) for (const start of patternStarts(arg)) patterns.push({ line: arg.loc.start.line, column: arg.loc.start.column + 1, start });
      return;
    }
    imports.push(value);
    if (!scope.mayBeDropped(call)) must({ value, loc: arg.loc }, { attributes: !!options, type: typeGiven(only(options, 'with')?.properties), handled: scope.failureHandled(call) });
  };
  const must = (source: Node, more: Partial<RequiredImport>) => {
    if (source.loc) required.push({ specifier: source.value, line: source.loc.start.line, column: source.loc.start.column + 1, ...more });
  };
  const declared = (node: Node) => (node.attributes?.length ?? 0) > 0 || (node.assertions?.length ?? 0) > 0;
  // A comment may give JSX other names to call than namesOf has: any name may then be used.
  const ownJsx = /@jsx(?:Frag)?\s/.test(source);
  let used: Set<Node> | null = null;
  const usedAsValue = (specifier: Node) => specifier.importKind !== 'type' && (used ??= usedImports(program, scope)).has(specifier);
  walk(program, (node) => {
    switch (node.type) {
      case 'ImportDeclaration': {
        if (node.importKind === 'type') break;
        // For its side effect, which `import {} from './x'` is not. In a declared module esbuild keeps each import.
        const bare = node.specifiers.length === 0 && !source.slice(node.start, node.source.start).includes('{');
        const names = node.specifiers.some((s: Node) => s.importKind !== 'type');
        const kept = script || bare || scope.parents.get(node) !== program || (ownJsx && names) || node.specifiers.some(usedAsValue);
        if (kept) imports.push(node.source.value);
        must(node.source, { attributes: declared(node), type: typeGiven(node.attributes), unused: kept ? undefined : names ? 'value' : 'type' });
        break;
      }
      case 'ExportNamedDeclaration':
      case 'ExportAllDeclaration':
        if (!node.source || node.exportKind === 'type') break;
        imports.push(node.source.value);
        must(node.source, { attributes: declared(node), type: typeGiven(node.attributes) });
        break;
      case 'ImportExpression':
        called(node, node.source);
        break;
      case 'CallExpression': {
        const { callee, arguments: args } = node;
        if (callee?.type === 'Import' || (callee?.type === 'Identifier' && callee.name === 'require' && args.length === 1 && !scope.resolve('require', node))) {
          called(node, args[0]);
          break;
        }
        if (mount === null && callee?.type === 'Identifier' && scope.coreImport(callee, node) === 'mount' && node.loc) {
          mount = { line: node.loc.start.line, column: node.loc.start.column + 1 };
        }
        if (args.length > 0 || callee?.type !== 'Identifier') break;
        const kind = scope.getterKind(scope.resolve(callee.name, node));
        if (!kind) break;
        const position = scope.reactivePosition(node);
        if (!position || !scope.everyEnclosingFunctionRunsOnce(node) || !node.loc) break;
        findings.push({ line: node.loc.start.line, column: node.loc.start.column + 1, name: callee.name, kind, position });
        break;
      }
      default:
        break;
    }
  });
  findings.sort((a, b) => a.line - b.line || a.column - b.column);
  return { findings, imports, required, patterns, mount, ...(parseError ? { parseError, widened: true } : {}) };
}

/** The finding's message, as BUILD-304 words it, with `where` (file:line:column) at the end. */
export function reactiveReadMessage(f: ReactiveReadFinding, where: string): string {
  return f.position.kind === 'child'
    ? `${f.kind} '${f.name}' is read once as a child: the component runs once, so {${f.name}()} renders its first value and never updates; write {() => ${f.name}()} (${where})`
    : `${f.kind} '${f.name}' is read once as the value of '${f.position.name}': the component runs once, so ${f.position.name}={${f.name}()} keeps its first value; write ${f.position.name}={() => ${f.name}()} (${where})`;
}

const fileCache = new Map<string, { source: string; analysis: FileAnalysis }>();

/** The most of one source file the lint pass reads (BB-002). */
export const LINT_FILE_CAP = 4 * 1024 * 1024;

/** One file's analysis, or why the bounded read gave no text. */
function readAnalysis(file: string, real = file): FileAnalysis | { why: NotRead } {
  // Regular files only, capped: a FIFO or device never blocks or fills memory (BB-002).
  const read = readRegular(file, LINT_FILE_CAP);
  if (!read.ok) return { why: read.why };
  const source = read.text;
  const cached = fileCache.get(file);
  if (cached && cached.source === source) return cached.analysis;
  // By the name that the build loads it by: a link's is its target's.
  const analysis = analyzeFile(source, real);
  fileCache.set(file, { source, analysis });
  return analysis;
}

function analyzeCached(file: string): FileAnalysis | null {
  const read = readAnalysis(file);
  return 'why' in read ? null : read;
}

/** Whether the build finds a file at `p`; a path that may not be looked at counts as one. */
function maybeFile(p: string, listed: Listed): boolean {
  try {
    return !statSync(p).isDirectory() && listed(p);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code !== 'ENOENT' && code !== 'ENOTDIR';
  }
}

/** Whether the app's build finds a file for a relative import (or a path in build.ts), as esbuild resolves one (BB-169). */
function buildResolves(fromDir: string, specifier: string, listed: Listed): boolean {
  // A `?query` or `#hash` is tried as part of the name, and then without.
  return [specifier, specifier.replace(/[?#].*$/, '')].some((name) => {
    const base = path.resolve(fromDir, name);
    const index = BUILD_EXTENSIONS.slice(1).map((ext) => path.join(base, `index${ext}`));
    return [...filesTried(base), ...index, path.join(base, 'package.json')].some((p) => maybeFile(p, listed));
  });
}

/** Whether only the Unicode form of its name keeps the build from a file that it does not find (BB-280). */
const otherForm = (fromDir: string, specifier: string): boolean => buildResolves(fromDir, specifier, () => true);

/** The extensions esbuild loads with no `loader` option, as it compares them: by case (BB-184). */
const BUILD_LOADERS = new Set(['.js', '.cjs', '.mjs', '.jsx', '.ts', '.cts', '.mts', '.tsx', '.css', '.json', '.txt']);

/**
 * The real path of a file that an import leads to, when the app's build has no
 * loader for its extension (BB-184, BB-257); else null. Its name is enough, so
 * a file outside the app root is judged too, and not read. @getforma/build 3.2
 * takes no loader or plugin from build.ts. A file with no extension is loaded
 * as JavaScript.
 */
function unloadable(file: string): string | null {
  const loads = (p: string) => path.extname(p) === '' || BUILD_LOADERS.has(path.extname(p));
  const real = loads(file) ? null : realOrNull(file);
  return real !== null && !loads(real) ? real : null;
}

/** Whether the walk has something to read where an import leads: a source, or what is no file (a folder outside the app root). */
function mayBeSource(file: string): boolean {
  return SOURCE_EXTENSIONS.has(path.extname(file).toLowerCase()) || !isFile(file);
}

/** The real path of a file of the app's own, else null: it is outside the app root, or an installed package's. */
function inApp(file: string, root: string): string | null {
  const real = realOrNull(file);
  if (real === null) return null;
  const rel = path.relative(root, real);
  return isInsideRel(rel) && !inNodeModules(rel) ? real : null;
}

/** The most .json files that one run reads, and the most of one (BB-265). */
const MAX_JSON_FILES = 200;
const JSON_FILE_CAP = 1024 * 1024;

/** The most imports by a pattern that one run names (BB-287). */
const MAX_PATTERN_LINES = 5;

/** An import that names a file the build loads and that holds no code. */
const NO_CODE = /\.(?:css|json|txt)$/;

/**
 * What a walk tells of the files it did not check (BB-073): one this parser
 * could not read, with the place it stopped; one the bounded read refused (not
 * a regular file, over the cap, unreadable); one whose real path, given, is
 * outside the app root (BB-167), or a folder there (BB-253); a package linked
 * in from there, by its real folder (BB-242); an import that names an alias or
 * a package of the app's and leads to no file (BB-243); and the bound itself,
 * when modules were left unvisited past it. `byName`: a package's name led to
 * the file, so the compiler layer does not read it.
 */
export interface WalkHooks {
  /** Each file inside the root, but an installed package's, that the walk reads or that an import of one leads to, by its real path (BB-290). */
  onFile?: (real: string) => void;
  /** A relative import that resolves to no file, in a module that was read (BB-169). */
  onUnresolved?: (file: string, at: RequiredImport, byName: boolean) => void;
  /** An import that the build keeps, of a file that it has no loader for (BB-184, BB-257), in a module that was read. */
  onNoLoader?: (file: string, at: RequiredImport, loaded: string, byName: boolean) => void;
  onOutside?: (real: string) => void;
  onPackage?: (folder: string) => void;
  onNowhere?: (file: string, specifier: string, why: 'file' | 'config') => void;
  /** A .json file inside the app root, by its real path, that the build loads as JSON (BB-265). */
  onJson?: (real: string, byName: boolean) => void;
  /** An import by a pattern, whose files the walk does not read (BB-287). */
  onPattern?: (file: string, at: PatternImport, byName: boolean) => void;
  /** A package.json of the app that the build reads for the page and that is not strict JSON (BB-266). */
  onManifest?: (at: NotStrict) => void;
  onUnparsed?: (file: string, at: { line: number; column: number }, byName: boolean) => void;
  onUnread?: (file: string, why: NotRead, byName: boolean) => void;
  onBound?: (max: number) => void;
}

/** Every module of the app that an entry reaches inside the app root, however it is imported (`leads`, app-imports.ts), with its findings. */
export function reactiveReadsFrom(
  entry: string,
  root: string,
  hooks: WalkHooks = {},
  max: number = MAX_GRAPH_FILES,
  leads: AppImports = appImports(root, linkedPackages({ root, npmDir: root })),
): Array<{ file: string; findings: ReactiveReadFinding[] }> {
  const seen = new Set<string>();
  const modules = new Set<string>();
  const queue = [{ file: entry, byName: false }];
  // What is imported only in code that the build may drop, or with attributes: read last, since what is judged by the build's own loader is not judged there.
  const dropped: typeof queue = [];
  const results: Array<{ file: string; findings: ReactiveReadFinding[] }> = [];
  while (queue.length + dropped.length > 0 && seen.size < max) {
    const built = queue.length > 0;
    const { file, byName } = (built ? queue : dropped).shift()!;
    if (seen.has(file)) continue;
    seen.add(file);
    let real: string;
    try {
      real = realpathSync.native(file);
    } catch {
      continue;
    }
    if (!isInsideRel(path.relative(root, real))) {
      // An installed package's file is passed over without a word, as the types layer does.
      if (!NODE_MODULES.test(real)) hooks.onOutside?.(real);
      continue;
    }
    // An installed package's file.
    if (file !== entry && NODE_MODULES.test(real.slice(root.length))) continue;
    // As the build has it: one module however it is reached, and its imports are from where it really is.
    if (modules.has(real)) continue;
    modules.add(real);
    hooks.onFile?.(real);
    const dir = path.dirname(real);
    const analysis = readAnalysis(file, real);
    if ('why' in analysis) {
      hooks.onUnread?.(file, analysis.why, byName);
      continue;
    }
    if (built) leads.notStrict(dir).forEach((at) => hooks.onManifest?.(at));
    if (analysis.parseError && (built || !analysis.widened)) hooks.onUnparsed?.(file, analysis.parseError, byName);
    if (built) analysis.patterns?.forEach((at) => hooks.onPattern?.(file, at, byName));
    if (analysis.findings.length) results.push({ file, findings: analysis.findings });
    const kept = leads.unusedKept(dir);
    const required = (analysis.required ?? []).filter(({ unused }) => unused === undefined || kept.includes(unused));
    for (const at of required) {
      const lead = leads(dir, at.specifier);
      if (built) leads.notStrict(dir, at.specifier).forEach((bad) => hooks.onManifest?.(bad));
      // A file, which the build opens; else there is none, or only a folder outside the app root.
      if (lead !== null && 'file' in lead && isFile(lead.file) && leads.listed(lead.file)) {
        const loaded = at.attributes ? null : unloadable(lead.file);
        if (loaded !== null) hooks.onNoLoader?.(file, at, loaded, byName || lead.byName);
        const own = inApp(lead.file, root);
        if (own !== null) hooks.onFile?.(own);
        if (built && own !== null) {
          if (path.extname(own) === '.json' && (!at.attributes || at.type === 'json')) hooks.onJson?.(own, byName || lead.byName);
          leads.notStrict(path.dirname(own)).forEach((bad) => hooks.onManifest?.(bad));
        }
      } else if (!at.handled && RELATIVE.test(at.specifier) && !buildResolves(dir, at.specifier, leads.listed)) hooks.onUnresolved?.(file, at, byName);
    }
    for (const specifier of [...analysis.imports, ...required.filter((at) => at.unused).map((at) => at.specifier)]) {
      const lead = leads(dir, specifier);
      if (lead === null) continue;
      if ('linked' in lead) {
        if (!NO_CODE.test(specifier) && mayBeSource(lead.file)) hooks.onPackage?.(lead.linked);
      } else if ('nowhere' in lead) {
        if (required.some((at) => at.specifier === specifier && !at.handled)) hooks.onNowhere?.(file, specifier, lead.nowhere);
      } else if (!seen.has(lead.file) && mayBeSource(lead.file)) {
        const loaded = built && required.some((at) => at.specifier === specifier && !at.attributes);
        (loaded ? queue : dropped).push({ file: lead.file, byName: byName || lead.byName });
      }
    }
  }
  // Stopped at the bound with modules still to visit: they were not checked.
  if ([...queue, ...dropped].some(({ file }) => !seen.has(file))) hooks.onBound?.(max);
  return results;
}

// ---------------------------------------------------------------------------
// The layer
// ---------------------------------------------------------------------------

/** A file of a browser page that the lint layer's parser could not read (BB-073). */
export interface UnparsedFile {
  page: string;
  file: string;
  line: number;
  column: number;
}

export interface LintLayer {
  state: LayerState;
  info: string[];
  diagnostics: RawDiagnostic[];
  /**
   * The browser entries (not server-rendered, so the compiler layer never
   * reads them), the modules they import and the files of linked packages that
   * this parser rejected, each once; and the JSON of the app that is not
   * strict JSON, a package.json that the build reads among it. The command asks the installed esbuild about each (D68c).
   */
  unparsed: UnparsedFile[];
  /**
   * What pages import and this layer did not read: a module or a folder outside
   * the app root (BB-167, BB-253), an import it found no file for (BB-243). Each
   * one's info line, without the layer's name.
   */
  outside: Set<string>;
}

export interface LintOptions {
  /**
   * The version of the installed compiler when it reports BUILD-304 itself
   * (it exports analyzeReactiveReadsFrom): CHECK-101 is then skipped.
   */
  compilerReportsReactiveReads?: string | null;
}

/** A name of build.ts, or of an import, in a message: in quotes, projectText's own when it has them. */
function named(name: string): string {
  const shown = projectText(name);
  return shown.startsWith('"') ? shown : `'${shown}'`;
}

/** esbuild's words for a file it has no loader for, with the file's path in the app. */
function noLoader(file: string, ctx: PathContext): string {
  const ext = projectText(path.extname(file));
  return `No loader is configured for ${ext.startsWith('"') ? ext : `"${ext}"`} files: ${projectPath(file, ctx)}`;
}

/** What a reader cannot see: the two names look the same. */
const OTHER_FORM = 'its folder holds that name in another Unicode form';

/** esbuild's words for a file that is not there for an import in the folder `dir`, and why where that does not show. */
function notResolved(specifier: string, dir: string): string {
  const shown = projectText(specifier);
  return `Could not resolve ${shown.startsWith('"') ? shown : `"${shown}"`}${otherForm(dir, specifier) ? `: ${OTHER_FORM}` : ''}`;
}

/** Where build.ts names `outfile`, for CHECK-102's location: its first quoted occurrence. */
function outfileLocation(source: string, outfile: string): { line: number; column: number } {
  const lines = source.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    for (const q of ["'", '"', '`']) {
      const at = lines[i].indexOf(`${q}${outfile}${q}`);
      if (at >= 0) return { line: i + 1, column: at + 1 };
    }
  }
  return { line: 0, column: 0 };
}

/** The lint layer over the entries build.ts declares (`config` null: there is no build.ts). */
export function lintLayer(project: Project, config: BuildConfig | null, ctx: PathContext, options: LintOptions = {}): LintLayer {
  const layer: LintLayer = { state: 'n/a', info: [], diagnostics: [], unparsed: [], outside: new Set() };
  if (!config) {
    layer.info.push(`lint layer n/a: no build.ts in ${project.mode === 'stack' ? 'admin/' : 'the app root'}`);
    return layer;
  }
  if (config.notRead) {
    layer.info.push(`lint layer n/a: ${config.notRead}`);
    return layer;
  }
  if (config.parseError) {
    const { line, column, message } = config.parseError;
    layer.state = 'ran';
    layer.diagnostics.push({ layer: 'lint', code: PAGES_NOT_FOUND, strict: true, page: '', file: config.file, line, column, message: `build.ts does not parse: ${message}` });
    return layer;
  }
  const base = path.dirname(config.file);
  // This layer sees both browser and SSR entries, including apps without an
  // installed compiler. Preserve each guard's refusal and classify only the
  // entry failures the app's own build also reports.
  const entryError = (page: string, file: string, reason: string) => {
    layer.diagnostics.push({ layer: 'lint', code: BUNDLE_FAILURE, strict: true, page, file, line: 0, column: 0, message: `the declared entry ${reason}` });
  };
  const contained = (page: string, file: string): boolean => {
    try {
      containedPath(project.root, file);
    } catch (err) {
      if (!(err instanceof ContainmentRefusal)) throw err;
      const reason = containmentReason(err.why);
      if (err.why === 'dangling-link' || err.why === 'link-loop') entryError(page, file, reason);
      layer.info.push(skippedEntryInfo(page, file, ctx, reason));
      return false;
    }
    if (existsNotRegular(file)) {
      // A directory fails as the declared entry. Devices, sockets and FIFOs
      // keep the safety skip. A concurrent removal keeps the original skip.
      try {
        if (statSync(file).isDirectory()) entryError(page, file, 'is a directory');
      } catch { /* It changed since the guard checked it. */ }
      layer.info.push(notRegularEntryInfo(page, file, ctx));
      return false;
    }
    return true;
  };
  const ssrBuild = config.ssrMode !== 'off';
  // Every entry file and SSR entry file build.ts declares, with its page.
  // `browser`: the page is not server-rendered, so only this layer reads it.
  const files: Array<{ page: string; file: string; browser: boolean }> = [];
  const seenFiles = new Set<string>();
  const listed = folderListings();
  for (const e of config.entryPoints) {
    const own = [path.resolve(base, e.entry)];
    const ssrEntry = config.ssrEntryPoints[e.page];
    if (ssrBuild && e.ssr && ssrEntry !== undefined) own.push(path.resolve(base, ssrEntry));
    for (const file of own) {
      if (seenFiles.has(file)) continue;
      seenFiles.add(file);
      if (!contained(e.page, file)) continue;
      const browser = !(ssrBuild && e.ssr);
      if (browser && !existsSync(file)) layer.diagnostics.push(missingEntry('lint', e.page, file));
      else if (browser && !listed(file)) layer.diagnostics.push({ ...missingEntry('lint', e.page, file), message: `build.ts names this entry, but ${OTHER_FORM}` });
      else files.push({ page: e.page, file, browser });
    }
  }

  const seen = new Set<string>();
  const add = (d: RawDiagnostic) => {
    const k = JSON.stringify([d.code, d.file, d.line, d.column, d.message]);
    if (seen.has(k)) return;
    seen.add(k);
    layer.diagnostics.push(d);
  };

  // BB-127: the build refuses this build.ts before it reads a page.
  for (const { outfile, line, column } of config.repeated ?? []) {
    add({ layer: 'lint', code: BUNDLE_FAILURE, strict: true, page: '', file: config.file, line, column, message: repeatedOutfile(outfile) });
  }

  // FORMA-501: the build refuses an isolated navigation owner, in these words.
  for (const { page, line, column, message } of isolatedOwners(config)) {
    add({ layer: 'lint', code: 'BUILD-827', strict: true, page, file: config.file, line, column, message });
  }

  // BB-169: a navigation group's client file, which the build bundles with the
  // group's pages. A note, though the build fails: check-fast.test.ts holds check to exit 0 of one.
  for (const { client, line, column } of ssrBuild ? (config.navigationClients ?? []) : []) {
    if (!isInsideRel(path.relative(project.root, path.resolve(base, client))) || buildResolves(base, client, listed)) continue;
    add({ layer: 'lint', code: BUNDLE_FAILURE, strict: false, page: '', file: config.file, line, column, message: notResolved(client, base) });
  }

  // FORMA-504: what the build refuses of the catalogs. What each declares is forma catalog check's, which runs catalog.ts.
  const catalogs = catalogSources(config, project.npmDir) ?? [];
  const problems = catalogListProblems(config, catalogs);
  for (const problem of problems) add(problem);
  if (catalogs.length > 0 && problems.length === 0) {
    const unwritten = catalogs.filter((source) => !isWritten(source));
    layer.info.push(
      unwritten.length > 0
        ? `${projectPath(unwritten[0].file, ctx)}${unwritten.length > 1 ? ` and ${unwritten.length - 1} more` : ''} has no generated/catalog.json yet: forma catalog build writes the files its page imports`
        : `build.ts names ${catalogs.length} A2UI catalog${catalogs.length === 1 ? '' : 's'}: forma catalog check compares what is declared, generated and released (it runs catalog.ts, which this check does not)`,
    );
  }

  // CHECK-103: pages the reader could not find are named once, on build.ts.
  const unreadKeys = pagesUnread(config);
  if (unreadKeys.length) {
    add({
      layer: 'lint',
      code: PAGES_NOT_FOUND,
      strict: false,
      page: '',
      file: config.file,
      // No build call at all: the finding is on the file, at its first character.
      line: config.entriesAt?.line ?? 1,
      column: config.entriesAt?.column ?? 1,
      message: pagesNotFound(unreadKeys),
    });
  }

  if (options.compilerReportsReactiveReads) {
    layer.info.push(
      `CHECK-101 skipped: the installed @getforma/compiler ${versionInText(options.compilerReportsReactiveReads)} reports the same rule as BUILD-304 (server-rendered pages here, browser pages in forma verify build)`,
    );
  } else {
    const unparsed = new Set<string>();
    const packages = linkedPackages(project);
    const leads = appImports(project.root, packages, listed);
    const linked = new Set<string>();
    const jsons = new Set<string>();
    const patterns = new Set<string>();
    const manifests = new Set<string>();
    let jsonsLeft = 0;
    /** The imports that led to no file, and those whose alias may be in a config that was not read, each with the first file that holds it. */
    const nowhere = { file: new Map<string, string>(), config: new Map<string, string>() };
    /** One line for a package linked in from outside the root, else one for the file. */
    const outside = (real: string, byName: boolean) => {
      const unread = packages.unread(real, byName);
      if (unread === null) layer.outside.add(`skipped ${projectPath(real, ctx)}: its real path is outside the app root`);
      else linked.add(unread);
    };
    for (const { page, file, browser } of files) {
      const hooks: WalkHooks = {
        onBound: (max) => layer.info.push(lintBoundInfo(page, max)),
        onOutside: (real) => outside(real, false),
        onPackage: (folder) => outside(folder, true),
        onNowhere: (importer, specifier, why) => {
          if (!nowhere[why].has(specifier)) nowhere[why].set(specifier, importer);
        },
        // A browser page's files, and those of a linked package, are read by
        // this layer alone: it says which of them it could not check, and which
        // of their imports fail (a server-rendered page's others are the
        // compiler layer's).
        onUnparsed: (unread, at, byName) => {
          if (!(browser || byName) || unparsed.has(unread)) return;
          unparsed.add(unread);
          layer.unparsed.push({ page, file: unread, ...at });
        },
        onPattern: (importer, at, byName) => {
          if (browser || byName) patterns.add(patternInfo(importer, at.line, at.column, ctx));
        },
        onUnread: (unread, why, byName) => {
          if ((browser || byName) && why !== 'missing') layer.info.push(notReadInfo(projectPath(unread, ctx), why));
        },
        // JSON.parse takes nothing that esbuild refuses, so esbuild is asked only about what it does not take.
        onJson: (json, byName) => {
          if (!(browser || byName) || jsons.has(json)) return;
          jsons.add(json);
          const read = jsons.size > MAX_JSON_FILES ? null : readRegular(json, JSON_FILE_CAP);
          if (read === null || (!read.ok && read.why === 'too-large')) jsonsLeft++;
          else if (!read.ok) hooks.onUnread?.(json, read.why, byName);
          else {
            const at = jsonError(read.text);
            if (at !== null) layer.unparsed.push({ page, file: json, ...at });
          }
        },
        // Of a server-rendered page as well: the compiler layer does not follow a linked package. What it reports is not asked about.
        onManifest: (at) => {
          if (manifests.has(at.file)) return;
          manifests.add(at.file);
          layer.unparsed.push({ page, ...at });
        },
        onUnresolved: (importer, { specifier, line, column }, byName) => {
          if (browser || byName) add({ layer: 'lint', code: BUNDLE_FAILURE, strict: true, page, file: importer, line, column, message: notResolved(specifier, path.dirname(realOrNull(importer) ?? importer)) });
        },
        onNoLoader: (importer, { line, column }, loaded, byName) => {
          if (browser || byName) add({ layer: 'lint', code: BUNDLE_FAILURE, strict: true, page, file: importer, line, column, message: noLoader(loaded, ctx) });
        },
      };
      for (const result of reactiveReadsFrom(file, project.root, hooks, undefined, leads)) {
        for (const f of result.findings) {
          add({
            layer: 'lint',
            code: REACTIVE_READ,
            strict: true,
            page,
            file: result.file,
            line: f.line,
            column: f.column,
            message: reactiveReadMessage(f, `${projectPath(result.file, ctx)}:${f.line}:${f.column}`),
          });
        }
      }
    }
    layer.info.push(...linked);
    layer.info.push(...[...patterns].slice(0, MAX_PATTERN_LINES));
    if (patterns.size > MAX_PATTERN_LINES) layer.info.push(morePatternsInfo(patterns.size - MAX_PATTERN_LINES));
    if (jsonsLeft > 0) layer.info.push(`${jsonsLeft} JSON ${jsonsLeft === 1 ? 'file was' : 'files were'} not checked: the lint layer reads ${MAX_JSON_FILES} in one run, each of at most 1 MiB`);
    const imported = ([specifier, importer]: [string, string]) => `did not check ${named(specifier)}, which ${projectPath(importer, ctx)} imports`;
    for (const at of nowhere.file) layer.outside.add(`${imported(at)}: forma found no file for it`);
    const [first, ...more] = nowhere.config;
    const others = more.length === 0 ? '' : `, and ${more.length} other import${more.length === 1 ? '' : 's'}`;
    if (first) layer.outside.add(`${imported(first)}${others}: tsconfig.json, or a config it extends, was not read, so its aliases are not known`);
  }

  // CHECK-102: only where build.ts keeps an ssrEntryPoints table for its SSR build.
  const keys = Object.keys(config.ssrEntryPoints);
  if (ssrBuild && keys.length > 0 && !config.unread.includes('ssrEntryPoints')) {
    let source: string | null = null;
    for (const e of config.entryPoints) {
      if (!e.ssr || Object.hasOwn(config.ssrEntryPoints, e.page)) continue;
      const entry = path.resolve(base, e.entry);
      if (!files.some((f) => f.file === entry)) continue;
      const analysis = existsSync(entry) ? analyzeCached(entry) : null;
      if (!analysis?.mount) continue;
      if (source === null) {
        // build.ts again, for the line of the outfile: the same bounded read (BB-026).
        const again = readRegular(config.file, BUILD_FILE_CAP);
        source = again.ok ? again.text : '';
      }
      const at = outfileLocation(source, e.outfile);
      add({
        layer: 'lint',
        code: MISSING_SSR_ENTRY,
        strict: false,
        page: e.page,
        file: config.file,
        line: at.line,
        column: at.column,
        message: `page ${named(e.page)} (${projectPath(entry, ctx)}) calls mount() at line ${analysis.mount.line} and is built in SSR mode, but ssrEntryPoints lists only ${keys.map(named).join(', ')}`,
      });
    }
  }
  layer.state = 'ran';
  return layer;
}

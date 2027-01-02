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
// module of the app that they import, however they name it: the files of the
// app's own in the bundle of the pages, or, where there is none, what the
// layer's walk finds that the build bundles from inside the app root (BB-243,
// app-imports.ts), so an import that the build drops is not followed (BB-249).
// When the app's compiler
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
// CHECK-001, what the app's build refuses of a page: check makes the build's
// first pass itself, one bundle of every entry with the app's own esbuild,
// installed packages included, and the second, which minifies, where that one
// may take something else (bundle.ts, FORMA-586, BB-302); and what esbuild
// refuses there is the finding, for a browser page and a server-rendered one: a
// file or an import that is not there, a file type with no loader, a name that
// the other file does not export, syntax that the build does not take, JSON that
// is not strict, a package that cannot be bundled for a browser, or that is not
// installed while package.json does not name it (D36, BB-301: one that it names
// is an install away, and no finding). The layer guesses nothing of this. It
// reads the files that the bundle took, and where there is no bundle (esbuild
// is not installed, or did not answer) one line says so and CHECK-101 is looked
// for in the files of the layer's own walk, which judges nothing. Also
// CHECK-001: an entry that is not there (BB-126), and on build.ts a navigation
// group's client file that is not there (BB-169), an outfile that two entries
// have (BB-127) and a name in a route that nothing makes (BB-324).
//
// BUILD-808: a 'use server' directive in a file that the bundle took, the app's
// or an installed package's (where the packages have few files, bundle.ts). The
// build refuses it with this code, by a guard of its own that reads each file
// with those words by Babel: one that Babel cannot read stops the build too, and
// is CHECK-001 (serverWords).
//
// CHECK-103 (D62b): build.ts parses, but its entries are not a plain literal,
// so the check could not find the pages without running it (plan §10 A1: it
// never runs build.ts). A note, located where build.ts names its entries: an
// answer with no other finding says nothing about pages nobody read, and
// forma verify build runs the real build.
//
// CHECK-104 (BB-297): a style sheet that a page imports, by its name or by a
// pattern, from what the build's second step writes beside each entry (BB-302).
// @getforma/build 3.2 links only those of cssEntries: an error where the imported
// one replaces one of them, or stops the build, and else a note. forma verify
// gives the error too, after a build that passed.

import { existsSync, realpathSync, statSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import path from 'node:path';
import { parse, type ParserPlugin } from '@babel/parser';
import { appImports, BUILD_EXTENSIONS, filesTried, folderListings, isFile, packageName, RELATIVE, type AppImports, type Lead, type Listed, type Unused } from './app-imports.js';
import { cssHead, noLoaderFor, reaches, SCRIPT, subjectOf, unresolvedName, type Bundled, type BundleError, type BundleInput, type KeptImport, type Lost, type Reach } from './bundle.js';
import { buildIsFrom, catalogListProblems, catalogSources, isWritten } from './catalogs.js';
import { BUNDLE_FAILURE, compiledSheetFix, missingEntry, NODE_ONLY, OWN_SERVER_PICTURE_FIX, PICTURE_FIX, SERVER_ROOT, SHEET_FIX, SHEET_LANGUAGES, TAILWIND_FIX } from './compiler.js';
import { BUILD_FILE_CAP, isolatedOwners, isPageSheet, pagesNotFound, pagesUnread, repeatedOutfile, type BuildConfig } from './entries.js';
import { inNodeModules, linkedPackages, realOrNull } from './linked-packages.js';
import { containedPath, containmentReason, ContainmentRefusal, declaresPackage, existsNotRegular, notReadInfo, readRegular, type NotRead, type Project } from './project.js';
import { OLD_ROUTER, OLD_ROUTER_ENTRY } from './router-release.js';
import { ODD_REASON, oddSourceFrom } from './source-guard.js';
import { versionInText } from './versions.js';
import {
  guardBoundInfo,
  isInsideRel,
  lintBoundInfo,
  notRegularEntryInfo,
  projectPath,
  projectText,
  skippedEntryInfo,
  skippedPageInfo,
  uncheckedFileInfo,
  type CatalogueEntry,
  type LayerState,
  type PathContext,
  type RawDiagnostic,
} from './render.js';

export const REACTIVE_READ = 'CHECK-101';
/** The build's own code for a 'use server' directive, which its first pass refuses. */
export const SERVER_FUNCTION = 'BUILD-808';
const SERVER_FUNCTION_MESSAGE = 'Server functions ("use server") were removed. Move this operation to a Rust route and call it with fetch.';
/** The fix line of a package that holds one. */
const OTHER_PACKAGE = 'Use another package, or an entry of this one without server functions. Work for the server goes into a route of your server, which the page calls with fetch.';
/** A file with their words that the build's guard cannot read, and its fix line in the app and in a package. */
const GUARD = 'the build looks for server functions by the words "use server", and cannot read this file';
const guardStops = (why: string): string => `${GUARD}: ${why}`;
const WITHOUT_WORDS = 'Take the words use server out of the file, also from a comment or a string: the build then leaves it to esbuild, which knows more of the syntax.';
const OTHER_VERSION = 'Use another package, or another version or entry of this one.';
export const MISSING_SSR_ENTRY = 'CHECK-102';
export const PAGES_NOT_FOUND = 'CHECK-103';
/** A style sheet that a page imports (BB-297). */
export const IMPORTED_SHEET = 'CHECK-104';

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
    fix: 'Fix a syntax error at the reported location and rerun forma check. For a valid dynamic configuration, run forma verify build to build every page, or write entryPoints as a literal array of { entry, outfile } objects with string values: only then does forma see a style sheet that a page imports (CHECK-104).',
  },
  [IMPORTED_SHEET]: {
    title: 'A page imports a style sheet',
    why: '@getforma/build 3.2 links only the style sheets of cssEntries. Those that a page imports go into <page>.css: no route links it, and it replaces the one that cssEntries makes with that name. In a navigation group the build stops.',
    fix: `${SHEET_FIX} Write a CSS module's classes as plain ones. Where a package's script imports the sheet, give the app's own another outfile.`,
  },
  // Found by router-release.ts: it asks nothing of build.ts.
  [OLD_ROUTER]: OLD_ROUTER_ENTRY,
});

/** The fix line of a sheet that a package's own script brings into a navigation group (BB-308): tried with the native-router starter, its server and a browser. */
const GROUP_WIDGET_FIX = "A package's script brings this sheet, so an entry in cssEntries does not help here: put the widget on a page outside the navigation group. There, the sheet goes into cssEntries of build.ts, with its name in the css list of that page's route.";

/** The fix line of a name in a route that nothing in build.ts makes (BB-324). */
const ROUTE_NAMES = 'Each name in the js and css lists of a route is an outfile of build.ts without its .js or .css: correct the name, or add the entry of entryPoints or cssEntries that makes it.';
/** The fix line of an import of a sheet that cssEntries makes already (BB-322). */
const TAKE_OUT = 'Take this import out. cssEntries of build.ts makes the style sheet already, and a page has it by its name in the css list of its routes.';
/** What a fix line that sends a sheet to cssEntries says besides, for a page in a navigation group (BB-321): tried with the native-router starter, its server and a browser. */
const SAME_LISTS = "In a navigation group every route, the layout's too, needs the same css list, or the build stops (BUILD-827).";
/** The fix line of sheets that a pattern brings (BB-320): tried with the dashboard starter, its server and a browser. */
const PATTERN_FIX = `A pattern brings every style sheet that it matches, all at once. In its place, put them into one entry of cssEntries of build.ts, { input: ['src/themes/dark.css', 'src/themes/light.css'], outfile: 'themes.css' }, with its name in the css list of the page's routes. To choose between them, begin the rules of each with :root and an attribute of its own, such as :root[data-theme="dark"], and set that on <html>.`;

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

/** An import that the build resolves. */
interface RequiredImport {
  specifier: string;
  /** It has import attributes (`with { type: 'text' }`), which choose how the build loads the file (BB-184). */
  attributes?: boolean;
  /** The code handles its failure. */
  handled?: boolean;
  /** The call that loads it; absent: a statement. */
  call?: KeptImport['call'];
  /** The file uses none of its names as a value: the build drops it, unless tsconfig.json keeps it (BB-249). */
  unused?: Unused;
}

/** An import by a pattern, and the texts that it starts and ends with. */
interface PatternImport {
  line: number;
  column: number;
  start: string;
  end: string;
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
  /** The bytes of the file's own statement of that call, which the compiler takes out of a server-rendered page's entry. */
  mountStatement?: { start: number; end: number };
  /** What the build's guard makes of it, where it holds the words "use server". */
  server?: ServerWords;
  /** Every import whose name it writes out in full, by the value of its strings, with the place of that name: `import`, `export … from`, import() and require(). */
  written?: Array<{ specifier: string; line: number; column: number }>;
  /** Where this parser stopped on the file (BB-073): it has no findings because it was not read, not because it is clean. */
  parseError?: { line: number; column: number };
  /** It was read with more syntax than the build takes for its extension: `parseError` is where that begins. */
  widened?: boolean;
}

/** Where a source has a 'use server' directive, of the file or of a function; or where the build's guard cannot read on (`stops`), and why. */
export interface ServerWords {
  at: Array<{ line: number; column: number }>;
  stops?: { line: number; column: number; why: string };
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

/** The text that a string is known to start with, or else to end with (`end`), and whether that is all of it. */
function knownText(node: Node, end = false): { text: string; whole: boolean } {
  const at = unwrap(node);
  if (at?.type === 'StringLiteral') return { text: at.value, whole: true };
  const joined = at?.type === 'BinaryExpression' && at.operator === '+';
  const parts: Node[] = joined ? [at.left, at.right] : at?.type === 'TemplateLiteral' ? at.quasis.flatMap((q: Node, i: number) => [q, ...at.expressions.slice(i, i + 1)]) : [];
  let text = '';
  for (const part of end ? parts.reverse() : parts) {
    const found = part.type === 'TemplateElement' ? { text: part.value.cooked ?? '', whole: true } : knownText(part, end);
    text = end ? found.text + text : text + found.text;
    if (!found.whole) return { text, whole: false };
  }
  return { text, whole: parts.length > 0 };
}

/** What an import() or a require() may be given, as far as its text is known (knownText): esbuild resolves both branches of a condition. */
function mayBeGiven(node: Node): Array<{ at: Node; text: string; whole: boolean }> {
  const at = unwrap(node);
  return at?.type === 'ConditionalExpression' ? [...mayBeGiven(at.consequent), ...mayBeGiven(at.alternate)] : [{ at, ...knownText(at) }];
}

/** What esbuild takes for patterns of files in what an import() or a require() is given, by their starts and ends: each has ./ or ../ in front and is not known in full. */
function patternsIn(node: Node): Array<Pick<PatternImport, 'start' | 'end'>> {
  return mayBeGiven(node).flatMap(({ at, text, whole }) => (!whole && /^\.\.?\//.test(text) ? [{ start: text, end: knownText(at, true).text }] : []));
}

/** The syntax that the build's loader takes for a file's extension, beyond JavaScript's own (transformLoader, compiler.ts). */
function parserPlugins(filename: string): ParserPlugin[] {
  const ext = path.extname(filename).toLowerCase();
  if (ext === '.js' || ext === '.mjs' || ext === '.cjs') return [];
  if (ext === '.jsx') return ['jsx'];
  return ext === '.ts' || ext === '.mts' || ext === '.cts' ? ['typescript'] : ['typescript', 'jsx'];
}

/** A parser's error: its place, and its words without that. */
function parserStop(err: unknown): { line: number; column: number; why: string } {
  const { loc, message } = (err ?? {}) as { loc?: { line?: unknown; column?: unknown }; message?: unknown };
  return { line: Number(loc?.line) || 1, column: (Number(loc?.column) || 0) + 1, why: String(message).replace(/\s*\(\d+:\d+\)\s*$/, '') };
}

/**
 * What the build's guard against server functions makes of a file
 * (@getforma/build 3.2 serverDirectiveGuard): it reads only one that holds the
 * words, by Babel with these options, and the build stops at a directive, and
 * where Babel does. Null for a file that it passes over.
 */
export function serverWords(source: string, filename: string): ServerWords | null {
  if (!source.includes('use server') || !SCRIPT.test(filename)) return null;
  const syntax: ParserPlugin[] = [...(/\.[cm]?tsx?$/.test(filename) ? (['typescript'] as const) : []), ...(/\.[jt]sx$/.test(filename) ? (['jsx'] as const) : []), 'decorators-legacy'];
  const at: ServerWords['at'] = [];
  try {
    walk(parse(source, { sourceType: 'unambiguous', allowReturnOutsideFunction: true, plugins: syntax }).program, (node) => {
      if (node.type === 'Directive' && node.value?.value === 'use server') at.push({ line: node.loc.start.line, column: node.loc.start.column + 1 });
    });
    return { at };
  } catch (err) {
    return { at, stops: parserStop(err) };
  }
}

/** One file: its CHECK-101 findings, its relative imports and its mount() call. */
export function analyzeFile(source: string, filename: string): FileAnalysis {
  const server = serverWords(source, filename);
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
    const { line, column } = parserStop(err);
    parseError = { line, column };
    // A script with JSX or types in it, which the build refuses (BB-267), is read all the same, for what it imports.
    try {
      if (script) ast = read(['typescript', 'jsx']);
    } catch { /* Another syntax error. */ }
  }
  if (ast === null) return { findings: [], imports: [], mount: null, parseError, ...(server ? { server } : {}) };
  const program: Node = ast.program;
  const scope = new FileScope(program);
  const findings: ReactiveReadFinding[] = [];
  const imports: string[] = [];
  let mount: FileAnalysis['mount'] = null;
  let mountStatement: FileAnalysis['mountStatement'];
  const bytesTo = (at: number) => Buffer.byteLength(source.slice(0, at));
  const required: RequiredImport[] = [];
  const patterns: NonNullable<FileAnalysis['patterns']> = [];
  /** The module of an import() or a require(), which the build looks for unless it drops the call. */
  const called = (call: Node, arg: Node) => {
    const value = arg?.type === 'TemplateLiteral' && arg.expressions.length === 0 ? arg.quasis[0].value.cooked : arg?.type === 'StringLiteral' ? arg.value : null;
    const options = call.options ?? call.arguments?.[1];
    if (typeof value !== 'string') {
      // A name that is known in full is written here, though not as one plain string.
      for (const { at, text, whole } of mayBeGiven(arg)) if (whole) wrote({ value: text, loc: at.loc });
      // In a branch that is not taken as well: esbuild expands a pattern before it drops the code.
      if (arg?.loc && (!options || options.type === 'ObjectExpression')) for (const pattern of patternsIn(arg)) patterns.push({ line: arg.loc.start.line, column: arg.loc.start.column + 1, ...pattern });
      return;
    }
    imports.push(value);
    wrote({ value, loc: arg.loc });
    if (!scope.mayBeDropped(call)) must({ value, loc: arg.loc }, { attributes: !!options, handled: scope.failureHandled(call), call: call.callee?.name === 'require' ? 'require' : 'import' });
  };
  const must = (source: Node, more: Partial<RequiredImport>) => {
    if (source.loc) required.push({ specifier: source.value, ...more });
  };
  const written: NonNullable<FileAnalysis['written']> = [];
  const wrote = (source: Node) => {
    if (typeof source?.value === 'string' && source.loc) written.push({ specifier: source.value, line: source.loc.start.line, column: source.loc.start.column + 1 });
  };
  const declared = (node: Node) => (node.attributes?.length ?? 0) > 0 || (node.assertions?.length ?? 0) > 0;
  // A comment may give JSX other names to call than namesOf has: any name may then be used.
  const ownJsx = /@jsx(?:Frag)?\s/.test(source);
  let used: Set<Node> | null = null;
  const usedAsValue = (specifier: Node) => specifier.importKind !== 'type' && (used ??= usedImports(program, scope)).has(specifier);
  walk(program, (node) => {
    switch (node.type) {
      case 'TSImportEqualsDeclaration':
        if (node.moduleReference?.type === 'TSExternalModuleReference') wrote(node.moduleReference.expression);
        break;
      case 'ImportDeclaration': {
        wrote(node.source);
        if (node.importKind === 'type') break;
        // For its side effect, which `import {} from './x'` is not. In a declared module esbuild keeps each import.
        const bare = node.specifiers.length === 0 && !source.slice(node.start, node.source.start).includes('{');
        const names = node.specifiers.some((s: Node) => s.importKind !== 'type');
        const kept = script || bare || scope.parents.get(node) !== program || (ownJsx && names) || node.specifiers.some(usedAsValue);
        if (kept) imports.push(node.source.value);
        must(node.source, { attributes: declared(node), unused: kept ? undefined : names ? 'value' : 'type' });
        break;
      }
      case 'ExportNamedDeclaration':
      case 'ExportAllDeclaration':
        wrote(node.source);
        if (!node.source || node.exportKind === 'type') break;
        imports.push(node.source.value);
        must(node.source, { attributes: declared(node) });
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
          const statement = scope.parents.get(node);
          // A byte that is no UTF-8 is read as another character, of more bytes.
          if (statement.type === 'ExpressionStatement' && scope.parents.get(statement) === program && !source.includes('\ufffd')) mountStatement = { start: bytesTo(statement.start), end: bytesTo(statement.end) };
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
  return { findings, imports, required, patterns, mount, ...(mountStatement ? { mountStatement } : {}), ...(server ? { server } : {}), ...(written.length > 0 ? { written } : {}), ...(parseError ? { parseError, widened: true } : {}) };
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

/**
 * The imports that the build keeps of a file of the app's own, each once in
 * each form that the file has it: what the bundle of the pages gives the
 * stand-in of a file that it leaves out for a mistake, so that what the file
 * imports stays in the graph (bundle.ts). Not an import that the build drops
 * or may drop (unused in TypeScript, in a branch that is not taken), and not
 * one with attributes, which choose a loader that the stand-in does not write.
 * Null where this parser could not read the file.
 */
export function keptImports(file: string): KeptImport[] | null {
  const analysis = analyzeCached(file);
  if (analysis === null || (analysis.parseError && !analysis.widened)) return null;
  const plain = (analysis.required ?? []).filter((at) => at.unused === undefined && !at.attributes);
  return [...new Map(plain.map(({ specifier, call }) => [`${call} ${specifier}`, { specifier, call }])).values()];
}

/** Whether the build finds a file at `p`; a path that may not be looked at counts as one, unless `sure` asks for a file that is there. */
function maybeFile(p: string, listed: Listed, sure = false): boolean {
  try {
    return !statSync(p).isDirectory() && listed(p);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return !sure && code !== 'ENOENT' && code !== 'ENOTDIR';
  }
}

/** Whether the app's build finds a file for a relative import (or a path in build.ts), as esbuild resolves one (BB-169). */
function buildResolves(fromDir: string, specifier: string, listed: Listed, sure = false): boolean {
  // A `?query` or `#hash` is tried as part of the name, and then without.
  return [specifier, specifier.replace(/[?#].*$/, '')].some((name) => {
    const base = path.resolve(fromDir, name);
    const index = BUILD_EXTENSIONS.slice(1).map((ext) => path.join(base, `index${ext}`));
    return [...filesTried(base), ...index, path.join(base, 'package.json')].some((p) => maybeFile(p, listed, sure));
  });
}

/** Whether only the Unicode form of its name keeps the build from a file that it does not find (BB-280): a file that is there, not a link that leads to itself. */
const otherForm = (fromDir: string, specifier: string): boolean => buildResolves(fromDir, specifier, () => true, true);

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
 * the file, so the compiler layer does not read it. The walk judges nothing:
 * what the build refuses is esbuild's to say (bundle.ts).
 */
export interface WalkHooks {
  /** Each file inside the root, but an installed package's, that the walk reads or that an import of one leads to, by its real path (BB-290). */
  onFile?: (real: string) => void;
  onOutside?: (real: string) => void;
  onPackage?: (folder: string) => void;
  onNowhere?: (file: string, specifier: string, why: 'file' | 'config') => void;
  /** An import by a pattern, whose files the walk does not read (BB-287): verify's to know (inputs.ts). */
  onPattern?: (file: string, at: PatternImport, byName: boolean) => void;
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
  // What is imported only in code that the build may drop, or with attributes: read last.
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
    if (analysis.parseError && (built || !analysis.widened)) hooks.onUnparsed?.(file, analysis.parseError, byName);
    if (built) analysis.patterns?.forEach((at) => hooks.onPattern?.(file, at, byName));
    if (analysis.findings.length) results.push({ file, findings: analysis.findings });
    const kept = leads.unusedKept(dir);
    const required = (analysis.required ?? []).filter(({ unused }) => unused === undefined || kept.includes(unused));
    for (const at of required) {
      const lead = leads(dir, at.specifier);
      // A file, which the build opens.
      const own = lead !== null && 'file' in lead && isFile(lead.file) && leads.listed(lead.file) ? inApp(lead.file, root) : null;
      if (own !== null) hooks.onFile?.(own);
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

/** A file that forma's parser could not read (BB-073), and of which the build says nothing. */
export interface UnparsedFile {
  page: string;
  file: string;
  line: number;
  column: number;
}

/**
 * A file that build.ts declares as an entry, with its page. `browser`: the page
 * is not server-rendered; `server`: the file is that of ssrEntryPoints alone.
 * `mount`: the bytes that the compiler takes out of it, where every page that it
 * is the entry of is server-rendered (bundle.ts).
 */
export interface PageFile {
  page: string;
  file: string;
  browser: boolean;
  server?: boolean;
  mount?: FileAnalysis['mountStatement'];
}

/** The bundle of the pages (bundle.ts), as check hands it to the layer. */
export interface PagesBundle {
  /** The files it was made of, in that order. */
  entries: PageFile[];
  /** What the app's esbuild made of them; or that it is not installed, so that it was not asked. */
  bundled: Bundled | { kind: 'none'; why: 'not-installed' };
  /** The lines for the pages that were left out of it. */
  info: string[];
  /** The files that the compiler layer has named in a line as not read: this layer gives them no second one. */
  named?: ReadonlySet<string>;
}

/** What another layer may report too: a syntax error, an error of linking or a package that is missing, a 'use server' directive; or neither. */
type RefusedKind = 'syntax' | 'link' | 'server' | 'other';

/** A finding of the bundle, before check has seen what the other layers report (onceOnly). */
interface Refused {
  d: RawDiagnostic;
  kind: RefusedKind;
  /** esbuild's own words, which the compiler layer reports for a server-rendered page. */
  raw: string;
  /** forma's own parser read the file. */
  parsed: boolean;
}

export interface LintLayer {
  state: LayerState;
  info: string[];
  diagnostics: RawDiagnostic[];
  /** What the bundle of the pages refused, and where among `diagnostics` it belongs. Empty once onceOnly has run. */
  refused: Refused[];
  refusedAt: number;
  /** The style sheets whose mistakes stand at the import of a sheet of cssEntries (BB-322), by real path: what the compiler layer says at their own lines is left out. Absent: none. */
  moved?: Set<string>;
  /**
   * The files that this parser rejected and of which the build says nothing,
   * each once: CHECK-101 was not looked for in them. Each gets a line, unless
   * another layer reports the file (onceOnly).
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
  /** The bundle of the pages. Absent: the files are those of the layer's own walk, which judges nothing. */
  bundle?: PagesBundle;
}

/** A name of build.ts, or of an import, in a message: in quotes, projectText's own when it has them. */
function named(name: string): string {
  const shown = projectText(name);
  return shown.startsWith('"') ? shown : `'${shown}'`;
}

/** A text of the project between quotes, which projectText gives it where it is not plain. */
const inQuotes = (text: string): string => {
  const shown = projectText(text);
  return shown.startsWith('"') ? shown : `"${shown}"`;
};

/** esbuild's words for a file it has no loader for, with the file as the answer shows it. */
function noLoader(ext: string, shown: string): string {
  return `No loader is configured for ${inQuotes(ext)} files: ${shown}`;
}

/** The package that a file of an installed package is in, by the name that an import writes: what follows the last node_modules of its path. */
function packageAt(file: string): string | null {
  const parts = file.split(/[\\/]/);
  const at = parts.lastIndexOf('node_modules');
  if (at === -1 || at + 1 >= parts.length - 1) return null;
  return parts[at + 1].startsWith('@') && at + 2 < parts.length - 1 ? `${parts[at + 1]}/${parts[at + 2]}` : parts[at + 1];
}

const CSS_COMMENT = /\/\*[^]*?(?:\*\/|$)/g;
/** The lines of a style sheet, its comments made blank: what is in one is not written to the build. */
function sheetLines(file: string): string[] | null {
  const read = readRegular(file, LINT_FILE_CAP);
  return read.ok ? read.text.replace(CSS_COMMENT, (comment) => comment.replace(/[^\r\n]/g, ' ')).split(/\r\n|[\r\n]/) : null;
}
const isSheet = (file: string) => path.extname(file).toLowerCase() === '.css';

/**
 * Whether a style sheet names a file in url() at a place, and not in an
 * @import: such a name is a path, whatever it starts with. esbuild places a
 * name in quotes at its quote, and one without at `url(`.
 */
function inUrl(file: string, line: number, column: number): boolean {
  const text = sheetLines(file)?.[line - 1];
  if (text === undefined || column < 1) return false;
  const before = text.slice(0, column - 1).trimEnd();
  if (/@import(?:\s+url\()?$/i.test(before)) return false;
  return /url\($/i.test(before) || /^url\(/i.test(text.slice(column - 1));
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

/**
 * Where a file imports a name (m4): in a script, the first import of it in the
 * syntax tree, so that no comment and no other string counts; in a style
 * sheet, the first spot outside a comment that holds it in quotes or in
 * `url(…)`. Null when the file does not write the name. A script that this
 * parser cannot read is searched as text. A pattern, as esbuild writes it
 * (BundleImport), is where the script has one with its start and its end.
 */
function placeOfName(file: string, name: string): { line: number; column: number } | null {
  if (name === '') return null;
  const analysis = SOURCE_EXTENSIONS.has(path.extname(file).toLowerCase()) ? analyzeCached(file) : null;
  if (analysis !== null && !(analysis.parseError && !analysis.widened)) {
    const at = analysis.written?.find((w) => w.specifier === name) ?? analysis.patterns?.find(({ start, end }) => start === name.slice(0, name.indexOf('*')) && end === name.slice(name.lastIndexOf('*') + 1));
    return at ? { line: at.line, column: at.column } : null;
  }
  const lines = isSheet(file) ? sheetLines(file) : (() => {
    const read = readRegular(file, LINT_FILE_CAP);
    return read.ok ? read.text.split(/\r\n|[\r\n\u2028\u2029]/) : null;
  })();
  for (const [i, text] of (lines ?? []).entries()) {
    const spots = ["'", '"', '`'].map((q) => text.indexOf(`${q}${name}${q}`));
    for (let from = 0, at = text.indexOf(name); at !== -1; from = at + 1, at = text.indexOf(name, from)) {
      if (/url\(\s*$/.test(text.slice(0, at)) && /^\s*\)/.test(text.slice(at + name.length))) spots.push(at);
    }
    const first = Math.min(...spots.filter((at) => at !== -1));
    if (first !== Infinity) return { line: i + 1, column: first + 1 };
  }
  return null;
}

/**
 * esbuild's words for an error that it places in `file`, as an answer gives
 * them, with what forma adds or changes: why a name that is there was not found
 * (BB-280), that a browser has no module of Node.js, each file's path as the
 * answer shows it (M2), and for a path from the server's root in a style sheet
 * words of forma's own (m3): as esbuild writes it, it reads as a file outside
 * the app. A file of an installed package outside the app root is the
 * package's name alone, as an import writes it: no name of a file there is
 * shown (BB-177). The lint layer's, and the compiler layer's for what esbuild
 * itself refuses of a server-rendered page, so that one mistake reads the same
 * from both.
 */
export function esbuildWords(text: string, file: string, project: Project, ctx: PathContext): string {
  // esbuild names a file by its path from the folder that it runs in.
  const npmDir = realOrNull(project.npmDir) ?? project.npmDir;
  const shown = (named: string): string => {
    const at = path.resolve(npmDir, named);
    const outsidePackage = isInsideRel(path.relative(project.root, at)) ? null : packageAt(at);
    return outsidePackage !== null ? projectText(outsidePackage) : projectPath(at, ctx);
  };
  const name = unresolvedName(text);
  if (name !== null) {
    if (isBuiltin(name)) return `${text}, ${NODE_ONLY}`;
    if (isSheet(file) && /^\/[^/]/.test(name)) return `Could not resolve ${projectText(name.slice(1))}, ${SERVER_ROOT}: the style sheet names it with a slash in front, and the build looks for that path on this disk`;
    return RELATIVE.test(name) && otherForm(path.dirname(file), name) ? `${text}: ${OTHER_FORM}` : text;
  }
  const loader = noLoaderFor(text);
  if (loader !== null) return noLoader(loader.ext, shown(loader.file));
  const about = subjectOf(text);
  if (about !== null) return text.replace(`"${about.quoted}"`, () => inQuotes(shown(about.file)));
  // Any other file that esbuild names in quotes.
  return text.replace(/"((?:[^"\\]|\\.)*)"/g, (whole, inner: string) => (/[\\/]/.test(inner) && isFile(path.resolve(npmDir, inner)) ? inQuotes(shown(inner)) : whole));
}

/**
 * The fix line of its own of what a file of the app imports and the build does
 * not take: a picture (BB-305), which the Rust server gives, or the app's own
 * (BB-311); a style sheet in another language (BB-310); Tailwind, in a sheet that
 * a page imports (BB-322); and any file that a sheet of a page in a navigation
 * group names (BB-321). All else, and what a package names, has the code's.
 */
export function importFix(text: string, file: string, project: Project, page: string, config: BuildConfig): { fix?: string } {
  if (inNodeModules(file)) return {};
  const ext = noLoaderFor(text)?.ext.toLowerCase() ?? '';
  const language = SHEET_LANGUAGES.get(ext);
  const fix = isSheet(file) && /^tailwindcss(?:\/|$)/.test(unresolvedName(text) ?? '') ? fixFor(page, config, TAILWIND_FIX)
    : /^\.(?:png|jpe?g|gif|svg|webp|avif|ico)$/.test(ext) && !isSheet(file) ? (project.mode === 'stack' ? PICTURE_FIX : OWN_SERVER_PICTURE_FIX)
    : language !== undefined || (ext !== '' && isSheet(file)) ? fixFor(page, config, language && compiledSheetFix(language))
    : undefined;
  return fix ? { fix } : {};
}

/** What esbuild says of linking two files that both parse: a name that is not exported, or that two files export, an assignment to an import or a constant. */
const LINKING = /^(?:No matching export in |Ambiguous import |Cannot assign to )/;

/** The files of build.ts that the layer reads, each once, and what it says of those that it does not. */
interface Declared {
  files: PageFile[];
  diagnostics: RawDiagnostic[];
  info: string[];
}

/**
 * Every entry file and SSR entry file that build.ts declares, with its page:
 * those that the check may read (contained in the root, regular, there, in the
 * folder's own spelling). This layer sees both browser and SSR entries,
 * including apps without an installed compiler. Each guard's refusal is kept,
 * and only the entry failures that the app's own build also reports are findings.
 */
function declaredFiles(project: Project, config: BuildConfig, ctx: PathContext, listed: Listed): Declared {
  const found: Declared = { files: [], diagnostics: [], info: [] };
  const base = path.dirname(config.file);
  const entryError = (page: string, file: string, reason: string) => {
    found.diagnostics.push({ layer: 'lint', code: BUNDLE_FAILURE, strict: true, page, file, line: 0, column: 0, message: `the declared entry ${reason}` });
  };
  const contained = (page: string, file: string): boolean => {
    try {
      containedPath(project.root, file);
    } catch (err) {
      if (!(err instanceof ContainmentRefusal)) throw err;
      const reason = containmentReason(err.why);
      if (err.why === 'dangling-link' || err.why === 'link-loop') entryError(page, file, reason);
      found.info.push(skippedEntryInfo(page, file, ctx, reason));
      return false;
    }
    if (existsNotRegular(file)) {
      // A directory fails as the declared entry. Devices, sockets and FIFOs
      // keep the safety skip. A concurrent removal keeps the original skip.
      try {
        if (statSync(file).isDirectory()) entryError(page, file, 'is a directory');
      } catch { /* It changed since the guard checked it. */ }
      found.info.push(notRegularEntryInfo(page, file, ctx));
      return false;
    }
    return true;
  };
  const ssrBuild = config.ssrMode !== 'off';
  const seenFiles = new Set<string>();
  for (const e of config.entryPoints) {
    const own = [path.resolve(base, e.entry)];
    const ssrEntry = config.ssrEntryPoints[e.page];
    if (ssrBuild && e.ssr && ssrEntry !== undefined) own.push(path.resolve(base, ssrEntry));
    for (const file of own) {
      if (seenFiles.has(file)) continue;
      seenFiles.add(file);
      if (!contained(e.page, file)) continue;
      // `browser`: the page is not server-rendered, so only this layer reads it.
      const browser = !(ssrBuild && e.ssr);
      if (browser && !existsSync(file)) found.diagnostics.push(missingEntry('lint', e.page, file));
      else if (browser && !listed(file)) found.diagnostics.push({ ...missingEntry('lint', e.page, file), message: `build.ts names this entry, but ${OTHER_FORM}` });
      else found.files.push({ page: e.page, file, browser, server: file !== own[0] });
    }
  }
  return found;
}

/**
 * The entries of the bundle of the pages: what the build's first pass takes.
 * Of each entry of build.ts its file, for a page built in SSR mode its SSR
 * entry too, and the client of each navigation group; of these the files that
 * the check may read and that are there. A page whose build reads a file that
 * is not a regular file, or is over the cap, is left out with its line
 * (source-guard.ts), where esbuild's own resolver reads it: a package.json, a
 * tsconfig.json and the like. A module that is odd leaves no page out: the
 * bundle's hook stands in for it, and it has its one line. `compiler` holds
 * the pages whose bundle did not finish in the compiler layer (`stalled`), and
 * those whose files it looked at (`guarded`).
 */
export function bundleEntries(project: Project, config: BuildConfig, ctx: PathContext, compiler: { stalled: ReadonlySet<string>; guarded: ReadonlySet<string> }): Pick<PagesBundle, 'entries' | 'info'> {
  if (config.notRead || config.parseError) return { entries: [], info: [] };
  const listed = folderListings();
  const info: string[] = [];
  const left = new Set(compiler.stalled);
  /** Whether nothing that esbuild's resolver reads from a file on is odd; the page's line where something is. */
  const readable = ({ page, file }: PageFile): boolean => {
    if (compiler.guarded.has(page)) return true;
    let bound: number | null = null;
    const odd = oddSourceFrom(file, project.root, { modules: false, onBound: (max) => void (bound = max) });
    if (bound !== null) info.push(guardBoundInfo(page, bound));
    if (odd !== null) info.push(skippedPageInfo(page, odd.file, ODD_REASON[odd.why], ctx));
    return odd === null;
  };
  // A server-rendered page's files exist where the compiler layer bundles them; a file that is not there is its finding.
  const files = declaredFiles(project, config, ctx, listed).files.filter(({ file }) => existsSync(file) && listed(file));
  for (const entry of files) if (!left.has(entry.page) && !readable(entry)) left.add(entry.page);
  const base = path.dirname(config.file);
  const inBrowser = new Set(config.entryPoints.filter((e) => config.ssrMode === 'off' || !e.ssr).map((e) => path.resolve(base, e.entry)));
  const entries = files
    .filter(({ page }) => !left.has(page))
    .map((entry) => {
      const mount = entry.server || inBrowser.has(entry.file) ? undefined : analyzeCached(entry.file)?.mountStatement;
      return { ...entry, ...(mount ? { mount } : {}) };
    });
  for (const { client } of config.ssrMode !== 'off' ? (config.navigationClients ?? []) : []) {
    // As esbuild finds an entry: by the path, with the extensions that it adds.
    const file = filesTried(path.resolve(base, client)).find((p) => isFile(p) && listed(p));
    if (file === undefined || inApp(file, project.root) === null || entries.some((entry) => entry.file === file)) continue;
    const entry = { page: '', file, browser: false };
    if (readable(entry)) entries.push(entry);
  }
  return { entries, info };
}

/**
 * For a file of the bundle that is a style sheet of cssEntries (`made`), or that
 * only such a sheet leads to, the imports of that sheet in the app's own files:
 * the page has it by its route, so what does not bundle of it is to be mended
 * there, and not in the sheet (BB-322). None for any other file, nor where only a
 * package's script imports the sheet.
 */
function importsOfMade(graph: readonly BundleInput[], starts: readonly string[], own: ReadonlySet<string>, made: ReadonlySet<string>): (file: string) => Array<{ file: string; original: string }> {
  if (!graph.some(({ file }) => made.has(file))) return () => [];
  const reached = reaches(graph, starts, own);
  /** What is reached without those sheets. */
  const beside = reaches(graph.map(({ file, imports }) => ({ file, imports: made.has(file) ? [] : imports })), starts, own);
  const sheetOf = (file: string) => (made.has(file) ? file : beside.has(file) ? undefined : [...made].find((sheet) => reaches(graph, [sheet], own).has(file)));
  return (file) => {
    const sheet = sheetOf(file);
    const found = graph.filter((input) => own.has(input.file) && !made.has(input.file) && reached.has(input.file)).flatMap((input) => input.imports.filter((to) => to.file === sheet).map(({ original }) => ({ file: input.file, original })));
    return [...new Map(found.map((at) => [`${at.file}\0${at.original}`, at])).values()];
  };
}

/** The lint layer over the entries build.ts declares (`config` null: there is no build.ts). */
export function lintLayer(project: Project, config: BuildConfig | null, ctx: PathContext, options: LintOptions = {}): LintLayer {
  const layer: LintLayer = { state: 'n/a', info: [], diagnostics: [], refused: [], refusedAt: 0, unparsed: [], outside: new Set() };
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
    layer.refusedAt = layer.diagnostics.length;
    return layer;
  }
  const base = path.dirname(config.file);
  const ssrBuild = config.ssrMode !== 'off';
  const listed = folderListings();
  const declared = declaredFiles(project, config, ctx, listed);
  const files = declared.files;
  layer.diagnostics.push(...declared.diagnostics);
  layer.info.push(...declared.info);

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

  // BB-324: so does a name in a route that nothing in build.ts makes, in the build's words.
  for (const { route, list, name, line, column } of config.unmade ?? []) {
    const message = `routes[${named(route)}].${list} names ${named(name)}, but no ${list === 'css' ? 'cssEntry' : 'entryPoint'} produces ${named(`${name}.${list}`)}`;
    add({ layer: 'lint', code: BUNDLE_FAILURE, strict: true, page: '', file: config.file, line, column, message, fix: ROUTE_NAMES });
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
  // What the bundle refused comes here, before CHECK-101.
  layer.refusedAt = layer.diagnostics.length;

  const reactive = !options.compilerReportsReactiveReads;
  if (!reactive) {
    layer.info.push(
      `CHECK-101 skipped: the installed @getforma/compiler ${versionInText(options.compilerReportsReactiveReads!)} reports the same rule as BUILD-304 (server-rendered pages here, browser pages in forma verify build)`,
    );
  }
  const packages = linkedPackages(project);
  const leads = appImports(project.root, packages, listed);
  const linked = new Set<string>();
  const unparsed = new Set<string>();
  /** The files that an error of the bundle is placed in: the build says why they were not read. */
  const refusedFiles = new Set<string>();
  /** The imports that led to no file, and those whose alias may be in a config that was not read, each with the first file that holds it. */
  const nowhere = { file: new Map<string, string>(), config: new Map<string, string>() };
  /** One line for a package linked in from outside the root, else one for the file. */
  const outside = (real: string, byName: boolean) => {
    const unread = packages.unread(real, byName);
    if (unread === null) layer.outside.add(`skipped ${projectPath(real, ctx)}: its real path is outside the app root`);
    else linked.add(unread);
  };
  /** The line for what an import leads to outside the app root; whether there is one. For an import that was not resolved, only where the lint would have read the file; for a file that was left out (`all`), whatever it is (m2). */
  const outsideBy = (lead: Lead, specifier: string, all = false): boolean => {
    if (lead === null || 'nowhere' in lead || (!all && !mayBeSource(lead.file))) return false;
    if ('linked' in lead) {
      if (!all && NO_CODE.test(specifier)) return false;
      outside(lead.linked, true);
      return true;
    }
    const real = realOrNull(lead.file);
    if (real === null || isInsideRel(path.relative(project.root, real)) || NODE_MODULES.test(real)) return false;
    outside(real, false);
    return true;
  };
  const reactiveRead = (page: string, file: string, f: ReactiveReadFinding) =>
    add({ layer: 'lint', code: REACTIVE_READ, strict: true, page, file, line: f.line, column: f.column, message: reactiveReadMessage(f, `${projectPath(file, ctx)}:${f.line}:${f.column}`) });
  /** The layer's own walk from a file, for CHECK-101: it reads what the build would bundle, and judges nothing. */
  /** The files that the compiler layer has named as not read: one line for one file. */
  const alreadyNamed = new Set([...(options.bundle?.named ?? [])].map((file) => realOrNull(file) ?? file));
  const walkPages = new Map<string, string>();
  const walkFrom = ({ page, file, browser }: PageFile) => {
    const hooks: WalkHooks = {
      onFile: (real) => void (walkPages.has(real) || walkPages.set(real, page)),
      onBound: (max) => layer.info.push(lintBoundInfo(page, max)),
      onOutside: (real) => outside(real, false),
      onPackage: (folder) => outside(folder, true),
      onNowhere: (importer, specifier, why) => {
        if (!nowhere[why].has(specifier)) nowhere[why].set(specifier, importer);
      },
      // A browser page's files, and those of a linked package, are read by
      // this layer alone: it says which of them it could not check (a
      // server-rendered page's others are the compiler layer's).
      onUnparsed: (unread, at, byName) => {
        const real = realOrNull(unread) ?? unread;
        if (!(browser || byName) || unparsed.has(real) || refusedFiles.has(real)) return;
        unparsed.add(real);
        layer.unparsed.push({ page, file: unread, ...at });
      },
      onUnread: (unread, why, byName) => {
        if ((browser || byName) && why !== 'missing' && !alreadyNamed.has(realOrNull(unread) ?? unread)) layer.info.push(notReadInfo(projectPath(unread, ctx), why));
      },
    };
    for (const result of reactiveReadsFrom(file, project.root, hooks, undefined, leads)) for (const f of result.findings) reactiveRead(page, result.file, f);
  };

  const bundle = options.bundle;
  const taken = bundle?.bundled.kind === 'bundle' ? bundle.bundled : null;
  if (bundle) layer.info.push(...bundle.info);
  if (bundle && taken) {
    const own = new Set(taken.own);
    const starts = bundle.entries.map(({ file }) => realOrNull(file) ?? file);
    const reach = taken.inputs ? reaches(taken.inputs, starts, own) : new Map<string, Reach>();
    // What only the build's second step takes.
    if (taken.second) for (const [file, at] of reaches(taken.second.inputs, starts, own)) if (!reach.has(file)) reach.set(file, at);
    const entryOf = (file: string): number => reach.get(file)?.entry ?? starts.indexOf(file);
    /**
     * The first page, in the order of build.ts, that reaches a file. For one
     * that is not in the graph (esbuild reads it on its own account, as a
     * package.json, or a file that a later pass left out led to it): the first
     * page that reaches a file of its folder, or else of the nearest folder
     * above it inside the app.
     */
    const reached = [...reach.keys(), ...starts];
    const pageOf = (file: string): string => {
      let entry = entryOf(file);
      for (let dir = path.dirname(file); entry === -1 && isInsideRel(path.relative(project.root, dir)); dir = path.dirname(dir)) {
        const below = reached.filter((other) => other.startsWith(dir + path.sep)).map(entryOf);
        if (below.length > 0) entry = Math.min(...below);
        if (dir === project.root) break;
      }
      return bundle.entries[entry]?.page ?? '';
    };
    const installed = (file: string) => {
      const rel = path.relative(project.root, file);
      return inNodeModules(isInsideRel(rel) ? rel : file);
    };
    for (const e of taken.errors) if (e.file !== '') refusedFiles.add(e.file);
    const isSource = (file: string) => SOURCE_EXTENSIONS.has(path.extname(file).toLowerCase());
    const parsed = (file: string): boolean => {
      const analysis = isSource(file) && own.has(file) ? analyzeCached(file) : null;
      return analysis !== null && !analysis.parseError;
    };
    /** What is there by this name in the nearest folder, from a file's up to the app root. */
    const above = (dir: string, name: string): string | null => {
      const at = path.join(dir, name);
      return existsSync(at) ? at : dir === project.root || dir === path.dirname(dir) ? null : above(path.dirname(dir), name);
    };
    const refuse = (d: RawDiagnostic, e: BundleError, kind: RefusedKind = 'other') => layer.refused.push({ d, kind, raw: e.text, parsed: parsed(e.file) });
    const inWords = (e: BundleError): string => esbuildWords(e.text, e.file, project, ctx);
    /** esbuild's error as a finding at its own place, which the engine gives as the compiler layer has it: the authored line, the column in characters. */
    const placed = (e: BundleError, message: string = inWords(e)): RawDiagnostic => ({ layer: 'lint', code: BUNDLE_FAILURE, strict: true, page: pageOf(e.file), file: e.file, line: e.line, column: e.column, message, quotes: e.file });
    /** What the build refuses in the files of installed packages, and in the sheets that cssEntries makes (`made`), by the code that it has and by the import of the app that leads to them. */
    const atImports = new Map<string, { code: string; from: NonNullable<Reach['from']>; errors: BundleError[]; made: boolean }>();
    const atImport = (e: BundleError, from: Reach['from'], code = BUNDLE_FAILURE, made = false) => {
      if (from === undefined) return refuse({ ...placed(e), code }, e);
      const key = [code, from.file, from.original].join('\0');
      if (!atImports.has(key)) atImports.set(key, { code, from, errors: [], made });
      atImports.get(key)!.errors.push(e);
    };
    const both = new Map<string, BundleInput>();
    for (const { file, imports } of [...(taken.inputs ?? []), ...(taken.second?.inputs ?? [])]) both.set(file, { file, imports: [...(both.get(file)?.imports ?? []), ...imports] });
    const sheets = taken.errors.length > 0 ? madeSheets(config, project.root, leads) : [];
    const madeImports = importsOfMade([...both.values()], starts, own, new Set(sheets?.flatMap((sheet) => [...sheet.input, ...sheet.taken]).filter((file) => file !== null)));
    /** The files of the bundle in the order of the pages that reach them, which is the order of the findings. */
    const order = new Map([...starts, ...reach.keys()].map((file, i) => [file, i]));
    const ordered = <T>(list: T[], fileOf: (item: T) => string): T[] => list.map((item, i) => ({ item, at: order.get(fileOf(item)) ?? Infinity, i })).sort((a, b) => a.at - b.at || a.i - b.i).map(({ item }) => item);
    /** The names that a file does not write itself, such as a JSX runtime that tsconfig.json asks for: each is one finding for the app. */
    const unwritten = new Set<string>();
    for (const e of ordered(taken.errors, (error) => error.file)) {
      if (e.file === '') {
        // esbuild gave no place: of the app as a whole.
        refuse({ layer: 'lint', code: BUNDLE_FAILURE, strict: true, page: '', file: '', line: 0, column: 0, message: e.text }, e);
        continue;
      }
      // An error in a sheet that cssEntries makes stands where a page imports the sheet; any other at its own place.
      const madeAt = madeImports(e.file);
      const give: (...args: Parameters<typeof refuse>) => void = madeAt.length === 0 ? refuse : () => {
        (layer.moved ??= new Set()).add(e.file);
        for (const from of madeAt) atImport(e, from, BUNDLE_FAILURE, true);
      };
      if (installed(e.file)) {
        // A package.json of an installed package that npm would not take is a broken install, not the page's (D36).
        if (!own.has(e.file) && path.basename(e.file) === 'package.json' && !taken.inputs?.some((input) => input.file === e.file)) continue;
        if (madeAt.length > 0) give(placed(e), e);
        else atImport(e, reach.get(e.file)?.from);
        continue;
      }
      const name = unresolvedName(e.text);
      if (name !== null) {
        if (placeOfName(e.file, name) === null) {
          if (!unwritten.has(name)) give(placed(e, e.text), e);
          unwritten.add(name);
          continue;
        }
        const dir = path.dirname(e.file);
        const lead = leads(dir, name);
        outsideBy(lead, name);
        // D36: a package that package.json names and that is not installed is not the page's fault. A bare name, with no folder in any node_modules from the file up, that no alias leads.
        // In a style sheet a name in url() is a path, whatever it starts with: a missing one is the sheet's own mistake.
        const pkg = isSheet(e.file) && inUrl(e.file, e.line, e.column) ? null : packageName(name);
        if (pkg !== null && !isBuiltin(name) && packages.folder(dir, pkg) === null) {
          if (lead === null) {
            const words = (why: string) => placed(e, `${inWords(e)}: ${why}`);
            const shown = (name: string) => projectPath(path.join(project.npmDir, name), ctx);
            if (packages.folder(project.npmDir, pkg) !== null) {
              // BB-295: the app has it, in a folder that an import from there does not reach.
              give({ ...words(`it is installed in ${shown('node_modules')}, which an import from ${projectPath(dir, ctx)}/ does not reach`), fix: 'Move the file into admin/.' }, e);
            } else if (![path.join(project.npmDir, 'package.json'), above(dir, 'package.json')].some((file) => file && declaresPackage(file, (name) => name === pkg) !== false)) {
              // BB-301: neither the app's package.json nor the nearest one above the file names it, and both were read.
              // BB-304: no command that installs it. A name that somebody made up can be anybody's package.
              const folder = above(dir, pkg);
              const fix = /^forma(?:js)?$/.test(pkg) ? "Forma's package is @getforma/core."
                : /(?:^|[@/-])(?:react(?!iv)|vue)/.test(pkg) ? 'Forma is not React: React or Vue component libraries do not work.'
                : 'Correct the name. If it is a package that you know and want, install it.';
              const also = folder ? `; ${projectPath(folder, ctx)} is a folder of the app, and a path needs ./ or an alias` : '';
              give({ ...words(`${pkg} is not installed, and ${shown('package.json')} does not name it${also}`), fix }, e, 'link');
            }
            continue;
          }
          if ('nowhere' in lead && lead.nowhere === 'config') {
            if (!nowhere.config.has(name)) nowhere.config.set(name, e.file);
            continue;
          }
        }
        give({ ...placed(e), ...importFix(e.text, e.file, project, pageOf(e.file), config) }, e);
        continue;
      }
      // What is not resolved here is a pattern of files.
      const other = noLoaderFor(e.text) !== null || e.text.startsWith('Could not resolve ');
      give({ ...placed(e), ...importFix(e.text, e.file, project, pageOf(e.file), config) }, e, other ? 'other' : LINKING.test(e.text) ? 'link' : 'syntax');
    }
    for (const file of taken.serverWords ?? []) {
      const read = readRegular(file, LINT_FILE_CAP);
      const { at, stops } = (read.ok && serverWords(read.text, file)) || { at: [] };
      const from = reach.get(file)?.from;
      for (const place of at) atImport({ ...place, file, text: 'it holds a server function ("use server"), and server functions were removed' }, from, SERVER_FUNCTION);
      // One that esbuild refuses too has that error alone.
      if (stops && !refusedFiles.has(file)) atImport({ line: stops.line, column: stops.column, file, text: guardStops(stops.why) }, from);
    }
    for (const { code, from, errors, made } of atImports.values()) {
      const [first, ...more] = errors;
      const at = placeOfName(from.file, from.original) ?? { line: 0, column: 0 };
      const server = code === SERVER_FUNCTION;
      const where = `${projectPath(first.file, ctx)}${first.line > 0 ? `:${first.line}` : ''}`;
      const others = more.length === 0 ? '' : `; ${more.length} more ${server ? '' : more.length === 1 ? 'error ' : 'errors '}in its files`;
      // BB-177: no word of a file outside the app root is shown, and no path of it.
      const reason = isInsideRel(path.relative(project.root, first.file))
        ? `${inWords(first)} (${where}${others})`
        : server ? first.text : 'it is in a package outside the app root, so the reason is not shown; forma verify build shows it';
      const page = pageOf(from.file);
      // A package's sheet that a page imports by its name, with a file that the build has no loader for.
      const sheet = isSheet(from.original) && noLoaderFor(first.text) !== null;
      const fix = made ? fixFor(page, config, TAKE_OUT) : server ? OTHER_PACKAGE : first.text.startsWith(GUARD) ? OTHER_VERSION : sheet ? fixFor(page, config) : undefined;
      refuse({ layer: 'lint', code, strict: true, page, file: from.file, ...at, message: `${projectText(from.original)} cannot be bundled: ${reason}`, ...(fix ? { fix } : {}) }, first, server ? 'server' : 'other');
    }

    // What was left out because it is outside the app root, whatever kind of file it is (m2): named as the walk names it.
    const left = new Set(taken.outside);
    for (const input of taken.inputs ?? []) {
      if (!own.has(input.file)) continue;
      for (const to of input.imports) {
        if (!left.has(to.file)) continue;
        left.delete(to.file);
        if (!outsideBy(leads(path.dirname(input.file), to.original), to.original, true)) outside(to.file, false);
      }
    }
    // What imports the others is not known: no pass was clean, or no file of the app leads there.
    for (const file of left) outside(file, false);
    // One line for one file: not one that the compiler layer has named.
    for (const { file, why } of taken.unread) if (!alreadyNamed.has(realOrNull(file) ?? file)) layer.info.push(notReadInfo(projectPath(file, ctx), why));

    for (const d of importedSheets(config, bundle, ctx, leads)) add(d);

    // The files of the app's own that the bundle took.
    for (const file of ordered(taken.own.filter(isSource), (own) => own)) {
      const analysis = readAnalysis(file);
      if ('why' in analysis) {
        if (analysis.why !== 'missing') layer.info.push(notReadInfo(projectPath(file, ctx), analysis.why));
        continue;
      }
      const page = pageOf(file);
      const { at: directives, stops } = analysis.server ?? { at: [] };
      const stopped = stops !== undefined && !refusedFiles.has(file);
      if (analysis.parseError && !analysis.widened && !refusedFiles.has(file) && !unparsed.has(file) && !stopped) {
        unparsed.add(file);
        layer.unparsed.push({ page, file, ...analysis.parseError });
      }
      for (const at of directives) {
        layer.refused.push({ d: { layer: 'lint', code: SERVER_FUNCTION, strict: true, page, file, ...at, message: SERVER_FUNCTION_MESSAGE }, kind: 'server', raw: SERVER_FUNCTION_MESSAGE, parsed: true });
      }
      if (stopped) {
        const message = guardStops(stops.why);
        layer.refused.push({ d: { layer: 'lint', code: BUNDLE_FAILURE, strict: true, page, file, line: stops.line, column: stops.column, message, fix: WITHOUT_WORDS }, kind: 'syntax', raw: message, parsed: true });
      }
      if (reactive) for (const f of analysis.findings) reactiveRead(page, file, f);
    }
    // In the order of the pages, and of the lines of each file.
    const places = new Map(layer.refused.map((r, i) => [r, [order.get(r.d.file) ?? Infinity, r.d.line, r.d.column, i]]));
    layer.refused.sort((a, b) => places.get(a)!.map((at, i) => at - places.get(b)![i]).find((difference) => difference > 0 || difference < 0) ?? 0);
    if (reactive && taken.inputs !== null) {
      // BB-267: what a file that the build refused imports is still read, and so is a page that was left out of the bundle.
      for (const file of taken.replaced) if (refusedFiles.has(file) && own.has(file) && isSource(file)) walkFrom({ page: pageOf(file), file, browser: true });
      const given = new Set(bundle.entries.map(({ file }) => file));
      for (const file of files) if (!given.has(file.file)) walkFrom(file);
    }
    if (taken.inputs === null) {
      // No pass was clean, so there is no graph: the walk finds the files, and the page of each.
      if (reactive) for (const file of files) walkFrom(file);
      for (const { d } of layer.refused) {
        if (d.page !== '' || d.file === '') continue;
        const file = realOrNull(d.file) ?? d.file;
        const under = path.dirname(file) + path.sep;
        d.page = walkPages.get(file) ?? [...walkPages].find(([other]) => other.startsWith(under))?.[1] ?? '';
      }
    }
    // What the passes found stands (m6), and the line says why there are no more.
    if (taken.inputs === null || taken.second === null) layer.info.push(notBundledInfo(taken.lost ? lostWords(taken.lost) : 'esbuild refused the bundle, and check could not set the reason aside', 'to the end'));
  } else {
    const none = bundle?.bundled.kind === 'none' ? bundle.bundled : null;
    const why =
      none === null || none.why === 'stand-in'
        ? null
        : none.why === 'not-installed'
          ? `esbuild is not installed in ${project.mode === 'stack' ? 'admin/' : 'the app root'}`
          : none.why === 'failed'
            ? `the bundle of the pages failed${none.what ? ` (${none.what})` : ''}`
            : lostWords({ ...none, why: none.why });
    if (why !== null && files.length > 0) layer.info.push(notBundledInfo(why));
    if (reactive) for (const file of files) walkFrom(file);
  }
  layer.info.push(...linked);
  const imported = ([specifier, importer]: [string, string]) => `did not check ${named(specifier)}, which ${projectPath(importer, ctx)} imports`;
  for (const at of nowhere.file) layer.outside.add(`${imported(at)}: forma found no file for it`);
  const [first, ...more] = nowhere.config;
  const others = more.length === 0 ? '' : `, and ${more.length} other import${more.length === 1 ? '' : 's'}`;
  if (first) layer.outside.add(`${imported(first)}${others}: tsconfig.json, or a config it extends, was not read, so its aliases are not known`);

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

/** A sheet that cssEntries makes, and the files that it has the rules of, by real path. */
interface MadeSheet {
  outfile: string;
  tailwind: boolean;
  /** Those that the entry names; null for one that build.ts computes. */
  input: Array<string | null>;
  /** Those that Tailwind takes: its file, and by an @import of one of them (BB-325, BB-328), with a name in quotes, as url(…) stays in the sheet as it is. */
  taken: string[];
}

/** The most sheets that are read for what one Tailwind sheet takes. */
const TAKEN_CAP = 200;

const realPath = (file: string): string => realOrNull(file) ?? file;

/** The sheets that cssEntries makes; undefined where their names were not read. */
function madeSheets(config: BuildConfig, root: string, leads: AppImports): MadeSheet[] | undefined {
  return config.cssEntries?.map(({ outfile, input, tailwind }) => {
    // Tailwind takes the first file alone.
    const files = (tailwind ? input.slice(0, 1) : input).map((name) => name && realPath(path.resolve(path.dirname(config.file), name)));
    const sheet = tailwind ? files[0] : null;
    if (!sheet) return { outfile, tailwind, input: files, taken: [] };
    const taken = new Set([sheet]);
    for (const file of taken) {
      // One outside the app root is not read: nobody knows what it takes.
      if (taken.size > TAKEN_CAP || !isInsideRel(path.relative(root, file))) return { outfile, tailwind, input: [sheet, null], taken: [...taken] };
      for (const statement of cssHead(file)) {
        const name = /^\s*@import\s+(["'])(.+?)\1/.exec(statement)?.[2];
        const lead = name === undefined ? null : leads(path.dirname(file), name);
        if (lead !== null && 'file' in lead) taken.add(realPath(lead.file));
      }
    }
    return { outfile, tailwind, input: files, taken: [...taken] };
  });
}

/** A CHECK-104; `unsure` where it says what may be, by what was not read of build.ts (BB-306): verify gives such a note as a line. */
export type ImportedSheet = RawDiagnostic & { unsure?: true };

/** What becomes of the style sheets that a page brings. */
interface Brought {
  /** 3: one is lost, or the build stops; 2: one may be lost, and what would say so was not read; 1: none is. */
  level: 1 | 2 | 3;
  /** What there is to say of a sheet, after its name; null where the page has its rules, or where nobody knows. */
  about(sheet: string): string | null;
}

/**
 * What becomes of the sheets that a page brings (`written`), by what
 * @getforma/build 3.2.0 was seen to do in each mode. It writes them to
 * <page>.css, which no route links: one is lost where that is an outfile of
 * cssEntries, unless the page brings all that it is made of; and in a navigation
 * group the build stops. Else a page has the rules of a sheet where one of
 * cssEntries has them and a route of the page lists it (BB-307). Where cssEntries
 * or codeSplitting was not read, or an input of the one that is replaced, nobody
 * knows whether one is lost: `who` is the command that did not read it. Where only
 * the input of a sheet by another name was not read, it may be this one (BB-323).
 */
function broughtBy(page: string, written: readonly string[], config: BuildConfig, made: readonly MadeSheet[] | undefined, who: string): Brought {
  const { codeSplitting, linked } = config;
  const shownPage = projectText(page);
  if (inGroup(page, config)) return { level: 3, about: () => ' into a navigation group: the build stops (BUILD-827)' };
  const mayTake = (outfile: string, why: string): Brought => ({ level: 2, about: () => `, which takes the place of ${projectText(outfile)} ${why} without running build.ts` });
  if (!made && !codeSplitting) return mayTake(`${page}.css`, `if cssEntries makes one by that name; ${who} cannot read cssEntries`);
  const same = codeSplitting ? undefined : made?.find(({ outfile }) => isPageSheet(config, outfile, page));
  if (same && (same.tailwind || same.input.some((file) => file !== null && !written.includes(file)))) {
    return codeSplitting === false ? { level: 3, about: () => `, which replaces ${projectText(same.outfile)} of cssEntries` } : mayTake(same.outfile, `of cssEntries if codeSplitting is off; ${who} cannot read codeSplitting`);
  }
  if (same?.input.includes(null)) return mayTake(same.outfile, `of cssEntries; ${who} cannot read the input of that one`);

  // Nothing is lost: `same` has its rules, beside those of the page's other sheets.
  /** The name of a sheet of cssEntries in the css list of a route. */
  const nameOf = ({ outfile }: MadeSheet) => path.posix.basename(outfile, '.css');
  /** Whether a route of the page lists it; where routes was not read, as if one does. */
  const listed = (sheet: MadeSheet) => !linked || !!linked[page]?.includes(nameOf(sheet));
  /** Whether one that is not read may have the rules of a sheet: of cssEntries as a whole too, with codeSplitting (BB-327). */
  const open = !made || made.some((sheet) => sheet.input.includes(null) && listed(sheet));
  const about = (sheet: string): string | null => {
    const makers = madeOf(sheet, made);
    if (same && listed(same)) {
      const other = codeSplitting === false && linked && makers.find((maker) => maker !== same && listed(maker));
      return other ? ` a second time: a route of ${shownPage} links it in ${projectText(other.outfile)}, and now in ${projectText(same.outfile)} too` : null;
    }
    if (open || makers.some(listed)) return null;
    const [maker] = makers;
    return maker ? `: cssEntries makes ${projectText(maker.outfile)} of it, and no route of ${shownPage} has ${named(nameOf(maker))} in its css list` : `, which no route ${same ? `of ${shownPage} ` : ''}links`;
  };
  return { level: 1, about };
}

/** Whether a page is in a navigation group: one of its pages, or its client, which is of no page. */
const inGroup = (page: string, { navigationGroups }: BuildConfig): boolean => (page === '' ? navigationGroups.length > 0 : navigationGroups.some(({ owners }) => owners.includes(page)));

/** The fix line of a sheet that an import of a page's own brings: `fix`, or else the code's own; with what a navigation group needs besides. */
const fixFor = (page: string, config: BuildConfig, fix?: string): string | undefined => (inGroup(page, config) ? `${fix ?? SHEET_FIX} ${SAME_LISTS}` : fix);

/** Whether esbuild has this name for a data: URL, which is no file. */
const isDataUrl = (name: string): boolean => name.startsWith('<');

/** The sheets of cssEntries that have the rules of a sheet, which an import may name in other letters than the disk does (BB-329). */
function madeOf(sheet: string, made: readonly MadeSheet[] | undefined): MadeSheet[] {
  const file = realPath(sheet);
  return made?.filter(({ input, taken }) => input.includes(file) || taken.includes(file)) ?? [];
}

/**
 * CHECK-104: the imports by which the app's scripts lead to a style sheet of
 * which there is something to say (broughtBy), one finding for each: an error
 * where a sheet is lost or the build stops, and else a note. Nothing while one of
 * the page's sheets has a CHECK-001. Where a page may lose a sheet, that is always
 * said: where no import leads to the one that takes its place, at the page's
 * entry (BB-320).
 */
export function importedSheets(config: BuildConfig, { entries, bundled }: PagesBundle, ctx: PathContext, leads: AppImports, who = 'check'): ImportedSheet[] {
  const found = new Map<string, ImportedSheet>();
  const levels = new Map<string, number>();
  if (bundled.kind !== 'bundle' || !bundled.second?.sheets.some((written) => written.length > 0)) return [];
  // From 3.3 on the build links such a sheet on the routes of its page, under a name of its own (FORMA-650).
  if (buildIsFrom(path.dirname(config.file), '3.3')) return [];
  const { inputs, sheets } = bundled.second;
  const own = new Set(bundled.own);
  const made = madeSheets(config, ctx.root, leads);
  for (const [i, { page, file: entry, server }] of entries.entries()) {
    const written = sheets[i];
    if (server || written.length === 0 || bundled.errors.some((e) => written.includes(e.file))) continue;
    const { level, about } = broughtBy(page, written.map(realPath), config, made, who);
    const reach = reaches(inputs, [realPath(entry)], own);
    /** One finding for an import (`key`): that of the first page of which there is most to say. */
    const say = (key: string, at: Pick<RawDiagnostic, 'file' | 'line' | 'column'>, subject: string, sheet: string, fix?: string | false): void => {
      if (level <= (levels.get(key) ?? 0)) return;
      levels.set(key, level);
      found.set(key, { layer: 'lint', code: IMPORTED_SHEET, strict: level === 3, page, ...at, message: `${subject} brings ${isDataUrl(sheet) ? 'a style sheet' : `the style sheet ${projectPath(sheet, ctx)}`}${about(sheet)}`, ...(fix ? { fix } : {}), ...(level === 2 ? { unsure: true } : {}) });
    };
    let pointed = false;
    for (const { file, imports } of inputs) {
      if (!own.has(file) || !reach.has(file) || written.includes(file)) continue;
      for (const { file: to, original, pattern } of imports) {
        // The sheet itself, or that of a package whose script imports one: each import of that package.
        const sheet = written.find((name) => (name === to || (!own.has(to) && reach.get(name)?.from?.original === original)) && about(name) !== null);
        if (!sheet) continue;
        pointed = true;
        const fix = sheet !== to ? inGroup(page, config) && GROUP_WIDGET_FIX : fixFor(page, config, pattern ? PATTERN_FIX : madeOf(sheet, made).length > 0 ? TAKE_OUT : undefined);
        say(`${file}\0${original}`, { file, ...(placeOfName(file, original) ?? { line: 0, column: 0 }) }, isDataUrl(to) ? 'a data: URL' : `${pattern ? 'the pattern ' : ''}${named(original)}`, sheet, fix);
      }
    }
    if (!pointed && level > 1) say(entry, { file: entry, line: 0, column: 0 }, 'the page', written[0]);
  }
  return [...found.values()];
}

/** Why esbuild gave no answer, for the line below. */
function lostWords(lost: Lost): string {
  if (lost.why === 'stalled') return `esbuild did not bundle the pages in ${Math.max(1, Math.round((lost.ms ?? 0) / 1000))} s`;
  if (lost.why === 'service') return `esbuild's build service did not run${lost.errno ? ` (${lost.errno})` : ''}`;
  return lost.errno === 'ENAMETOOLONG' ? 'a path that the bundle reads is longer than this machine allows (ENAMETOOLONG)' : `the machine had no file handle left for the bundle (${lost.errno ?? 'EMFILE'})`;
}

/** The one line for a bundle of the pages that is not there, or has no clean pass: what the build refuses was not looked for. */
function notBundledInfo(why: string, how = ''): string {
  return `the imports, style sheets and packages of the pages were not checked${how === '' ? '' : ` ${how}`}: ${why}; forma verify build runs the real build`;
}

/**
 * After the layers that may report the same mistake (rule "once"): what the
 * bundle refused joins the layer's findings, but
 * - what the compiler layer reports at the same file and line in the same words
 *   (a server-rendered page's own files go through esbuild there too);
 * - a syntax error in a file that forma's parser could not read either, where
 *   another layer reports the file (BB-073), or on a line that one reports;
 * - an error of linking (a wrong name, an assignment to an import or a
 *   constant), or a package that is not installed, on a line where the types
 *   layer reports one;
 * - a 'use server' directive that the compiler layer reports.
 * A file that forma's parser could not read and of which the build says
 * nothing gets its line, unless another layer reports the file.
 */
export function onceOnly(layer: LintLayer, compiler: readonly RawDiagnostic[], types: readonly RawDiagnostic[], ctx: PathContext): void {
  const real = (file: string) => (file === '' ? '' : (realOrNull(file) ?? file));
  const at = (list: readonly RawDiagnostic[]) => list.map((d) => ({ ...d, file: real(d.file) }));
  const [built, typed] = [at(compiler), at(types)];
  const reported = new Set([...built, ...typed].map((d) => d.file));
  const kept = layer.refused.filter(({ d, kind, raw, parsed }) => {
    const file = real(d.file);
    const sameLine = (o: RawDiagnostic) => o.file === file && o.line === d.line;
    if (kind === 'server') return !built.some((o) => o.code === d.code && sameLine(o));
    // The compiler's own place is in the text its plugin made: where it found no line for it, the words are enough.
    if (built.some((o) => o.file === file && o.message === raw && (o.line === d.line || o.line === 0))) return false;
    if (kind === 'link') return !typed.some(sameLine);
    if (kind === 'syntax') return !(reported.has(file) && (!parsed || [...built, ...typed].some(sameLine)));
    return true;
  });
  layer.diagnostics.splice(layer.refusedAt, 0, ...kept.map(({ d }) => d));
  for (const u of layer.unparsed) if (!reported.has(real(u.file))) layer.info.push(uncheckedFileInfo(u.file, u.line, u.column, ctx));
  layer.refused = [];
  layer.unparsed = [];
}

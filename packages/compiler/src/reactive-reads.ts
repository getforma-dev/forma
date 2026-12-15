/**
 * Forma Compiler - A signal read once in a reactive position (BUILD-304, FORMA-385)
 *
 * A Forma component runs once. `<p>{count()}</p>` calls the getter while the
 * component builds its tree, so the paragraph holds the first value and never
 * changes; `<p>{() => count()}</p>` hands core a function it re-runs in an
 * effect. Agents with React habits write the first form all the time.
 *
 * The SSR walk reports through the page's collector (esbuild-ssr-plugin.ts).
 * {@link analyzeReactiveReadsFrom} is the same analysis for a browser-mode
 * (`ssr: false`) entry: `@getforma/build` runs it on every such entry whenever
 * the compiler is installed, so browser builds are checked too. It parses the
 * authored source (no JSX lowering, no IR), so positions are the author's.
 *
 * A component that a parent's function child renders
 * (`{() => tab() === 'a' ? <Panel /> : null}`) is still judged (D33): core
 * calls it inside that effect, so its text does change, but only because the
 * parent recreates the component's DOM on every change.
 *
 * No false positives is the contract, so every condition below is a proof,
 * and anything not proved is left alone:
 *
 * 1. The call has no arguments and its callee is a provably mutable getter
 *    (D44) this file binds, the creator imported from `@getforma/core` or
 *    `formajs` (the same authentication the rest of the compiler uses), the
 *    binding `const` and never reassigned:
 *    (a) `const [x, setX] = createSignal(…)`, the setter bound in the same
 *        destructuring; or
 *    (b) `const x = createMemo(…)` / `createComputed(…)` whose callback body
 *        directly calls a getter of kind (a).
 *    A signal with no bound setter can never change, so reading it once is
 *    exact. A call of any other function, a getter imported from another
 *    module, a shadowed name, or a memo over props or other memos is not
 *    judged.
 * 2. The call is itself the JSX child expression (`{count()}`) or the value of
 *    a non-event attribute of an intrinsic element (`class={cls()}`), or the
 *    same as `h('tag', { class: cls() }, count())` with core's `h`. Attributes
 *    named `on*` are handlers; `ref`, `key` and `children` are not reactive
 *    attributes; children and props of a component are the component's to use.
 * 3. Every function around the call runs once: a component (a function
 *    declaration, or a `const` function, named with a capital letter; or an
 *    anonymous default export) or the callback of core's `mount`. Module scope
 *    runs once too. A read inside any other function (a reactive child
 *    `() => <p>{count()}</p>`, which core re-runs in an effect, a lowercase
 *    helper, a createShow branch, a list row) is not judged.
 *
 * Verified by: packages/compiler/tests/reactive-reads.test.ts
 * Verified by: packages/compiler/tests/diagnostics-conformance.test.ts > "BUILD-304"
 */

import { parse, type ParserPlugin } from '@babel/parser';
import _traverse, { type Binding, type NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { dirname, extname } from 'node:path';

import { neverReassigned } from './binding';
import { makeDiagnostic, type Diagnostic } from './diagnostics.js';
import { resolveFilePath } from './module-loader.js';
import { readSourceFile } from './source-snapshot.js';

const traverse = (typeof _traverse === 'function' ? _traverse : (_traverse as any).default) as typeof _traverse;

export const REACTIVE_READ_CODE = 'BUILD-304';

const CORE_SOURCES = new Set(['@getforma/core', 'formajs']);
const MEMO_CREATORS = new Set(['createMemo', 'createComputed']);
const NOT_REACTIVE_ATTRIBUTES = new Set(['ref', 'key', 'children']);
const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs']);
/**
 * A bound on one entry's module graph; an app past it is still checked up to
 * it, and the rest is not checked, without a note (documented in subset.md's
 * BUILD-304 section: a note would need a new catalogue code).
 */
const MAX_GRAPH_FILES = 5000;

/** One finding, located in the authored source (1-based line and column). */
export interface ReactiveReadFinding {
  line: number;
  column: number;
  /** The specific report, given where it happened (`file:line:column`). */
  text: (where: string) => string;
}

// ---------------------------------------------------------------------------
// Proofs
// ---------------------------------------------------------------------------

function importedName(node: t.ImportSpecifier): string {
  return t.isIdentifier(node.imported) ? node.imported.name : node.imported.value;
}

/** The core export a callee names, when it is a constant, non-type named import from core. */
function coreImport(callee: t.Node, scope: NodePath['scope']): string | undefined {
  if (!t.isIdentifier(callee)) return undefined;
  const binding = scope.getBinding(callee.name);
  const declaration = binding?.path.node;
  if (!neverReassigned(binding) || !t.isImportSpecifier(declaration) || declaration.importKind === 'type') return undefined;
  const owner = binding.path.parentPath?.node;
  if (!t.isImportDeclaration(owner) || owner.importKind === 'type' || !CORE_SOURCES.has(owner.source.value)) return undefined;
  return importedName(declaration);
}

function unwrap(node: t.Node): t.Node {
  let current = node;
  while (t.isTSAsExpression(current) || t.isTSSatisfiesExpression(current) || t.isTSNonNullExpression(current)
    || t.isParenthesizedExpression(current)) current = current.expression;
  return current;
}

/** The creator call a `const` binding is declared by, with its core export name, when the binding is never reassigned. */
function creatorOf(binding: Binding | undefined): { declarator: NodePath<t.VariableDeclarator>; creator: string } | undefined {
  if (!neverReassigned(binding)) return undefined;
  const declarator = binding.path;
  if (!declarator.isVariableDeclarator() || !declarator.node.init) return undefined;
  const owner = declarator.parentPath?.node;
  if (!t.isVariableDeclaration(owner) || owner.kind !== 'const') return undefined;
  const init = unwrap(declarator.node.init);
  if (!t.isCallExpression(init)) return undefined;
  const creator = coreImport(init.callee, declarator.scope);
  return creator ? { declarator, creator } : undefined;
}

/**
 * A provably mutable signal getter (D44): `const [count, setCount] = createSignal(…)`,
 * the setter bound to a name in the same destructuring. Without a bound setter
 * (`const [count] = …`, `const [count, ] = …`) nothing can ever change the
 * value, so a one-time read is exact and is not judged.
 */
function isMutableSignal(binding: Binding | undefined): boolean {
  const found = creatorOf(binding);
  if (!found || found.creator !== 'createSignal') return false;
  const id = found.declarator.node.id;
  return t.isArrayPattern(id) && id.elements[0] === binding!.identifier && t.isIdentifier(id.elements[1]);
}

/**
 * The callback of a memo or computed calls a mutable signal getter directly:
 * in its own body, not in a function nested inside it, the callee resolving
 * to a binding {@link isMutableSignal} proves.
 */
function memoReadsMutableSignal(declarator: NodePath<t.VariableDeclarator>): boolean {
  let init: NodePath = declarator.get('init') as NodePath;
  while (init.isTSAsExpression() || init.isTSSatisfiesExpression() || init.isTSNonNullExpression() || init.isParenthesizedExpression()) {
    init = init.get('expression') as NodePath;
  }
  if (!init.isCallExpression()) return false;
  const callback = init.get('arguments')[0];
  if (!callback || (!callback.isArrowFunctionExpression() && !callback.isFunctionExpression())) return false;
  let found = false;
  const check = (call: NodePath<t.CallExpression>) => {
    const callee = call.node.callee;
    if (t.isIdentifier(callee) && isMutableSignal(call.scope.getBinding(callee.name))) found = true;
  };
  const body = callback.get('body') as NodePath;
  if (body.isCallExpression()) check(body);
  body.traverse({
    Function(inner) { inner.skip(); },
    CallExpression(call) { if (!found) check(call); },
  });
  return found;
}

/**
 * `'signal'` or `'memo'` when the binding is provably a mutable core getter
 * (D44), else undefined: a signal whose setter is bound, or a memo/computed
 * whose callback directly calls such a signal. Any other getter cannot be
 * proved to change, so it is not judged.
 */
function getterKind(binding: Binding | undefined): 'signal' | 'memo' | undefined {
  if (isMutableSignal(binding)) return 'signal';
  const found = creatorOf(binding);
  if (!found || !MEMO_CREATORS.has(found.creator) || found.declarator.node.id !== binding!.identifier) return undefined;
  return memoReadsMutableSignal(found.declarator) ? 'memo' : undefined;
}

function isIntrinsicJsxName(name: t.JSXOpeningElement['name']): boolean {
  return t.isJSXIdentifier(name) && /^[a-z]/.test(name.name);
}

function attributeName(name: t.JSXAttribute['name']): string {
  return t.isJSXIdentifier(name) ? name.name : `${name.namespace.name}:${name.name.name}`;
}

function isReactiveAttributeName(name: string): boolean {
  return !/^on/i.test(name) && !NOT_REACTIVE_ATTRIBUTES.has(name);
}

/** The key of a non-computed object property, when it is a plain name. */
function propertyName(node: t.ObjectProperty): string | undefined {
  if (node.computed) return undefined;
  if (t.isIdentifier(node.key)) return node.key.name;
  if (t.isStringLiteral(node.key)) return node.key.value;
  return undefined;
}

/** `h('tag', …)` with core's `h` and a literal intrinsic tag. */
function isIntrinsicHCall(path: NodePath | null): path is NodePath<t.CallExpression> {
  if (!path || !path.isCallExpression()) return false;
  const tag = path.node.arguments[0];
  return coreImport(path.node.callee, path.scope) === 'h' && t.isStringLiteral(tag);
}

/** Where the read sits: a child, a named attribute, or nowhere reactive. */
function reactivePosition(read: NodePath<t.CallExpression>): { kind: 'child' } | { kind: 'attribute'; name: string } | undefined {
  let path: NodePath = read;
  while (path.parentPath && (path.parentPath.isTSAsExpression() || path.parentPath.isTSSatisfiesExpression()
    || path.parentPath.isTSNonNullExpression() || path.parentPath.isParenthesizedExpression())) path = path.parentPath;
  const parent = path.parentPath;
  if (!parent) return undefined;

  if (parent.isJSXExpressionContainer()) {
    const holder = parent.parentPath;
    if (holder?.isJSXFragment()) return { kind: 'child' };
    if (holder?.isJSXElement()) return isIntrinsicJsxName(holder.node.openingElement.name) ? { kind: 'child' } : undefined;
    if (holder?.isJSXAttribute()) {
      const element = holder.parentPath;
      if (!element?.isJSXOpeningElement() || !isIntrinsicJsxName(element.node.name)) return undefined;
      const name = attributeName(holder.node.name);
      return isReactiveAttributeName(name) ? { kind: 'attribute', name } : undefined;
    }
    return undefined;
  }

  // h('p', props, …children): a child is an argument after the props.
  if (isIntrinsicHCall(parent)) {
    const index = parent.node.arguments.indexOf(path.node as t.Expression);
    return index >= 2 ? { kind: 'child' } : undefined;
  }
  // h('p', { class: cls() }, …): a value of the literal props object.
  if (parent.isObjectProperty() && parent.node.value === path.node) {
    const props = parent.parentPath;
    const call = props?.parentPath ?? null;
    if (!props?.isObjectExpression() || !isIntrinsicHCall(call) || call.node.arguments[1] !== props.node) return undefined;
    const name = propertyName(parent.node);
    return name !== undefined && isReactiveAttributeName(name) ? { kind: 'attribute', name } : undefined;
  }
  return undefined;
}

/** A function the run-once model covers: a component, or core's mount callback. */
function runsOnce(fn: NodePath<t.Function>): boolean {
  const node = fn.node;
  const parent = fn.parentPath;
  if (t.isFunctionDeclaration(node)) {
    if (node.id) return /^[A-Z]/.test(node.id.name);
    return !!parent?.isExportDefaultDeclaration();
  }
  if (!t.isArrowFunctionExpression(node) && !t.isFunctionExpression(node)) return false;
  if (parent?.isExportDefaultDeclaration()) return true;
  if (parent?.isVariableDeclarator() && parent.node.init === node && t.isIdentifier(parent.node.id)) {
    const declaration = parent.parentPath;
    return declaration?.isVariableDeclaration() === true && declaration.node.kind === 'const' && /^[A-Z]/.test(parent.node.id.name);
  }
  if (parent?.isCallExpression() && parent.node.arguments[0] === node) return coreImport(parent.node.callee, parent.scope) === 'mount';
  return false;
}

function everyEnclosingFunctionRunsOnce(read: NodePath): boolean {
  for (let fn = read.getFunctionParent(); fn; fn = fn.parentPath?.getFunctionParent() ?? null) {
    if (!runsOnce(fn)) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// One file
// ---------------------------------------------------------------------------

interface FileAnalysis {
  findings: ReactiveReadFinding[];
  /** Relative specifiers this file imports or re-exports at runtime. */
  imports: string[];
}

function parserPlugins(filename: string): ParserPlugin[] {
  const ext = extname(filename).toLowerCase();
  return ext === '.ts' || ext === '.mts' || ext === '.cts' ? ['typescript'] : ['typescript', 'jsx'];
}

function analyzeFile(source: string, filename: string): FileAnalysis {
  let ast: t.File;
  try {
    ast = parse(source, { sourceType: 'module', plugins: parserPlugins(filename), errorRecovery: false });
  } catch {
    // A syntax error is the bundler's to report, with its own position.
    return { findings: [], imports: [] };
  }
  const findings: ReactiveReadFinding[] = [];
  const imports: string[] = [];
  const relative = (value: string) => { if (value.startsWith('.') || value.startsWith('/')) imports.push(value); };
  traverse(ast, {
    ImportDeclaration(path) { if (path.node.importKind !== 'type') relative(path.node.source.value); },
    ExportNamedDeclaration(path) { if (path.node.source && path.node.exportKind !== 'type') relative(path.node.source.value); },
    ExportAllDeclaration(path) { if (path.node.exportKind !== 'type') relative(path.node.source.value); },
    Import(path) {
      const call = path.parentPath;
      const first = call?.isCallExpression() ? call.node.arguments[0] : undefined;
      if (t.isStringLiteral(first)) relative(first.value);
    },
    CallExpression(path) {
      const { callee, arguments: args } = path.node;
      if (args.length > 0 || !t.isIdentifier(callee)) return;
      const kind = getterKind(path.scope.getBinding(callee.name));
      if (!kind) return;
      const position = reactivePosition(path);
      if (!position || !everyEnclosingFunctionRunsOnce(path)) return;
      const start = path.node.loc?.start;
      if (!start) return;
      const name = callee.name;
      const what = kind === 'signal' ? 'signal' : 'memo';
      findings.push({
        line: start.line,
        column: start.column + 1,
        text: position.kind === 'child'
          ? (where) => `${what} '${name}' is read once as a child: the component runs once, so {${name}()} renders its first value and never updates; write {() => ${name}()} (${where})`
          : (where) => `${what} '${name}' is read once as the value of '${position.name}': the component runs once, so ${position.name}={${name}()} keeps its first value; write ${position.name}={() => ${name}()} (${where})`,
      });
    },
  });
  return { findings, imports };
}

const fileCache = new Map<string, { source: string; analysis: FileAnalysis }>();

function analyzeCached(source: string, filename: string): FileAnalysis {
  const cached = fileCache.get(filename);
  if (cached && cached.source === source) return cached.analysis;
  const analysis = analyzeFile(source, filename);
  fileCache.set(filename, { source, analysis });
  return analysis;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** The findings of one file, located in its authored source. */
export function findReactiveReads(source: string, filename: string): ReactiveReadFinding[] {
  return analyzeCached(source, filename).findings;
}

function toDiagnostic(file: string, finding: ReactiveReadFinding): Diagnostic {
  return makeDiagnostic(REACTIVE_READ_CODE, file, finding.line, finding.column, finding.text(`${file}:${finding.line}:${finding.column}`));
}

/**
 * BUILD-304 for one module's authored source, as coded diagnostics (file, line,
 * column, why, fix). Parse only: nothing is emitted and nothing is printed.
 * A source that does not parse has no findings; its bundler reports it.
 */
export function analyzeReactiveReads(source: string, filename: string): Diagnostic[] {
  return findReactiveReads(source, filename).map((finding) => toDiagnostic(filename, finding));
}

/**
 * Every module an entry reaches through relative imports, re-exports and
 * literal dynamic imports, with its findings. Package imports are not
 * followed. Reads go through the active source snapshot when one is open, so
 * the SSR walk judges the bytes it compiles.
 */
export function reactiveReadsFrom(entry: string): Array<{ file: string; findings: ReactiveReadFinding[] }> {
  const seen = new Set<string>();
  const queue = [entry];
  const results: Array<{ file: string; findings: ReactiveReadFinding[] }> = [];
  while (queue.length > 0 && seen.size < MAX_GRAPH_FILES) {
    const file = queue.shift()!;
    if (seen.has(file)) continue;
    seen.add(file);
    let source: string;
    try { source = readSourceFile(file); } catch { continue; }
    const analysis = analyzeCached(source, file);
    if (analysis.findings.length) results.push({ file, findings: analysis.findings });
    for (const specifier of analysis.imports) {
      const resolved = resolveFilePath(dirname(file), specifier);
      if (!resolved || seen.has(resolved) || /[\\/]node_modules[\\/]/.test(resolved)) continue;
      if (!SOURCE_EXTENSIONS.has(extname(resolved).toLowerCase())) continue;
      queue.push(resolved);
    }
  }
  return results;
}

/**
 * {@link analyzeReactiveReads} over an entry and every module it reaches
 * through relative imports: the pass meant for a browser-mode
 * (`ssr: false`) entry.
 */
export function analyzeReactiveReadsFrom(entry: string): Diagnostic[] {
  return reactiveReadsFrom(entry).flatMap(({ file, findings }) => findings.map((finding) => toDiagnostic(file, finding)));
}

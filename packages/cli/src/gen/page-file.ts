// A page's entry file as `forma add island` edits it: where its island goes,
// is registered and is imported. The file is read with @babel/parser, never
// by a pattern over its text, and what does not have the one shape the
// templates and the recipes teach is refused with what it lacks: one mount of
// a function, whose page is one element.

import { parse } from '@babel/parser';

// Babel's own node types are loose where this file only looks at shapes.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = any;

/** Where the edits of one island go; offsets in the file's text. */
export interface PageFile {
  /** The file's own name for a name of @getforma/core that it imports. */
  core: ReadonlyMap<string, string>;
  /** Where a name joins the import that brings `mount`: after its last name. */
  lastImport: { start: number; end: number };
  /** The activateIslands literal: after its last member, or between its braces. Null when the file registers none. */
  islands: { lastMember: { start: number; end: number } } | { braces: { start: number; end: number } } | null;
  /** The end of the page component's statement; null where the page stands in the mount call itself. */
  component: number | null;
  /** The start of the mount statement, or of the comment right above it. */
  mount: number;
  /** The page's root element: its closing tag, and the start of its last child that is no text. */
  root: { close: number; lastChild: number | null };
  /** Whether the file declares a navigation outlet, as a router layout does. */
  outlet: boolean;
  /** Every name that stands in the file. */
  names: ReadonlySet<string>;
}

/** What a file lacks of the shape, as the end of a sentence about it: `hands no function to mount`. */
export class NotThisShape extends Error {}

const lacks = (what: string): never => {
  throw new NotThisShape(what);
};

const CORE = '@getforma/core';

/** Every node under `root`; with `into`, only under those it lets in. */
function* walk(root: Node, into: (node: Node) => boolean = () => true): Generator<Node> {
  const stack: Node[] = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    yield node;
    if (node !== root && !into(node)) continue;
    for (const [key, value] of Object.entries(node)) {
      if (key === 'loc' || key.endsWith('Comments') || value === null || typeof value !== 'object') continue;
      for (const child of Array.isArray(value) ? value : [value]) if (typeof child?.type === 'string') stack.push(child);
    }
  }
}

/** An expression without the casts TypeScript puts around it. */
function bare(node: Node): Node {
  while (node && ['TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'TSTypeAssertion', 'ParenthesizedExpression'].includes(node.type)) node = node.expression;
  return node;
}

const isFunction = (node: Node): boolean => /^(FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/.test(node?.type ?? '');

/** The one expression a function returns; null when it returns none, or may return another. */
function returned(fn: Node): Node | null {
  if (fn.body.type !== 'BlockStatement') return bare(fn.body);
  const returns = [...walk(fn.body, (node) => !isFunction(node) && !/^(Class|Object|ClassPrivate)/.test(node.type))].filter((node) => node.type === 'ReturnStatement');
  return returns.length === 1 && fn.body.body.includes(returns[0]) ? bare(returns[0].argument) : null;
}

/** The functions the file declares at its top level, by name, each with its statement. */
function topFunctions(body: readonly Node[]): Map<string, { fn: Node; statement: Node }> {
  const found = new Map<string, { fn: Node; statement: Node }>();
  for (const statement of body) {
    const decl = /^Export(Named|Default)Declaration$/.test(statement.type) ? statement.declaration : statement;
    if (decl?.type === 'FunctionDeclaration' && decl.id) found.set(decl.id.name, { fn: decl, statement });
    if (decl?.type !== 'VariableDeclaration') continue;
    for (const d of decl.declarations) {
      const fn = bare(d.init);
      if (d.id.type === 'Identifier' && isFunction(fn)) found.set(d.id.name, { fn, statement });
    }
  }
  return found;
}

/** The component an expression is, when it is nothing else: `Page(...)` or `<Page ... />`. */
function componentNamed(expr: Node): string | null {
  if (expr?.type === 'CallExpression' && expr.callee.type === 'Identifier') return expr.callee.name;
  if (expr?.type !== 'JSXElement' || expr.children.some((c: Node) => c.type !== 'JSXText' || c.value.trim() !== '')) return null;
  const { name } = expr.openingElement;
  return name.type === 'JSXIdentifier' && /^[A-Z]/.test(name.name) ? name.name : null;
}

function parsed(source: string, file: string): Node {
  return parse(source, { sourceType: 'module', plugins: /\.[cm]?ts$/i.test(file) ? ['typescript'] : ['typescript', 'jsx'] }).program;
}

/** The names that a file imports from @getforma/core as values, declaration by declaration. */
function coreImports(program: Node): Node[][] {
  return program.body
    .filter((decl: Node) => decl.type === 'ImportDeclaration' && decl.source.value === CORE && decl.importKind !== 'type')
    .map((decl: Node) => decl.specifiers.filter((s: Node) => s.type === 'ImportSpecifier' && s.importKind !== 'type'));
}

const importedName = (specifier: Node): string => specifier.imported.name ?? specifier.imported.value;

/** The calls of the function that the file calls `name`. */
function callsOf(nodes: readonly Node[], name: string | undefined): Node[] {
  return nodes.filter((node) => node.type === 'CallExpression' && node.callee.type === 'Identifier' && node.callee.name === name);
}

/** The islands that a file registers by name; none of a file that does not parse. */
export function registeredIslands(source: string, file: string): Set<string> {
  try {
    const program = parsed(source, file);
    const local = coreImports(program).flat().find((s) => importedName(s) === 'activateIslands')?.local.name as string | undefined;
    const members: Node[] = callsOf([...walk(program)], local).flatMap((call) => call.arguments[0]?.properties ?? []);
    return new Set(members.flatMap((p) => (p.type === 'ObjectProperty' && !p.computed ? [(p.key.name ?? p.key.value) as string] : [])));
  } catch {
    return new Set();
  }
}

/** Reads a page's entry file, or throws NotThisShape. */
export function readPageFile(source: string, file: string): PageFile {
  let program: Node;
  try {
    program = parsed(source, file);
  } catch (err) {
    const loc = (err as { loc?: { line: number; column: number } } | null)?.loc;
    return lacks(loc ? `does not parse at ${loc.line}:${loc.column + 1}` : 'does not parse');
  }
  const all = [...walk(program)];
  const names = new Set<string>(all.flatMap((node) => (node.type === 'Identifier' || node.type === 'JSXIdentifier' ? [node.name as string] : [])));
  const outlet = all.some((node) => node.type === 'JSXAttribute' && node.name.name === 'data-forma-outlet');

  const imports = coreImports(program);
  const core = new Map<string, string>(imports.flat().map((s) => [importedName(s), s.local.name]));
  const home = imports.find((named) => named.some((s) => importedName(s) === 'mount'));
  const mountName = core.get('mount');
  if (home === undefined || mountName === undefined) return lacks(`imports no mount from ${CORE}`);

  const mounts = callsOf(all, mountName);
  const statement = program.body.find((s: Node) => s.type === 'ExpressionStatement' && s.expression === mounts[0]);
  if (mounts.length !== 1 || statement === undefined) return lacks(mounts.length > 1 ? 'calls mount more than once' : 'has no mount(...) statement of its own');
  const functions = topFunctions(program.body);
  const handed = bare(mounts[0].arguments[0]);
  let component = handed?.type === 'Identifier' ? functions.get(handed.name) : undefined;
  const fn = isFunction(handed) ? handed : component?.fn;
  if (fn === undefined) return lacks('hands no function to mount');
  let name = component ? (handed.name as string) : null;
  let root = returned(fn);
  if (component === undefined) {
    const called = componentNamed(root);
    component = called === null ? undefined : functions.get(called);
    if (component) {
      name = called;
      root = returned(component.fn);
    }
  }
  if (root?.type === 'JSXFragment') return lacks("has a fragment as its page's root");
  if (root?.type !== 'JSXElement') return lacks('does not return one element as its page');
  const tag = root.openingElement.name;
  if (tag.type !== 'JSXIdentifier' || !/^[a-z]/.test(tag.name)) return lacks("has another component as its page's root");
  if (!root.closingElement) return lacks("has an element with no children as its page's root");

  const registers = callsOf(all, core.get('activateIslands'));
  let islands: PageFile['islands'] = null;
  if (registers.length > 1) return lacks('calls activateIslands more than once');
  if (registers.length === 1) {
    const literal = registers[0].arguments[0];
    const plain = literal?.type === 'ObjectExpression' && literal.properties.every((p: Node) => p.type === 'ObjectProperty' && !p.computed);
    if (!plain) return lacks('calls activateIslands with more than a list of names');
    const members: Node[] = literal.properties;
    if (name !== null && members.some((p) => p.value.type === 'Identifier' && p.value.name === name)) return lacks('registers its whole page as an island');
    const last = members.at(-1);
    islands = last ? { lastMember: { start: last.start, end: last.end } } : { braces: { start: literal.start + 1, end: literal.end - 1 } };
  }
  for (const needed of ['createSignal', 'activateIslands']) if (!core.has(needed) && names.has(needed)) return lacks(`uses the name ${needed} for another thing than ${CORE}'s`);

  // The comment that stands right above the mount belongs to it.
  const before = program.body[program.body.indexOf(statement) - 1];
  let mount: number = statement.start;
  let line: number = statement.loc.start.line;
  for (const c of [...(statement.leadingComments ?? [])].reverse()) {
    if (c.loc.end.line !== line - 1 || (before && c.loc.start.line <= before.loc.end.line)) break;
    mount = c.start;
    line = c.loc.start.line;
  }
  const children = root.children.filter((c: Node) => c.type !== 'JSXText');
  const lastName = home.at(-1);
  return {
    core,
    lastImport: { start: lastName.start, end: lastName.end },
    islands,
    component: component ? component.statement.end : null,
    mount,
    root: { close: root.closingElement.start, lastChild: children.at(-1)?.start ?? null },
    outlet,
    names,
  };
}

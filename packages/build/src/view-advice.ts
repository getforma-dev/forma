/**
 * @getforma/build: what the author of a catalog's view can do about `BUILD-610` and `BUILD-615` (FORMA-665).
 *
 * The compiler's words for the two are about a page, whose handler can work a value out, and a comparison is right there.
 * In a view each of those ways ends in `BUILD-610`: the server draws it from the settings alone. What is worked out is a
 * value under `derive`. This gives the lines for it, made from the expression that was refused. A list that is written in
 * another form than the one a view has is refused with four codes, and each of them gets that form.
 *
 * Verified by: packages/build/tests/view-advice.test.ts
 */
import { parse, type ParserOptions } from '@babel/parser';
import { readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { CompilerDiagnostic } from './diagnostics.js';

interface Node { type: string; start: number; end: number; loc: { start: { line: number; column: number } }; [key: string]: unknown }
const isNode = (value: unknown): value is Node => typeof (value as Node | null)?.type === 'string' && typeof (value as Node).start === 'number';
const childrenOf = (node: Node): Node[] => Object.values(node).flat().filter(isNode);
const within = (node: Node): Node[] => [node, ...childrenOf(node).flatMap(within)];

/** The diagnostic in words for a view. `catalog` is the catalog.ts that declares its component. */
export function forView(diagnostic: CompilerDiagnostic, catalog: string): CompilerDiagnostic {
  const { code, file, message } = diagnostic;
  if (!/^BUILD-61[0256]$/.test(code)) return diagnostic;
  const component = basename(file).replace(/\.tsx?$/, '');
  const view = read(diagnostic);
  const rows = view && listIn(view);
  if (rows !== undefined) return { ...diagnostic, message: withoutPageWays(message), fix: listAdvice(rows, file.endsWith('x'), catalog) };
  if (code === 'BUILD-612' || code === 'BUILD-616') return diagnostic;
  const given = view && valueFor(view, code, kindsIn(file, component));
  const { name, first, body, written } = given ?? { name: 'total', first: '0', body: '({ price, count }) => price * count', written: undefined };
  const said = (text: string): string => (given ? text : `such as ${text}`);
  return {
    ...diagnostic,
    message: withoutPageWays(message),
    fix: `The server draws a view from its settings and runs none of its script, so a view works nothing out. What is worked out is a value under \`derive\`. `
      + `In ${catalog}, give ${component} ${said(`\`derive: { ${name}: inPage(${first}) }\``)}, with inPage of '@getforma/a2ui/define'. `
      + `In ${basename(file)}, write ${said(`\`export const derive: ${component}Derive = { ${name}: ${body} };\``)}, with ${component}Derive of './generated/types'. Where there is a \`derive\` already, add the value to it. `
      + (written === undefined
        ? `Then the view reads \`() => props.${name}\`. For a row of a list the name has the list before it, as in \`'rows.${name}'\`, and the function gets the row after the settings. What is there or not is \`createShow(() => props.shown, () => ...)\`, over an action or a yes or no.`
        : `Then write \`props.${name}\` here in place of \`${written}\`.`),
  };
}

/** The end of the compiler's sentence has the ways that a page has. */
const withoutPageWays = (message: string): string => message.replace(/; (?:compare explicitly|pass |use a registered|use browserOnly)[^;]*$/, '');

/** The one form of a list in a view. `rows` is the setting that the refused list reads. */
function listAdvice(rows: string, hasMarkup: boolean, catalog: string): string {
  const row = hasMarkup ? '(<li>{() => row.name}</li> as HTMLElement)' : "h('li', null, () => row.name) as HTMLElement";
  return `A list in a view has one form: \`createList(() => props.${rows}, row => row.id, row => ${row})\`, with createList of '@getforma/core'. First a function that gives the rows, a setting that ${catalog} declares with \`rows('id', { ... })\`. `
    + `Then a function that gives the field which tells two rows apart, and last what one row draws, each written in the call itself and with a name for the row. \`id\` and \`name\` stand for fields of your rows. `
    + `A view draws the rows that it gets, in their order. To leave out what a row shows, work out a yes or no for each row under \`derive\`, as \`'${rows}.shown': inPage(false)\`, and write \`createShow(() => row.shown, () => ...)\` in the row.`;
}

/** The compiler prints each diagnostic as it finds it, in its words for a page. The build prints these two itself, in those for a view. */
export function withoutPageAdvice<T>(run: () => T): T {
  const { warn } = console;
  console.warn = (...args: unknown[]) => { if (!/^\s*IR: BUILD-61[05] /.test(String(args[0]))) warn.apply(console, args); };
  try { return run(); } finally { console.warn = warn; }
}

/** A view that was refused: its text, all of its nodes, and the expression at the place of the refusal, without the function around it. */
interface View { source: string; all: Node[]; at: number; node: Node | undefined }

function read({ file, line, column }: CompilerDiagnostic): View | undefined {
  const source = readFileSync(file, 'utf8');
  const plugins: ParserOptions['plugins'] = file.endsWith('x') ? ['typescript', 'jsx'] : ['typescript'];
  let all: Node[];
  try {
    all = within(parse(source, { sourceType: 'module', plugins }).program as unknown as Node);
  } catch {
    return undefined;
  }
  const at = source.split('\n').slice(0, line - 1).reduce((total, text) => total + text.length + 1, column - 1);
  const found = all.find(({ type, start }) => /(?:Expression|Literal)$/.test(type) && start === at);
  return { source, all, at, node: found && bodyOf(found) };
}

const bodyOf = (node: Node): Node => (node.type === 'ArrowFunctionExpression' ? node.body as Node : node);
const callsOf = (all: readonly Node[], name: string): Node[] => all.filter(({ type, callee }) => type === 'CallExpression' && (callee as Node).name === name);
const argumentsOf = (call: Node): Node[] => call.arguments as Node[];
const holds = (node: Node, at: number): boolean => node.start <= at && at < node.end;
/** The settings that an expression reads, as `props.name`. */
const settingsIn = (parts: readonly Node[]): Node[] => parts.filter(({ type, object, property, computed }) => /^(?:Optional)?MemberExpression$/.test(type) && !computed && isNode(object) && object.name === 'props' && isNode(property));
const nameOf = ({ property }: Node): string => String((property as Node).name);

/** The setting that a list reads, where the refusal is about the form of the list and not about what one of its rows draws. */
function listIn({ all, at, node }: View): string | undefined {
  const isMap = node?.type === 'CallExpression' && (node.callee as Node).type === 'MemberExpression' && ((node.callee as Node).property as Node).name === 'map'
    && argumentsOf(node).flatMap(within).some(({ type }) => type === 'JSXElement');
  const list = isMap ? node : callsOf(all, 'createList').filter(call => holds(call, at)).at(-1);
  if (!list) return undefined;
  const row = isMap ? undefined : argumentsOf(list)[2];
  if (row && /Function/.test(row.type) && holds(row, at)) return undefined;
  const [setting] = settingsIn(within(list));
  return setting ? nameOf(setting) : 'rows';
}

/** For each setting and value of the component, what the server writes until the script runs, by the types that the build wrote. */
function kindsIn(file: string, component: string): Map<string, string> {
  const types = readFileSync(join(dirname(file), 'generated/types.ts'), 'utf8');
  const [, body = ''] = new RegExp(`^export interface ${component}Props \\{([^]*?)^\\}`, 'm').exec(types) ?? [];
  return new Map([...body.matchAll(/^ {2}(\w+)\??: (?:(string|'[^;]*')|(number)|(boolean));/gm)].map(([, name, text, number]) => [name!, text ? "''" : number ? '0' : 'false']));
}

/** The value to work out in place of the expression that was refused, or nothing where its settings alone do not give it. */
function valueFor({ source, all, at, node: refused }: View, code: string, kinds: ReadonlyMap<string, string>): { name: string; first: string; body: string; written: string } | undefined {
  // All of a condition is one yes or no, whatever part of it was refused. Anywhere else a ternary is refused for its test, and begins where that does.
  const condition = callsOf(all, 'createShow').flatMap(call => argumentsOf(call).slice(0, 1)).filter(each => holds(each, at)).map(bodyOf).at(-1);
  const isCondition = condition !== undefined || code === 'BUILD-615';
  const node = condition ?? (isCondition && refused?.type === 'ConditionalExpression' ? refused.test as Node : refused);
  if (!node || node.type === 'BlockStatement') return undefined;

  const parts = within(node), settings = settingsIn(parts);
  const names = [...new Set(settings.map(nameOf))];
  // A row of a list, or anything else that the view holds, is not there where the value is worked out.
  const local = new Set(all.filter(({ type }) => /Function/.test(type)).flatMap(each => [...within(each).filter(({ type }) => type === 'VariableDeclarator').map(({ id }) => id), ...(each.params as unknown[])])
    .filter(isNode).flatMap(within).flatMap(({ type, name }) => (type === 'Identifier' ? [name] : [])));
  const own = new Set(settings.map(({ object }) => object as Node));
  const isClosed = parts.every(part => !/^JSX/.test(part.type) && (part.type !== 'Identifier' || own.has(part) || names.includes(String(part.name)) || !local.has(part.name)));
  if (names.length === 0 || !isClosed) return undefined;

  const first = firstOf(node, kinds);
  // A yes or no is no text, and as the child of an element it is refused again (BUILD-614).
  if (!isCondition && first === 'false' && all.some(each => childrenIn(each).some(child => bodyOf(child) === node))) return undefined;

  const written = source.slice(node.start, node.end);
  const bare = [...settings].sort((a, b) => b.start - a.start).reduce((text, each) => text.slice(0, each.start - node.start) + nameOf(each) + text.slice(each.end - node.start), written);
  const [name = ''] = names;
  const isPlain = /^[\w.]+$/.test(bare), isYesOrNo = first === 'false' && /^(?:Unary|Binary)Expression$/.test(node.type);
  return {
    name: isCondition && isPlain ? `has${name.slice(0, 1).toUpperCase()}${name.slice(1)}` : `${name}Value`,
    first: isCondition ? 'false' : first ?? "''",
    body: `({ ${names.join(', ')} }) => ${!isCondition || isYesOrNo ? bare : isPlain ? `!!${bare}` : `!!(${bare})`}`,
    written,
  };
}

/** What stands between the tags of an element, in markup or in a call of `h`. */
function childrenIn(node: Node): Node[] {
  if (node.type === 'CallExpression') return (node.callee as Node).name === 'h' ? argumentsOf(node).slice(2) : [];
  return /^JSX(?:Element|Fragment)$/.test(node.type) ? (node.children as Node[]).flatMap(({ expression }) => (isNode(expression) ? [expression] : [])) : [];
}

/** What the server writes until the script of the page runs: of the kind that the expression gives, as far as it can be read there. */
function firstOf(node: Node, kinds: ReadonlyMap<string, string>): string | undefined {
  const { type, operator } = node, of = (part: string): string | undefined => firstOf(node[part] as Node, kinds);
  if (/^TS\w+Expression$/.test(type)) return of('expression');
  if (type === 'BooleanLiteral' || (type === 'UnaryExpression' && operator === '!')) return 'false';
  if (type === 'NumericLiteral' || type === 'UnaryExpression') return '0';
  if (type === 'ConditionalExpression') return of('consequent');
  if (type === 'LogicalExpression') return of('right');
  if (type === 'BinaryExpression') return /^(?:[=!]==?|[<>]=?|in|instanceof)$/.test(String(operator)) ? 'false' : operator === '+' && [of('left'), of('right')].includes("''") ? "''" : '0';
  if (/^(?:Optional)?MemberExpression$/.test(type)) return settingsIn([node]).length > 0 ? kinds.get(nameOf(node)) : nameOf(node) === 'length' ? '0' : undefined;
  if (type === 'CallExpression') { const { type: kind, object, name } = node.callee as Node; return name === 'Number' || (kind === 'MemberExpression' && (object as Node).name === 'Math') ? '0' : "''"; }
  return "''";
}

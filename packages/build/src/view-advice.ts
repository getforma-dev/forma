/**
 * @getforma/build: what the author of a catalog's view can do about `BUILD-610` and `BUILD-615` (FORMA-665).
 *
 * The compiler's words for the two are about a page, whose handler can work a value out, and a comparison is right there.
 * In a view each of those ways ends in `BUILD-610`: the server draws it from the settings alone. What is worked out is a
 * value under `derive`. This gives the lines for it, made from the expression that was refused.
 *
 * Verified by: packages/build/tests/view-advice.test.ts
 */
import { parse, type ParserOptions } from '@babel/parser';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import type { CompilerDiagnostic } from './diagnostics.js';

interface Node { type: string; start: number; end: number; loc: { start: { line: number; column: number } }; [key: string]: unknown }
const isNode = (value: unknown): value is Node => typeof (value as Node | null)?.type === 'string' && typeof (value as Node).start === 'number';
const childrenOf = (node: Node): Node[] => Object.values(node).flat().filter(isNode);
const within = (node: Node): Node[] => [node, ...childrenOf(node).flatMap(within)];

/** The diagnostic in words for a view. `catalog` is the catalog.ts that declares its component. */
export function forView(diagnostic: CompilerDiagnostic, catalog: string): CompilerDiagnostic {
  const { code, file, message } = diagnostic;
  if (code !== 'BUILD-610' && code !== 'BUILD-615') return diagnostic;
  const component = basename(file).replace(/\.tsx?$/, '');
  const given = valueFor(diagnostic);
  const { name, first, body, written } = given ?? { name: 'total', first: '0', body: '({ price, count }) => price * count', written: undefined };
  const said = (text: string): string => (given ? text : `such as ${text}`);
  return {
    ...diagnostic,
    // The end of the compiler's sentence has the ways that a page has.
    message: message.replace(/; (?:compare explicitly|pass |use a registered|use browserOnly)[^;]*$/, ''),
    fix: `The server draws a view from its settings and runs none of its script, so a view works nothing out. What is worked out is a value under \`derive\`. `
      + `In ${catalog}, give ${component} ${said(`\`derive: { ${name}: inPage(${first}) }\``)}, with inPage of '@getforma/a2ui/define'. `
      + `In ${basename(file)}, write ${said(`\`export const derive: ${component}Derive = { ${name}: ${body} };\``)}, with ${component}Derive of './generated/types'. Where there is a \`derive\` already, add the value to it. `
      + (written === undefined
        ? `Then the view reads \`() => props.${name}\`. For a row of a list the name has the list before it, as in \`'rows.${name}'\`, and the function gets the row after the settings. What is there or not is \`createShow(() => props.shown, () => ...)\`, over an action or a yes or no.`
        : `Then write \`props.${name}\` here in place of \`${written}\`.`),
  };
}

/** The compiler prints each diagnostic as it finds it, in its words for a page. The build prints these two itself, in those for a view. */
export function withoutPageAdvice<T>(run: () => T): T {
  const { warn } = console;
  console.warn = (...args: unknown[]) => { if (!/^\s*IR: BUILD-61[05] /.test(String(args[0]))) warn.apply(console, args); };
  try { return run(); } finally { console.warn = warn; }
}

/** The value to work out in place of the expression that was refused, or nothing where its settings alone do not give it. */
function valueFor({ code, file, line, column }: CompilerDiagnostic): { name: string; first: string; body: string; written: string } | undefined {
  const source = readFileSync(file, 'utf8');
  const plugins: ParserOptions['plugins'] = file.endsWith('x') ? ['typescript', 'jsx'] : ['typescript'];
  let all: Node[];
  try {
    all = within(parse(source, { sourceType: 'module', plugins }).program as unknown as Node);
  } catch {
    return undefined;
  }
  const found = all.find(({ type, loc }) => /(?:Expression|Literal)$/.test(type) && loc.start.line === line && loc.start.column === column - 1);
  let node = found?.type === 'ArrowFunctionExpression' ? found.body as Node : found;
  // A condition is refused, and a ternary begins where its condition does.
  if (code === 'BUILD-615' && node?.type === 'ConditionalExpression') node = node.test as Node;
  if (!node || node.type === 'BlockStatement') return undefined;

  const parts = within(node);
  const settings = parts.filter(({ type, object, property, computed }) => /^(?:Optional)?MemberExpression$/.test(type) && !computed && isNode(object) && object.name === 'props' && isNode(property));
  const names = [...new Set(settings.map(({ property }) => String((property as Node).name)))];
  // A row of a list, or anything else that the view holds, is not there where the value is worked out.
  const local = new Set(all.filter(({ type }) => /Function/.test(type)).flatMap(each => [...within(each).filter(({ type }) => type === 'VariableDeclarator').map(({ id }) => id), ...(each.params as unknown[])])
    .filter(isNode).flatMap(within).flatMap(({ type, name }) => (type === 'Identifier' ? [name] : [])));
  const own = new Set(settings.map(({ object }) => object as Node));
  const isClosed = parts.every(part => !/^JSX/.test(part.type) && (part.type !== 'Identifier' || own.has(part) || names.includes(String(part.name)) || !local.has(part.name)));
  if (names.length === 0 || !isClosed) return undefined;

  const written = source.slice(node.start, node.end);
  const bare = [...settings].sort((a, b) => b.start - a.start).reduce((text, each) => text.slice(0, each.start - node.start) + String((each.property as Node).name) + text.slice(each.end - node.start), written);
  const [name = ''] = names, isCondition = code === 'BUILD-615';
  const isPlain = /^[\w.]+$/.test(bare);
  return {
    name: isCondition && isPlain ? `has${name.slice(0, 1).toUpperCase()}${name.slice(1)}` : `${name}Value`,
    first: isCondition ? 'false' : firstOf(node) ?? "''",
    body: `({ ${names.join(', ')} }) => ${isCondition ? (isPlain ? `!!${bare}` : `!!(${bare})`) : bare}`,
    written,
  };
}

/** What the server writes until the script of the page runs: of the kind that the expression gives, as far as it can be read there. */
function firstOf(node: Node): string | undefined {
  const { type, operator } = node, of = (part: string): string | undefined => firstOf(node[part] as Node);
  if (/^TS\w+Expression$/.test(type)) return of('expression');
  if (type === 'BooleanLiteral' || (type === 'UnaryExpression' && operator === '!')) return 'false';
  if (type === 'NumericLiteral' || type === 'UnaryExpression') return '0';
  if (type === 'ConditionalExpression') return of('consequent');
  if (type === 'LogicalExpression') return of('right');
  if (type === 'BinaryExpression') return /^(?:[=!]==?|[<>]=?|in|instanceof)$/.test(String(operator)) ? 'false' : operator === '+' && [of('left'), of('right')].includes("''") ? "''" : '0';
  // Of a setting alone the kind is not known here, and next to a number it is one.
  if (type === 'MemberExpression') return undefined;
  if (type === 'CallExpression') { const { type: kind, object, name } = node.callee as Node; return name === 'Number' || (kind === 'MemberExpression' && (object as Node).name === 'Math') ? '0' : "''"; }
  return "''";
}

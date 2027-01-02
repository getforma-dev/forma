/**
 * @getforma/build: what the build reads in a style sheet, the addresses of files and the cascade layers (FORMA-655).
 *
 * The bundler reads the sheets that a page imports. This reads the others, which the build joins as they are or takes
 * from Tailwind, and what the bundler does not say: a string in `image-set()`, and `@layer`. It reads the tokens of
 * CSS, so a comment or a string with `url(` or `@layer` in it is a comment or a string.
 *
 * Verified by: packages/build/tests/css-read.test.ts
 */

interface Token {
  /** `url` is the unquoted form, whole. `url("a.png")` is a word, a bracket and a string. */
  type: 'word' | 'at' | 'string' | 'url' | 'mark';
  /** Without escapes and quotes. */
  value: string;
  start: number;
  end: number;
}

// No group repeats once for each character: the address of a large `data:` picture would exhaust the engine's stack.
const IGNORED = /(?:\s+|\/\*[^]*?(?:\*\/|$))+/y;
const NAME = /(?:[-\w\u0080-\uffff]+|\\(?:[0-9a-f]{1,6}\s?|[^\n\r\f]))+/iy;
const STRING = /"[^"\\\n\r\f]*(?:\\[^][^"\\\n\r\f]*)*"?|'[^'\\\n\r\f]*(?:\\[^][^'\\\n\r\f]*)*'?/y;
const UNQUOTED = /\(\s*([^\s"'()\\]*(?:\\[^\n\r\f][^\s"'()\\]*)*)\s*\)/y;
const BROKEN = /\([^)]*\)?/y;
const QUOTED = /\(\s*["']/y;

const unescaped = (text: string): string => text.replace(/\\(?:([0-9a-f]{1,6})\s?|(\r\n|[^]))/gi, (_, hex: string | undefined, character: string) => {
  if (hex === undefined) return /[\n\r\f]/.test(character) ? '' : character;
  const point = parseInt(hex, 16);
  return point === 0 || point > 0x10ffff ? '\ufffd' : String.fromCodePoint(point);
});

function* tokens(css: string): Generator<Token> {
  let at = 0;
  const take = (pattern: RegExp): RegExpExecArray | null => {
    pattern.lastIndex = at;
    const match = pattern.exec(css);
    if (match) at = pattern.lastIndex;
    return match;
  };
  const follows = (pattern: RegExp): boolean => { pattern.lastIndex = at; return pattern.test(css); };
  while (take(IGNORED), at < css.length) {
    const start = at;
    const token = (type: Token['type'], value: string): Token => ({ type, value, start, end: at });
    let match = take(NAME);
    if (match) {
      const word = unescaped(match[0]);
      if (word.toLowerCase() !== 'url' || css[at] !== '(' || follows(QUOTED)) yield token('word', word);
      else if ((match = take(UNQUOTED))) yield token('url', unescaped(match[1]!));
      else take(BROKEN); // What a browser does with it: nothing, up to the bracket.
    } else if ((match = take(STRING))) yield token('string', unescaped(match[0].replace(/^(["'])([^]*?)\1?$/, '$2')));
    else if (css[at] === '@') {
      at++;
      yield token('at', unescaped(take(NAME)?.[0] ?? '').toLowerCase());
    } else {
      at++;
      yield token('mark', css[start]!);
    }
  }
}

export interface Address {
  /** `import` is what `@import` names, and `image` a bare string in `image-set()`. */
  kind: 'url' | 'image' | 'import';
  value: string;
  /** What to replace to say another address: a string with its quotes, or the whole of `url(a.png)`. */
  start: number;
  end: number;
}

/** The addresses of a sheet, in their order. Those in the condition of an at-rule, as of `@supports`, lead nowhere and are left out. */
export function addressesIn(css: string): Address[] {
  const found: Address[] = [];
  let open: string[] = [];
  let rule: string | undefined;
  let before: Token | undefined;
  for (const token of tokens(css)) {
    const { type, value, start, end } = token;
    if (type === 'at') rule = value;
    else if (type === 'mark') {
      if (value === '(') open.push(before?.type === 'word' && before.end === start ? before.value.toLowerCase() : '');
      else if (value === ')') open.pop();
      else if (/[{};]/.test(value)) { rule = undefined; open = []; }
    } else if (type !== 'word') {
      const isUrl = type === 'url' || open.at(-1) === 'url';
      if (rule === 'import') {
        found.push({ kind: 'import', value, start, end });
        rule = ''; // The rest of it is conditions.
      } else if (rule === undefined && (isUrl || /^(?:-webkit-)?image-set$/.test(open.at(-1) ?? ''))) {
        found.push({ kind: isUrl ? 'url' : 'image', value, start, end });
      }
    }
    before = token;
  }
  return found;
}

/** The line that an offset is on, counted from 1. */
export const lineAt = (css: string, offset: number): number => css.slice(0, offset).split('\n').length;

/** `css` with each address replaced by what `replace` gives for it, as CSS. */
export function withAddresses(css: string, replace: (address: Address) => string | undefined): string {
  let text = '', last = 0;
  for (const address of addressesIn(css)) {
    const replacement = replace(address);
    if (replacement === undefined) continue;
    text += css.slice(last, address.start) + replacement;
    last = address.end;
  }
  return text + css.slice(last);
}

/** The layers of a sheet by their first names: `a.b`, and a layer `b` inside of `a`, are of `a`. The name of one without a name is ''. */
export interface Layers {
  /** In the order in which they are first named. */
  named: string[];
  /** Those that hold a rule, here or in a sheet that `@import` puts into them. */
  filled: string[];
  /** What each `@layer a, b;` says. */
  orders: string[][];
}

export function layersIn(css: string): Layers {
  const named = new Set<string>(), filled = new Set<string>();
  const orders: string[][] = [];
  // For each open block, the outermost layer that it is in, '' for one without a name, or undefined.
  const blocks: (string | undefined)[] = [];
  let rule: string | undefined;
  let prelude: Token[] = [];
  /** The first name of each in `a.b, c`. */
  const names = (): string[] => [...new Set(prelude.flatMap(({ type, value }, i) => (type === 'word' && (i === 0 || prelude[i - 1]!.value === ',') ? [value] : [])))];
  for (const token of tokens(css)) {
    const { type, value } = token;
    const inside = blocks.at(-1);
    if (inside !== undefined && rule !== 'layer' && type !== 'at' && value !== '}') filled.add(inside);
    if (type === 'at') { rule = value; prelude = []; }
    else if (type !== 'mark' || !/[{};]/.test(value)) { if (rule !== undefined) prelude.push(token); }
    else {
      if (value === '{') {
        const [layer = ''] = rule === 'layer' ? names() : [];
        blocks.push(inside ?? (rule === 'layer' ? layer : undefined));
        if (rule === 'layer' && inside === undefined) named.add(layer);
      } else if (rule === 'layer' && inside === undefined) {
        const order = names();
        order.forEach(name => named.add(name));
        if (order.length > 0) orders.push(order);
      } else if (rule === 'import') {
        const layer = importedInto(prelude);
        if (layer !== undefined) { named.add(layer); filled.add(layer); }
      }
      if (value === '}') blocks.pop();
      rule = undefined;
    }
  }
  return { named: [...named], filled: [...filled], orders };
}

/** The first name of the layer that `@import "x.css" layer(a.b)` puts a sheet into, and '' for `layer` alone. */
function importedInto(prelude: readonly Token[]): string | undefined {
  let depth = 0;
  for (const [i, { type, value }] of prelude.entries()) {
    if (type === 'word' && depth === 0 && value.toLowerCase() === 'layer') return prelude[i + 1]?.value === '(' ? prelude[i + 2]?.value : '';
    if (type === 'mark') depth += value === '(' ? 1 : value === ')' ? -1 : 0;
  }
  return undefined;
}

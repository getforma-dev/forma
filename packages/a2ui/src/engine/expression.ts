// The template language of `formatString`: "Hello, ${/user/name}". It reads a template into parts and runs nothing.
import { A2uiError } from './errors.js';
import { MAX_EXPRESSION_LENGTH, MAX_EXPRESSION_NESTING, MAX_EXPRESSION_PARTS } from './limits.js';

/** One part of a template: a literal, or a binding or a call in the form a message has them. */
export type Part = string | number | boolean | null | { readonly '@path': string } | { readonly '@call': string; readonly args: Readonly<Record<string, Part>> };

/** A number as a template writes it, and as a text field may hold it. It reads any text in time in proportion to its length. */
export const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

const MARKER = /\\?\$\{/g;
const SPACE = /\s*/y;
const NUMERIC = /[+-]?\.?\d[\d.]*(?:e[+-]?\d*)?/iy;
const QUOTED = /'(?:[^'\\]|\\[^])*'|"(?:[^"\\]|\\[^])*"/y;
/** A path, a keyword, or the name of a function: what it is shows at its end. */
const WORD = /[\p{XID_Continue}@~/.-]+/uy;
const FUNCTION = /^@?[\p{XID_Start}_]\p{XID_Continue}*$/u;
const ARGUMENT = /[\p{XID_Start}_]\p{XID_Continue}*/uy;
const KEYWORDS: ReadonlyMap<string, boolean | null> = new Map([['true', true], ['false', false], ['null', null]]);
const ESCAPES: ReadonlyMap<string, string> = new Map([['n', '\n'], ['r', '\r'], ['t', '\t']]);

/**
 * The parts of a template, in order. `\${` is a literal `${`.
 *
 * Throws RECURSION_LIMIT_EXCEEDED for a template that is too long, has too many parts, or nests too deep, and
 * EXPRESSION_ERROR for one that cannot be read. Its time grows with the length of the template, whatever is in it.
 */
export function parseTemplate(template: string): Part[] {
  if (template.length > MAX_EXPRESSION_LENGTH) throw new A2uiError('RECURSION_LIMIT_EXCEEDED', `A template may have ${MAX_EXPRESSION_LENGTH} characters.`);
  let at = 0;
  const failure = (problem: string): A2uiError => new A2uiError('EXPRESSION_ERROR', `${problem} at character ${at} of a template.`);
  const tooDeep = (): A2uiError => new A2uiError('RECURSION_LIMIT_EXCEEDED', `Max recursion depth reached: a template may nest ${MAX_EXPRESSION_NESTING} levels.`);

  /** The text that `pattern` matches right here, which is then behind us. */
  const take = (pattern: RegExp): string | undefined => {
    pattern.lastIndex = at;
    const text = pattern.exec(template)?.[0];
    at += text?.length ?? 0;
    return text;
  };
  const skip = (character: string): boolean => {
    take(SPACE);
    if (template[at] !== character) return false;
    at += 1;
    return true;
  };

  /** What stands after `${`, up to its `}`. `level` counts the interpolations and the calls around it, and itself. */
  const interpolation = (level: number): Part => {
    if (level > MAX_EXPRESSION_NESTING) throw tooDeep();
    const part = expression(level);
    if (skip('}')) return part;
    throw failure(at < template.length ? 'Unexpected characters' : 'Unclosed interpolation');
  };

  const expression = (level: number): Part => {
    take(SPACE);
    if (template.startsWith('${', at)) {
      at += 2;
      return interpolation(level + 1);
    }
    const quoted = take(QUOTED);
    if (quoted !== undefined) return quoted.slice(1, -1).replace(/\\([^])/g, (_, character: string) => ESCAPES.get(character) ?? character);
    const numeric = take(NUMERIC);
    if (numeric !== undefined) {
      if (!NUMBER.test(numeric)) throw failure('Invalid number literal');
      const number = Number(numeric);
      if (!Number.isFinite(number)) throw failure('Number literal out of range');
      // -0 is 0.
      return number + 0;
    }
    const word = take(WORD);
    if (word === undefined) throw failure(at < template.length ? 'Unexpected characters' : 'Unclosed interpolation');
    if (skip('(')) return call(word, level);
    const keyword = KEYWORDS.get(word);
    return keyword === undefined ? { '@path': word } : keyword;
  };

  const call = (name: string, level: number): Part => {
    if (level > MAX_EXPRESSION_NESTING) throw tooDeep();
    if (!FUNCTION.test(name)) throw failure('Invalid function name');
    const args: [string, Part][] = [];
    while (!skip(')')) {
      const argument = take(ARGUMENT);
      if (argument === undefined && template[at] === ':') throw failure("Expected argument name before ':'");
      if (argument === undefined || !skip(':')) throw failure("Expected ':' after argument name");
      args.push([argument, expression(level + 1)]);
      if (skip(',')) continue;
      if (skip(')')) break;
      throw failure("Expected ',' or ')' after function arguments");
    }
    // Entries, so that an argument named __proto__ is an ordinary one.
    return { '@call': name, args: Object.fromEntries(args) };
  };

  const parts: Part[] = [];
  const add = (part: Part): void => {
    if (part === '' || part === null) return;
    if (parts.push(part) > MAX_EXPRESSION_PARTS) throw new A2uiError('RECURSION_LIMIT_EXCEEDED', `A template may have ${MAX_EXPRESSION_PARTS} parts.`);
  };
  let literal = '';
  while (at < template.length) {
    MARKER.lastIndex = at;
    const marker = MARKER.exec(template);
    literal += template.slice(at, marker?.index);
    at = marker === null ? template.length : MARKER.lastIndex;
    if (marker?.[0] === '\\${') literal += '${';
    else {
      add(literal);
      literal = '';
      if (marker !== null) add(interpolation(1));
    }
  }
  add(literal);
  return parts;
}

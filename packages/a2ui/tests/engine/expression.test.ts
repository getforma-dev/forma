import { describe, expect, it } from 'vitest';
import { worked } from '../../../ag-ui/tests/processor-time.js';
import { parseTemplate } from '../../src/engine/expression.js';
import { MAX_EXPRESSION_LENGTH, MAX_EXPRESSION_PARTS } from '../../src/engine/limits.js';

/** The code of the failure, or how many parts there are. */
function read(template: string): string | number {
  try {
    return parseTemplate(template).length;
  } catch (error) {
    return (error as { code: string }).code;
  }
}

describe('a template at a limit is read, and one past it is refused', () => {
  const nested = (depth: number): string => `${'${'.repeat(depth)}x${'}'.repeat(depth)}`;
  const calls = (depth: number): string => `\${${'f(a: '.repeat(depth)}1${')'.repeat(depth)}}`;
  const both = (depth: number): string => `\${${'f(a: ${'.repeat(depth)}x${'})'.repeat(depth)}}`;
  it.each([
    ['10,000 characters', 'x'.repeat(MAX_EXPRESSION_LENGTH), 'x'.repeat(MAX_EXPRESSION_LENGTH + 1)],
    ['1,000 parts', '${x}'.repeat(MAX_EXPRESSION_PARTS), '${x}'.repeat(MAX_EXPRESSION_PARTS + 1)],
    ['1,000 parts with text between them', 'a${x}'.repeat(MAX_EXPRESSION_PARTS / 2), `${'a${x}'.repeat(MAX_EXPRESSION_PARTS / 2)}!`],
    ['100 interpolations in each other', nested(100), nested(101)],
    ['100 calls in each other', calls(100), calls(101)],
    ['100 levels of both, with one more for the interpolation around them', both(49), both(50)],
  ])('%s', (_, at, past) => {
    expect(read(at)).toBeGreaterThan(0);
    expect(read(past)).toBe('RECURSION_LIMIT_EXCEEDED');
  });
});

it.each([
  ['an interpolation that never opens its value', '${'.repeat(4999)], ['a call that never ends', '${f(a: '.repeat(1400)], ['a text that never ends', `\${'${"\\'".repeat(4900)}`], ['digits without end', `\${${'1'.repeat(9900)}.1.1}`],
  ['a name without end', `\${${'a'.repeat(9900)}-()}`], ['blanks without end', `\${${' '.repeat(9900)}`], ['nothing in it', '${}'], ['an argument without a value', '${f(a: )}'], ['a quote of the other kind', `\${'a"}`], ['text behind a call', '${f() x}'],
])('%s ends with an error, soon', (_, template) => {
  // The fastest of three, because a busy machine may stop one of them for longer than the limit.
  const times = [0, 0, 0].map(() => {
    const start = worked();
    expect(read(template)).toMatch(/^(EXPRESSION_ERROR|RECURSION_LIMIT_EXCEEDED)$/);
    return worked() - start;
  });
  // It takes less than one. Work that grows with the square of 10,000 characters takes 50 on a fast machine.
  expect(Math.min(...times)).toBeLessThan(20);
});

it('a name that reaches an object\'s prototype is an ordinary argument', () => {
  const { args } = parseTemplate("${f(__proto__: 1, constructor: 'c')}")[0] as { args: object };
  expect([Object.entries(args), Object.getPrototypeOf(args)]).toEqual([[['__proto__', 1], ['constructor', 'c']], Object.prototype]);
});

it('a path, a system function and blanks are read as the standard writes them', () => {
  expect(parseTemplate('#${ @index( offset : 1 ) } of ${~x/a~1b} ${ /rows/0/@id }')).toEqual(['#', { '@call': '@index', args: { offset: 1 } }, ' of ', { '@path': '~x/a~1b' }, ' ', { '@path': '/rows/0/@id' }]);
  // What is not an interpolation is text: a dollar, a brace, a backslash.
  expect(parseTemplate('$5 {x} $${a} \\n \\\\${b} }')).toEqual(['$5 {x} $', { '@path': 'a' }, ' \\n \\${b} }']);
});

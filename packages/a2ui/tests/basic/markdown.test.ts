import { describe, expect, it } from 'vitest';
import { worked } from '../../../ag-ui/tests/processor-time.js';
import { MAX_NESTING, readMarkdown, type MarkdownElement } from '../../src/basic/markdown.js';

type Node = MarkdownElement | string;
const say = (node: Node): string => (typeof node === 'string' ? node.replaceAll('\n', '|') : `<${node.tag}${node.start === undefined ? '' : ` ${node.start}`}>${node.nodes.map(say).join('')}</${node.tag}>`);
const read = (text: string): string => readMarkdown(text, () => {}).map(say).join('');
const depth = (node: Node): number => (typeof node === 'string' ? 0 : 1 + Math.max(0, ...node.nodes.map(depth)));
const words = (node: Node): string => (typeof node === 'string' ? node : node.nodes.map(words).join(''));

describe('what is in the text', () => {
  it.each([
    ['*a* _b_ **c** __d__', '<p><em>a</em> <em>b</em> <strong>c</strong> <strong>d</strong></p>'],
    ['***a***', '<p><em><strong>a</strong></em></p>'],
    ['***a** b*', '<p><em><strong>a</strong> b</em></p>'],
    ['***a* b**', '<p><strong><em>a</em> b</strong></p>'],
    ['**a *b* c**', '<p><strong>a <em>b</em> c</strong></p>'],
    ['a `b *c*` d', '<p>a <code>b *c*</code> d</p>'],
    ['`` a`b `` and `` ` ``', '<p><code>a`b</code> and <code>`</code></p>'],
    ['# One #\n### Three\ntext', '<h1>One</h1><h3>Three</h3><p>text</p>'],
    ['one\ntwo\n\nthree', '<p>one|two</p><p>three</p>'],
    ['- a\n* b\n+ c', '<ul><li>a</li><li>b</li><li>c</li></ul>'],
    ['3. c\n4) d', '<ol 3><li>c</li><li>d</li></ol>'],
    ['1. a\n\n2. b\n\n   more\n\nout', '<ol><li>a</li><li>b<p>more</p></li></ol><p>out</p>'],
    ['- a\n  - b\n    1. c\n- d', '<ul><li>a<ul><li>b<ol><li>c</li></ol></li></ul></li><li>d</li></ul>'],
    ['- a\n1. b', '<ul><li>a</li></ul><ol><li>b</li></ol>'],
    ['```js\n*a*\n\n# b\n```\nc', '<pre><code>*a*||# b</code></pre><p>c</p>'],
    ['~~~\nnever closed', '<pre><code>never closed</code></pre>'],
    ['a\r\nb\rc', '<p>a|b|c</p>'],
  ])('%j', (text, expected) => { expect(read(text)).toBe(expected); });
});

describe('what is only text', () => {
  it.each([
    ['2 * 3 * 4', '2 * 3 * 4'], ['snake_case_name', 'snake_case_name'], ['\\*a\\* \\`b\\`', '*a* `b`'], ['a ** b', 'a ** b'], ['`a', '`a'], ['#a', '#a'], ['####### a', '####### a'], ['-a', '-a'],
    ['[ ] [a] ![b', '[ ] [a] ![b'], ['[a] (b)', '[a] (b)'], ['[a](b c)', '[a](b c)'], ['C:\\new', 'C:\\new'], ['a\\', 'a\\'],
    ['<b onclick="x()">a</b> &amp;', '<b onclick="x()">a</b> &amp;'], ['<https://example.com>', '<https://example.com>'],
  ])('%j', (text, expected) => { expect(read(text)).toBe(`<p>${expected}</p>`); });

  it('marks that do not match, as CommonMark has them', () => {
    expect(read('**a *b** c*')).toBe('<p><em><em>a <em>b</em></em> c</em></p>');
    expect(read('*a **b*')).toBe('<p>*a *<em>b</em></p>');
    expect(read('**a* b*')).toBe('<p><em><em>a</em> b</em></p>');
    expect([read('**a*'), read('*a**')]).toEqual(['<p>*<em>a</em></p>', '<p><em>a</em>*</p>']);
  });
});

it('a link is its words and a picture its description, and no address is left', () => {
  for (const address of ['https://example.com', 'javascript:alert(1)', 'data:text/html,<b>', 'x(y)z', 'https://example.com "a title"', '']) {
    expect(read(`a [b *c*](${address}) ![d](${address}) e`), address).toBe('<p>a b <em>c</em> d e</p>');
  }
  expect(read('[![a](b)](c)')).toBe('<p>a</p>');
});

describe('a text without measure', () => {
  const many = (part: string, times = 100_000 / part.length): string => part.repeat(times);
  const ticks = Array.from({ length: 440 }, (_, index) => '`'.repeat(index + 1)).join(' ');
  it.each(Object.entries({
    stars: many('*'), 'open emphasis': many('*a '), 'open strong': many('**a '), 'shut emphasis': many('a* '), mixed: many('*a_b'), brackets: many('['), 'brackets and shut emphasis': many('[', 50_000) + many('a* ', 16_000), 'half links': many('[a]('), 'link of brackets': `](${many('()')}`,
    'link titles': many('[a](b "'), ticks, spaces: `#${many(' ')}`, 'closing marks': `# ${many('#')}x`, items: many('- '), backslashes: many('\\'), lines: many('\n'), returns: many('\r'), digits: many('1'), code: `\`${many(' ')}x\``, fences: many('```\n'),
  }))('is read in a time that is in proportion: %s', (_, text) => {
    const start = worked();
    readMarkdown(text, () => {});
    expect(worked() - start).toBeLessThan(500);
  });

  it('never nests deeper than its bounds, and loses no word', () => {
    const marks = Array.from({ length: 50 }, (_, index) => (index % 2 === 0 ? '*' : '**')).join('a ');
    const [text] = readMarkdown(`${marks}x`, () => {});
    expect(depth(text!)).toBe(1);
    const lists = readMarkdown(Array.from({ length: 50 }, (_, index) => `${'  '.repeat(index)}- ${index}`).join('\n'), () => {});
    expect(depth(lists[0]!)).toBe(MAX_NESTING * 2);
    expect(words(lists[0]!)).toBe(Array.from({ length: 50 }, (_, index) => index).join(''));
    const [closed] = readMarkdown(`${'*a **b '.repeat(20)}c${'*'.repeat(60)}`, () => {});
    expect(depth(closed!)).toBe(MAX_NESTING + 1);
    expect(words(closed!).replaceAll('*', '')).toBe(`${'a b '.repeat(20)}c`);
  });

  it('is given up when whoever counts the elements has had enough', () => {
    let made = 0;
    expect(() => readMarkdown(many('- a\n'), () => { if (++made > 10) throw new Error('enough'); })).toThrow('enough');
    expect(made).toBe(11);
  });
});

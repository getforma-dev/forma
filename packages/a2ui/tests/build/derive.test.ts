import { expect, it } from 'vitest';
import { evaluate, type Source } from '../../src/build/derive.js';
import { when } from '../../src/define.js';

const refuse = (message: string): never => { throw new Error(message); };

it('a rule over a true or false that may be absent has an answer for each of the three', async () => {
  const fields = new Map<string, Source>([['open', { type: { kind: 'boolean' }, absent: true }]]);
  const { expression } = evaluate('rows.word', when('rows.open', { true: 'yes', false: 'no' }), new Map(), { list: 'rows', key: 'id', fields }, refuse);
  const { default: word } = await import(/* @vite-ignore */ `data:text/javascript,${encodeURIComponent(`export default row => ${expression}`)}`) as { default: (row: object) => unknown };
  expect([word({ open: true }), word({ open: false }), word({})], expression).toEqual(['yes', 'no', undefined]);
});

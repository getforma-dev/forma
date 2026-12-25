import { expect, it } from 'vitest';
import { campaign, TIME_LIMIT } from '../../../shared/fuzz.js';
import { parseTemplate, type Part } from '../../src/engine/expression.js';
import { MAX_EXPRESSION_LENGTH, MAX_EXPRESSION_OUTPUT, MAX_EXPRESSION_PARTS } from '../../src/engine/limits.js';
import { A2uiError } from '../../src/engine.js';
import { format, page } from '../functions/support.js';
import { gallery, textsIn } from './support.js';

/** A part as a template writes it. */
function written(part: Part): string {
  if (typeof part === 'string') return `'${part.replace(/[\\']/g, '\\$&')}'`;
  if (typeof part !== 'object' || part === null) return String(part);
  if ('@path' in part) return part['@path'];
  return `${part['@call']}(${Object.entries(part.args).map(([name, value]) => `${name}: ${written(value)}`).join(', ')})`;
}

function failure<T>(run: () => T): { value: T } | { code: string } {
  try {
    return { value: run() };
  } catch (error) {
    if (!(error instanceof A2uiError)) throw error;
    return { code: error.code };
  }
}

const SEEDS = [
  'Hello, ${/user/name}', '\\${/a} ${b}', '${formatNumber(value: ${/n}, maximumFractionDigits: 2)}', "${upper(value: 'it''s')}", '${${${/a}}}', '${-1.5e3}${true}${null}', '${@index(offset: 1)}', '${"\\n\\t\\\\"}',
  '${pluralize(value: /n, one: "row", other: "rows")}', '${a~1b/~0}',
];

it('is read into parts that say the same when they are written again, or refused with one of two codes', async () => {
  const { evaluate } = page({ a: 1, n: 2, b: [1, { c: null }], user: { name: 'Ada' } });
  await campaign([...SEEDS, ...gallery().flatMap(textsIn).filter(text => text.includes('${'))], template => {
    if (typeof template !== 'string') return false;
    const read = failure(() => parseTemplate(template));
    const shown = failure(() => evaluate(format(template)));
    if ('code' in read) {
      expect(['EXPRESSION_ERROR', 'RECURSION_LIMIT_EXCEEDED']).toContain(read.code);
      // What cannot be read is not drawn either.
      expect(shown).toEqual(read);
      return false;
    }
    if ('value' in shown) {
      expect(typeof shown.value).toBe('string');
      expect((shown.value as string).length).toBeLessThanOrEqual(MAX_EXPRESSION_OUTPUT);
    }
    const parts = read.value;
    expect(parts.length).toBeLessThanOrEqual(MAX_EXPRESSION_PARTS);
    const again = parts.map(part => `\${${written(part)}}`).join('');
    if (again.length <= MAX_EXPRESSION_LENGTH) expect(parseTemplate(again)).toEqual(parts);
    return true;
  });
}, TIME_LIMIT);

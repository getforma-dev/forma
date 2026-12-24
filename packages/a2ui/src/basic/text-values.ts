// What a TextField writes, and how a secret one is filled.
import { createEffect } from '@getforma/core';

/**
 * What a number field writes: a decimal comma as the point that the checks and the agent read. "1,234" is a thousand and
 * more to one person and a little over one to another, so it is written as typed unless the person's own language has the comma.
 */
export function numberFrom(text: string): string {
  const [, whole = '', part = ''] = /^\s*([+-]?\d*),(\d*)\s*$/.exec(text) ?? [text];
  const twoWays = /^[+-]?[1-9]\d{0,2},\d{3}$/.test(`${whole},${part}`) && !(1.5).toLocaleString().includes(',');
  return whole + part === '' || twoWays ? text : `${whole}.${part}`;
}

/**
 * Fills a field without the attribute `value`, which is part of the page's markup and stays readable there. The adapter
 * asks a field without one for its `defaultValue` when a person leaves it, so that has the answer.
 */
export const unseen = (value: () => string | undefined) => (field: Element): void => {
  let text = '';
  Object.defineProperty(field, 'defaultValue', { get: () => text });
  createEffect(() => {
    text = value() ?? '';
    if ((field as HTMLInputElement).value !== text) (field as HTMLInputElement).value = text;
  });
};

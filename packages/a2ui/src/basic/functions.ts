// The 14 functions of the Basic Catalog. Each gets its arguments resolved, checked and typed: see engine/functions.ts.
import { checkAddress } from '../engine/address.js';
import type { FunctionContext, FunctionEntry } from '../engine/catalog.js';
import { toBoolean, toText } from '../engine/coerce.js';
import { A2uiError } from '../engine/errors.js';
import { NUMBER, parseTemplate } from '../engine/expression.js';
import { MAX_EXPRESSION_PARTS } from '../engine/limits.js';
import { A2UI_BASIC_SCHEMA, BASIC_FUNCTIONS } from '../generated/basic-schema.js';
import type { ValidationResult } from '../generated/types.js';
import { formatDate } from './date.js';
import { parsePattern } from './regex.js';

type Execute = NonNullable<FunctionEntry['execute']>;
type Args = Readonly<Record<string, unknown>>;

const check = (passes: (args: Args, context: FunctionContext) => boolean, failed?: Partial<ValidationResult>): Execute =>
  (args, context): ValidationResult => (passes(args, context) ? { valid: true } : { ...failed, valid: false });

/** The text of an argument that may be anything. A text was counted when it was handed over, and one made from an object is counted here. */
function textOf(value: unknown, { spend }: FunctionContext): string {
  const text = toText(value);
  if (typeof value === 'object') spend('input', text.length);
  return text;
}

/** How many characters a person counts: a character outside the first 65,536 is one, though it is two in a string. */
function countCharacters(text: string): number {
  let count = 0;
  for (const _ of text) count += 1;
  return count;
}

/** A number, or a text that is a decimal number, as a text field leaves it in the data. Anything else is NaN. */
function toNumber(value: unknown): number {
  const number = typeof value === 'number' ? value : typeof value === 'string' && NUMBER.test(value.trim()) ? Number(value) : NaN;
  return Number.isFinite(number) ? number : NaN;
}

/** Whether a number is inside the bounds that are given. NaN is not. */
const isWithin = (number: number, { min = -Infinity, max = Infinity }: { min?: number; max?: number }): boolean => number >= min && number <= max;

const values = (args: Args): readonly unknown[] => args.values as readonly unknown[];

/** Work on a pattern for one step of the evaluation's budget. So an evaluation spends some ten milliseconds on patterns at the most. */
const PATTERN_WORK = 128;

function matches({ value, pattern }: Args, context: FunctionContext): boolean {
  const work = (amount: number): void => context.spend('steps', amount / PATTERN_WORK);
  const text = String(pattern);
  const parsed = context.once(`pattern ${text}`, () => {
    work(Math.min(text.length, 512) * 16);
    return parsePattern(text);
  });
  return parsed.matches(textOf(value, context), work);
}

function formatNumber({ value, decimals, grouping }: Args, context: FunctionContext, currency?: string): string {
  // Only the value itself may be a number written as text.
  const digits = decimals ?? undefined;
  if (digits !== undefined && !(typeof digits === 'number' && Number.isInteger(digits) && isWithin(digits, { min: 0, max: 20 }))) throw new A2uiError('EXPRESSION_ERROR', 'The decimals of a number must be a whole number from 0 to 20.');
  if (currency !== undefined && !/^[a-z]{3}$/i.test(currency)) throw new A2uiError('EXPRESSION_ERROR', 'A currency must be a code of three letters.');
  const number = toNumber(value);
  if (Number.isNaN(number)) return '';
  const options: Intl.NumberFormatOptions = {
    ...(currency !== undefined && { style: 'currency', currency }),
    ...(digits !== undefined && { minimumFractionDigits: digits, maximumFractionDigits: digits }),
    ...(grouping === false && { useGrouping: false }),
  };
  return context.once(`number ${JSON.stringify(options)}`, () => new Intl.NumberFormat(context.locale, options)).format(number);
}

function pluralize({ value, other, ...forms }: Args, context: FunctionContext): unknown {
  const number = toNumber(value);
  const exact = ['zero', 'one', 'two'][number];
  // An empty text is a form too. A form that is not there yet is not.
  return (exact !== undefined ? forms[exact] : undefined)
    ?? (Number.isNaN(number) ? undefined : forms[context.once('plural', () => new Intl.PluralRules(context.locale)).select(number)])
    ?? other;
}

/** More than half of the calls an evaluation may make, so that one press opens one window and asks the application once. */
const OPENING = MAX_EXPRESSION_PARTS / 2 + 1;

function openUrl({ url }: Args, { onOpenUrl, spend }: FunctionContext): void {
  // The address itself stays out of the report, which goes to the agent.
  if (!checkAddress(url, 'navigation')) throw new A2uiError('EXPRESSION_ERROR', 'openUrl opens only a complete http or https address.');
  spend('steps', OPENING);
  // Nothing but true agrees: the promise of an async hook does not.
  if (onOpenUrl !== undefined && onOpenUrl(url) !== true) throw new A2uiError('EXPRESSION_ERROR', 'openUrl was refused by the application.');
  window.open(url, '_blank', 'noopener,noreferrer');
}

const EXECUTE: Readonly<Record<string, Execute>> = {
  required: check(({ value }) => value !== undefined && value !== null && value !== '' && !(Array.isArray(value) && value.length === 0)),
  regex: check(matches),
  length: check(({ value, ...bounds }, context) => isWithin(Array.isArray(value) ? value.length : countCharacters(textOf(value, context)), bounds)),
  numeric: check(({ value, ...bounds }) => isWithin(toNumber(value), bounds)),
  email: check(({ value }, context) => /^[^\s@]+@[^\s@]+\.[^\s@.]{2,}$/.test(textOf(value, context)), {
    code: 'INVALID_EMAIL', message: 'Please enter a valid email address (e.g. user@example.com).', severity: 'error',
  }),

  formatString: ({ value }, context) => {
    const template = toText(value);
    context.spend('text', template.length);
    // In one call: the failure of a part that is resolved after another one is reported without its words.
    return (context.resolve(parseTemplate(template)) as unknown[]).map(part => {
      const text = toText(part);
      context.spend('output', text.length);
      return text;
    }).join('');
  },
  formatNumber: (args, context) => formatNumber(args, context),
  // While the data has no currency yet, there is nothing to show.
  formatCurrency: (args, context) => (toText(args.currency) === '' ? '' : formatNumber(args, context, toText(args.currency))),
  formatDate: ({ value, format }, context) => formatDate(value, toText(format), context),
  pluralize,

  and: args => values(args).every(toBoolean),
  or: args => values(args).some(toBoolean),
  not: ({ value }) => !toBoolean(value),

  openUrl,
};

/** What each function takes and returns, and which one needs a gesture, is the standard's own catalog. */
export const functions: Readonly<Record<string, FunctionEntry>> = Object.fromEntries(Object.entries(BASIC_FUNCTIONS).map(([name, [at, returnType, gesture]]) =>
  [name, { returnType, table: { schema: A2UI_BASIC_SCHEMA, at }, requiresUserActivation: gesture === 1, ...(EXECUTE[name] && { execute: EXECUTE[name] }) }]));

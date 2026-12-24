// The 14 functions of the Basic Catalog. Each gets its arguments resolved, checked and typed: see engine/functions.ts.
import { checkAddress } from '../engine/address.js';
import type { FunctionContext, FunctionEntry } from '../engine/catalog.js';
import { toBoolean, toText } from '../engine/coerce.js';
import { A2uiError } from '../engine/errors.js';
import { NUMBER, parseTemplate } from '../engine/expression.js';
import {
  A2UI_BASIC_SCHEMA, AND_CALL, EMAIL_CALL, FORMAT_CURRENCY_CALL, FORMAT_DATE_CALL, FORMAT_NUMBER_CALL, FORMAT_STRING_CALL, LENGTH_CALL,
  NOT_CALL, NUMERIC_CALL, OPEN_URL_CALL, OR_CALL, PLURALIZE_CALL, REGEX_CALL, REQUIRED_CALL,
} from '../generated/basic-schema.js';
import type { ValidationResult } from '../generated/types.js';
import { formatDate } from './date.js';
import { parsePattern } from './regex.js';

const define = (at: number, returnType: FunctionEntry['returnType'], execute: NonNullable<FunctionEntry['execute']>): FunctionEntry =>
  ({ returnType, table: { schema: A2UI_BASIC_SCHEMA, at }, execute });

const check = (at: number, passes: (args: Readonly<Record<string, unknown>>, context: FunctionContext) => boolean, failed?: Partial<ValidationResult>): FunctionEntry =>
  define(at, 'validationResult', (args, context): ValidationResult => (passes(args, context) ? { valid: true } : { ...failed, valid: false }));

/** A number, or a text that is a decimal number, as a text field leaves it in the data. Anything else is NaN. */
function toNumber(value: unknown): number {
  const number = typeof value === 'number' ? value : typeof value === 'string' && NUMBER.test(value.trim()) ? Number(value) : NaN;
  return Number.isFinite(number) ? number : NaN;
}

/** Whether a number is inside the bounds that are given. NaN is not. */
const isWithin = (number: number, { min = -Infinity, max = Infinity }: { min?: number; max?: number }): boolean => number >= min && number <= max;

const values = (args: Readonly<Record<string, unknown>>): readonly unknown[] => args.values as readonly unknown[];

/** Work on a pattern for one step of the evaluation's budget. So an evaluation spends some ten milliseconds on patterns at the most. */
const PATTERN_WORK = 128;

function matches({ value, pattern }: Readonly<Record<string, unknown>>, context: FunctionContext): boolean {
  const work = (amount: number): void => context.spend('steps', amount / PATTERN_WORK);
  const text = String(pattern);
  const parsed = context.once(`pattern ${text}`, () => {
    work(Math.min(text.length, 512) * 16);
    return parsePattern(text);
  });
  return parsed.matches(toText(value), work);
}

function formatNumber({ value, decimals, grouping }: Readonly<Record<string, unknown>>, context: FunctionContext, currency?: string): string {
  const digits = decimals === undefined || decimals === null ? undefined : toNumber(decimals);
  if (digits !== undefined && !(Number.isInteger(digits) && isWithin(digits, { min: 0, max: 20 }))) throw new A2uiError('EXPRESSION_ERROR', 'The decimals of a number must be a whole number from 0 to 20.');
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

function pluralize({ value, other, ...forms }: Readonly<Record<string, unknown>>, context: FunctionContext): unknown {
  const number = toNumber(value);
  const exact = ['zero', 'one', 'two'][number];
  // An empty text is a form too. A form that is not there yet is not.
  return (exact !== undefined ? forms[exact] : undefined)
    ?? (Number.isNaN(number) ? undefined : forms[context.once('plural', () => new Intl.PluralRules(context.locale)).select(number)])
    ?? other;
}

function openUrl({ url }: Readonly<Record<string, unknown>>, { onOpenUrl }: FunctionContext): void {
  // The address itself stays out of the report, which goes to the agent.
  if (!checkAddress(url, 'navigation')) throw new A2uiError('EXPRESSION_ERROR', 'openUrl opens only a complete http or https address.');
  if (onOpenUrl !== undefined && !onOpenUrl(url)) throw new A2uiError('EXPRESSION_ERROR', 'openUrl was refused by the application.');
  window.open(url, '_blank', 'noopener,noreferrer');
}

export const functions: Readonly<Record<string, FunctionEntry>> = {
  required: check(REQUIRED_CALL, ({ value }) => value !== undefined && value !== null && value !== '' && !(Array.isArray(value) && value.length === 0)),
  regex: check(REGEX_CALL, matches),
  length: check(LENGTH_CALL, ({ value, ...bounds }) => isWithin(Array.isArray(value) ? value.length : [...toText(value)].length, bounds)),
  numeric: check(NUMERIC_CALL, ({ value, ...bounds }) => isWithin(toNumber(value), bounds)),
  // No address is longer than 320 characters, and the pattern takes time with the square of the length.
  email: check(EMAIL_CALL, ({ value }) => toText(value).length <= 320 && /^[^\s@]+@[^\s@]+\.[^\s@.]{2,}$/.test(toText(value)), {
    code: 'INVALID_EMAIL', message: 'Please enter a valid email address (e.g. user@example.com).', severity: 'error',
  }),

  formatString: define(FORMAT_STRING_CALL, 'string', ({ value }, context) => {
    const template = toText(value);
    context.spend('text', template.length);
    return parseTemplate(template).map(part => {
      const text = toText(typeof part === 'object' ? context.resolve(part) : part);
      context.spend('output', text.length);
      return text;
    }).join('');
  }),
  formatNumber: define(FORMAT_NUMBER_CALL, 'string', (args, context) => formatNumber(args, context)),
  // While the data has no currency yet, there is nothing to show.
  formatCurrency: define(FORMAT_CURRENCY_CALL, 'string', (args, context) => (toText(args.currency) === '' ? '' : formatNumber(args, context, toText(args.currency)))),
  formatDate: define(FORMAT_DATE_CALL, 'string', ({ value, format }, context) => formatDate(value, toText(format), context)),
  pluralize: define(PLURALIZE_CALL, 'string', pluralize),

  and: define(AND_CALL, 'boolean', args => values(args).every(toBoolean)),
  or: define(OR_CALL, 'boolean', args => values(args).some(toBoolean)),
  not: define(NOT_CALL, 'boolean', ({ value }) => !toBoolean(value)),

  openUrl: { ...define(OPEN_URL_CALL, 'void', openUrl), requiresUserActivation: true },
};

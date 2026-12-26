// The 14 functions of the Basic Catalog. Each gets its arguments resolved, checked and typed: see engine/functions.ts.
import { createSignal } from '@getforma/core';
import { addressToOpen } from '../engine/address.js';
import type { FunctionContext, FunctionEntry } from '../engine/catalog.js';
import { toBoolean, toNumber, toText } from '../engine/coerce.js';
import { LATE } from '../engine/dynamic.js';
import { A2uiError } from '../engine/errors.js';
import { parseTemplate } from '../engine/expression.js';
import { MAX_EXPRESSION_PARTS, MAX_REGEX_PATTERN, MAX_REGEX_VALUE } from '../engine/limits.js';
import { A2UI_BASIC_SCHEMA, BASIC_FUNCTIONS } from '../generated/basic-schema.js';
import type { ValidationResult } from '../generated/types.js';
import { wordsFor } from '../renderer/messages.js';
import { formatDate } from './date.js';

type Execute = NonNullable<FunctionEntry['execute']>;
type Args = Readonly<Record<string, unknown>>;

const check = (passes: (args: Args, context: FunctionContext) => boolean, failed?: Partial<ValidationResult>): Execute =>
  (args, context): ValidationResult => (passes(args, context) ? { valid: true } : { ...failed, valid: false });

/** The text of an argument that may be anything. A text was counted when it was handed over, and one made from an object is counted here. */
function textOf(value: unknown, { spend }: FunctionContext): string {
  if (typeof value !== 'object') return toText(value);
  // Asked before too: a thousand rows may each ask for the text of one large object after the limit is reached.
  spend('input', 0);
  const text = toText(value);
  spend('input', text.length);
  return text;
}

/** How many characters a person counts: a character outside the first 65,536 is one, though it is two in a string. */
function countCharacters(text: string): number {
  let count = 0;
  for (const _ of text) count += 1;
  return count;
}

/** Whether a number is inside the bounds that are given. NaN is not. */
const isWithin = (number: number, { min = -Infinity, max = Infinity }: { min?: number; max?: number }): boolean => number >= min && number <= max;

const values = (args: Args): readonly unknown[] => args.values as readonly unknown[];

/** Work on a pattern for one step of the evaluation's budget. So an evaluation spends some ten milliseconds on patterns at the most. */
const PATTERN_WORK = 128;

/** What reads a pattern: `parsePattern` of regex.ts. */
type Matcher = typeof import('./regex.js').parsePattern;

/**
 * The matcher is a file of its own, so that a page without a pattern does not load it. Here is what the page has of
 * it: nothing while it is on its way, and null when it did not come. This one cell belongs to the page and to no object
 * of the application: an `import()` answers a turn later also for a file that is there, and a rule cannot wait a turn
 * at every key. Whoever reads it while it is empty looks again when it is filled.
 */
const [matcher, setMatcher] = /* @__PURE__ */ createSignal<Matcher | null | undefined>(undefined);
let coming: Promise<void> | undefined;

/** How long a rule waits for the matcher before it is one that could not run. A matcher that comes later is still taken. */
export const MATCHER_PATIENCE = 10_000;

/** `load` of `regex`: asks for the matcher, once in a page. */
function loadMatcher(): Promise<void> | undefined {
  coming ??= new Promise(settle => {
    const end = (found: Matcher | null = null): void => {
      clearTimeout(timer);
      setMatcher((had: Matcher | null | undefined) => found ?? had ?? null);
      settle();
    };
    const timer = setTimeout(end, MATCHER_PATIENCE);
    import('./regex').then(({ parsePattern }) => end(parsePattern), () => end());
  });
  return matcher() === undefined ? coming : undefined;
}

function matches({ value, pattern }: Args, context: FunctionContext): boolean {
  // The cell is read here too, so whoever asked asks again when the matcher is there.
  if (loadMatcher()) throw LATE;
  const parsePattern = matcher();
  if (!parsePattern) throw new A2uiError('EXPRESSION_ERROR', 'Function "regex" could not be loaded.');
  const work = (amount: number): void => context.spend('steps', amount / PATTERN_WORK);
  const text = String(pattern);
  const parsed = context.once(`pattern ${text}`, () => {
    work(Math.min(text.length, 512) * 16);
    return parsePattern(text, A2uiError, MAX_REGEX_PATTERN, MAX_REGEX_VALUE);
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
  const address = addressToOpen(url);
  // The address itself stays out of the report, which goes to the agent.
  if (address === undefined) {
    throw new A2uiError('EXPRESSION_ERROR', 'openUrl opens only a complete http or https address, mailto: with subject and body, or tel: with digits.');
  }
  spend('steps', OPENING);
  // Nothing but true agrees: the promise of an async hook does not.
  if (onOpenUrl !== undefined && onOpenUrl(address) !== true) throw new A2uiError('EXPRESSION_ERROR', 'openUrl was refused by the application.');
  // An e-mail too: a person whose mail is a web page would lose this one with what they typed.
  window.open(address, '_blank', 'noopener,noreferrer');
}

const EXECUTE: Readonly<Record<string, Execute>> = {
  required: check(({ value }) => value !== undefined && value !== null && value !== '' && !(Array.isArray(value) && value.length === 0)),
  regex: check(matches),
  length: check(({ value, ...bounds }, context) => isWithin(Array.isArray(value) ? value.length : countCharacters(textOf(value, context)), bounds)),
  numeric: check(({ value, ...bounds }) => isWithin(toNumber(value), bounds)),
  email: check(({ value }, context) => /^[^\s@]+@[^\s@]+\.[^\s@.]{2,}$/.test(textOf(value, context)), {
    code: 'INVALID_EMAIL', message: wordsFor('email').text, severity: 'error',
  }),

  formatString: ({ value }, context) => {
    const template = toText(value);
    context.spend('text', template.length);
    // In one call: the failure of a part that is resolved after another one is reported without its words.
    return (context.resolve(parseTemplate(template)) as unknown[]).map(part => {
      const text = textOf(part, context);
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
  [name, { returnType, table: { schema: A2UI_BASIC_SCHEMA, at }, requiresUserActivation: gesture === 1, ...(EXECUTE[name] && { execute: EXECUTE[name] }), ...(name === 'regex' && { load: loadMatcher }) }]));

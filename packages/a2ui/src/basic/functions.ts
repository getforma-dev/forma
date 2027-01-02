// The 14 functions of the Basic Catalog. Each gets its arguments resolved, checked and typed: see engine/functions.ts.
import { createSignal } from '@getforma/core';
import { addressToOpen } from '../engine/address.js';
import type { FunctionContext, FunctionEntry } from '../engine/catalog.js';
import { toBoolean, toNumber, toText } from '../engine/coerce.js';
import { LATE } from '../engine/dynamic.js';
import { A2uiError } from '../engine/errors.js';
import { parseTemplate } from '../engine/expression.js';
import { MAX_EXPRESSION_PARTS, MAX_REGEX_PATTERN, MAX_REGEX_VALUE } from '../engine/limits.js';
import { A2UI_BASIC_MEMBERS, BASIC_FUNCTIONS } from '../generated/basic-schema.js';
import type { ValidationResult } from '../generated/types.js';
import { wordsFor } from '../renderer/messages.js';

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

/** How long a call waits for its file before it is one that could not run. A file that comes later is still taken. */
export const MATCHER_PATIENCE = 10_000;

/**
 * What reads a pattern and what writes a date are files of their own, so that a page without either does not load
 * them. Here is what the page has of such a file: nothing while it is on its way, and null when it did not come. This
 * cell belongs to the page and to no object of the application: an `import()` answers a turn later also for a file
 * that is there, and a rule cannot wait a turn at every key. `load` asks for the file, once in a page. `now` gives it
 * to a call of the function `name`, which has no value until it is there.
 */
function later<T>(name: string, ask: () => Promise<T>): [now: () => T, load: () => Promise<void> | undefined] {
  const [file, set] = createSignal<T | null | undefined>(undefined);
  let coming: Promise<void> | undefined;
  const load = (): Promise<void> | undefined => {
    coming ??= new Promise(settle => {
      const end = (found: T | null = null): void => {
        clearTimeout(timer);
        set(() => found);
        settle();
      };
      const timer = setTimeout(end, MATCHER_PATIENCE);
      ask().then(end, () => end());
    });
    return file() === undefined ? coming : undefined;
  };
  return [() => {
    // The cell is read here too, so whoever asked asks again when the file is there.
    if (load()) throw LATE;
    const found = file();
    if (!found) throw new A2uiError('EXPRESSION_ERROR', `Function "${name}" could not be loaded.`, { isFileMissing: true });
    return found;
  }, load];
}

/** `parsePattern` of regex.ts, and `formatDate` of date.ts. */
const [matcher, loadMatcher] = /* @__PURE__ */ later('regex', () => import('./regex').then(file => file.parsePattern));
const [dates, loadDates] = /* @__PURE__ */ later('formatDate', () => import('./date').then(file => file.formatDate));
const LOAD: Readonly<Record<string, FunctionEntry['load']>> = { regex: loadMatcher, formatDate: loadDates };

function matches({ value, pattern }: Args, context: FunctionContext): boolean {
  const parsePattern = matcher();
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
  formatDate: ({ value, format }, context) => dates()(value, toText(format), context, A2uiError),
  pluralize,

  and: args => values(args).every(toBoolean),
  or: args => values(args).some(toBoolean),
  not: ({ value }) => !toBoolean(value),

  openUrl,
};

/** What each function takes and returns, and which one needs a gesture, is the standard's own catalog. */
export const functions: Readonly<Record<string, FunctionEntry>> = Object.fromEntries(Object.entries(BASIC_FUNCTIONS).map(([name, [at, returnType, gesture]]) =>
  [name, { returnType, table: { schema: A2UI_BASIC_MEMBERS, at }, requiresUserActivation: gesture === 1, ...(EXECUTE[name] && { execute: EXECUTE[name] }), ...(LOAD[name] && { load: LOAD[name] }) }]));

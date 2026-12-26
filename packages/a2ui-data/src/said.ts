// How a number, a day and a moment are written for the person in front of the page, with the language and the time zone
// that the standard's own functions write in. A server has no language data, so all of this is the page's.
import type { PageLocale } from '@getforma/a2ui';

/** A currency by its code, as ISO 4217 writes them. */
const CURRENCY = /^[A-Z]{3}$/;
/** A day. The year 0 is none: it would be written as the year 1. */
const DAY = /^(?!0000)\d{4}-\d\d-(\d\d)$/;
/** A day and a time, and the zone when it names one. */
const MOMENT = /^(?!0000)\d{4}-\d\d-\d\dT.*?(Z|[+-][\d:]+)?$/i;
/** As many formats as a table of many currencies needs. A unit comes from the data, so the list has an end. */
const MOST = 24;

export interface Writer {
  /**
   * A number with its unit: a currency by its code, `percent` where 96.2 means 96.2 %, or any short unit after the number.
   * It has all the decimals that the data gave it, and at least so many `places`. Only a currency is rounded, to its own.
   */
  number(value: number, unit: string | undefined, page: PageLocale, places?: number): string;
  /** A day such as "2026-12-07", or nothing for any other text. It is a day wherever the page is, so no time zone moves it. */
  day(text: string | undefined, page: PageLocale): string;
  /**
   * A date and a time by ISO 8601, in the time zone of the page, or nothing for any other text. One that names no zone is
   * no moment that could be moved into another: it is written as it stands, as `formatDate` does.
   */
  moment(text: string | undefined, page: PageLocale): string;
}

type Kept = Intl.NumberFormat | Intl.DateTimeFormat | ReadonlySet<string>;
export type Formats = Map<string, Kept>;

/**
 * How many decimals a number has, by its first 15 digits. What a computer adds after those is no part of what anybody
 * gave: 0.1 + 0.2 has one. A number is never cut to fewer, because the smallest would then read 0.
 */
export function decimals(value: number): number {
  const [, places = '', power = 0] = /\.(\d*?)0*e(.+)$/.exec(value.toExponential(14)) ?? [];
  return Math.max(0, places.length - Number(power));
}
/** Whether two numbers are alike in 15 digits. Two whole numbers have to be equal, because each is written in full. */
export const alike = (one: number, other: number): boolean =>
  one === other || (![one, other].every(Number.isInteger) && one.toPrecision(15) === other.toPrecision(15));

/**
 * Makes one. In `kept` it keeps the formats it has made, because a table asks for the same one in every cell and
 * making one costs more than using it. Without `kept` it keeps nothing: a catalog holds the list, and no module does.
 */
export function createWriter(kept?: Formats): Writer {
  function once<K extends Kept>(key: string, make: () => K): K | undefined {
    const found = kept?.get(key) as K | undefined;
    if (found !== undefined) return found;
    try {
      const made = make();
      if (kept && kept.size >= MOST) kept.clear();
      kept?.set(key, made);
      return made;
    } catch {
      // A language tag, a time zone or a list that this browser does not know, or more decimals than it writes.
      return undefined;
    }
  }
  const numbers = ({ locale }: PageLocale, digits: number | undefined, options: Intl.NumberFormatOptions = {}): Intl.NumberFormat | undefined =>
    once(`n ${locale} ${options.style ?? ''} ${options.currency ?? ''} ${digits ?? ''}`, () => new Intl.NumberFormat(locale, { ...options, ...(digits !== undefined && { minimumFractionDigits: digits, maximumFractionDigits: digits }) }));
  /** TEU and KWH look like a currency and are none. A browser without the list takes each for one. */
  const isCurrency = (unit: string): boolean => CURRENCY.test(unit) && (once<ReadonlySet<string>>('currencies', () => new Set(Intl.supportedValuesOf('currency')))?.has(unit) ?? true);
  return {
    number(given, unit = '', page, places = 0) {
      // Some records hold a 0 below 0, and the server writes it as 0 too.
      const value = given || 0;
      const own = decimals(value);
      const digits = Math.max(own, places);
      if (unit === 'percent') return numbers(page, digits, { style: 'percent' })?.format(value / 100) ?? `${value} %`;
      if (isCurrency(unit)) {
        const currency = { style: 'currency', currency: unit } as const;
        const format = numbers(page, undefined, currency);
        // An amount that is not 0 never reads 0: a price for one call may be a part of a cent.
        const isLost = value !== 0 && Math.abs(value) * 10 ** (format?.resolvedOptions().maximumFractionDigits ?? 0) < 0.5;
        return (isLost ? numbers(page, own, currency) : format)?.format(value) ?? `${value} ${unit}`;
      }
      const written = numbers(page, digits)?.format(value) ?? String(value);
      // A space that does not break: the unit stays on the line of its number.
      return unit === '' ? written : `${written}\u00a0${unit}`;
    },
    day(text = '', page) {
      const [, day] = DAY.exec(text) ?? [];
      const at = Date.parse(`${text}T00:00:00Z`);
      // The 30th of February is no day, and `Date` would make the 2nd of March of it.
      if (day === undefined || new Date(at).getUTCDate() !== Number(day)) return '';
      return once(`d ${page.locale}`, () => new Intl.DateTimeFormat(page.locale, { dateStyle: 'medium', timeZone: 'UTC' }))?.format(at) ?? '';
    },
    moment(text = '', page) {
      const [found, zone] = MOMENT.exec(text) ?? [];
      const at = found === undefined ? NaN : Date.parse(zone === undefined ? `${text}Z` : text);
      if (Number.isNaN(at)) return '';
      const { locale } = page;
      const timeZone = zone === undefined ? 'UTC' : page.timeZone;
      return once(`m ${locale} ${timeZone ?? ''}`, () => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', ...(timeZone !== undefined && { timeZone }) }))?.format(at) ?? '';
    },
  };
}

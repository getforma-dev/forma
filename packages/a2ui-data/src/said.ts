// How a number, a day and a moment are written for the person in front of the page, with the language and the time zone
// that the standard's own functions write in. A server has no language data, so all of this is the page's.
import type { PageLocale } from '@getforma/a2ui';

/** A currency by its code, as ISO 4217 writes them. */
const CURRENCY = /^[A-Z]{3}$/;
const DAY = /^(\d{4})-(\d\d)-(\d\d)$/;
/** As many formats as a table of many currencies needs. A unit comes from the data, so the list has an end. */
const MOST = 24;

export interface Writer {
  /** A number with its unit: a currency by its code, `percent` where 96.2 means 96.2 %, or any short unit after the number. */
  number(value: number, unit: string | undefined, page: PageLocale): string;
  /** A day such as "2026-12-07", or nothing for any other text. It is a day wherever the page is, so no time zone moves it. */
  day(text: string | undefined, page: PageLocale): string;
  /** A date and a time by ISO 8601, in the time zone of the page, or nothing for any other text. */
  moment(text: string | undefined, page: PageLocale): string;
}

export type Formats = Map<string, Intl.NumberFormat | Intl.DateTimeFormat>;

/**
 * Makes one. In `kept` it keeps the formats it has made, because a table asks for the same one in every cell and
 * making one costs more than using it. Without `kept` it keeps nothing: a catalog holds the list, and no module does.
 */
export function createWriter(kept?: Formats): Writer {
  function format<F extends Intl.NumberFormat | Intl.DateTimeFormat>(key: string, make: () => F): F | undefined {
    const found = kept?.get(key) as F | undefined;
    if (found !== undefined) return found;
    try {
      const made = make();
      if (kept && kept.size >= MOST) kept.clear();
      kept?.set(key, made);
      return made;
    } catch {
      // A language tag or a time zone that this browser does not know.
      return undefined;
    }
  }
  const numbers = ({ locale }: PageLocale, options: Intl.NumberFormatOptions = {}): Intl.NumberFormat | undefined =>
    format(`n ${locale} ${options.style ?? ''} ${options.currency ?? ''}`, () => new Intl.NumberFormat(locale, options));
  return {
    number(value, unit, page) {
      if (unit === 'percent') return numbers(page, { style: 'percent', maximumFractionDigits: 2 })?.format(value / 100) ?? `${value} %`;
      if (unit !== undefined && CURRENCY.test(unit)) return numbers(page, { style: 'currency', currency: unit })?.format(value) ?? `${value} ${unit}`;
      const written = numbers(page)?.format(value) ?? String(value);
      // A space that does not break: the unit stays on the line of its number.
      return unit === undefined || unit === '' ? written : `${written}\u00a0${unit}`;
    },
    day(text, page) {
      const [, year, month, day] = DAY.exec(text ?? '') ?? [];
      if (year === undefined) return '';
      const at = Date.UTC(Number(year), Number(month) - 1, Number(day));
      // The 30th of February is no day, and `Date` would make the 2nd of March of it.
      if (new Date(at).getUTCDate() !== Number(day)) return '';
      return format(`d ${page.locale}`, () => new Intl.DateTimeFormat(page.locale, { dateStyle: 'medium', timeZone: 'UTC' }))?.format(at) ?? '';
    },
    moment(text, page) {
      const at = /^\d{4}-\d\d-\d\dT/i.test(text ?? '') ? Date.parse(text ?? '') : NaN;
      if (Number.isNaN(at)) return '';
      const { locale, timeZone } = page;
      return format(`m ${locale} ${timeZone ?? ''}`, () => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', ...(timeZone !== undefined && { timeZone }) }))?.format(at) ?? '';
    },
  };
}

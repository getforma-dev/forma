// `formatDate`: a date in the page's language, by a Unicode TR35 pattern. A page loads this file with its first date,
// so it imports nothing: what it shared with the page would be one more file that every page loads.
import type { FunctionContext } from '../engine/catalog.js';
import type { A2uiError as EngineError } from '../engine/errors.js';

/** More than any pattern needs, because each field of it costs a formatter's time. */
const MAX_PATTERN = 256;
const WRITTEN = /^(\d{4}-\d\d)(-\d\d)?(?:[T ](\d\d:\d\d)(:\d\d)?(?:\.(\d+))?)?(Z|[+-]\d\d:\d\d)?$/;
const FIELD = /'((?:[^']|'')*)'|([a-z])\2*|[^]/gi;

/** What a field of a pattern costs, in the characters a function could read in the same time. */
const FIELD_WORK = 200;

/** `wall` is what the clock says, in its UTC fields. `instant` is the moment, when the value says which one it is. */
interface Moment { readonly wall: Date; readonly instant?: Date }

const isDate = (date: Date): boolean => !Number.isNaN(date.getTime());

function read(value: unknown): Moment | undefined {
  if (typeof value === 'number') {
    const instant = new Date(value);
    return isDate(instant) ? { wall: instant, instant } : undefined;
  }
  const written = typeof value === 'string' ? WRITTEN.exec(value.trim()) : null;
  if (written === null) return undefined;
  const [, month, day = '-01', time = '00:00', seconds = ':00', fraction = '', zone] = written;
  const text = `${month}${day}T${time}${seconds}.${fraction.slice(0, 3).padEnd(3, '0')}`;
  const wall = new Date(`${text}Z`);
  // 30 February is no date, though a browser may read it as one in March.
  if (!isDate(wall) || wall.toISOString() !== `${text}Z`) return undefined;
  if (zone === undefined) return { wall };
  const instant = new Date(text + zone);
  return isDate(instant) ? { wall, instant } : undefined;
}

/**
 * The date of `value` as `pattern` asks for it: an ISO 8601 text, or milliseconds since 1970. "" for anything else.
 *
 * A date is shown as it is written, whatever zone it is written in, and never in the browser's own zone: the standard asks
 * for that, and a server then writes the same text. Milliseconds are shown in UTC. If the application gave the page a time
 * zone, a date that names a moment is shown in that zone. A date without a zone names none, and never moves.
 *
 * Years, months and days are those of the Gregorian calendar, because the pattern names them. Digits and names are the
 * locale's. The pattern "ISO" gives the ISO 8601 text. `A2uiError` is the engine's own error, which the caller hands over.
 */
export function formatDate(value: unknown, pattern: string, { locale, timeZone, once, spend }: FunctionContext, A2uiError: typeof EngineError): string {
  if (pattern.length > MAX_PATTERN) throw new A2uiError('EXPRESSION_ERROR', `The format of a date may have ${MAX_PATTERN} characters.`);
  spend('input', pattern.length * FIELD_WORK);
  const moment = read(value);
  if (moment === undefined) return '';
  const { instant } = moment;
  if (pattern === 'ISO') return instant?.toISOString() ?? moment.wall.toISOString().slice(0, -1);

  /** Each part of a date in one language, by its type, and the whole as `text`. */
  const parts = (language: string, date: Date, options: Intl.DateTimeFormatOptions): Partial<Record<Intl.DateTimeFormatPartTypes | 'text', string>> => {
    const formatted = once(`date ${language} ${JSON.stringify(options)}`, () => new Intl.DateTimeFormat(language, { timeZone: 'UTC', calendar: 'gregory', ...options })).formatToParts(date);
    return { ...Object.fromEntries(formatted.map(({ type, value }) => [type, value])), text: formatted.map(({ value }) => value).join('') };
  };
  let { wall } = moment;
  if (instant !== undefined && timeZone !== undefined) {
    const now = parts('en-US', instant, { timeZone, hourCycle: 'h23', era: 'short', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    // Not Date.UTC, which takes the years 0 to 99 for 1900 to 1999. The year before 1 AD is 1 BC, and 0 in a date.
    wall = new Date(0);
    wall.setUTCFullYear(now.era === 'BC' ? 1 - Number(now.year) : Number(now.year), Number(now.month) - 1, Number(now.day));
    wall.setUTCHours(Number(now.hour), Number(now.minute), Number(now.second));
    // The last hours a date can have, in a zone where it is later.
    if (!isDate(wall)) return '';
  }

  const numbers: Readonly<Record<string, number>> = {
    y: wall.getUTCFullYear(), M: wall.getUTCMonth() + 1, d: wall.getUTCDate(), H: wall.getUTCHours(), h: wall.getUTCHours() % 12 || 12, m: wall.getUTCMinutes(), s: wall.getUTCSeconds(),
  };
  const field = (letter: string, width: number): string | undefined => {
    const style = width < 4 ? 'short' : 'long';
    if (width > 4) return undefined;
    if (letter === 'a') return parts(locale, wall, { hour: 'numeric', hour12: true }).dayPeriod ?? '';
    if (letter === 'E') return parts(locale, wall, { weekday: style }).text;
    if (letter === 'M' && width > 2) {
      // Many languages have another form of the name beside a day: "16 января", and "январь" alone. Some write a number there.
      const { month = '' } = /d/.test(pattern.replace(/'[^']*'/g, '')) ? parts(locale, wall, { month: style, day: 'numeric' }) : {};
      return /\P{Nd}/u.test(month) ? month : parts(locale, wall, { month: style }).text;
    }
    const number = Object.hasOwn(numbers, letter) ? numbers[letter] : undefined;
    return number === undefined ? undefined
      : once(`digits ${width}`, () => new Intl.NumberFormat(locale, { minimumIntegerDigits: width, useGrouping: false })).format(letter === 'y' && width === 2 ? number % 100 : number);
  };
  return pattern.replace(FIELD, (text, quoted: string | undefined, letter: string | undefined, at: number) => {
    if (quoted !== undefined) return quoted.replace(/''/g, "'") || "'";
    const written = letter === undefined ? text : field(letter, text.length);
    if (written === undefined) throw new A2uiError('EXPRESSION_ERROR', `The format of a date has no field that starts at character ${at}. Put text in single quotes.`);
    return written;
  });
}

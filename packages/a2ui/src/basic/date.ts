// `formatDate`: a date in the page's language, by a Unicode TR35 pattern.
import type { FunctionContext } from '../engine/catalog.js';
import { A2uiError } from '../engine/errors.js';

/** More than any pattern needs, because each field of it costs a formatter's time. */
const MAX_PATTERN = 256;
const WRITTEN = /^(\d{4}-\d\d)(-\d\d)?(?:[T ](\d\d:\d\d)(:\d\d)?(?:\.(\d{1,9}))?)?(?:(Z)|([+-])(\d\d):?(\d\d))?$/i;
const FIELDS = /'((?:[^']|'')*)'|([a-z])\2*|[^]/gi;

/** `wall` is what the clock says, in its UTC fields. `instant` is the moment, when the value says which one it is. */
interface Moment { readonly wall: Date; readonly instant?: Date }

function read(value: unknown): Moment | undefined {
  if (typeof value === 'number') {
    const instant = new Date(value);
    return Number.isNaN(instant.getTime()) ? undefined : { wall: instant, instant };
  }
  const written = typeof value === 'string' ? WRITTEN.exec(value.trim()) : null;
  if (written === null) return undefined;
  const [, month, day = '-01', time = '00:00', seconds = ':00', fraction = '', utc, sign, hours, minutes] = written;
  const text = `${month}${day}T${time}${seconds}.${fraction.slice(0, 3).padEnd(3, '0')}Z`;
  const wall = new Date(text);
  // 30 February is no date, though a browser may read it as one in March.
  if (Number.isNaN(wall.getTime()) || wall.toISOString() !== text) return undefined;
  if (utc === undefined && sign === undefined) return { wall };
  const ahead = (Number(hours ?? 0) * 60 + Number(minutes ?? 0)) * (sign === '-' ? -1 : 1);
  return { wall, instant: new Date(wall.getTime() - ahead * 60_000) };
}

function dateFormat(context: FunctionContext, locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  return context.once(`date ${locale} ${JSON.stringify(options)}`, () => new Intl.DateTimeFormat(locale, { ...options, calendar: 'gregory' }));
}

/** What the clock says at `instant` in a zone; with none, in the browser's own. */
function clockAt(context: FunctionContext, instant: Date, timeZone: string | undefined): Date {
  const format = dateFormat(context, 'en-US', {
    ...(timeZone !== undefined && { timeZone }), hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  });
  const now: Partial<Record<Intl.DateTimeFormatPartTypes, number>> = Object.fromEntries(format.formatToParts(instant).map(({ type, value }) => [type, Number(value)]));
  const { year = 0, month = 1, day, hour, minute, second } = now;
  return new Date(Date.UTC(year, month - 1, day, hour, minute, second));
}

/**
 * The date of `value` as `pattern` asks for it: an ISO 8601 text, or milliseconds since 1970. "" for anything else.
 *
 * A date is shown as it is written, whatever zone it is written in, as the standard asks. If the application gave the
 * page a time zone, a date that names a moment is shown in that zone. A date without a zone names none, and never moves.
 *
 * Years, months and days are those of the Gregorian calendar, because the pattern names them. Digits and names are the
 * locale's. The pattern "ISO" gives the ISO 8601 text.
 */
export function formatDate(value: unknown, pattern: string, context: FunctionContext): string {
  if (pattern.length > MAX_PATTERN) throw new A2uiError('EXPRESSION_ERROR', `The format of a date may have ${MAX_PATTERN} characters.`);
  const moment = read(value);
  if (moment === undefined) return '';
  const { instant, wall: written } = moment;
  if (pattern === 'ISO') return instant?.toISOString() ?? written.toISOString().slice(0, -1);
  const wall = instant !== undefined && (context.timeZone !== undefined || typeof value === 'number') ? clockAt(context, instant, context.timeZone) : written;

  const digits = (number: number, width: number): string =>
    context.once(`digits ${width}`, () => new Intl.NumberFormat(context.locale, { minimumIntegerDigits: width, useGrouping: false })).format(number);
  const parts = (options: Intl.DateTimeFormatOptions, type: Intl.DateTimeFormatPartTypes): string | undefined =>
    dateFormat(context, context.locale, { ...options, timeZone: 'UTC' }).formatToParts(wall).find(part => part.type === type)?.value;
  const monthName = (month: 'short' | 'long'): string => {
    // Many languages have another form of the name beside a day: "16 января", and "январь" alone.
    const beside = /d/.test(pattern) ? parts({ month, day: 'numeric' }, 'month') : undefined;
    // And some write a number there.
    return beside !== undefined && !/^\p{Nd}+$/u.test(beside) ? beside : dateFormat(context, context.locale, { month, timeZone: 'UTC' }).format(wall);
  };
  const style = (width: number): 'short' | 'long' => (width < 4 ? 'short' : 'long');
  const fields: Readonly<Record<string, (width: number) => string | undefined>> = {
    y: width => (width === 2 ? digits(wall.getUTCFullYear() % 100, 2) : digits(wall.getUTCFullYear(), width)),
    M: width => (width < 3 ? digits(wall.getUTCMonth() + 1, width) : monthName(style(width))),
    d: width => digits(wall.getUTCDate(), width),
    E: width => parts({ weekday: style(width) }, 'weekday'),
    H: width => digits(wall.getUTCHours(), width),
    h: width => digits(wall.getUTCHours() % 12 || 12, width),
    m: width => digits(wall.getUTCMinutes(), width),
    s: width => digits(wall.getUTCSeconds(), width),
    a: () => parts({ hour: 'numeric', hour12: true }, 'dayPeriod'),
  };
  return pattern.replace(FIELDS, (text, quoted: string | undefined, letter: string | undefined) => {
    if (quoted !== undefined) return quoted.replace(/''/g, "'") || "'";
    if (letter === undefined) return text;
    const field = Object.hasOwn(fields, letter) && text.length < 5 ? fields[letter] : undefined;
    if (field === undefined) throw new A2uiError('EXPRESSION_ERROR', `The format of a date has no field "${text.slice(0, 5)}". Put text in single quotes.`);
    return field(text.length) ?? '';
  });
}

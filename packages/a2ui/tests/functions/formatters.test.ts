import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProcessorOptions } from '../../src/engine.js';
import { call, failureOf, format, page } from './support.js';

afterEach(() => { vi.unstubAllGlobals(); });

const inLocale = (locale: string, value: unknown, options: Partial<ProcessorOptions> = {}): unknown => page({}, { locale, ...options }).evaluate(value);
const date = (value: unknown, pattern: string): unknown => call('formatDate', { value, format: pattern });
/** Intl puts spaces of several kinds, and marks of direction, that differ between its versions. */
const plain = (value: unknown): string => String(value).replace(/[\u200e\u200f\u061c]/g, '').replace(/\s/g, ' ').trim();

describe('in the locale of the page', () => {
  const number = call('formatNumber', { value: 1234567.891, decimals: 2 });
  const money = (currency: string, more = {}): unknown => call('formatCurrency', { value: 1234.5, currency, ...more });

  it('German', () => {
    expect([number, money('EUR'), date('2026-01-06', 'EEEE, d. MMMM yyyy'), date('2026-01-06', 'EEE dd.MM.yy')].map(value => plain(inLocale('de', value))))
      .toEqual(['1.234.567,89', '1.234,50 €', 'Dienstag, 6. Januar 2026', 'Di 06.01.26']);
  });

  it('Arabic, written from right to left and with its own digits', () => {
    expect([number, money('EGP'), date('2026-01-06T14:05:00', 'EEEE d MMMM yyyy, hh:mm a'), format('${formatNumber(value: 42)} / ${@index()}')].map(value => plain(page({}, { locale: 'ar-EG' }).evaluate(value, { scope: { path: '/', index: 3 } }))))
      .toEqual(['١٬٢٣٤٬٥٦٧٫٨٩', '١٬٢٣٤٫٥٠ ج.م.', 'الثلاثاء ٦ يناير ٢٠٢٦, ٠٢:٠٥ م', '٤٢ / 3']);
    // The marks that keep an amount in order beside other text are kept.
    expect(inLocale('ar-EG', money('EGP'))).toMatch(/^\u200f/);
  });

  it('Japanese', () => {
    expect([number, date('2026-01-06T14:05:00', 'yyyy年M月d日 EEEE ah:mm'), date('2026-01-06', 'MMMM')].map(value => plain(inLocale('ja', value)))).toEqual(['1,234,567.89', '2026年1月6日 火曜日 午後2:05', '1月']);
  });

  it('a currency with no smaller unit has no decimals, unless they are asked for', () => {
    expect([money('JPY'), money('JPY', { decimals: 2 }), money('USD'), money('USD', { grouping: false }), money('KWD')].map(value => plain(inLocale('en-US', value)))).toEqual(['¥1,235', '¥1,234.50', '$1,234.50', '$1234.50', 'KWD 1,234.500']);
  });

  it('the name of a month has the form its language needs, beside a day and alone', () => {
    expect([date('2026-01-16', 'd MMMM'), date('2026-01-16', 'MMMM yyyy')].map(value => inLocale('ru', value))).toEqual(['16 января', 'январь 2026']);
    // Czech writes a number for a short month beside a day. A name was asked for.
    expect(inLocale('cs', date('2026-01-16', 'd MMM'))).toBe('16 led');
    // A "d" in quoted text is no day.
    expect([date('2026-03-06', "MMMM 'del' yyyy"), date('2026-03-06', 'd MMMM')].map(value => inLocale('ca', value))).toEqual(['març del 2026', '6 de març']);
  });

  it('the months are those of the Gregorian calendar, where the language has another one', () => {
    expect([date('2026-03-06', 'MMMM'), date('2026-03-06', 'd MMMM yyyy')].map(value => inLocale('fa', value))).toEqual(['مارس', '۶ مارس ۲۰۲۶']);
  });

  it('a plural has the forms of its language', () => {
    const files = (value: number, more = {}): unknown => call('pluralize', { value, one: 'plik', few: 'pliki', many: 'plików', other: 'pliku', ...more });
    expect([1, 3, 5, 1.5, 0].map(value => inLocale('pl', files(value)))).toEqual(['plik', 'pliki', 'plików', 'pliku', 'plików']);
    expect(inLocale('pl', files(0, { zero: 'nic' }))).toBe('nic');
    expect(inLocale('en', files(3))).toBe('pliku');
  });
});

describe('a date', () => {
  it('without a zone is shown as it is written, in every zone of the page', () => {
    for (const timeZone of [undefined, 'Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
      expect(inLocale('en-US', date('2026-01-06', 'yyyy-MM-dd HH:mm'), timeZone === undefined ? {} : { timeZone })).toBe('2026-01-06 00:00');
      expect(inLocale('en-US', date('2026-01-06T23:30', 'yyyy-MM-dd HH:mm'), timeZone === undefined ? {} : { timeZone })).toBe('2026-01-06 23:30');
    }
  });

  it('with a zone keeps the clock it was written by, until the application sets the zone of the page', () => {
    const values = ['2026-01-06T23:30:00Z', '2026-01-06T23:30:00-05:00', Date.UTC(2026, 0, 6, 23, 30)];
    const shown = (options: Partial<ProcessorOptions>): unknown[] => values.map(value => inLocale('en-US', date(value, 'yyyy-MM-dd HH:mm'), options));
    expect(shown({})).toEqual(['2026-01-06 23:30', '2026-01-06 23:30', '2026-01-06 23:30']);
    expect(shown({ timeZone: 'Asia/Tokyo' })).toEqual(['2026-01-07 08:30', '2026-01-07 13:30', '2026-01-07 08:30']);
    // Summer and winter time are those of the date.
    expect(['2026-01-06T12:00:00Z', '2026-07-06T12:00:00Z', '2026-01-06T05:00:00Z'].map(value => inLocale('en-US', date(value, 'yyyy-MM-dd HH:mm'), { timeZone: 'America/New_York' }))).toEqual(['2026-01-06 07:00', '2026-07-06 08:00', '2026-01-06 00:00']);
  });

  it('of any year is the same day in a zone, up to the last moment there is', () => {
    const shown = (value: unknown, timeZone: string): unknown => inLocale('en-US', date(value, 'yyyy-MM-dd HH:mm'), { timeZone });
    const values = ['0001-01-01T00:00:00Z', '0050-06-01T00:00:00Z', '0099-12-31T23:59:59Z', '0000-02-29T12:00:00Z', Date.UTC(-44, 2, 15)];
    expect(values.map(value => shown(value, 'UTC'))).toEqual(['0001-01-01 00:00', '0050-06-01 00:00', '0099-12-31 23:59', '0000-02-29 12:00', '-0044-03-15 00:00']);
    expect(values.map(value => shown(value, 'UTC'))).toEqual(values.map(value => inLocale('en-US', date(value, 'yyyy-MM-dd HH:mm'))));
    expect([shown(8.64e15, 'UTC'), shown(8.64e15, 'Asia/Tokyo'), shown(8.64e15, 'Europe/London')]).toEqual(['275760-09-13 00:00', '', '']);
  });

  it('is written by its pattern', () => {
    const shown = (pattern: string, value: unknown = '2026-01-06T00:05:09.5Z'): unknown => inLocale('en-US', date(value, pattern));
    expect(['yy yyyy', 'M MM MMM MMMM', 'd dd', 'E EEEE', 'h hh H HH', 'm mm s ss', 'h:mm a', "h 'o''clock' ''yy", 'yyyy/MM/dd – ok?'.replace('ok', "'ok'"), 'ISO', ''].map(pattern => shown(pattern)))
      .toEqual(['26 2026', '1 01 Jan January', '6 06', 'Tue Tuesday', '12 12 0 00', '5 05 9 09', '12:05 AM', "12 o'clock '26", '2026/01/06 – ok?', '2026-01-06T00:05:09.500Z', '']);
    expect([shown('ISO', '2026-01-06T00:05:00+02:00'), shown('ISO', '2026-01-06T00:05')]).toEqual(['2026-01-05T22:05:00.000Z', '2026-01-06T00:05:00.000']);
  });

  it('that is none is no text, and a pattern that is none fails', () => {
    const { evaluate } = page({});
    for (const value of ['', 'soon', '2026-02-30', '2025-02-29', '2026-13-01', '2026-01-06T25:00', '2026-01-06T24:00:00', '2026-01-06T10:00+99:99', '6/1/2026', 1e300, true, { a: 1 }, { '@path': '/not/yet' }]) expect(evaluate(date(value, 'yyyy')), JSON.stringify(value)).toBe('');
    expect(evaluate(date('2024-02-29', 'd MMM'))).toBe('29 Feb');
    for (const pattern of ['QQQ', 'yyyyy', 'yyyy-MM-ddTHH:mm', 'constructor', "d 'open"]) expect(failureOf(() => evaluate(date('2026-01-06', pattern))), pattern).toMatch(/^EXPRESSION_ERROR: The format of a date has no field/);
    expect(failureOf(() => evaluate(date('2026-01-06', 'd'.repeat(257))))).toMatch(/^EXPRESSION_ERROR: .*256/);
  });
});

it('a number that is none, or a currency that is not there yet, is no text; a wrong option fails', () => {
  const { evaluate } = page({ half: 1.5, two: '2', digits: 2 });
  expect(['x', '', null, '1e999', ' 7 ', '+.5'].map(value => page({ value }).evaluate(call('formatNumber', { value: { '@path': '/value' } })))).toEqual(['', '', '', '', '7', '0.5']);
  expect(evaluate(call('formatCurrency', { value: 1, currency: { '@path': '/not/yet' } }))).toBe('');
  expect(evaluate(call('formatNumber', { value: 1, decimals: { '@path': '/digits' } }))).toBe('1.00');
  expect(evaluate(call('formatNumber', { value: 1, decimals: { '@path': '/not/yet' } }))).toBe('1');
  // An argument the schema does not have changes nothing.
  expect(evaluate(call('formatNumber', { value: 1, currency: 'USD' }))).toBe('1');
  for (const decimals of [-1, 21, 1.5, { '@path': '/half' }, { '@path': '/two' }]) expect(failureOf(() => evaluate(call('formatNumber', { value: 1, decimals })))).toMatch(/^EXPRESSION_ERROR: The decimals/);
  for (const currency of ['US', 'DOLLAR', '$', 'U1D']) expect(failureOf(() => evaluate(call('formatCurrency', { value: 1, currency })))).toMatch(/^EXPRESSION_ERROR: A currency/);
});

it('a formatter is made once for a surface, however many texts use it', () => {
  const made: string[] = [];
  const counted = (name: 'NumberFormat' | 'DateTimeFormat' | 'PluralRules'): unknown =>
    new Proxy(Intl[name], { construct(target, args) { made.push(name); return Reflect.construct(target, args) as object; } });
  vi.stubGlobal('Intl', { NumberFormat: counted('NumberFormat'), DateTimeFormat: counted('DateTimeFormat'), PluralRules: counted('PluralRules') });
  const { evaluate } = page({});
  const row = format("${formatCurrency(value: 5, currency: 'EUR')} ${formatDate(value: '2026-01-06', format: 'EEE')} ${pluralize(value: 5, other: 'x')}");
  const first = evaluate(row);
  for (let index = 0; index < 50; index += 1) expect(evaluate(row)).toBe(first);
  expect(made).toEqual(['NumberFormat', 'DateTimeFormat', 'PluralRules']);
});

it('length and email count what a person sees as characters, and take a text of any size', () => {
  const { evaluate } = page({ faces: '\u{1F600}\u{1F600}', empty: null, long: `a@${'.a'.repeat(100_000)}`, valid: `a@${'b'.repeat(100_000)}.com` });
  expect([['/faces', 2], ['/faces', 1], ['/empty', 0]].map(([path, max]) => evaluate(call('length', { value: { '@path': path }, max })))).toEqual([{ valid: true }, { valid: false }, { valid: true }]);
  const email = (value: unknown): boolean => (evaluate(call('email', { value })) as { valid: boolean }).valid;
  expect(['a@b.co', 'ada.l@mail.example.com', 'a@b', 'a b@c.de', 'a@@b.co', 'a@b.co.', '@b.co', { '@path': '/long' }, { '@path': '/valid' }].map(email)).toEqual([true, true, false, false, false, false, false, false, true]);
});

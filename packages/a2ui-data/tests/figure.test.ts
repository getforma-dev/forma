// The Figure of the catalog "Forma Data": one number, and its change worked out from the two numbers.
import { afterEach, describe, expect, it } from 'vitest';
import { createDataCatalog, type Words } from '../src/index.js';
import { at, draw, type Body } from './support.js';

afterEach(() => document.body.replaceChildren());

/** A period as the sentence holds it: apart, so that its direction moves nothing around it. */
const apart = (period: string): string => `\u2068${period}\u2069`;
const figure = { component: 'Figure', label: 'Parcels delivered', figure: at('/app/parcels') };
function shown(parcels: Body | undefined, options: Parameters<typeof draw>[2] = {}) {
  document.body.replaceChildren();
  const { find } = draw(figure, parcels === undefined ? {} : { app: { parcels } }, options);
  const [plain, number, unit, said] = [...find('.a2ui-figure-number').children].map(part => part.textContent);
  const change = find('.a2ui-figure-change');
  return { label: find('.a2ui-figure-label').textContent, plain, number, unit, said, change: change.textContent, direction: change.dataset.direction, tone: find('.a2ui-figure').dataset.tone, read: find('.a2ui-when > .a2ui-said').textContent?.replace('\u202f', ' '), lang: change.lang };
}

describe('a figure', () => {
  it('has its name, its number as the data holds it and as the page says it, and its change in words', () => {
    expect(shown({ value: 48210, previous: 45310, period: 'week 49', good: 'up', asOf: '2026-12-14T06:00:00Z' })).toEqual({
      label: 'Parcels delivered', plain: '', number: '48210', unit: '', said: '48,210', change: `up 6.4% from ${apart('week 49')} (45,310)`, direction: 'up', tone: 'good', read: 'Dec 14, 2026, 6:00 AM', lang: 'en',
    });
    expect(shown({ value: 1234.5, unit: 'EUR', previous: 1500 })).toMatchObject({ number: '1234.5', unit: 'EUR', said: '€1,234.50', change: 'down 17.7% from €1,500.00', direction: 'down', tone: 'plain' });
    expect(shown({ value: 12, unit: 'kg' })).toMatchObject({ said: '12\u00a0kg', change: '', direction: 'none', tone: 'plain' });
    // The application's own words stand, and the page writes none of its own.
    expect(shown({ value: 48210, text: '48,210 parcels', previous: 48210 })).toMatchObject({ plain: '48,210 parcels', said: '', change: 'no change from 48,210', direction: 'same' });
  });

  it('the change comes from the two numbers alone: points between percentages, and no percentage from 0', () => {
    expect(shown({ value: 96.2, unit: 'percent', previous: 95, period: 'November' })).toMatchObject({ said: '96.2%', change: `up 1.2 points from ${apart('November')} (95%)` });
    expect(shown({ value: 3, previous: 0 })).toMatchObject({ change: 'up from 0', direction: 'up' });
    expect(shown({ value: -5, previous: -4, period: 'May' })).toMatchObject({ said: '-5', change: `down 25% from ${apart('May')} (-4)`, direction: 'down' });
    // Which way is good news chooses the colour, and never the word.
    expect([shown({ value: 2, previous: 1, good: 'up' }).tone, shown({ value: 2, previous: 1, good: 'down' }).tone, shown({ value: 1, previous: 2, good: 'down' }).tone, shown({ value: 1, previous: 1, good: 'up' }).tone, shown({ value: 2, previous: 1 }).tone])
      .toEqual(['good', 'bad', 'good', 'plain', 'plain']);
  });

  it('an amount below 0 is a part of its own with its brackets, wherever the words put it, and any other sentence is in one piece', () => {
    const parts = (words: Words, more: Body = {}): (string | null)[] => {
      shown({ value: -5, previous: -4, unit: 'EUR', period: '{previous}', ...more }, { catalog: createDataCatalog({ words }) });
      const change = document.querySelector('.a2ui-figure-change')!, amount = change.querySelector('.a2ui-amount')!;
      const before = document.createRange(), after = document.createRange();
      before.setStart(change, 0);
      before.setEndBefore(amount);
      after.setStartAfter(amount);
      after.setEnd(change, change.childNodes.length);
      return [before.toString(), amount.textContent, after.toString()];
    };
    // The period of an application is its text, whatever it looks like.
    const period = apart('{previous}');
    expect(parts({})).toEqual([`down 25% from ${period} `, '(-€4.00)', '']);
    expect(parts({ since: '({previous}) {period}: {change}' })).toEqual(['', '(-€4.00)', ` ${period}: down 25%`]);
    expect(parts({ since: '{period}（{previous}）から{change}' })).toEqual([period, '（-€4.00）', 'からdown 25%']);
    expect(parts({}, { period: undefined })).toEqual(['down 25% from ', '-€4.00', '']);
    // Without a sign there is nothing to keep together, and neither beside the application's own words.
    expect(parts({}, { previous: 4 })).toEqual([`down 225% from ${period} (€4.00)`, '', '']);
    expect(parts({}, { text: 'five less' })).toEqual([`down 25% from ${period}`, '', '']);
  });

  it('the direction of the sentence is that of its first letter, and the period has no part in it', () => {
    const dir = (since: string, more: Body = {}): string => {
      shown({ value: -5, previous: -4, unit: 'EUR', period: 'الأسبوع', ...more }, { catalog: createDataCatalog({ words: { since, before: since, up: '{amount}', down: '{amount}' } }) });
      return document.querySelector<HTMLElement>('.a2ui-figure-change')!.dir;
    };
    expect(['{period} göre {change} ({previous})', '{change} from {period} ({previous})', '({previous}) {period}: {change}'].map(since => dir(since))).toEqual(['ltr', 'ltr', 'ltr']);
    expect(['{period}: {change} منذ', 'ירד {change}', '\u200f{change} from {period}', '\u{1e900}{change}'].map(since => dir(since, { period: 'week 49' }))).toEqual(['rtl', 'rtl', 'rtl', 'rtl']);
    // An Arabic digit and an Arabic comma are no letters, and a mark of direction counts as one.
    expect(['\u0665\u060c {change} from', '\u200e{change} منذ'].map(since => dir(since))).toEqual(['ltr', 'ltr']);
    // The unit is a part of the sentence. Beside the application's own words only the period stands there.
    expect(dir('({previous}) {change}', { unit: 'طرد' })).toBe('rtl');
    expect(dir('{previous} göre', { text: 'five less' })).toBe('ltr');
  });

  it('a small number and a small change are written, and never as 0', () => {
    expect(shown({ value: 0.0004, unit: 'kg', previous: 0.0003 })).toMatchObject({ number: '0.0004', said: '0.0004\u00a0kg', change: 'up 33.3% from 0.0003\u00a0kg' });
    expect(shown({ value: 0.004, unit: 'percent' })).toMatchObject({ said: '0.004%' });
    // One decimal, and the first digit of what is less.
    expect(shown({ value: 3, previous: 7 })).toMatchObject({ change: 'down 57.1% from 7' });
    expect(shown({ value: 10_004, previous: 10_000, period: 'week 49', good: 'up' })).toMatchObject({ change: `up 0.04% from ${apart('week 49')} (10,000)`, tone: 'good' });
    expect(shown({ value: 48_210, previous: 48_209 })).toMatchObject({ change: 'up 0.002% from 48,209' });
    expect(shown({ value: 96.24, unit: 'percent', previous: 96.2 })).toMatchObject({ change: 'up 0.04 points from 96.2%' });
    // Two numbers that differ only by what a computer adds are the same, whichever of them is whole.
    expect(shown({ value: 0.3, previous: 0.1 + 0.2, good: 'up' })).toMatchObject({ change: 'no change from 0.3', direction: 'same', tone: 'plain' });
    for (const [value, previous] of [[100, 99.99999999999999], [99.99999999999999, 100]]) {
      expect(shown({ value, previous, good: 'up' })).toMatchObject({ said: '100', change: 'no change from 100', direction: 'same', tone: 'plain' });
    }
    // The last of 15 digits still counts, on either side of a whole number.
    expect(shown({ value: 100, previous: 99.9999999999999 }).direction).toBe('up');
    expect(shown({ value: 99.9999999999999, previous: 100 }).direction).toBe('down');
    expect(shown({ value: 9_007_199_254_740_991, previous: 9_007_199_254_740_990 })).toMatchObject({ said: '9,007,199,254,740,991', direction: 'up' });
    // A change without an end is a direction.
    expect(shown({ value: 1e308, previous: -1e308 }).change).toMatch(/^up from -1/);
  });

  it('a number in the words of the application is measured from the period alone, because the number before has no such words', () => {
    expect(shown({ value: 7.4, text: '7 h 24 min', previous: 7.9, period: 'week 49', good: 'down' })).toMatchObject({ plain: '7 h 24 min', change: `down 6.3% from ${apart('week 49')}`, tone: 'good' });
  });

  it('without a number it says so in words, and never shows a 0', () => {
    expect(shown(undefined)).toMatchObject({ plain: '', number: '', said: 'no value', change: '', direction: 'none', tone: 'plain', read: '' });
    expect(shown({ value: 'many', previous: 4 })).toMatchObject({ number: '', said: 'no value', change: '' });
    expect(shown({ value: 0, previous: 4 })).toMatchObject({ number: '0', said: '0', change: 'down 100% from 4' });
  });

  it('every string is text, and the application has its own words', () => {
    const hostile = '<b onclick=alert(1)>x</b>';
    document.body.replaceChildren();
    const { element, find } = draw({ ...figure, label: hostile }, { app: { parcels: { value: 1, unit: hostile, text: hostile, period: hostile, previous: 0, asOf: hostile } } });
    expect(element.querySelectorAll('b')).toHaveLength(0);
    expect([find('.a2ui-figure-label').textContent, find('.a2ui-plain').textContent, find('.a2ui-figure-change').textContent]).toEqual([hostile, hostile, `up from ${apart(hostile)}`]);
    document.body.replaceChildren();
    const unit = draw(figure, { app: { parcels: { value: 1, unit: hostile, period: hostile, previous: 0 } } });
    expect(unit.element.querySelectorAll('b')).toHaveLength(0);
    expect([unit.find('.a2ui-number + .a2ui-unit').textContent, unit.find('.a2ui-figure-number > .a2ui-said').textContent, unit.find('.a2ui-figure-change').textContent]).toEqual([hostile, `1\u00a0${hostile}`, `up from ${apart(hostile)} (0\u00a0${hostile})`]);

    const words = { lang: 'de', up: '{amount} mehr', down: '{amount} weniger', same: 'unverändert', points: '{amount} Punkte', since: '{change} als {period} ({previous})', before: '{change} als {previous}', empty: 'kein Wert' };
    const german = { catalog: createDataCatalog({ words }), locale: 'de-DE' };
    expect(shown({ value: 48210, previous: 45310, period: 'in Woche 49' }, german)).toMatchObject({ said: '48.210', change: `6,4\u00a0% mehr als ${apart('in Woche 49')} (45.310)`, lang: 'de' });
    expect(shown(undefined, german)).toMatchObject({ said: 'kein Wert' });
  });
});

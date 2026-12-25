// The Figure of the catalog "Forma Data": one number, and its change worked out from the two numbers.
import { afterEach, describe, expect, it } from 'vitest';
import { createDataCatalog } from '../src/index.js';
import { at, draw, type Body } from './support.js';

afterEach(() => document.body.replaceChildren());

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
      label: 'Parcels delivered', plain: '', number: '48210', unit: '', said: '48,210', change: 'up 6.4% from week 49 (45,310)', direction: 'up', tone: 'good', read: 'Dec 14, 2026, 6:00 AM', lang: 'en',
    });
    expect(shown({ value: 1234.5, unit: 'EUR', previous: 1500 })).toMatchObject({ number: '1234.5', unit: 'EUR', said: '€1,234.50', change: 'down 17.7% from €1,500.00', direction: 'down', tone: 'plain' });
    expect(shown({ value: 12, unit: 'kg' })).toMatchObject({ said: '12\u00a0kg', change: '', direction: 'none', tone: 'plain' });
    // The application's own words stand, and the page writes none of its own.
    expect(shown({ value: 48210, text: '48,210 parcels', previous: 48210 })).toMatchObject({ plain: '48,210 parcels', said: '', change: 'no change from 48,210', direction: 'same' });
  });

  it('the change comes from the two numbers alone: points between percentages, and no percentage from 0', () => {
    expect(shown({ value: 96.2, unit: 'percent', previous: 95, period: 'November' })).toMatchObject({ said: '96.2%', change: 'up 1.2 points from November (95%)' });
    expect(shown({ value: 3, previous: 0 })).toMatchObject({ change: 'up from 0', direction: 'up' });
    expect(shown({ value: -5, previous: -4, period: 'May' })).toMatchObject({ said: '-5', change: 'down 25% from May (-4)', direction: 'down' });
    // Which way is good news chooses the colour, and never the word.
    expect([shown({ value: 2, previous: 1, good: 'up' }).tone, shown({ value: 2, previous: 1, good: 'down' }).tone, shown({ value: 1, previous: 2, good: 'down' }).tone, shown({ value: 1, previous: 1, good: 'up' }).tone, shown({ value: 2, previous: 1 }).tone])
      .toEqual(['good', 'bad', 'good', 'plain', 'plain']);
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
    expect([find('.a2ui-figure-label').textContent, find('.a2ui-plain').textContent, find('.a2ui-figure-change').textContent]).toEqual([hostile, hostile, `up from ${hostile} (0\u00a0${hostile})`]);

    const words = { lang: 'de', up: '{amount} mehr', down: '{amount} weniger', same: 'unverändert', points: '{amount} Punkte', since: '{change} als {period} ({previous})', before: '{change} als {previous}', empty: 'kein Wert' };
    const german = { catalog: createDataCatalog({ words }), locale: 'de-DE' };
    expect(shown({ value: 48210, previous: 45310, period: 'in Woche 49' }, german)).toMatchObject({ said: '48.210', change: '6,4\u00a0% mehr als in Woche 49 (45.310)', lang: 'de' });
    expect(shown(undefined, german)).toMatchObject({ said: 'kein Wert' });
  });
});

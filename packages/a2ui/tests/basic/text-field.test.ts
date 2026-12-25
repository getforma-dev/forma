import { afterEach, describe, expect, it, vi } from 'vitest';
import { basicCatalog } from '../../src/basic.js';
import { drawSurface } from '../../src/testing.js';
import { numberFrom } from '../../src/basic/text-values.js';

afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks(); });

async function page(component: object, dataModel: Record<string, unknown> = {}) {
  const root = { id: 'root', component: '', ...component };
  const screen = await drawSurface(basicCatalog, { dataModel, components: [root] });
  const { host, write: data } = screen;
  const find = (selector: string): HTMLInputElement => host.querySelector(selector)!;
  return { screen, host, find, data, field: () => find('input, textarea'), change: (properties: object) => screen.send({ version: '1.0', updateComponents: { surfaceId: 'surface', components: [{ ...root, ...properties }] } }) };
}
/** One of which nothing is reported, no warning either. */
async function draw(...given: Parameters<typeof page>): ReturnType<typeof page> {
  const drawn = await page(...given);
  expect(drawn.screen.reports()).toEqual([]);
  return drawn;
}
const text = (more: object = {}): object => ({ component: 'TextField', label: 'Note', value: { '@path': '/v' }, placeholder: { '@path': '/p' }, ...more });

describe('what a number field writes', () => {
  const german = (): void => { vi.spyOn(Number.prototype, 'toLocaleString').mockReturnValue('1,5'); };
  const english = (): void => { vi.spyOn(Number.prototype, 'toLocaleString').mockReturnValue('1.5'); };
  it.each([
    ['1.5', '1.5'], ['1,5', '1.5'], ['-1,50', '-1.50'], ['+0,125', '+0.125'], [',5', '.5'], ['1,', '1.'], [' 12,75 ', '12.75'], ['1234,567', '1234.567'], ['1,2345', '1.2345'],
    // What is no number in anybody's writing, or has marks of both kinds, says so itself.
    ['', ''], [',', ','], ['1.234', '1.234'], ['1.234,5', '1.234,5'], ['1,234.5', '1,234.5'], ['1,234,567', '1,234,567'], ['1,5 kg', '1,5 kg'], ['a,b', 'a,b'], ['-', '-'],
  ])('%j is written as %j in every language', (typed, written) => {
    english();
    expect(numberFrom(typed)).toBe(written);
    german();
    expect(numberFrom(typed)).toBe(written);
  });
  it('a comma before three digits is a decimal one only for a person who writes it so', () => {
    english();
    expect(['1,234', '-12,000', '0,125'].map(numberFrom)).toEqual(['1,234', '-12,000', '0.125']);
    german();
    expect(['1,234', '-12,000', '0,125'].map(numberFrom)).toEqual(['1.234', '-12.000', '0.125']);
  });
  it('takes a very long text in no time', () => {
    const digits = '1'.repeat(1e6);
    expect([numberFrom(digits), numberFrom(`${digits},x`)]).toEqual([digits, `${digits},x`]);
  });
});

describe('a TextField', () => {
  it.each([
    ['shortText', 'INPUT', { type: 'text', inputmode: 'text', autocomplete: null }], ['number', 'INPUT', { type: 'text', inputmode: 'decimal', autocomplete: null }],
    ['longText', 'TEXTAREA', { type: null, inputmode: null, autocomplete: null }], ['obscured', 'INPUT', { type: 'password', inputmode: null, autocomplete: 'new-password' }],
  ])('%s is the platform\'s own control, with its label, its placeholder and its sentences', async (variant, tag, attributes) => {
    const { field, find, change } = await draw(text({ variant }), { v: 'one\ntwo'.slice(0, tag === 'TEXTAREA' ? 7 : 3), p: 'Write here' });
    expect(field().tagName).toBe(tag);
    expect(Object.fromEntries(Object.keys(attributes).map(name => [name, field().getAttribute(name)]))).toEqual(attributes);
    expect([field().value, field().placeholder, find('label').contains(field()), find('.a2ui-label').textContent]).toEqual([tag === 'TEXTAREA' ? 'one\ntwo' : 'one', 'Write here', true, 'Note']);
    expect(document.getElementById(field().getAttribute('aria-describedby')!)).toBe(find('.a2ui-text-field > div'));
    await change({ variant: 'shortText', label: 'Other' });
    expect([field().type, field().value.slice(0, 3), find('.a2ui-label').textContent]).toEqual(['text', 'one', 'Other']);
  });

  it('is empty, without a placeholder, where there is nothing', async () => {
    const { field, data } = await draw(text());
    expect([field().value, field().getAttribute('placeholder'), field().getAttribute('aria-invalid')]).toEqual(['', null, null]);
    for (const [value, shown] of [[12.5, '12.5'], [true, 'true'], [{ a: 1 }, '{"a":1}'], ['<b>', '<b>'], [null, '']] as const) {
      await data('/v', value);
      expect(field().value).toBe(shown);
    }
  });

  it('a secret is in no attribute and in no text of the page, not when it is sent and not when it changes', async () => {
    const { host, field, data, change } = await draw(text({ variant: 'obscured' }), { v: 'hunter2' });
    expect([field().value, host.innerHTML.includes('hunter2')]).toEqual(['hunter2', false]);
    await data('/v', 'correct horse');
    expect([field().value, host.innerHTML.includes('horse')]).toEqual(['correct horse', false]);
    await data('/v', null);
    expect(field().value).toBe('');
    // The good thing beside it: another variant has its text where a server would write it.
    await data('/v', 'seen');
    await change({ variant: 'shortText' });
    expect([field().value, field().getAttribute('value')]).toEqual(['seen', 'seen']);
  });
});

describe('a DateTimeInput', () => {
  const date = (more: object = {}): object => ({ component: 'DateTimeInput', label: 'When', value: { '@path': '/v' }, enableDate: true, ...more });
  it('is the control for what it lets a person pick, with its limits', async () => {
    const { field, find, change } = await draw(date({ enableTime: true, min: '2025-01-01', max: '2025-12-31' }), { v: '2025-06-15T08:00:00' });
    const shows = (): unknown[] => ['type', 'value', 'min', 'max'].map(name => field().getAttribute(name));
    expect([shows(), find('label').contains(field()), find('.a2ui-label').textContent]).toEqual([['datetime-local', '2025-06-15T08:00:00', '2025-01-01T00:00', '2025-12-31T23:59'], true, 'When']);
    await change({ enableTime: false });
    expect(shows()).toEqual(['date', '2025-06-15', '2025-01-01', '2025-12-31']);
    await change({ enableDate: false, enableTime: true, min: '09:00:00', max: '17:00:00' });
    expect(shows()).toEqual(['time', '08:00:00', '09:00:00', '17:00:00']);
    // Neither is the standard's default, and there is no control for nothing. Without limits a year still has four digits.
    document.body.replaceChildren();
    const bare = (await draw({ component: 'DateTimeInput', value: '2025-06-15' })).field();
    expect(['type', 'value', 'min', 'max'].map(name => bare.getAttribute(name))).toEqual(['date', '2025-06-15', '', '9999-12-31']);
    // So has it with a limit that is no date.
    document.body.replaceChildren();
    expect((await page(date({ max: 'never' }))).field().getAttribute('max')).toBe('9999-12-31');
  });
  it('is empty for what is no date, and shows the next one that is', async () => {
    const { field, data } = await draw(date(), { v: 'next week' });
    expect(field().value).toBe('');
    for (const [value, shown] of [['2025-06-15', '2025-06-15'], [20250615, ''], ['2025-06-16', '2025-06-16'], [null, '']] as const) {
      await data('/v', value);
      expect(field().value).toBe(shown);
    }
  });
});

it('a limit of a DateTimeInput that is no date is told once and is none, and one that only says nothing here is no mistake', async () => {
  const { screen, find, change } = await page({ component: 'DateTimeInput', label: 'Day', value: '', enableDate: true, min: 'soon', max: { '@path': '/max' } }, { max: '2026-13-45' });
  const said = (name: string): object => expect.objectContaining({ code: 'DATA_ERROR', level: 'warning', componentId: 'root', path: `/${name}`, message: `Component "root": "${name}" needs a date, a time or both, by ISO 8601, and got something else. The component is drawn without it.` });
  const told = [said('min'), said('max')];
  expect(screen.reports()).toEqual(told);
  // As if it had not been sent.
  expect([find('input').getAttribute('min') || null, find('input').getAttribute('max')]).toEqual([null, '9999-12-31']);
  for (const min of ['later', '2026-01-31', '2026-01-31T09:30:00Z', '09:30', '', '9999-12-31T23:59:59-12:00']) await change({ min });
  expect(screen.reports()).toEqual(told);
});

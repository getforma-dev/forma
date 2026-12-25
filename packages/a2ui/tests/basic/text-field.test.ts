import { afterEach, describe, expect, it, vi } from 'vitest';
import { basicCatalog } from '../../src/basic.js';
import { MessageProcessor, renderSurfaces, type ComponentImplementation } from '../../src/index.js';
import { numberFrom } from '../../src/basic/text-values.js';

afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks(); });

function draw(component: object, dataModel: object = {}) {
  const processor = new MessageProcessor<ComponentImplementation>({ catalogs: [basicCatalog] });
  const reports: unknown[] = [];
  processor.onReport(report => reports.push(report));
  const host = document.body.appendChild(document.createElement('main'));
  renderSurfaces(processor, host);
  const send = (operation: string, body: object): void => processor.processMessages({ version: '1.0', [operation]: { surfaceId: 's', ...body } });
  send('createSurface', { catalogId: basicCatalog.id, dataModel, components: [{ id: 'root', ...component }] });
  expect(reports).toEqual([]);
  const find = (selector: string): HTMLInputElement => host.querySelector(selector)!;
  return { host, find, field: () => find('input, textarea'), change: (properties: object) => send('updateComponents', { components: [{ id: 'root', ...component, ...properties }] }), data: (path: string, value: unknown) => send('updateDataModel', { path, value }) };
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
  ])('%s is the platform\'s own control, with its label, its placeholder and its sentences', (variant, tag, attributes) => {
    const { field, find, change } = draw(text({ variant }), { v: 'one\ntwo'.slice(0, tag === 'TEXTAREA' ? 7 : 3), p: 'Write here' });
    expect(field().tagName).toBe(tag);
    expect(Object.fromEntries(Object.keys(attributes).map(name => [name, field().getAttribute(name)]))).toEqual(attributes);
    expect([field().value, field().placeholder, find('label').contains(field()), find('.a2ui-label').textContent]).toEqual([tag === 'TEXTAREA' ? 'one\ntwo' : 'one', 'Write here', true, 'Note']);
    expect(document.getElementById(field().getAttribute('aria-describedby')!)).toBe(find('.a2ui-text-field > div'));
    change({ variant: 'shortText', label: 'Other' });
    expect([field().type, field().value.slice(0, 3), find('.a2ui-label').textContent]).toEqual(['text', 'one', 'Other']);
  });

  it('is empty, without a placeholder, where there is nothing', () => {
    const { field, data } = draw(text());
    expect([field().value, field().getAttribute('placeholder'), field().getAttribute('aria-invalid')]).toEqual(['', null, null]);
    for (const [value, shown] of [[12.5, '12.5'], [true, 'true'], [{ a: 1 }, '{"a":1}'], ['<b>', '<b>'], [null, '']] as const) {
      data('/v', value);
      expect(field().value).toBe(shown);
    }
  });

  it('a secret is in no attribute and in no text of the page, not when it is sent and not when it changes', () => {
    const { host, field, data, change } = draw(text({ variant: 'obscured' }), { v: 'hunter2' });
    expect([field().value, host.innerHTML.includes('hunter2')]).toEqual(['hunter2', false]);
    data('/v', 'correct horse');
    expect([field().value, host.innerHTML.includes('horse')]).toEqual(['correct horse', false]);
    data('/v', null);
    expect(field().value).toBe('');
    // The good thing beside it: another variant has its text where a server would write it.
    data('/v', 'seen');
    change({ variant: 'shortText' });
    expect([field().value, field().getAttribute('value')]).toEqual(['seen', 'seen']);
  });
});

describe('a DateTimeInput', () => {
  const date = (more: object = {}): object => ({ component: 'DateTimeInput', label: 'When', value: { '@path': '/v' }, enableDate: true, ...more });
  it('is the control for what it lets a person pick, with its limits', () => {
    const { field, find, change } = draw(date({ enableTime: true, min: '2025-01-01', max: '2025-12-31' }), { v: '2025-06-15T08:00:00' });
    const shows = (): unknown[] => ['type', 'value', 'min', 'max'].map(name => field().getAttribute(name));
    expect([shows(), find('label').contains(field()), find('.a2ui-label').textContent]).toEqual([['datetime-local', '2025-06-15T08:00:00', '2025-01-01T00:00', '2025-12-31T23:59'], true, 'When']);
    change({ enableTime: false });
    expect(shows()).toEqual(['date', '2025-06-15', '2025-01-01', '2025-12-31']);
    change({ enableDate: false, enableTime: true, min: '09:00:00', max: '17:00:00' });
    expect(shows()).toEqual(['time', '08:00:00', '09:00:00', '17:00:00']);
    // Neither is the standard's default, and there is no control for nothing. Without limits a year still has four digits.
    document.body.replaceChildren();
    const bare = draw({ component: 'DateTimeInput', value: '2025-06-15' }).field();
    expect(['type', 'value', 'min', 'max'].map(name => bare.getAttribute(name))).toEqual(['date', '2025-06-15', '', '9999-12-31']);
    // So has it with a limit that is no date.
    document.body.replaceChildren();
    expect(draw(date({ max: 'never' })).field().getAttribute('max')).toBe('9999-12-31');
  });
  it('is empty for what is no date, and shows the next one that is', () => {
    const { field, data } = draw(date(), { v: 'next week' });
    expect(field().value).toBe('');
    for (const [value, shown] of [['2025-06-15', '2025-06-15'], [20250615, ''], ['2025-06-16', '2025-06-16'], [null, '']] as const) {
      data('/v', value);
      expect(field().value).toBe(shown);
    }
  });
});

it('a limit of a DateTimeInput that is no date is told once and is none, and one that only says nothing here is no mistake', async () => {
  const { find, change, reports } = drawDate({ min: 'soon', max: { '@path': '/max' } }, { max: '2026-13-45' });
  await Promise.resolve();
  const said = (name: string): object => expect.objectContaining({ code: 'DATA_ERROR', level: 'warning', componentId: 'root', path: `/${name}`, message: `Component "root": "${name}" needs a date, a time or both, by ISO 8601, and got something else. The component is drawn without it.` });
  expect(reports.splice(0)).toEqual([said('min'), said('max')]);
  // As if it had not been sent.
  expect([find('input').getAttribute('min') || null, find('input').getAttribute('max')]).toEqual([null, '9999-12-31']);
  for (const min of ['later', '2026-01-31', '2026-01-31T09:30:00Z', '09:30', '', '9999-12-31T23:59:59-12:00']) change({ min });
  await Promise.resolve();
  expect(reports).toEqual([]);
});

function drawDate(more: object, dataModel: object) {
  const processor = new MessageProcessor<ComponentImplementation>({ catalogs: [basicCatalog] });
  const reports: unknown[] = [];
  processor.onReport(report => reports.push(report));
  const host = document.body.appendChild(document.createElement('main'));
  renderSurfaces(processor, host);
  const root = { id: 'root', component: 'DateTimeInput', label: 'Day', value: '', enableDate: true };
  const send = (operation: string, body: object): void => processor.processMessages({ version: '1.0', [operation]: { surfaceId: 's', ...body } });
  send('createSurface', { catalogId: basicCatalog.id, dataModel, components: [{ ...root, ...more }] });
  return { reports, find: (selector: string): HTMLInputElement => host.querySelector(selector)!, change: (now: object): void => send('updateComponents', { components: [{ ...root, ...more, ...now }] }) };
}

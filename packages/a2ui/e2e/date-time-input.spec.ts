// A person picks a date in the browser's own control, on the clock of the zone they are in.
import type { Page } from '@playwright/test';
import type { Rig } from './pages/rig.js';
import { expect, test } from './support/page.js';
declare const rig: Rig;
declare global { var stage: ReturnType<Rig['draw']> }

type Body = Record<string, unknown>;
const at = (path: string): Body => ({ '@path': path });
const BOTH = { enableDate: true, enableTime: true };
const when = (more: Body = {}): Body => ({ id: 'when', component: 'DateTimeInput', label: 'When', value: at('/when'), enableDate: true, ...more });

/** The control, and a text field after it to go on to. */
const draw = (page: Page, dataModel: Body, component: Body): Promise<void> => page.evaluate(body => { globalThis.stage = rig.draw({ catalogId: rig.basicCatalog.id, ...body }); }, {
  components: [{ id: 'root', component: 'Column', children: ['when', 'next'] }, component, { id: 'next', component: 'TextField', label: 'Next', value: at('/next') }], dataModel,
});
const send = (page: Page, component: Body): Promise<void> => page.evaluate(component => globalThis.stage.send(rig.messages.components([component])), component);
const data = (page: Page, value: unknown): Promise<void> => page.evaluate(value => globalThis.stage.send(rig.messages.data('/when', value)), value);
const written = (page: Page): Promise<unknown> => page.evaluate(() => { rig.describeView(globalThis.stage.view); return globalThis.stage.surface.dataModel.get('/when'); });
const shown = (page: Page): Promise<string> => page.getByLabel('When').inputValue();
const lines = (page: Page): Promise<unknown> => page.evaluate(() => [globalThis.stage.find('input').getAttribute('aria-invalid'), ...globalThis.stage.findAll('.a2ui-date-time-input p').map(({ textContent }) => textContent)]);
const leave = (page: Page): Promise<void> => page.getByLabel('Next').click();
/** A day in the sentence of a browser, which is its own: Chromium and Firefox write it as the person reads it, and WebKit as the attribute has it. */
const day = (written: string): RegExp => { const [month, date, year] = written.split('/'); return new RegExp(`${written}|${year}-${month}-${date}`); };
/** Puts the caret in the first part of the control. */
const enter = async (page: Page): Promise<void> => { await page.getByLabel('When').focus(); };

test.use({ locale: 'en-US', timezoneId: 'Europe/Berlin' });

test('an update that arrives while a person is changing one part waits until they leave', async ({ page, browserName }) => {
  await draw(page, { when: '2025-06-15' }, when());
  await enter(page);
  await page.keyboard.type('07');
  expect([await shown(page), await written(page)]).toEqual(['2025-07-15', '2025-07-15']);
  await data(page, '2030-01-01');
  expect(await shown(page)).toBe('2025-07-15');
  // After two digits Chromium and Firefox are in the next part. In WebKit a person goes there.
  if (browserName === 'webkit') await page.keyboard.press('ArrowRight');
  await page.keyboard.type('20');
  expect([await shown(page), await written(page)]).toEqual(['2025-07-20', '2025-07-20']);
  await data(page, '2030-01-01');
  await data(page, '2031-02-03');
  expect(await shown(page)).toBe('2025-07-20');
  await leave(page);
  // They typed after their last action on the surface, so the date is theirs. The next one shows at once.
  await expect(page.getByLabel('When')).toHaveValue('2025-07-20');
  expect(await written(page)).toBe('2025-07-20');
  await data(page, '2031-02-03');
  await expect(page.getByLabel('When')).toHaveValue('2031-02-03');
  expect(await written(page)).toBe('2031-02-03');
});

test('a part that is taken out leaves the other parts there, and the value keeps its zone when it is whole again', async ({ page }) => {
  await draw(page, { when: '2026-01-31T09:30:00Z' }, when(BOTH));
  expect(await shown(page)).toBe('2026-01-31T10:30');
  await enter(page);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Backspace');
  expect([await shown(page), await written(page)]).toEqual(['', '']);
  await data(page, '2030-01-01T00:00:00Z');
  await page.keyboard.type('15');
  expect([await shown(page), await written(page)]).toEqual(['2026-01-15T10:30', '2026-01-15T10:30:00+01:00']);
  await leave(page);
  await expect(page.getByLabel('When')).toHaveValue('2026-01-15T10:30');
  // On the other side of the change of the clocks the same hour has another zone.
  await enter(page);
  await page.keyboard.type('07');
  expect(await written(page)).toBe('2026-07-15T10:30:00+02:00');
});

test('a year is typed digit by digit, and only the whole one is judged, when they leave', async ({ page, browserName }) => {
  await draw(page, { when: '2025-06-15' }, when({ min: '2025-01-01', max: '2025-12-31' }));
  await enter(page);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  for (const [key, value] of [['2', '0002-06-15'], ['0', '0020-06-15'], ['2', '0202-06-15'], ['6', '2026-06-15']] as const) {
    await page.keyboard.type(key);
    // Firefox says nothing of a year before its fourth digit, so until then the date is the one before.
    expect([await written(page), await lines(page)]).toEqual([browserName === 'firefox' && key !== '6' ? '2025-06-15' : value, [null, '', '', '']]);
  }
  await leave(page);
  // The sentence is the browser's own.
  expect(await lines(page)).toEqual(['true', expect.stringMatching(day('12/31/2025')), '', '']);
  await data(page, '2025-07-01');
  expect(await lines(page)).toEqual([null, '', '', '']);
});

test('a limit that means "none" is none, also where its moment falls in the year 10000', async ({ page }) => {
  for (const max of ['9999-12-31T23:59:59Z', '9999-12-31T23:59:59.9999999Z']) {
    await page.evaluate(() => document.body.replaceChildren());
    await draw(page, { when: '2025-06-15T08:00:00Z' }, when({ ...BOTH, max }));
    expect(await lines(page)).toEqual([null, '', '', '']);
    // A browser takes a year of six digits where no limit has four.
    await expect(page.getByLabel('When')).toHaveAttribute('max', '9999-12-31T23:59');
    await page.getByLabel('When').fill('2025-07-01T10:00');
    await leave(page);
    expect([await written(page), await lines(page)]).toEqual(['2025-07-01T10:00:00+02:00', [null, '', '', '']]);
  }
});

test('a date outside the limits has the browser\'s sentence whoever set it, and the sentence names the limit of now', async ({ page }) => {
  await draw(page, { when: '2027-01-01T00:00:00Z' }, when({ ...BOTH, max: '2026-01-01T00:00:00Z' }));
  expect(await lines(page)).toEqual(['true', expect.stringMatching(day('01/01/2026')), '', '']);
  await expect(page.getByLabel('When')).toHaveAccessibleDescription(day('01/01/2026'));
  await page.getByLabel('When').fill('2026-07-01T10:00');
  // While they correct it, it is seen and not read out.
  expect(await lines(page)).toEqual(['true', '', '', expect.stringMatching(day('01/01/2026'))]);
  await leave(page);
  expect(await lines(page)).toEqual(['true', expect.stringMatching(day('01/01/2026')), '', '']);
  await send(page, when({ ...BOTH, max: '2025-01-01T00:00:00Z' }));
  expect(await lines(page)).toEqual(['true', expect.stringMatching(day('01/01/2025')), '', '']);
  await send(page, when({ ...BOTH, min: '2028-01-01T00:00:00Z' }));
  expect(await lines(page)).toEqual(['true', expect.stringMatching(day('01/01/2028')), '', '']);
  await send(page, when(BOTH));
  expect(await lines(page)).toEqual([null, '', '', '']);
});

test('a value with seconds, and a time in a range over midnight, are told the limit and nothing about steps', async ({ page }) => {
  await draw(page, { when: '2025-06-15T08:00:15' }, when({ ...BOTH, max: '2025-06-01T00:00:00' }));
  expect(await lines(page)).toEqual(['true', expect.stringMatching(day('06/01/2025')), '', '']);
  // The sentence is the browser's own. Some builds write the space before PM as one that does not break, and WebKit
  // names only the limit that the time is on the wrong side of, as the attribute has it.
  await data(page, '12:00:15');
  await send(page, when({ enableDate: false, enableTime: true, min: '22:00', max: '06:00' }));
  expect(await lines(page)).toEqual(['true', expect.stringMatching(/10:00\sPM.*6:00\sAM|6:00\sAM.*10:00\sPM|22:00/), '', '']);
  await data(page, '23:00:15');
  expect(await lines(page)).toEqual([null, '', '', '']);
});

test('an empty field is written with a zone when one of its limits has one', async ({ page }) => {
  await draw(page, { when: '' }, when({ ...BOTH, min: '2026-01-01', max: '2026-12-31T00:00:00Z' }));
  await page.getByLabel('When').fill('2026-07-01T10:00');
  expect(await written(page)).toBe('2026-07-01T10:00:00+02:00');
});

test('a missing date is asked for, and held against them once they left it empty', async ({ page }) => {
  await draw(page, { when: '' }, when({ '@checks': [{ condition: { '@call': 'required', args: { value: at('/when') } }, message: 'Pick a day.' }] }));
  expect(await lines(page)).toEqual([null, '', '', 'Pick a day.']);
  await expect(page.getByLabel('When')).toHaveAccessibleDescription('Pick a day.');
  // Passing through is no answer.
  await page.getByLabel('When').click();
  await leave(page);
  expect(await lines(page)).toEqual([null, '', '', 'Pick a day.']);
  await page.getByLabel('When').fill('2025-06-15');
  expect(await lines(page)).toEqual([null, '', '', '']);
  await page.getByLabel('When').fill('');
  expect(await lines(page)).toEqual([null, '', '', 'Pick a day.']);
  await leave(page);
  expect(await lines(page)).toEqual(['true', 'Pick a day.', '', '']);
});

test('a time that is left half typed is not held against them', async ({ page }) => {
  await draw(page, { when: '' }, when({ enableDate: false, enableTime: true, '@checks': [{ condition: { '@call': 'required', args: { value: at('/when') } }, message: 'Pick a time.' }] }));
  await enter(page);
  await page.keyboard.type('5');
  await leave(page);
  expect([await shown(page), await lines(page)]).toEqual(['', [null, '', '', 'Pick a time.']]);
});

test('the control may change what it lets a person pick, and keeps the value', async ({ page, problems }) => {
  await draw(page, { when: '2025-06-15T08:00:00' }, when());
  for (const [more, value] of [[BOTH, '2025-06-15T08:00'], [{ enableDate: false, enableTime: true }, '08:00:00'], [{}, '2025-06-15'], [{ enableDate: false, enableTime: true }, '08:00:00'], [BOTH, '2025-06-15T08:00']] as const) {
    await send(page, when(more));
    expect(await shown(page)).toBe(value);
  }
  expect(await written(page)).toBe('2025-06-15T08:00:00');
  // Chrome notes that the control of the new kind cannot hold the old value, before it is given the new one.
  expect(problems.splice(0).filter(problem => !problem.includes('does not conform to the required format'))).toEqual([]);
});

test('seconds that the value had are shown and kept', async ({ page }) => {
  await draw(page, { when: '2025-06-15T08:00:15' }, when(BOTH));
  await enter(page);
  await page.keyboard.type('07');
  expect([await shown(page), await written(page)]).toEqual(['2025-07-15T08:00:15', '2025-07-15T08:00:15']);
});

test('an hour that the clocks skip becomes the next one, and the field says so when they leave', async ({ page }) => {
  await draw(page, { when: '2025-03-30T00:30:00Z' }, when(BOTH));
  await page.getByLabel('When').fill('2025-03-30T02:30');
  expect(await written(page)).toBe('2025-03-30T03:30:00+02:00');
  expect(await shown(page)).toBe('2025-03-30T02:30');
  await leave(page);
  await expect(page.getByLabel('When')).toHaveValue('2025-03-30T03:30');
});

test('a browser without such a control has a line of text, and what is no date is not written', async ({ page }) => {
  await draw(page, { when: '2025-06-15T08:00:00' }, when(BOTH));
  await page.evaluate(() => { globalThis.stage.find('input').setAttribute('type', 'text'); });
  const field = page.getByLabel('When');
  await expect(field).toHaveValue('2025-06-15T08:00');
  await field.fill('2025-07-01 09:15');
  expect(await written(page)).toBe('2025-07-01T09:15:00');
  await leave(page);
  await expect(field).toHaveValue('2025-07-01T09:15:00');
  await field.fill('next week');
  expect(await written(page)).toBe('');
  await expect(field).toHaveValue('next week');
  await leave(page);
  await expect(field).toHaveValue('');
});

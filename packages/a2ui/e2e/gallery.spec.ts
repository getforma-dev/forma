// The gallery: every component of the Basic Catalog in each state, and whole surfaces, drawn with the stylesheet.
// What is compared here is where things are and how they contrast, which no font changes. The pictures are in
// gallery.pixels.ts, for the machine that made them.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './support/engine.js';
import { COMPONENTS, RENDERER, SURFACES, arrived, contrasts, openGallery, pageOf, refused, reports, send } from './support/gallery.js';

interface Entry { id: string; group: string; page: string; state: string; direction?: string; opened?: boolean }
const { entries } = JSON.parse(readFileSync(resolve(import.meta.dirname, '../gallery/gallery.json'), 'utf8')) as { entries: Entry[] };
const of = (page: string): Entry[] => entries.filter(entry => entry.page === page);

test.use({ viewport: { width: 1280, height: 900 }, locale: 'en-US', timezoneId: 'UTC' });

/** What a state must show, beside being there. By the id of the entry, or by its state. */
const STATES: Record<string, (page: Page, entry: Entry) => Promise<void>> = {
  rtl: async (page, { id }) => { expect(await page.locator(`#${id} .a2ui-surface-content > *`).first().evaluate(element => getComputedStyle(element).direction)).toBe('rtl'); },
  'image-default': (page, { id }) => expect(page.locator(`#${id} .a2ui-image`)).toHaveAttribute('data-state', 'ready'),
  // A picture that has not come has its room already, as large as the one beside it that has.
  'image-loading': async (page, { id }) => {
    await expect(page.locator(`#${id} .a2ui-image`).first()).toHaveAttribute('data-state', 'loading');
    const [waiting, there] = [(await page.locator(`#${id} .a2ui-image`).first().boundingBox())!, (await page.locator('#image-default .a2ui-image').boundingBox())!];
    expect([Math.round(waiting.width), Math.round(waiting.height)]).toEqual([Math.round(there.width), Math.round(there.height)]);
    expect(waiting.height).toBeGreaterThan(150);
  },
  // One that will not come keeps its room too, and has a sign: a broken edge and a drawing in its middle.
  'image-failed': (page, { id }) => missing(page, id, 'failed'),
  'image-absent': (page, { id }) => missing(page, id, 'absent'),
  'video-default': (page, { id }) => expect(page.locator(`#${id} .a2ui-video`)).toHaveAttribute('data-state', 'ready'),
  'video-loading': async (page, { id }) => {
    await expect(page.locator(`#${id} .a2ui-video`)).toHaveAttribute('data-state', 'loading');
    const [waiting, there] = [(await page.locator(`#${id} .a2ui-video`).boundingBox())!, (await page.locator('#video-default .a2ui-video').boundingBox())!];
    expect(Math.round(waiting.height)).toBe(Math.round(there.height));
  },
  // The sentence stands in the room that the film would have had.
  'video-failed': async (page, { id }) => {
    await expect(page.locator(`#${id} .a2ui-media-notice`)).toHaveText('This video is not available.');
    await expect(page.locator(`#${id} .a2ui-media-notice > span`)).toBeVisible();
    const [failed, there] = [(await page.locator(`#${id} .a2ui-video`).boundingBox())!, (await page.locator('#video-default .a2ui-video').boundingBox())!];
    expect(Math.round(failed.height)).toBe(Math.round(there.height));
    expect(await page.locator(`#${id} .a2ui-video`).evaluate(box => getComputedStyle(box).outlineStyle)).toBe('dashed');
  },
  // The run of this entry is over, so the address will not come, and the sentence stands.
  'video-absent': async (page, { id }) => {
    await expect(page.locator(`#${id} .a2ui-video`)).toHaveAttribute('data-state', 'absent');
    await expect(page.locator(`#${id} .a2ui-media-notice > span`)).toBeVisible();
    await expect(page.locator(`#${id} .a2ui-media-notice`)).toHaveText('This video is not available.');
  },
  'audio-player-default': (page, { id }) => expect(page.locator(`#${id} .a2ui-audio-player`)).toHaveAttribute('data-state', 'ready'),
  'audio-player-failed': (page, { id }) => expect(page.locator(`#${id} .a2ui-media-notice`)).toHaveText('This audio is not available.'),
  'audio-player-absent': async (page, { id }) => {
    await expect(page.locator(`#${id} .a2ui-audio-player`)).toHaveAttribute('data-state', 'absent');
    await expect(page.locator(`#${id} .a2ui-media-notice > span`)).toBeVisible();
    await expect(page.locator(`#${id} .a2ui-media-notice`)).toHaveText('This audio is not available.');
  },
  'button-disabled': async (page, { id }) => {
    await expect(page.locator(`#${id} .a2ui-button[aria-disabled=true]`)).toHaveCount(3);
    await expect(page.locator(`#${id} .a2ui-button .a2ui-error`).first()).toBeVisible();
  },
  'text-field-invalid': async (page, { id }) => {
    await expect(page.locator(`#${id} input`)).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator(`#${id} .a2ui-error`)).toBeVisible();
  },
  'check-box-checked': (page, { id }) => expect(page.locator(`#${id} input`)).toBeChecked(),
  'check-box-invalid': (page, { id }) => expect(page.locator(`#${id} .a2ui-error`)).toBeVisible(),
  'choice-picker-invalid': (page, { id }) => expect(page.locator(`#${id} .a2ui-error`)).toBeVisible(),
  'choice-picker-chips': (page, { id }) => expect(page.locator(`#${id} .a2ui-choice`)).toHaveAttribute('data-style', 'chips'),
  // The page typed "an", as a person would.
  'choice-picker-filtered': async (page, { id }) => {
    await expect(page.locator(`#${id} .a2ui-options label:visible`)).toHaveText(['Canada', 'Finland', 'Ghana']);
    await expect(page.locator(`#${id} .a2ui-count`)).toHaveText('3 of 7');
  },
  hint: (page, { id }) => expect(page.locator(`#${id} .a2ui-hint`).first()).toBeVisible(),
  'slider-empty': (page, { id }) => expect(page.locator(`#${id} .a2ui-slider`)).toHaveAttribute('data-empty', 'true'),
  'slider-invalid': (page, { id }) => expect(page.locator(`#${id} .a2ui-error`)).toBeVisible(),
  'date-time-input-invalid': (page, { id }) => expect(page.locator(`#${id} input`)).toHaveAttribute('aria-invalid', 'true'),
  'modal-default': (page, { id }) => expect(page.locator(`#${id} dialog`)).toHaveCount(0),
  'modal-open': (page, { id }) => expect(page.locator(`#${id} dialog[open]`)).toBeVisible(),
  'tabs-default': (page, { id }) => expect(page.locator(`#${id} [role=tab][aria-selected=true]`)).toHaveCount(1),
};

async function missing(page: Page, id: string, state: string): Promise<void> {
  const picture = page.locator(`#${id} .a2ui-image`).first();
  await expect(picture).toHaveAttribute('data-state', state);
  const { width, height } = (await picture.boundingBox())!;
  expect(height).toBeGreaterThan(150);
  // Three to two, with the room around the words in it. WebKit counts that room on top: eight points on each side.
  expect(Math.abs(width - 1.5 * height)).toBeLessThan(page.context().browser()?.browserType().name() === 'webkit' ? 8.5 : 1);
  expect(await picture.evaluate(image => { const { outlineStyle, backgroundImage } = getComputedStyle(image); return [outlineStyle, backgroundImage.includes('gradient')]; })).toEqual(['dashed', true]);
  // The description, which a browser writes in the corner, stands clear of the edge.
  expect(await picture.evaluate(image => parseFloat(getComputedStyle(image).paddingLeft))).toBeGreaterThanOrEqual(8);
  // A picture that is there has neither.
  expect(await page.locator('#image-default .a2ui-image').evaluate(image => { const { outlineStyle, backgroundImage } = getComputedStyle(image); return [outlineStyle, backgroundImage]; })).toEqual(['none', 'none']);
}

/** Whether something in a surface is wider than its place and does not scroll there. */
const spills = (page: Page): Promise<string[]> => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.a2ui-surface')].flatMap(surface => {
  const frame = surface.getBoundingClientRect();
  const id = surface.closest('.g-entry')?.id;
  const out = [...surface.querySelectorAll<HTMLElement>('*')].filter(element => {
    const { left, right, width } = element.getBoundingClientRect();
    if (width === 0 || (left >= frame.left - 0.5 && right <= frame.right + 0.5)) return false;
    // Inside a box that scrolls sideways it is in its place.
    for (let at = element.parentElement; at && at !== surface; at = at.parentElement) if (/auto|scroll/.test(getComputedStyle(at).overflowX)) return false;
    return true;
  });
  return [...(surface.scrollWidth > surface.clientWidth ? [`${id}: the frame scrolls`] : []), ...out.map(element => `${id}: ${element.tagName.toLowerCase()}.${element.className}`)];
}));

/** Each word in a Row that stands on more than one line, by the word. A Row scrolls or wraps before it breaks one. */
const brokenWords = (page: Page): Promise<string[]> => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.a2ui-surface .a2ui-row *')].flatMap(element =>
  [...element.childNodes].filter((node): node is Text => node.nodeType === Node.TEXT_NODE).flatMap(node => [...node.data.matchAll(/[\p{L}\p{N}]+/gu)].filter(({ 0: word, index }) => {
    const range = document.createRange();
    range.setStart(node, index);
    range.setEnd(node, index + word.length);
    return new Set([...range.getClientRects()].map(({ top }) => Math.round(top))).size > 1;
  }).map(([word]) => `${element.closest('.g-entry')?.id}: ${word}`))));

for (const [name, own] of Object.entries(COMPONENTS)) {
  test(`${name} draws in every state`, async ({ page }) => {
    const states = of(name);
    expect(states.length).toBeGreaterThanOrEqual(3);
    expect(states.some(entry => entry.state === 'default')).toBe(true);
    expect(states.some(entry => entry.direction === 'rtl')).toBe(true);
    const { problems } = await openGallery(page, pageOf(name));
    for (const entry of states) {
      // In its frame, under the application's label.
      await expect(page.locator(`#${entry.id} .a2ui-surface > .a2ui-surface-label`), entry.id).toHaveText('Assistant');
      const drawn = page.locator(`#${entry.id} .a2ui-surface-content .${own}`).first();
      await expect(drawn, entry.id).toBeAttached();
      expect((await drawn.boundingBox())?.width, entry.id).toBeGreaterThan(0);
      await (STATES[entry.id] ?? STATES[entry.state])?.(page, entry);
    }
    expect(await reports(page)).toEqual([]);
    expect(await spills(page)).toEqual([]);
    expect(await refused(page)).toEqual([]);
    expect(problems).toEqual([]);
  });
}

test('the gallery has every component of the catalog, five surfaces of an agent and what the renderer adds, each with a state of its own name', () => {
  expect([...new Set(entries.filter(entry => entry.group === 'components').map(entry => entry.page))].sort()).toEqual(Object.keys(COMPONENTS).sort());
  expect([...new Set(entries.filter(entry => entry.group === 'surfaces').map(entry => entry.page))]).toEqual([...SURFACES]);
  expect([...new Set(entries.filter(entry => entry.group === 'renderer').map(entry => entry.page))]).toEqual([...RENDERER]);
  expect(entries.filter(entry => !['components', 'surfaces', 'renderer'].includes(entry.group))).toEqual([]);
  expect(new Set(entries.map(entry => entry.id)).size).toBe(entries.length);
  for (const state of ['disabled', 'invalid', 'loading', 'failed', 'empty', 'long', 'rtl', 'hint', 'filtered', 'hidden', 'arriving', 'incomplete', 'building']) expect(entries.some(entry => entry.state === state), state).toBe(true);
});

/** Under the surface, one sentence for the surface that is not there, and room only while it is made. */
async function statuses(page: Page): Promise<void> {
  await expect(page.locator('#status-building .a2ui-status-text')).toHaveText('This is being prepared.');
  await expect(page.locator('#status-building .a2ui-status > .a2ui-placeholder')).toHaveCount(1);
  await expect(page.locator('#status-failed .a2ui-status-text')).toHaveText('This could not be shown.');
  await expect(page.locator('#status-failed .a2ui-placeholder')).toHaveCount(0);
  expect(await page.locator('#status-building').evaluate(entry => entry.querySelector('.a2ui-status')!.getBoundingClientRect().top >= entry.querySelector('.a2ui-surface')!.getBoundingClientRect().bottom)).toBe(true);
}

test('what the renderer adds draws in every state: what an agent says of a component, a surface that arrives, one that is not there, and what an agent asks', async ({ page }) => {
  for (const name of RENDERER) {
    const { problems } = await openGallery(page, pageOf(name));
    for (const { id } of of(name)) await expect(page.locator(`#${id} .a2ui-surface > .a2ui-surface-label`).first(), id).toHaveText('Assistant');
    if (name === 'Status') await statuses(page);
    expect(await spills(page)).toEqual([]);
    expect(await refused(page)).toEqual([]);
    expect(problems).toEqual([]);
    // Only a run that is over is held against the agent, and only for what never came.
    expect(await reports(page)).toEqual(name === 'Arriving' ? ['arriving-ended: INTEGRITY_ERROR root', 'arriving-failed: INTEGRITY_ERROR root'] : []);
  }
  // Still on the last page: a form for each question, in a frame of its own under one sentence of the page.
  await expect(page.locator('#question-several .a2ui-questions-text')).toHaveText('Assistant is waiting for your answer.');
  await expect(page.locator('#question-several .a2ui-questions > .a2ui-surface > .a2ui-surface-label')).toHaveText(['Assistant: question 1 of 2', 'Assistant: question 2 of 2']);
  await expect(page.locator('#question-form .a2ui-questions :is(input, textarea)')).toHaveCount(8);
});

test('an entry whose run is over shows what is left when nothing more comes, and the same messages with an open run keep the room', async ({ page }) => {
  await openGallery(page, 'arriving');
  const rooms = (id: string): Promise<number[]> => page.locator(`#${id} .a2ui-placeholder`).evaluateAll(boxes => boxes.map(box => Math.round(box.getBoundingClientRect().height / parseFloat(getComputedStyle(box).lineHeight))));
  // Two parts have a height from the agent, three lines and eight. A third has none, and no room.
  expect(await rooms('arriving-open')).toEqual([3, 8]);
  await expect(page.locator('#arriving-open .a2ui-surface-notice')).toHaveText('');
  await expect(page.locator('#arriving-open .a2ui-column > *')).toHaveCount(4);
  // The same surface, one part later and with its run over: the room is gone, and one sentence says that something is missing.
  expect(await rooms('arriving-ended')).toEqual([]);
  await expect(page.locator('#arriving-ended .a2ui-surface-notice')).toHaveText('Part of this could not be shown.');
  await expect(page.locator('#arriving-ended .a2ui-column > *')).toHaveCount(3);
  await expect(page.locator('#arriving-failed .a2ui-surface-notice')).toHaveText('This could not be shown.');
  await expect(page.locator('#arriving-failed .a2ui-surface-content > *')).toHaveCount(0);

  // The run ends with the last message and not before: until then the entry is as the open one.
  const entry = page.locator('#arriving-ended');
  await entry.getByRole('button', { name: 'Start again' }).click();
  await entry.getByRole('button', { name: 'Next message' }).click();
  await entry.getByRole('button', { name: 'Next message' }).click();
  await expect(entry.locator('.g-position')).toHaveText('2 of 3');
  expect(await rooms('arriving-ended')).toEqual([3, 8]);
  await expect(entry.locator('.a2ui-surface-notice')).toHaveText('');
  await entry.getByRole('button', { name: 'Next message' }).click();
  expect(await rooms('arriving-ended')).toEqual([]);
  await expect(entry.locator('.a2ui-text', { hasText: 'Tickets fell by a fifth' })).toBeVisible();
  await expect(entry.locator('.a2ui-surface-notice')).toHaveText('Part of this could not be shown.');
});

/** The children of the first row or column of an entry, as boxes. */
const boxes = (page: Page, id: string, selector: string): Promise<{ x: number; y: number; right: number; bottom: number; width: number; inner: number }[]> =>
  page.locator(`#${id} ${selector}`).first().evaluate(box => [...box.children].map(child => {
    const { x, y, right, bottom, width } = child.getBoundingClientRect(), style = getComputedStyle(child);
    // Without its own padding and edge, which no weight shares out.
    const inner = width - ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'].reduce((sum, name) => sum + parseFloat(style[name as 'paddingLeft']), 0);
    return { x, y, right, bottom, width, inner };
  }));

test('Row and Column place their children along their axis', async ({ page }) => {
  await openGallery(page, 'row');
  const row = await boxes(page, 'row-default', '.a2ui-row');
  expect(row).toHaveLength(3);
  // One after the other along the line, and all at one height.
  expect(row[1]!.x).toBeGreaterThanOrEqual(row[0]!.right);
  expect(row[2]!.x).toBeGreaterThanOrEqual(row[1]!.right);
  expect(new Set(row.map(({ y }) => Math.round(y))).size).toBe(1);
  // From right to left the first child is the one furthest right.
  const turned = await boxes(page, 'row-rtl', '.a2ui-row');
  expect(turned[1]!.right).toBeLessThanOrEqual(turned[0]!.x);
  expect(turned[2]!.right).toBeLessThanOrEqual(turned[1]!.x);

  // Each setting of `justify` puts the three where its name says.
  const place = async (justify: string): Promise<{ before: number; between: number[]; after: number }> => page.locator(`#row-justify .a2ui-row[data-justify=${justify}]`).evaluate(box => {
    const style = getComputedStyle(box), all = box.getBoundingClientRect();
    const [start, end] = [all.left + parseFloat(style.paddingLeft), all.right - parseFloat(style.paddingRight)];
    const kids = [...box.children].map(child => child.getBoundingClientRect());
    // `+ 0` because a browser may be a hair off to the other side, and then it rounds to a zero with a sign.
    return { before: Math.round(kids[0]!.left - start) + 0, between: kids.slice(1).map((kid, at) => Math.round(kid.left - kids[at]!.right) + 0), after: Math.round(end - kids.at(-1)!.right) + 0 };
  });
  const start = await place('start'), center = await place('center'), end = await place('end'), between = await place('spaceBetween'), evenly = await place('spaceEvenly'), stretch = await place('stretch');
  expect(start.before).toBe(0);
  expect(start.after).toBeGreaterThan(100);
  expect(Math.abs(center.before - center.after)).toBeLessThanOrEqual(1);
  expect(end.after).toBe(0);
  expect(end.before).toBeGreaterThan(100);
  expect([between.before, between.after]).toEqual([0, 0]);
  expect(between.between[0]).toBeGreaterThan(start.between[0]!);
  // The room is shared evenly, and the gap of every row stands between two children as well.
  expect(Math.abs(evenly.between[0]! - evenly.before - start.between[0]!)).toBeLessThanOrEqual(1);
  expect([stretch.before, stretch.after]).toEqual([0, 0]);
  expect(stretch.between).toEqual(start.between);

  // Weights of one, two and one: the middle child has twice the room of the others.
  const weighed = await boxes(page, 'row-weights', '.a2ui-row');
  expect(weighed[0]!.inner).toBeGreaterThan(50);
  expect(Math.abs(weighed[1]!.inner - 2 * weighed[0]!.inner)).toBeLessThanOrEqual(2);
  expect(Math.abs(weighed[2]!.width - weighed[0]!.width)).toBeLessThanOrEqual(1);

  // A row that is wider than its place scrolls in itself, and its frame does not.
  expect(await page.locator('#row-wide .a2ui-row').first().evaluate(box => box.scrollWidth > box.clientWidth)).toBe(true);
  expect(await spills(page)).toEqual([]);

  await openGallery(page, 'column');
  const column = await boxes(page, 'column-default', '.a2ui-column');
  expect(column).toHaveLength(3);
  expect(column[1]!.y).toBeGreaterThanOrEqual(column[0]!.bottom);
  expect(column[2]!.y).toBeGreaterThanOrEqual(column[1]!.bottom);
  expect(new Set(column.map(({ x }) => Math.round(x))).size).toBe(1);
  // In a column of `end` the children stand at the far edge, of `stretch` they fill it.
  const edge = async (align: string): Promise<{ gap: number; fills: boolean }> => page.locator(`#column-align .a2ui-column[data-align=${align}]`).evaluate(box => {
    // The child after the caption: one short word in a card.
    const all = box.getBoundingClientRect(), child = box.children[1]!.getBoundingClientRect();
    return { gap: Math.round(all.right - child.right) + 0, fills: Math.round(child.width) === Math.round(all.width) };
  });
  expect((await edge('end')).gap).toBe(0);
  expect((await edge('start')).gap).toBeGreaterThan(0);
  expect((await edge('stretch')).fills).toBe(true);
  expect((await edge('start')).fills).toBe(false);
});

for (const name of SURFACES) {
  test(`the surface "${name}" draws without a report, from left to right and from right to left`, async ({ page }) => {
    for (const settings of ['', 'dir=rtl']) {
      const { problems } = await openGallery(page, pageOf(name), settings);
      await expect(page.locator('.a2ui-surface')).toHaveCount(1);
      expect(await page.locator('.a2ui-surface [data-a2ui-id]').count()).toBeGreaterThan(10);
      expect(await reports(page)).toEqual([]);
      expect(await spills(page)).toEqual([]);
      expect(problems).toEqual([]);
    }
  });
}

test("each of upstream's example surfaces of the Basic Catalog draws without a report", async ({ page }) => {
  const { problems } = await openGallery(page, 'upstream-examples');
  // The standard's own samples: 1.0 messages with their components and data inline.
  await expect(page.locator('.g-entry')).toHaveCount(43);
  await expect(page.locator('.a2ui-surface')).toHaveCount(43);
  expect(await page.locator('.a2ui-surface-content:empty').count()).toBe(0);
  expect(await reports(page)).toEqual([]);
  expect(await spills(page)).toEqual([]);
  expect(problems).toEqual([]);
});

test('an entry shows its messages, its surface and its data, and draws one message at a time', async ({ page }) => {
  await openGallery(page, 'check-box');
  const entry = page.locator('#check-box-default');
  await expect(entry.locator('.g-messages .g-sent > li')).toHaveCount(3);
  await expect(entry.locator('.g-messages')).toContainText('"createSurface"');
  await expect(entry.locator('.g-data > pre')).toHaveText(/"value": false/);
  // Two-way: a press changes the page and the data together.
  await entry.locator('.a2ui-checkbox input').check();
  await expect(entry.locator('.g-data > pre')).toHaveText(/"value": true/);

  await entry.getByRole('button', { name: 'Start again' }).click();
  await expect(entry.locator('.a2ui-surface')).toHaveCount(0);
  await expect(entry.locator('.g-position')).toHaveText('0 of 3');
  await entry.getByRole('button', { name: 'Next message' }).click();
  await expect(entry.locator('.a2ui-surface')).toHaveCount(1);
  await expect(entry.locator('.a2ui-checkbox')).toHaveCount(0);
  await entry.getByRole('button', { name: 'Next message' }).click();
  await expect(entry.locator('.a2ui-checkbox')).toHaveCount(1);
  await entry.getByRole('button', { name: 'Next message' }).click();
  await expect(entry.locator('.g-position')).toHaveText('3 of 3');
  await expect(entry.locator('.g-data > pre')).toHaveText(/"value": false/);

  // An action is listed with what it carries.
  await openGallery(page, 'approval');
  await page.locator('.a2ui-button', { hasText: 'Not now' }).click();
  await expect(page.locator('#approval-default .g-log')).toContainText('"approved": false');
});

test('a field of the gallery changes the page and the data model together', async ({ page }) => {
  const { problems } = await openGallery(page, 'form');
  const data = page.locator('#form-default .g-data > pre');
  await expect(data).toContainText('"name": "Harbour Studio"');
  await page.getByLabel('Workspace name').fill('Quay Studio');
  await expect(data).toContainText('"name": "Quay Studio"');
  // A slider writes while it moves, and the number beside it is what the data holds.
  await page.getByLabel('Seats').press('ArrowRight');
  await expect(data).toContainText('"seats": 13');
  await expect(page.locator('.a2ui-slider-value')).toHaveText('13');
  await page.locator('.a2ui-options label', { hasText: 'Business' }).click();
  await expect(data).toContainText(/"plan": \[\s+"business"\s+\]/);
  await expect(page.locator('.a2ui-options label', { hasText: 'Team' }).locator('input')).not.toBeChecked();
  await page.getByLabel('Start on').fill('2027-02-01');
  await expect(data).toContainText('"start": "2027-02-01"');
  await page.getByLabel('I accept the terms of service').check();
  await expect(data).toContainText('"terms": true');
  // And the other way: what the agent writes is what the fields show.
  await page.evaluate(() => (globalThis as unknown as { gallery: { shown: Map<string, { send(message: object): void }> } }).gallery.shown.get('form-default')!
    .send({ version: '1.0', updateDataModel: { surfaceId: 'form-default', path: '/form/name', value: 'From the agent' } }));
  await expect(page.getByLabel('Workspace name')).toHaveValue('From the agent');
  expect(await reports(page)).toEqual([]);
  expect(problems).toEqual([]);
});

test('a change in one component of the gallery updates those that depend on it', async ({ page }) => {
  await openGallery(page, 'form');
  // The button depends on three fields, through its rule. It says why it does nothing until all three are right.
  const create = page.locator('.a2ui-button', { hasText: 'Create workspace' });
  await expect(create).toHaveAttribute('aria-disabled', 'true');
  await expect(create.locator('.a2ui-error')).toHaveText('Fill in the name and the email, and accept the terms');
  await page.getByLabel("Owner's email").fill('ada@example.com');
  await expect(create).toHaveAttribute('aria-disabled', 'true');
  await page.getByLabel('I accept the terms of service').check();
  await expect(create).not.toHaveAttribute('aria-disabled', 'true');
  await expect(create.locator('.a2ui-error')).toBeHidden();
  await create.click();
  await expect(page.locator('#form-default .g-log')).toContainText('"name": "createWorkspace"');
  await expect(page.locator('#form-default .g-log')).toContainText('"email": "ada@example.com"');
  // One field less, and it is refused again.
  await page.getByLabel('Workspace name').fill('');
  await expect(create).toHaveAttribute('aria-disabled', 'true');

  // A row of a list follows its data, and a text that reads a path follows it too.
  await openGallery(page, 'dashboard');
  await page.evaluate(() => (globalThis as unknown as { gallery: { shown: Map<string, { send(message: object): void }> } }).gallery.shown.get('dashboard-default')!
    .send({ version: '1.0', updateDataModel: { surfaceId: 'dashboard-default', path: '/channels/0/open', value: '7 open' } }));
  await expect(page.locator('.a2ui-tab-panel .a2ui-row').first()).toContainText('7 open');
});

test('the switches of the gallery change the theme, the direction, the text size and the view of what is drawn', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await openGallery(page, 'button');
  const root = page.locator('html');
  const press = (group: string, name: string) => page.getByRole('group', { name: group }).getByRole('button', { name, exact: true });
  const look = (): Promise<string[]> => page.locator('.a2ui-surface').first().evaluate(surface => { const { colorScheme, direction, fontSize } = getComputedStyle(surface); return [colorScheme, direction, fontSize]; });
  expect(await look()).toEqual(['light dark', 'ltr', '16px']);
  await expect(press('Theme', 'As the page')).toHaveAttribute('aria-pressed', 'true');

  await press('Theme', 'Dark').click();
  await expect(root).toHaveClass(/a2ui-dark/);
  await press('Direction', 'Right to left').click();
  await press('Text size', '200 %').click();
  expect(await look()).toEqual(['dark', 'rtl', '32px']);
  await expect(press('Theme', 'Dark')).toHaveAttribute('aria-pressed', 'true');
  await expect(press('Theme', 'As the page')).toHaveAttribute('aria-pressed', 'false');
  // The address says the same, so a look can be sent to someone.
  expect(new URL(page.url()).search).toBe('?page=button&theme=dark&dir=rtl&size=200');

  await expect(page.locator('.g-messages').first()).toBeVisible();
  await press('View', 'Surfaces only').click();
  await expect(page.locator('.g-messages').first()).toBeHidden();
  await expect(page.locator('.a2ui-surface').first()).toBeVisible();
  // A page of another kind: the names of a Forma page reach the surface, in the scheme that the person prefers.
  await press('Page tokens', 'A Forma page').click();
  const accent = (): Promise<string> => page.locator('.a2ui-surface').first().evaluate(surface => getComputedStyle(surface).getPropertyValue('--accent'));
  expect(await accent()).toBe('#2d6a4f');
  await page.emulateMedia({ colorScheme: 'dark' });
  expect(await accent()).toBe('#7ee2a8');
});

const WHOLE = [...Object.keys(COMPONENTS), ...SURFACES, ...RENDERER].map(pageOf);

test('nothing leaves its frame at 280 pixels, at twice the text size, or from right to left', async ({ page }) => {
  test.setTimeout(120_000);
  for (const [settings, width] of [['view=sheet', 358], ['view=sheet&size=200', 716], ['view=sheet&dir=rtl', 358]] as const) {
    await page.setViewportSize({ width, height: 900 });
    for (const name of WHOLE) {
      await openGallery(page, name, settings);
      // The page's own margins leave a surface 280 pixels. Twice the text has twice the room, as when a person zooms.
      const frame = (await page.locator('.a2ui-surface').first().boundingBox())!.width;
      expect(frame, name).toBeGreaterThan(width === 358 ? 260 : 540);
      expect(frame, name).toBeLessThanOrEqual(width === 358 ? 282 : 564);
      expect(await spills(page), `${name} ${settings}`).toEqual([]);
      expect(await brokenWords(page), `${name} ${settings}`).toEqual([]);
      // Nothing of a surface is under another part of it by accident: the label is above the content, and what is said of
      // the surface below it. The status beside surfaces is as wide as a surface, and no wider.
      expect(await page.evaluate(() => [...document.querySelectorAll('.a2ui-surface')].filter(surface => {
        const [label, content, notice] = ['label', 'content', 'notice'].map(part => surface.querySelector(`:scope > .a2ui-surface-${part}`)?.getBoundingClientRect());
        return label!.height < 10 || label!.bottom > content!.top + 0.5 || (notice !== undefined && notice.top < content!.bottom - 0.5);
      }).length), name).toBe(0);
      expect(await page.evaluate(() => [...document.querySelectorAll('.a2ui-status')].filter(status => status.scrollWidth > status.clientWidth || status.getBoundingClientRect().width > status.parentElement!.getBoundingClientRect().width + 0.5).length), name).toBe(0);
    }
  }
});

test('in a narrow surface no button beside a weight is out of sight, and an icon stays beside its caption', async ({ page }) => {
  for (const width of [358, 398]) {
    await page.setViewportSize({ width, height: 900 });
    await openGallery(page, 'results', 'view=sheet');
    // The row of a result: a picture, a text with a weight, and a price over a button.
    const rows = await page.locator('.a2ui-list > .a2ui-card > .a2ui-row').evaluateAll(rows => rows.map(row => {
      const line = row.getBoundingClientRect();
      const inside = [...row.querySelectorAll('.a2ui-button, .a2ui-text')].every(each => { const { left, right } = each.getBoundingClientRect(); return left >= line.left && right <= line.right; });
      return { hidden: row.scrollWidth - row.clientWidth, inside, buttons: row.querySelectorAll('.a2ui-button').length };
    }));
    expect(rows).toEqual(Array(3).fill({ hidden: 0, inside: true, buttons: 1 }));

    await openGallery(page, 'dashboard', 'view=sheet');
    // Three cards with a weight: none of them scrolls, nor the row they are in.
    expect(await page.locator('.a2ui-row').evaluateAll(rows => rows.map(row => row.scrollWidth - row.clientWidth))).toEqual(Array(8).fill(0));
    // An icon and its caption are one line, and a line of a table is one too.
    const lines = await page.locator('.a2ui-row:not(:has(.a2ui-row, .a2ui-choice))').evaluateAll(rows => rows.map(row => {
      const [first, ...others] = [...row.children].map(child => child.getBoundingClientRect());
      return others.every(({ left, top, bottom }, at) => left >= [first!, ...others][at]!.right && top < first!.bottom && bottom > first!.top);
    }));
    expect(lines).toEqual(Array(6).fill(true));
  }
  // Where there is room, it is one line, as the agent wrote it.
  await page.setViewportSize({ width: 1280, height: 900 });
  await openGallery(page, 'results', 'view=sheet');
  const [row] = [await boxes(page, 'results-default', '.a2ui-list > .a2ui-card > .a2ui-row')];
  expect(row).toHaveLength(3);
  expect(row[2]!.x).toBeGreaterThanOrEqual(row[1]!.right);
});

test('a text without a weight wraps beside its icon, and does not leave it for a line of its own', async ({ page }) => {
  const words = 'A long text that goes on for a good while and then some more of it. '.repeat(3);
  const components = (field: boolean, text = words): object[] => [
    { id: 'root', component: 'Row', children: ['icon', 'text', ...(field ? ['field'] : []), 'button'] }, { id: 'icon', component: 'Icon', name: 'check' }, { id: 'text', component: 'Text', text },
    { id: 'field', component: 'TextField', label: 'Name', value: '', weight: 1 }, { id: 'button', component: 'Button', child: 'label', action: { event: { name: 'open' } }, ...(field ? {} : { weight: 1 }) }, { id: 'label', component: 'Text', text: 'Open' },
  ];
  const drawn = async (width: number, field = false) => {
    await page.setViewportSize({ width, height: 900 });
    await openGallery(page, 'row', 'view=surface');
    await send(page, 'row-default', components(field));
    await expect(page.locator('#row-default .a2ui-surface-content > .a2ui-row > *')).toHaveCount(field ? 4 : 3);
    expect(await page.locator('#row-default .a2ui-row').evaluate(row => row.scrollWidth - row.clientWidth)).toBe(0);
    return boxes(page, 'row-default', '.a2ui-row');
  };
  // Where there is room for all of them it is one line, and the text has what the button does not need.
  const wide = await drawn(900);
  expect(new Set(wide.map(({ y }) => Math.round(y))).size).toBe(1);
  expect(wide[1]!.width).toBeGreaterThan(wide[2]!.width * 4);
  // A short one has its own length, and the button the rest.
  await send(page, 'row-default', components(false, 'Two words'));
  await expect(page.locator('#row-default .a2ui-row > .a2ui-text')).toHaveText('Two words');
  const short = await boxes(page, 'row-default', '.a2ui-row');
  expect(short[1]!.width).toBeLessThan(128);
  expect(short[2]!.width).toBeGreaterThan(short[1]!.width * 4);
  // In a narrow surface the button goes to the next line, and the text is still beside its icon, not squeezed to a word.
  const narrow = await drawn(358);
  expect(narrow[1]!.x).toBeGreaterThanOrEqual(narrow[0]!.right);
  expect(Math.round(narrow[1]!.y)).toBe(Math.round(narrow[0]!.y));
  expect(narrow[1]!.width).toBeGreaterThanOrEqual(128);
  expect(narrow[2]!.y).toBeGreaterThanOrEqual(narrow[1]!.bottom);
  // The text does not take the room of a field: a person sees what they type.
  const field = await drawn(900, true);
  expect(new Set(field.map(({ y }) => Math.round(y))).size).toBe(1);
  expect(field[2]!.width).toBeGreaterThanOrEqual(128);
});

test('a long text beside a weight leaves room for what has no words, however deep it stands', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 900 });
  await openGallery(page, 'row', 'view=surface');
  const image = { component: 'Image', url: '/media/picture-600x400-200.svg' };
  const video = { component: 'Video', url: '/media/none.mp4' };
  const kinds: Record<string, object> = {
    'a2ui-video': video, 'a2ui-audio-player': { component: 'AudioPlayer', url: '/media/none.mp3' }, 'a2ui-slider': { component: 'Slider', min: 0, max: 10, value: 5 }, 'a2ui-image': image,
    'a2ui-text-field': { component: 'TextField', label: 'N', value: '' }, 'a2ui-date-time-input': { component: 'DateTimeInput', enableDate: true, value: '' }, 'a2ui-tabs-list': { component: 'Tabs', tabs: [{ title: 'A', child: 'word' }, { title: 'B', child: 'word' }] },
  };
  for (const width of [900, 358]) {
    await page.setViewportSize({ width, height: 900 });
    const narrow: Record<string, number> = {};
    for (const [name, kind] of Object.entries(kinds)) for (const around of ['', 'Column', 'Card']) {
      await send(page, 'row-default', [
        { id: 'root', component: 'Row', children: ['text', around === '' ? 'x' : 'box'] }, { id: 'text', component: 'Text', text: 'A long text that goes on for a good while. '.repeat(6) }, { id: 'word', component: 'Text', text: 'A' },
        { id: 'box', component: around === 'Card' ? 'Card' : 'Column', ...(around === 'Card' ? { child: 'x' } : { children: ['x'] }), weight: 1 }, { id: 'x', ...kind, ...(around === '' && { weight: 1 }) },
      ]);
      const it = page.locator(`#row-default .${name}`);
      await expect(it, `${name} ${around}`).toHaveCount(1);
      const box = (await it.boundingBox())!;
      if (box.width < 127.5) narrow[`${name} ${around}`] = box.width;
      expect(await page.locator('#row-default .a2ui-surface-content > .a2ui-row').evaluate(row => row.scrollWidth - row.clientWidth), `${name} ${around}`).toBe(0);
    }
    expect(narrow, `${width} pixels`).toEqual({});
  }
});

test('a picture or an icon in a Card keeps its shape beside a higher Card', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 900 });
  await openGallery(page, 'row', 'view=surface');
  const image = (variant?: string): object => ({ component: 'Image', url: '/media/picture-600x400-200.svg', ...(variant === undefined ? {} : { variant }) });
  const kinds: [string, object, ratio: number][] = [['avatar', image('avatar'), 1], ['icon', image('icon'), 1], ['smallFeature', image('smallFeature'), 1], ['no variant', image(), 1.5], ['Icon', { component: 'Icon', name: 'check' }, 1]];
  for (const [kind, child, ratio] of kinds) {
    await send(page, 'row-default', [
      { id: 'root', component: 'Row', children: ['a', 'b'] }, { id: 'a', component: 'Card', child: 'a_c', weight: 1 }, { id: 'a_c', ...child },
      { id: 'b', component: 'Card', child: 'b_c', weight: 1 }, { id: 'b_c', component: 'Text', text: 'A long text that goes on for a good while. '.repeat(20) },
    ]);
    const card = page.locator('#row-default .a2ui-card').first();
    await expect(card.locator('> *')).toHaveClass(kind === 'Icon' ? 'a2ui-icon' : 'a2ui-image');
    // Measured once the picture is there and says its own size.
    await expect.poll(async () => { const { width, height } = (await card.locator('> *').boundingBox())!; return Math.abs(width / height - ratio); }, { message: kind }).toBeLessThan(0.02);
    // The card is a good deal higher than what is in it, or this says nothing.
    expect((await card.boundingBox())!.height, kind).toBeGreaterThan((await card.locator('> *').boundingBox())!.height + 60);
  }
  // A box in it is as high as the card.
  await send(page, 'row-default', [{ id: 'a_c', component: 'Column', children: ['t'] }, { id: 't', component: 'Text', text: 'One' }]);
  await expect(page.locator('#row-default .a2ui-card').first().locator('> *')).toHaveClass('a2ui-column');
  const [outer, inner] = await page.locator('#row-default .a2ui-card').first().evaluate(card => [card.getBoundingClientRect().height, card.children[0]!.getBoundingClientRect().height]);
  expect(outer! - inner!).toBeLessThan(40);
});

test('whatever stands in a Row, nothing in it is narrower than its longest word', async ({ page }) => {
  await page.setViewportSize({ width: 358, height: 900 });
  await openGallery(page, 'row', 'view=sheet');
  const text = (id: string): object => ({ id, component: 'Text', text: 'Satisfied customers' });
  // Each three times beside itself, with a weight and without: a box that grows with what is in it, and one that scrolls.
  const kinds: Record<string, (id: string) => object[]> = {
    Card: id => [{ id, component: 'Card', child: `${id}_t` }, text(`${id}_t`)],
    'Card in a Column': id => [{ id, component: 'Column', children: [`${id}_c`] }, { id: `${id}_c`, component: 'Card', child: `${id}_t` }, text(`${id}_t`)],
    List: id => [{ id, component: 'List', children: [`${id}_t`] }, text(`${id}_t`)],
    'List along the line': id => [{ id, component: 'List', direction: 'horizontal', children: [`${id}_t`] }, text(`${id}_t`)],
    Row: id => [{ id, component: 'Row', children: [`${id}_i`, `${id}_t`] }, { id: `${id}_i`, component: 'Icon', name: 'check' }, text(`${id}_t`)],
    Tabs: id => [{ id, component: 'Tabs', tabs: [{ title: 'One', child: `${id}_t` }] }, text(`${id}_t`)],
    TextField: id => [{ id, component: 'TextField', label: 'Satisfied customers', value: '' }],
    Slider: id => [{ id, component: 'Slider', label: 'Satisfied customers', min: 0, max: 100, value: 100 }],
    ChoicePicker: id => [{ id, component: 'ChoicePicker', label: 'Satisfied customers', options: [{ label: 'Neighbourhoods', value: 'a' }], value: ['a'] }],
    'ChoicePicker with a filter': id => [{ id, component: 'ChoicePicker', label: 'Satisfied customers', options: [{ label: 'Neighbourhoods', value: 'a' }], value: ['a'], filterable: true }],
    AudioPlayer: id => [{ id, component: 'AudioPlayer', url: '/media/tone.wav', description: 'Satisfied customers' }],
  };
  for (const [kind, make] of Object.entries(kinds)) {
    for (const weight of [undefined, 1]) {
      const children = ['a', 'b', 'c'];
      const components = [{ id: 'root', component: 'Row', children }, ...children.flatMap(id => { const [first, ...others] = make(id); return [{ ...first, ...(weight === undefined ? {} : { weight }) }, ...others]; })];
      await send(page, 'row-default', components);
      await expect(page.locator('#row-default .a2ui-surface-content > .a2ui-row > *')).toHaveCount(3);
      expect(await page.locator('#row-default .a2ui-surface-content').textContent(), kind).toContain('Satisfied customers');
      expect((await brokenWords(page)).filter(word => word.startsWith('row-default')), `${kind}, weight ${weight}`).toEqual([]);
      expect(await spills(page), `${kind}, weight ${weight}`).toEqual([]);
    }
  }
  expect(await reports(page)).toEqual([]);
});

test('text, icons and what stands in a field contrast with what is behind them, light and dark, on each kind of page', async ({ page }) => {
  test.setTimeout(180_000);
  // What the person prefers, and what the page says. A Forma page follows the person, and a class may say the opposite.
  for (const [colorScheme, settings] of [
    ['light', 'theme=light'], ['light', 'theme=dark'], ['light', 'tokens=forma'], ['dark', 'tokens=forma'], ['light', 'theme=dark&tokens=forma'], ['dark', 'theme=light&tokens=forma'],
    ['light', 'theme=light&tokens=themed'], ['light', 'theme=dark&tokens=themed'],
  ] as const) {
    await page.emulateMedia({ colorScheme });
    const names = settings.includes('tokens') ? ['form', 'button', 'approval', 'choice-picker', 'text-field', 'accessibility', 'arriving', 'status'] : WHOLE;
    for (const name of names) {
      await openGallery(page, name, `view=sheet&${settings}`);
      // With the number that a filter leaves, which is a text too.
      await arrived(page);
      const measured = await page.evaluate(contrasts);
      expect(measured.length, name).toBeGreaterThan(0);
      // 3 to 1 for the edge of a field, which is no text.
      expect(measured.filter(({ what, ratio }) => ratio < (what.endsWith(' edge') ? 3 : 4.5)), `${name} ${settings}, for a person who prefers ${colorScheme}`).toEqual([]);
    }
  }
});

// The size and the height of a line are the page's. Without a stylesheet a line is as high as the font wants it.
for (const [kind, css] of Object.entries({ "on the gallery's own page": undefined, 'on a page with no stylesheet of its own': '', 'on a page of small text': 'body { font-size: 12px; line-height: 1.2; }' })) test(`what a person presses is at least 24 pixels each way ${kind}`, async ({ page }) => {
  for (const name of ['button', 'check-box', 'choice-picker', 'slider', 'tabs', 'text-field', 'date-time-input', 'modal', 'form', 'accessibility', 'arriving']) {
    await openGallery(page, name, 'view=sheet', pathname => (pathname === '/gallery.css' && css !== undefined ? { type: 'text/css', body: css } : undefined));
    const small = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.a2ui-surface :is(button, [role=button], input:not([type=checkbox], [type=radio]), textarea, label:has(input[type=checkbox], input[type=radio]))')].filter(control => {
      const { width, height } = control.getBoundingClientRect();
      return width > 0 && !control.closest('[inert]') && (width < 24 || height < 24);
    }).map(control => `${control.closest('.g-entry')?.id} ${control.tagName.toLowerCase()}.${control.className} ${Math.round(control.getBoundingClientRect().width)}x${Math.round(control.getBoundingClientRect().height)}`));
    expect(small, name).toEqual([]);
  }
});

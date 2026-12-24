// The gallery: every component of the Basic Catalog in each state, and whole surfaces, drawn with the stylesheet.
// What is compared here is where things are and how they contrast, which no font changes. The pictures are in
// gallery.pixels.ts, for the machine that made them.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { COMPONENTS, SURFACES, contrasts, openGallery, pageOf, refused, reports } from './support/gallery.js';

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
    await expect(page.locator(`#${id} .a2ui-notice`)).toHaveText('This video is not available.');
    await expect(page.locator(`#${id} .a2ui-notice > span`)).toBeVisible();
    const [failed, there] = [(await page.locator(`#${id} .a2ui-video`).boundingBox())!, (await page.locator('#video-default .a2ui-video').boundingBox())!];
    expect(Math.round(failed.height)).toBe(Math.round(there.height));
    expect(await page.locator(`#${id} .a2ui-video`).evaluate(box => getComputedStyle(box).outlineStyle)).toBe('dashed');
  },
  'video-absent': (page, { id }) => expect(page.locator(`#${id} .a2ui-video`)).toHaveAttribute('data-state', 'absent'),
  'audio-player-default': (page, { id }) => expect(page.locator(`#${id} .a2ui-audio-player`)).toHaveAttribute('data-state', 'ready'),
  'audio-player-failed': (page, { id }) => expect(page.locator(`#${id} .a2ui-notice`)).toHaveText('This audio is not available.'),
  'audio-player-absent': (page, { id }) => expect(page.locator(`#${id} .a2ui-audio-player`)).toHaveAttribute('data-state', 'absent'),
  'button-disabled': async (page, { id }) => {
    await expect(page.locator(`#${id} .a2ui-button[aria-disabled=true]`)).toHaveCount(3);
    await expect(page.locator(`#${id} .a2ui-button .a2ui-error`).first()).toBeVisible();
  },
  'text-field-invalid': async (page, { id }) => {
    await expect(page.locator(`#${id} input`)).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator(`#${id} .a2ui-error`)).toBeVisible();
  },
  'text-field-hint': (page, { id }) => expect(page.locator(`#${id} .a2ui-hint`).first()).toBeVisible(),
  'check-box-checked': (page, { id }) => expect(page.locator(`#${id} input`)).toBeChecked(),
  'check-box-invalid': (page, { id }) => expect(page.locator(`#${id} .a2ui-error`)).toBeVisible(),
  'choice-picker-invalid': (page, { id }) => expect(page.locator(`#${id} .a2ui-error`)).toBeVisible(),
  'choice-picker-chips': (page, { id }) => expect(page.locator(`#${id} .a2ui-choice`)).toHaveAttribute('data-style', 'chips'),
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
  expect((await picture.boundingBox())!.height).toBeGreaterThan(150);
  expect(await picture.evaluate(image => { const { outlineStyle, backgroundImage } = getComputedStyle(image); return [outlineStyle, backgroundImage.includes('gradient')]; })).toEqual(['dashed', true]);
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

test('the gallery has every component of the catalog and five surfaces of an agent, each with a state of its own name', () => {
  expect([...new Set(entries.filter(entry => entry.group === 'components').map(entry => entry.page))].sort()).toEqual(Object.keys(COMPONENTS).sort());
  expect([...new Set(entries.filter(entry => entry.group === 'surfaces').map(entry => entry.page))]).toEqual([...SURFACES]);
  expect(new Set(entries.map(entry => entry.id)).size).toBe(entries.length);
  for (const state of ['disabled', 'invalid', 'loading', 'failed', 'empty', 'long', 'rtl']) expect(entries.some(entry => entry.state === state), state).toBe(true);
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
    return { before: Math.round(kids[0]!.left - start), between: kids.slice(1).map((kid, at) => Math.round(kid.left - kids[at]!.right)), after: Math.round(end - kids.at(-1)!.right) };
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
    return { gap: Math.round(all.right - child.right), fills: Math.round(child.width) === Math.round(all.width) };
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
  // A page of another kind: the names of a Forma page reach the surface.
  await press('Page tokens', 'A Forma page').click();
  expect(await page.locator('.a2ui-surface').first().evaluate(surface => getComputedStyle(surface).getPropertyValue('--accent'))).toContain('#7ee2a8');
});

const WHOLE = [...Object.keys(COMPONENTS), ...SURFACES].map(pageOf);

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
      // Nothing of a surface is under another part of it by accident: the label is above the content.
      expect(await page.evaluate(() => [...document.querySelectorAll('.a2ui-surface')].filter(surface => {
        const [label, content] = [surface.children[0]!.getBoundingClientRect(), surface.children[1]!.getBoundingClientRect()];
        return label.height < 10 || label.bottom > content.top + 0.5;
      }).length), name).toBe(0);
    }
  }
});

test('text, icons and what stands in a field contrast with what is behind them, light and dark, on each kind of page', async ({ page }) => {
  test.setTimeout(180_000);
  for (const settings of ['theme=light', 'theme=dark', 'theme=light&tokens=forma', 'theme=dark&tokens=forma', 'theme=light&tokens=themed', 'theme=dark&tokens=themed']) {
    const names = settings.includes('tokens') ? ['form', 'button', 'approval', 'choice-picker'] : WHOLE;
    for (const name of names) {
      await openGallery(page, name, `view=sheet&${settings}`);
      const measured = await page.evaluate(contrasts);
      expect(measured.length, name).toBeGreaterThan(0);
      // 3 to 1 for the edge of a field, which is no text.
      expect(measured.filter(({ what, ratio }) => ratio < (what.endsWith(' edge') ? 3 : 4.5)), `${name} ${settings}`).toEqual([]);
    }
  }
});

test('what a person presses is at least 24 pixels each way', async ({ page }) => {
  for (const name of ['button', 'check-box', 'choice-picker', 'slider', 'tabs', 'text-field', 'date-time-input', 'modal', 'form']) {
    await openGallery(page, name, 'view=sheet');
    const small = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.a2ui-surface :is(button, [role=button], input:not([type=checkbox], [type=radio]), textarea, label:has(input[type=checkbox], input[type=radio]))')].filter(control => {
      const { width, height } = control.getBoundingClientRect();
      return width > 0 && !control.closest('[inert]') && (width < 24 || height < 24);
    }).map(control => `${control.closest('.g-entry')?.id} ${control.tagName.toLowerCase()}.${control.className} ${Math.round(control.getBoundingClientRect().width)}x${Math.round(control.getBoundingClientRect().height)}`));
    expect(small, name).toEqual([]);
  }
});

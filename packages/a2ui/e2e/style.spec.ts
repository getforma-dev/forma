// The stylesheet of the Basic Catalog: what it promises a page, tested on the gallery under the policy of forma-server.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { openGallery, refused } from './support/gallery.js';

test.use({ viewport: { width: 1280, height: 900 }, locale: 'en-US', timezoneId: 'UTC' });

const SHEET = readFileSync(resolve(import.meta.dirname, '../src/basic/basic.css'), 'utf8');
const style = (page: Page, selector: string, ...names: string[]): Promise<string[]> =>
  page.locator(selector).first().evaluate((element, names) => names.map(name => getComputedStyle(element).getPropertyValue(name)), names);
/** A colour as the browser paints it, so two ways to write one colour compare equal. */
const painted = (page: Page, color: string): Promise<string> => page.evaluate(color => {
  const pen = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d')!;
  pen.fillStyle = color;
  pen.fillRect(0, 0, 1, 1);
  return [...pen.getImageData(0, 0, 1, 1).data].join(' ');
}, color);

test('the stylesheet loads under the policy of forma-server, and the page changes nothing in that policy', async ({ page }) => {
  const seen: string[] = [];
  page.on('response', response => { if (new URL(response.url()).pathname === '/') seen.push(response.headers()['content-security-policy'] ?? ''); });
  const { problems } = await openGallery(page, 'form');
  // The policy is the server's, word for word: no source for styles but the page's own origin and its nonce.
  expect(seen).toHaveLength(1);
  expect(seen[0]).toMatch(/default-src 'none'; script-src 'nonce-[^']+' 'strict-dynamic' 'self'; style-src 'nonce-[^']+' 'self'; style-src-attr 'unsafe-inline'; /);
  expect(seen[0]).toContain("require-trusted-types-for 'script'; trusted-types forma forma-runtime");
  expect(seen[0]).not.toMatch(/style-src [^;]*'unsafe-inline'|style-src-elem/);
  // It is applied: a Row is a row, and the frame has its edge.
  expect(await style(page, '.a2ui-row', 'display')).toEqual(['flex']);
  expect(await style(page, '.a2ui-surface', 'border-top-style')).toEqual(['solid']);
  expect(await refused(page)).toEqual([]);
  expect(problems).toEqual([]);

  // The same rules in a <style> without the nonce are what the policy refuses. So the test can tell.
  await page.evaluate(() => { document.head.append(Object.assign(document.createElement('style'), { textContent: '.a2ui-row { display: grid }' })); });
  expect(await refused(page)).toEqual(['style-src-elem inline']);
  expect(await style(page, '.a2ui-row', 'display')).toEqual(['flex']);
});

test('a rule of the application wins without !important, and nothing outside a surface is touched', async ({ page }) => {
  // The page's own stylesheet: one weak selector for a button, in no layer.
  const own = 'button { border-radius: 0; background-color: rgb(1, 2, 3); }';
  await openGallery(page, 'button', '', pathname => (pathname === '/gallery.css' ? { type: 'text/css', body: own } : undefined));
  expect(await style(page, '.a2ui-button', 'background-color', 'border-top-left-radius')).toEqual(['rgb(1, 2, 3)', '0px']);
  // What the application did not say is still the stylesheet's.
  expect(await style(page, '.a2ui-button', 'display')).toEqual(['inline-flex']);

  // The same elements with the same classes, outside any surface, look as a browser draws them.
  const look = (): Promise<string[]> => page.evaluate(() => {
    const names = [...getComputedStyle(document.body)];
    return [...document.querySelectorAll('#outside *')].map(element => { const style = getComputedStyle(element); return names.map(name => style.getPropertyValue(name)).join('|'); });
  });
  await page.evaluate(() => {
    const outside = Object.assign(document.createElement('div'), { id: 'outside' });
    for (const [tag, name] of [['button', 'a2ui-button'], ['div', 'a2ui-row'], ['div', 'a2ui-card'], ['span', 'a2ui-text'], ['hr', 'a2ui-divider'], ['input', 'a2ui-text-field'], ['p', 'a2ui-error'], ['p', 'a2ui-surface-label'], ['dialog', 'a2ui-modal-dialog'], ['svg', 'a2ui-icon'], ['img', 'a2ui-image']] as const) {
      const element = outside.appendChild(document.createElement(tag));
      element.className = name;
      element.setAttribute('data-variant', 'primary');
      element.setAttribute('aria-invalid', 'true');
    }
    document.body.append(outside);
  });
  const withSheet = await look();
  await page.evaluate(() => { (document.querySelector('link[href="/basic.css"]') as HTMLLinkElement).disabled = true; });
  // Without the sheet a surface is bare, and the elements outside are as they were.
  expect(await style(page, '.a2ui-button', 'display')).toEqual(['inline-block']);
  expect(await look()).toEqual(withSheet);
  expect(withSheet).toHaveLength(11);
});

test('a press is not lost when the label of a Button is replaced while the mouse is down', async ({ page }) => {
  await openGallery(page, 'button');
  const entry = page.locator('#button-default');
  const box = (await entry.locator('.a2ui-button .a2ui-text').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  // The agent gives the button other words, as another component, before the person lets go.
  await page.evaluate(() => {
    const processor = (globalThis as unknown as { gallery: { shown: Map<string, { send(message: object): void }> } }).gallery.shown.get('button-default')!;
    processor.send({ version: '1.0', updateComponents: { surfaceId: 'button-default', components: [{ id: 'root', component: 'Button', child: 'other', action: { event: { name: 'root' } } }, { id: 'other', component: 'Text', text: 'Saved' }] } });
  });
  await expect(entry.locator('.a2ui-button')).toHaveText('Saved');
  await page.mouse.up();
  await expect(entry.locator('.g-log')).toContainText('"name": "root"');
  // What the rule is for: the words of a button are not what a person presses.
  expect(await style(page, '#button-default .a2ui-button > .a2ui-text', 'pointer-events')).toEqual(['none']);
  // A control inside a button keeps its own press.
  expect(SHEET).toContain('> :not(:has(a, audio, button, input, label, select, textarea, video)) { pointer-events: none; }');
});

test('the focus ring is two pixels of a colour that contrasts 3 to 1 with what is around it, on the page, a card and a dialog, light and dark', async ({ page }) => {
  for (const theme of ['light', 'dark']) {
    for (const [name, selector] of [['form', '.a2ui-text-field input'], ['form', '.a2ui-button[data-variant=primary]'], ['results', '.a2ui-card .a2ui-button'], ['results', '.a2ui-tab'], ['booking', 'dialog .a2ui-checkbox input'], ['choice-picker', '#choice-picker-chips label:has(input:checked)']] as const) {
      await openGallery(page, name, `theme=${theme}`);
      const target = page.locator(selector).first();
      await (selector.includes('label') ? target.locator('input') : target).focus();
      // From the keyboard, which is when a ring is drawn.
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      const ring = await target.evaluate(element => {
        const own = getComputedStyle(element);
        const behind: string[] = [];
        for (let at = element.parentElement; at; at = at.parentElement) behind.unshift(getComputedStyle(at).backgroundColor);
        return { style: own.outlineStyle, width: parseFloat(own.outlineWidth), color: own.outlineColor, behind };
      });
      expect(ring.style, `${name} ${selector}`).toBe('solid');
      expect(ring.width, `${name} ${selector}`).toBeGreaterThanOrEqual(2);
      const ratio = await page.evaluate(({ color, behind }) => {
        const pen = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d')!;
        const light = (colors: string[]): number => {
          pen.clearRect(0, 0, 1, 1);
          for (const each of colors) { pen.fillStyle = each; pen.fillRect(0, 0, 1, 1); }
          const [r, g, b] = [...pen.getImageData(0, 0, 1, 1).data].map(value => { const part = value / 255; return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4; });
          return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
        };
        const [a, b] = [light(['#fff', ...behind, color]), light(['#fff', ...behind])];
        return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      }, ring);
      expect(ratio, `${theme} ${name} ${selector}`).toBeGreaterThanOrEqual(3);
    }
  }
});

test('an icon that points along the line turns around from right to left, and no other does', async ({ page }) => {
  await openGallery(page, 'icon');
  const turned = (entry: string): Promise<string[]> => page.locator(`#${entry} .a2ui-icon`).evaluateAll(icons => icons.filter(icon => getComputedStyle(icon).transform === 'matrix(-1, 0, 0, 1, 0, 0)').map(icon => icon.getAttribute('data-name') ?? ''));
  expect((await turned('icon-rtl')).sort()).toEqual(['arrowBack', 'arrowForward', 'send', 'starHalf', 'volumeUp']);
  expect(await page.locator('#icon-rtl .a2ui-icon').count()).toBe(7);
  // From left to right none is turned, of all the names of the catalog.
  expect(await page.locator('#icon-all .a2ui-icon').count()).toBe(59);
  expect(await turned('icon-all')).toEqual([]);
  // The whole page from right to left turns the same ones.
  await openGallery(page, 'icon', 'dir=rtl');
  expect((await turned('icon-all')).sort()).toEqual(['arrowBack', 'arrowForward', 'send', 'starHalf', 'volumeDown', 'volumeMute', 'volumeOff', 'volumeUp']);
});

test('the label of the frame stays in sight, readable and uncovered, over an open dialog and down a long surface', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 500 });
  for (const theme of ['light', 'dark']) {
    await openGallery(page, 'modal', `theme=${theme}`);
    const entry = page.locator('#modal-long');
    await entry.locator('dialog').scrollIntoViewIfNeeded();
    await page.mouse.wheel(0, 300);
    const seen = await entry.evaluate(element => {
      const label = element.querySelector<HTMLElement>('.a2ui-surface-label')!, dialog = element.querySelector('dialog')!, frame = element.querySelector('.a2ui-surface')!;
      const [l, d, f] = [label, dialog, frame].map(each => each.getBoundingClientRect()) as [DOMRect, DOMRect, DOMRect];
      // The dialog may pass behind the label. What a person sees and presses there is the label.
      const top = document.elementFromPoint(l.left + l.width / 2, l.top + l.height / 2);
      const style = getComputedStyle(label);
      return { text: label.textContent, inWindow: l.top >= 0 && l.bottom <= innerHeight, onTop: top === label, inside: d.left >= f.left && d.right <= f.right && d.bottom <= f.bottom + 0.5, back: style.backgroundColor, position: style.position };
    });
    expect(seen).toMatchObject({ text: 'Assistant', inWindow: true, onTop: true, inside: true, position: 'sticky' });
    // Its own background lets nothing through.
    expect(seen.back).not.toMatch(/rgba\(.*, 0(\.\d+)?\)|transparent|\/ 0(\.\d+)?\)/);
  }
  // Without a dialog too: down a surface that is longer than the window, the label is still at the top of it.
  await openGallery(page, 'form');
  await page.locator('.a2ui-surface .a2ui-checkbox').scrollIntoViewIfNeeded();
  await page.mouse.wheel(0, 200);
  await expect.poll(() => page.locator('.a2ui-surface-label').evaluate(label => { const { top, bottom } = label.getBoundingClientRect(); return top >= 0 && bottom <= innerHeight && scrollY > 100; })).toBe(true);
});

test('the two classes fix the scheme, the nearer one wins, and without a class a surface has the scheme of the page', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await openGallery(page, 'button');
  const scheme = (selector: string): Promise<string[]> => style(page, selector, 'color-scheme');
  // The gallery's page follows the person, and so do its surfaces.
  expect(await scheme('.a2ui-surface')).toEqual(['light dark']);
  // A colour changes over a moment, so it is asked for until it is there.
  const primary = async (): Promise<string> => painted(page, (await style(page, '.a2ui-button[data-variant=primary]', 'background-color'))[0]!);
  await expect.poll(primary).toBe(await painted(page, '#a9bcff'));
  await page.evaluate(() => document.documentElement.classList.add('a2ui-light'));
  expect(await scheme('.a2ui-surface')).toEqual(['light']);
  await expect.poll(primary).toBe(await painted(page, '#2f55c8'));
  // A class around one surface, inside a page of the other class.
  await page.evaluate(() => document.querySelector('#button-primary .g-host')!.classList.add('a2ui-dark'));
  expect(await scheme('#button-primary .a2ui-surface')).toEqual(['dark']);
  expect(await scheme('#button-default .a2ui-surface')).toEqual(['light']);
  await page.evaluate(() => { document.documentElement.classList.replace('a2ui-light', 'a2ui-dark'); document.querySelector('#button-primary .g-host')!.classList.replace('a2ui-dark', 'a2ui-light'); });
  expect(await scheme('#button-primary .a2ui-surface')).toEqual(['light']);
  expect(await scheme('#button-default .a2ui-surface')).toEqual(['dark']);
  // On the surface itself.
  await page.evaluate(() => document.querySelector('#button-default .a2ui-surface')!.classList.add('a2ui-light'));
  expect(await scheme('#button-default .a2ui-surface')).toEqual(['light']);

  // A page that says nothing about a scheme is light to a browser, whatever the person prefers, and so is a surface on it.
  await openGallery(page, 'button', '', pathname => (pathname === '/gallery.css' ? { type: 'text/css', body: '' } : undefined));
  expect(await scheme('.a2ui-surface')).toEqual(['normal']);
  expect(await painted(page, (await style(page, '.a2ui-button[data-variant=primary]', 'background-color'))[0]!)).toBe(await painted(page, '#2f55c8'));
});

test("a page themed for another renderer of the standard looks right: upstream's properties are read by name", async ({ page }) => {
  const themed = `.g-host {
    --a2ui-color-background: rgb(10, 20, 30); --a2ui-color-on-background: rgb(240, 240, 200); --a2ui-color-primary: rgb(200, 30, 60); --a2ui-color-on-primary: rgb(1, 1, 1);
    --a2ui-color-primary-hover: rgb(210, 40, 70); --a2ui-color-secondary: rgb(40, 50, 60); --a2ui-color-on-secondary: rgb(250, 250, 250); --a2ui-color-secondary-hover: rgb(45, 55, 65);
    --a2ui-color-surface: rgb(20, 30, 40); --a2ui-color-on-surface: rgb(230, 230, 230); --a2ui-color-border: rgb(90, 100, 110); --a2ui-color-input: rgb(5, 5, 5); --a2ui-color-on-input: rgb(255, 255, 255);
    --a2ui-border-radius: 3px; --a2ui-border-width: 2px; --a2ui-grid-base: 10px; --a2ui-font-size: 20px; --a2ui-font-scale: 1.5; --a2ui-line-height-body: 2; --a2ui-line-height-headings: 1;
    --a2ui-font-family-title: Georgia; --a2ui-font-family-monospace: Courier;
  }`;
  await openGallery(page, 'form', '', pathname => (pathname === '/gallery.css' ? { type: 'text/css', body: themed } : undefined));
  expect(await style(page, '.a2ui-surface', 'background-color', 'color', 'border-top-color', 'border-top-width', 'border-top-left-radius', 'font-size', 'line-height'))
    .toEqual(['rgb(10, 20, 30)', 'rgb(240, 240, 200)', 'rgb(90, 100, 110)', '2px', '3px', '20px', '40px']);
  expect(await style(page, '.a2ui-button[data-variant=primary]', 'border-top-left-radius')).toEqual(['3px']);
  expect(await style(page, '.a2ui-button[data-variant=borderless]', 'color', 'background-color')).toEqual(['rgb(200, 30, 60)', 'rgba(0, 0, 0, 0)']);
  expect(await style(page, '.a2ui-text-field input', 'background-color', 'color', 'border-top-color')).toEqual(['rgb(5, 5, 5)', 'rgb(255, 255, 255)', 'rgb(90, 100, 110)']);
  // Space: the grid base is the middle step, and the content of the frame stands two of them in.
  expect(await style(page, '.a2ui-surface-content', 'padding-left')).toEqual(['20px']);
  expect(await style(page, '.a2ui-column', 'row-gap')).toEqual(['15px']);
  // Type: one step down for a caption, three up for a first heading, in the title's own family.
  expect(await style(page, '.a2ui-text[data-variant=caption]', 'font-size')).toEqual(['13.3333px']);
  expect(await style(page, '.a2ui-text > h2', 'font-size', 'font-family', 'line-height')).toEqual(['45px', 'Georgia', '45px']);
  await page.locator('.a2ui-checkbox input').check();
  await page.locator('.a2ui-text-field input').nth(1).fill('ada@example.com');
  await expect.poll(() => style(page, '.a2ui-button[data-variant=primary]', 'background-color', 'color')).toEqual(['rgb(200, 30, 60)', 'rgb(1, 1, 1)']);
  await page.locator('.a2ui-button[data-variant=primary]').hover();
  await expect.poll(() => style(page, '.a2ui-button[data-variant=primary]', 'background-color')).toEqual(['rgb(210, 40, 70)']);

  await openGallery(page, 'card', '', pathname => (pathname === '/gallery.css' ? { type: 'text/css', body: themed } : undefined));
  expect(await style(page, '.a2ui-card', 'background-color', 'color')).toEqual(['rgb(20, 30, 40)', 'rgb(230, 230, 230)']);
  await openGallery(page, 'button', '', pathname => (pathname === '/gallery.css' ? { type: 'text/css', body: themed } : undefined));
  expect(await style(page, '#button-default .a2ui-button', 'background-color', 'color')).toEqual(['rgb(40, 50, 60)', 'rgb(250, 250, 250)']);
  await openGallery(page, 'text', '', pathname => (pathname === '/gallery.css' ? { type: 'text/css', body: themed } : undefined));
  expect(await style(page, '#text-markdown .a2ui-text code', 'font-family')).toEqual(['Courier']);

  // Every property of upstream's default sheet is read, or is one of the few this sheet has no use for.
  const upstream = ['color-background', 'color-on-background', 'color-surface', 'color-on-surface', 'color-primary', 'color-primary-light', 'color-primary-dark', 'color-primary-hover', 'color-on-primary',
    'color-secondary', 'color-secondary-light', 'color-secondary-dark', 'color-secondary-hover', 'color-on-secondary', 'border-radius', 'color-border', 'border-width', 'border', 'font-family-title',
    'font-family-monospace', 'color-input', 'color-on-input', 'grid-base', 'spacing-xs', 'spacing-s', 'spacing-m', 'spacing-l', 'spacing-xl', 'font-size', 'font-scale', 'font-size-xs', 'font-size-s', 'font-size-m',
    'font-size-l', 'font-size-xl', 'font-size-2xl', 'line-height-headings', 'line-height-body'];
  expect(upstream.filter(name => !SHEET.includes(`var(--a2ui-${name},`))).toEqual(['color-primary-light', 'color-primary-dark', 'color-secondary-light', 'color-secondary-dark', 'border', 'spacing-xl', 'font-size-xs']);
});

test('a Forma page gives a surface its colours: --bg, --fg, --muted, --accent and --border', async ({ page }) => {
  const forma = '.g-host { --bg: rgb(22, 24, 28); --fg: rgb(232, 230, 227); --muted: rgb(154, 160, 166); --accent: rgb(126, 226, 168); --border: rgb(44, 48, 56); }';
  await openGallery(page, 'form', '', pathname => (pathname === '/gallery.css' ? { type: 'text/css', body: forma } : undefined));
  expect(await style(page, '.a2ui-surface', 'background-color', 'color', 'border-top-color')).toEqual(['rgb(22, 24, 28)', 'rgb(232, 230, 227)', 'rgb(44, 48, 56)']);
  expect(await style(page, '.a2ui-text[data-variant=caption]', 'color')).toEqual(['rgb(154, 160, 166)']);
  await page.locator('.a2ui-checkbox input').check();
  await page.locator('.a2ui-text-field input').nth(1).fill('ada@example.com');
  const button = async (): Promise<string[]> => { const [back, text] = await style(page, '.a2ui-button[data-variant=primary]', 'background-color', 'color'); return [back!, await painted(page, text!)]; };
  // On a light accent the words are black, which no page had to say.
  await expect.poll(button).toEqual(['rgb(126, 226, 168)', '0 0 0 255']);
  // One of upstream's names wins over a Forma name.
  await page.evaluate(() => (document.querySelector('.g-host') as HTMLElement).style.setProperty('--a2ui-color-primary', 'rgb(20, 40, 120)'));
  await expect.poll(button).toEqual(['rgb(20, 40, 120)', '255 255 255 255']);
});

test('a note without words takes no room, and a failed rule has a sign beside its colour', async ({ page }) => {
  await openGallery(page, 'text-field');
  const heights = (entry: string): Promise<number[]> => page.locator(`#${entry} :is(.a2ui-error, .a2ui-hint)`).evaluateAll(notes => notes.map(note => note.getBoundingClientRect().height));
  expect(await heights('text-field-default')).toEqual([0, 0, 0]);
  expect((await heights('text-field-invalid')).filter(height => height > 0)).toHaveLength(1);
  // The sign is drawn, and is no word for a screen reader. The field has a second line inside its edge.
  const sign = await page.locator('#text-field-invalid .a2ui-error').evaluate(note => { const before = getComputedStyle(note, '::before'); return [before.content, before.borderTopStyle, parseFloat(before.width) > 8]; });
  expect(sign).toEqual(['"!" / ""', 'solid', true]);
  expect((await style(page, '#text-field-invalid input', 'box-shadow'))[0]).toContain('inset');
  expect((await style(page, '#text-field-default input', 'box-shadow'))[0]).toBe('none');
  // A hint has no sign.
  expect(await page.locator('#text-field-hint .a2ui-hint').first().evaluate(note => getComputedStyle(note, '::before').content)).toBe('none');

  // A slider without a number says so with a dash, and a disabled button has a broken edge.
  await openGallery(page, 'slider');
  expect(await page.locator('#slider-empty .a2ui-slider-value').evaluate(value => getComputedStyle(value, '::before').content)).toBe('"–"');
  expect(await page.locator('#slider-default .a2ui-slider-value').evaluate(value => getComputedStyle(value, '::before').content)).toBe('none');
  await openGallery(page, 'button');
  expect(await style(page, '#button-disabled .a2ui-button', 'border-top-style', 'cursor')).toEqual(['dashed', 'not-allowed']);
  expect(await style(page, '#button-default .a2ui-button', 'border-top-style', 'cursor')).toEqual(['solid', 'pointer']);
  // An option that the filter hides is hidden, though the sheet lays the others out.
  await openGallery(page, 'choice-picker');
  await page.locator('#choice-picker-filterable input[type=search]').fill('an');
  await expect(page.locator('#choice-picker-filterable .a2ui-options label:visible')).toHaveText(['Canada', 'Finland', 'Ghana']);
});

test('nothing moves for a person who asked for less motion, and a forced palette keeps every state', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openGallery(page, 'image');
  expect(await style(page, '#image-loading .a2ui-image', 'animation-name')).toEqual(['none']);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  expect(await style(page, '#image-loading .a2ui-image', 'animation-name')).toEqual(['a2ui-wait']);
  await openGallery(page, 'button');
  expect(await style(page, '.a2ui-button', 'transition-duration')).toEqual(['0.12s, 0.12s, 0.12s']);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await style(page, '.a2ui-button', 'transition-duration')).toEqual(['0s']);

  await page.emulateMedia({ forcedColors: 'active' });
  await openGallery(page, 'tabs');
  // System colours, which a person's palette replaces: the open tab by its line, the ring by the highlight.
  expect(SHEET).toMatch(/@media \(forced-colors: active\) \{\s+--_a2ui-focus: Highlight;/);
  const [line, other] = [await style(page, '.a2ui-tab[aria-selected=true]', 'border-bottom-color', 'border-bottom-width'), await style(page, '.a2ui-tab[aria-selected=false]', 'border-bottom-color')];
  expect(line[1]).toBe('2px');
  expect(line[0]).not.toBe(other[0]);
});

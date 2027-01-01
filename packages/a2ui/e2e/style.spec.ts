// The stylesheet of the Basic Catalog: what it promises a page, tested on the gallery under the policy of forma-server.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { DARK_PAGE, boxStyle, expect, test } from './support/engine.js';
import { arrived, contrasts, openGallery, refused, send } from './support/gallery.js';

test.use({ viewport: { width: 1280, height: 900 }, locale: 'en-US', timezoneId: 'UTC' });

const SHEET = readFileSync(resolve(import.meta.dirname, '../src/basic/basic.css'), 'utf8');
/** The guide on the look: what it tells a page with a reset, and a page with Tailwind, to write. */
const LOOK = readFileSync(resolve(import.meta.dirname, '../../../docs/agent-ui/look.md'), 'utf8').replaceAll('\r\n', '\n');
/** What a page of today usually starts with, in the manner of a utility framework: no space, no edge, no fill, no size. */
const RESET = `*, ::before, ::after { box-sizing: border-box; margin: 0; padding: 0; border: 0 solid; }
  h1, h2, h3, h4, h5, h6 { font-size: inherit; font-weight: inherit; }
  ol, ul { list-style: none; }
  button, input, textarea { font: inherit; color: inherit; border-radius: 0; background-color: transparent; }
  img, svg, video, audio { display: block; vertical-align: middle; }`;
/** Answers with the page's own stylesheet, and with `before` in front of the sheet, as in a file that was joined. */
const served = (own: string, before = '') => (pathname: string): { type: string; body: string } | undefined =>
  pathname === '/gallery.css' ? { type: 'text/css', body: own } : pathname === '/basic.css' && before ? { type: 'text/css', body: before + SHEET } : undefined;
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

test('a rule of the application wins without !important, and nothing outside of what the package draws is touched', async ({ page }) => {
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
    for (const [tag, name] of [['button', 'a2ui-button'], ['div', 'a2ui-row'], ['div', 'a2ui-card'], ['span', 'a2ui-text'], ['hr', 'a2ui-divider'], ['input', 'a2ui-text-field'], ['p', 'a2ui-error'], ['p', 'a2ui-surface-label'], ['dialog', 'a2ui-modal-dialog'], ['svg', 'a2ui-icon'], ['img', 'a2ui-image'],
      ['div', 'a2ui-placeholder'], ['div', 'a2ui-surface-notice'], ['div', 'a2ui-status-text'], ['p', 'a2ui-count'], ['button', 'a2ui-button hidden'], ['fieldset', 'a2ui-choice']] as const) {
      const element = outside.appendChild(document.createElement(tag));
      element.className = name;
      element.setAttribute('data-variant', 'primary');
      element.setAttribute('aria-invalid', 'true');
      if (tag === 'div') element.textContent = 'Words';
      // As an agent hides a component, and as a picker has the number that its filter leaves.
      if (name.endsWith('hidden')) for (const [attribute, value] of [['inert', ''], ['aria-hidden', 'true']] as const) element.setAttribute(attribute, value);
      if (tag === 'fieldset') element.append(Object.assign(document.createElement('input'), { type: 'search' }), Object.assign(document.createElement('p'), { className: 'a2ui-count', textContent: '1 of 2' }));
    }
    document.body.append(outside);
  });
  const withSheet = await look();
  await page.evaluate(() => { (document.querySelector('link[href="/basic.css"]') as HTMLLinkElement).disabled = true; });
  // Without the sheet a surface is bare, and the elements outside are as they were.
  expect(await style(page, '.a2ui-button', 'display')).toEqual(['inline-block']);
  expect(await look()).toEqual(withSheet);
  expect(withSheet).toHaveLength(19);

  // The one thing that the package draws outside a surface has its look there, and only with the sheet.
  const status = (): Promise<string[]> => page.evaluate(() => {
    const element = document.body.appendChild(Object.assign(document.createElement('div'), { className: 'a2ui-status' }));
    element.append(Object.assign(document.createElement('div'), { className: 'a2ui-status-text', textContent: 'Words' }));
    const { borderTopStyle, borderTopWidth } = getComputedStyle(element);
    element.remove();
    return [borderTopStyle, borderTopWidth];
  });
  expect(await status()).toEqual(['none', '0px']);
  await page.evaluate(() => { (document.querySelector('link[href="/basic.css"]') as HTMLLinkElement).disabled = false; });
  await expect.poll(status).toEqual(['dashed', '1px']);
});

test('a page with a reset leaves a surface whole when its stylesheet is built as the guide on the look says', async ({ page }) => {
  // The file that names the layers, and the list of input of the build before and after the change that the guide makes.
  const [, layers = ''] = /^```css\n\/\* src\/layers\.css \*\/\n([\s\S]*?)^```$/m.exec(LOOK) ?? [];
  const inputs = [...LOOK.matchAll(/^[-+] {2}cssEntries: \[\{ input: \[(.*?)\]/gm)].map(match => [...match[1]!.matchAll(/'([^']+)'/g)].map(name => name[1]!));
  expect(layers.trim()).toBe('@layer reset, a2ui, app;');
  expect(inputs).toEqual([['node_modules/@getforma/a2ui/dist/basic.css', 'src/app.css'], ['src/layers.css', 'node_modules/@getforma/a2ui/dist/basic.css', 'src/app.css']]);
  expect(LOOK).toContain('put it into a layer');
  const own = '.a2ui-button { font-weight: 700; }';
  // The application's own sheet, as the guide tells it: the reset in its layer, and the page's rules in theirs.
  const app = `@layer reset { ${RESET} }\n@layer app { ${own} }`;
  // The Forma build joins the files as they are.
  const joined = (names: string[]): string => names.map(name => name === 'src/app.css' ? app : name.endsWith('/dist/basic.css') ? SHEET : layers).join('\n');
  // Tailwind puts a file in the place of its `@import`. Its own begins with the order of its layers, and has the reset in `base`.
  // The one file of such a page begins with the line that the guide gives, and then has the two imports.
  const [, order = ''] = /Begin that file with\n`(@layer [^`]+;)`, then `@import "tailwindcss";` and\n`@import "@getforma\/a2ui\/basic\.css";`/.exec(LOOK) ?? [];
  expect(order).toBe('@layer properties, theme, base, a2ui, components, utilities;');
  const tailwind = `${order}\n@layer theme, base, components, utilities; @layer base { ${RESET} }\n${SHEET}\n@layer components { ${own} }`;

  // The font of the gallery's page, so that only the reset differs.
  const font = 'body { font: 1rem/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; } :root { color-scheme: light dark; }';
  const open = (name: string, sheet: string): Promise<unknown> =>
    openGallery(page, name, '', pathname => pathname === '/basic.css' ? { type: 'text/css', body: sheet } : pathname === '/gallery.css' ? { type: 'text/css', body: font } : undefined);
  const drawn = async (): Promise<unknown[]> => [
    await style(page, '.a2ui-surface', 'border-top-width'), await style(page, '.a2ui-surface-content', 'padding-left'), await style(page, '.a2ui-surface-label', 'padding-left'),
    await style(page, '.a2ui-text-field input', 'border-top-width', 'background-color', 'padding-left', 'border-top-left-radius'),
    await style(page, '.a2ui-button[data-variant=borderless]', 'padding-left', 'min-height'), await style(page, '.a2ui-text > h2', 'font-size', 'font-weight'),
  ];
  await openGallery(page, 'form');
  const whole = await drawn();
  expect(whole.slice(0, 2)).toEqual([['1px'], ['16px']]);
  for (const [kind, sheet] of [['Forma build', joined(inputs[1]!)], ['Tailwind', tailwind]] as const) {
    await open('form', sheet);
    expect(await drawn(), kind).toEqual(whole);
    // The page's own layer after it wins.
    expect(await style(page, '.a2ui-button', 'font-weight'), kind).toEqual(['700']);
    // A list in a text has its marks.
    await open('text', sheet);
    expect(await style(page, '#text-markdown .a2ui-text ul', 'list-style-type'), kind).toEqual(['disc']);
  }
  // The file with the order is what does it: with the list that the guide starts from, the frame loses its edge.
  await open('form', joined(inputs[0]!));
  expect(await style(page, '.a2ui-surface', 'border-top-width')).toEqual(['0px']);
});

test('an open dialog ends inside its frame, also on a page that counts the padding in every height', async ({ page }) => {
  const sizing = '*, ::before, ::after { box-sizing: border-box; }';
  for (const [kind, answer] of [['no reset', undefined], ['in no layer', served(sizing)], ['in a layer before the sheet', served(`@layer reset { ${RESET} }`, '@layer reset, a2ui, app;')]] as const) {
    await openGallery(page, 'modal', '', answer);
    const rooms = await page.locator('.a2ui-surface:has(dialog)').evaluateAll(frames => frames.map(frame => frame.getBoundingClientRect().bottom - frame.querySelector('dialog')!.getBoundingClientRect().bottom));
    expect(rooms.length, kind).toBeGreaterThanOrEqual(2);
    // The room that the sheet leaves around everything in a frame.
    for (const room of rooms) expect(room, kind).toBeGreaterThanOrEqual(16);
  }
  // Closed again, the box says nothing of a height.
  await page.locator('#modal-open .a2ui-modal-close').click();
  await expect(page.locator('#modal-open dialog')).toHaveCount(0);
  expect(await page.locator('#modal-open .a2ui-surface-content').getAttribute('style')).toBe(await boxStyle(page));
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
});

test('a control inside a Button keeps its own press, also a text that opens a dialog', async ({ page }) => {
  await openGallery(page, 'button');
  const entry = page.locator('#button-default');
  const outer = { id: 'root', component: 'Button', child: 'inner', action: { event: { name: 'outer' } } };
  await send(page, 'button-default', [outer, { id: 'inner', component: 'Modal', trigger: 'words', content: 'more' }, { id: 'words', component: 'Text', text: 'Read the terms' }, { id: 'more', component: 'Text', text: 'All of them' }]);
  await entry.getByText('Read the terms').click();
  await expect(entry.locator('dialog')).toBeVisible();
  await entry.locator('.a2ui-modal-close').click();
  await expect(entry.locator('dialog')).toHaveCount(0);
  // The child itself is a control.
  await send(page, 'button-default', [{ ...outer, child: 'button' }, { id: 'button', component: 'Button', child: 'label', action: { event: { name: 'inner' } } }, { id: 'label', component: 'Text', text: 'Inside' }]);
  await entry.getByText('Inside').click();
  await expect(entry.locator('.g-log')).toContainText('"name": "inner"');
  // And the button around it heard none of the two.
  await expect(entry.locator('.g-log')).not.toContainText('"name": "outer"');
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
  // At each step on the way down nothing of the surface is over it, a control that has a place of its own included.
  const label = (): Promise<{ seen: number; covered: string[] }> => page.evaluate(() => {
    const label = document.querySelector<HTMLElement>('.a2ui-surface-label')!, frame = label.parentElement!.getBoundingClientRect(), covered: string[] = [];
    let seen = 0;
    for (let y = scrollY + frame.top; y < scrollY + frame.bottom - 60; y += 20) {
      scrollTo(0, y);
      const { left, width, top, height } = label.getBoundingClientRect();
      for (const part of [0.1, 0.3, 0.5, 0.7, 0.9]) {
        const there = document.elementFromPoint(left + width * part, top + height / 2);
        if (there === label) seen += 1; else covered.push(`${y}: ${there?.className}`);
      }
    }
    return { seen, covered };
  });
  const way = await label();
  expect(way.covered).toEqual([]);
  expect(way.seen).toBeGreaterThan(50);

  // A header of the page is over the label, whatever its place in the order is. `--a2ui-top` is how a page keeps them apart.
  await page.evaluate(() => { const header = document.body.appendChild(document.createElement('div')); header.id = 'header'; Object.assign(header.style, { position: 'fixed', inset: '0 0 auto', height: '60px', zIndex: '1', background: '#fff' }); });
  const under = (): Promise<string[]> => page.evaluate(() => {
    const label = document.querySelector<HTMLElement>('.a2ui-surface-label')!, frame = label.parentElement!.getBoundingClientRect();
    scrollTo(0, scrollY + frame.top + 200);
    const { left, width, top, height } = label.getBoundingClientRect();
    return [document.elementFromPoint(left + width / 2, 30)?.id ?? '', document.elementFromPoint(left + width / 2, top + height / 2) === label ? 'label' : 'covered'];
  });
  expect(await under()).toEqual(['header', 'covered']);
  await page.evaluate(() => { document.documentElement.style.setProperty('--a2ui-top', '60px'); scrollTo(0, 0); });
  expect(await under()).toEqual(['header', 'label']);
});

test('what is wider than the frame paints nothing outside it', async ({ page }) => {
  // A rule of the page, or a component of its own, may be as wide as it likes.
  await openGallery(page, 'card', '', served('.g-host { width: 300px; } #card-default .a2ui-surface-content > * { width: 900px; }'));
  const seen = await page.locator('#card-default').evaluate(entry => {
    const wide = entry.querySelector('.a2ui-surface-content > *')!;
    // Its middle into the window, which is where the look is taken: an entry that only starts in the window may have it below.
    wide.scrollIntoView({ block: 'center' });
    const frame = entry.querySelector('.a2ui-surface')!.getBoundingClientRect(), box = wide.getBoundingClientRect();
    const at = (x: number): boolean => wide.contains(document.elementFromPoint(x, box.top + box.height / 2));
    return { reaches: box.right > frame.right + 100, inside: at(frame.right - 20), outside: at(frame.right + 20) };
  });
  expect(seen).toEqual({ reaches: true, inside: true, outside: false });
});

test('the label is readable on a page where --muted and --accent are pale backgrounds', async ({ page }) => {
  await openGallery(page, 'button', '', served(':root { --muted: oklch(0.97 0 0); --accent: oklch(0.97 0 0); --border: oklch(0.922 0 0); }'));
  const labels = (await page.evaluate(contrasts)).filter(({ what }) => what.includes('a2ui-surface-label'));
  expect(labels.length).toBeGreaterThan(3);
  expect(labels.filter(({ ratio }) => ratio < 4.5)).toEqual([]);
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
  expect(await style(page, '.a2ui-slider input', 'border-top-left-radius')).toEqual(['1.5px']);
  expect(await style(page, '.a2ui-button[data-variant=borderless]', 'color', 'background-color')).toEqual(['rgb(200, 30, 60)', 'rgba(0, 0, 0, 0)']);
  expect(await style(page, '.a2ui-text-field input', 'background-color', 'color', 'border-top-color')).toEqual(['rgb(5, 5, 5)', 'rgb(255, 255, 255)', 'rgb(90, 100, 110)']);
  // Space: the grid base is the middle step, and the content of the frame stands two of them in.
  expect(await style(page, '.a2ui-surface-content', 'padding-left')).toEqual(['20px']);
  expect(await style(page, '.a2ui-column', 'row-gap')).toEqual(['15px']);
  // Type: one step down for a caption, three up for a first heading, in the title's own family.
  // 16 points by five sixths, which each browser rounds in its own way.
  expect((await style(page, '.a2ui-text[data-variant=caption]', 'font-size')).map(size => Math.round(parseFloat(size) * 100) / 100)).toEqual([13.33]);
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

test('without a radius every corner is square, a chip too', async ({ page }) => {
  const chip = '#choice-picker-chips .a2ui-options > label';
  await openGallery(page, 'choice-picker');
  expect(await style(page, chip, 'border-top-left-radius')).toEqual(['16px']);
  await openGallery(page, 'choice-picker', '', served(':root { --a2ui-border-radius: 0px; }'));
  expect(await style(page, chip, 'border-top-left-radius')).toEqual(['0px']);
});

test('a class against the scheme of a Forma page gives a surface colours of its own, not half of each', async ({ page, browserName }) => {
  for (const [preferred, theme, back, text] of [['light', 'dark', ...DARK_PAGE[browserName]!], ['dark', 'light', '#fff', '#000']] as const) {
    await page.emulateMedia({ colorScheme: preferred });
    await openGallery(page, 'text-field', 'tokens=forma');
    const surface = async (): Promise<string[]> => Promise.all((await style(page, '.a2ui-surface', 'background-color', 'color')).map(color => painted(page, color)));
    const forma = preferred === 'light' ? ['#ffffff', '#1b1b1b'] : ['#16181c', '#e8e6e3'];
    expect(await surface()).toEqual([await painted(page, forma[0]!), await painted(page, forma[1]!)]);
    await openGallery(page, 'text-field', `tokens=forma&theme=${theme}`);
    expect(await style(page, '.a2ui-surface', 'color-scheme')).toEqual([theme]);
    expect(await surface()).toEqual([await painted(page, back), await painted(page, text)]);
    // The page can still say what such a surface looks like.
    await page.evaluate(() => (document.querySelector('.g-host') as HTMLElement).style.setProperty('--a2ui-color-background', 'rgb(1, 2, 3)'));
    expect((await surface())[0]).toBe('1 2 3 255');
  }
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
  // And it keeps its look under the pointer, whatever its variant: the reason in it is read there.
  for (const variant of [null, 'primary', 'borderless']) {
    const look = await page.locator('#button-disabled .a2ui-button').first().evaluate((button, variant) => {
      if (variant === null) button.removeAttribute('data-variant');
      else button.setAttribute('data-variant', variant);
      button.style.transition = 'none';
      return [getComputedStyle(button).backgroundColor, getComputedStyle(button).color];
    }, variant);
    await page.locator('#button-disabled .a2ui-button').first().hover();
    expect(look[0], `${variant}`).toBe('rgba(0, 0, 0, 0)');
    expect(await style(page, '#button-disabled .a2ui-button:hover', 'background-color', 'color'), `${variant}`).toEqual(look);
    await page.mouse.move(0, 0);
  }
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
  // Where a transition is set, a browser works out the look of the element twice at each update around it. So nothing at rest has one.
  expect(await style(page, '.a2ui-button', 'transition-duration')).toEqual(['0s']);
  await page.locator('.a2ui-button').first().hover();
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
  // Only the open tab has a line that is seen: that of the others has the colour of the canvas.
  const canvas = await painted(page, await page.evaluate(() => { const probe = document.body.appendChild(document.createElement('i')); probe.style.color = 'Canvas'; const { color } = getComputedStyle(probe); probe.remove(); return color; }));
  expect(await painted(page, other[0]!)).toBe(canvas);
  expect(await painted(page, line[0]!)).not.toBe(canvas);
  // The line beside refused choices is in the colour of the text, which contrasts in every palette.
  await openGallery(page, 'choice-picker');
  expect(await style(page, '#choice-picker-invalid .a2ui-options', 'border-left-color')).toEqual(await style(page, '#choice-picker-invalid .a2ui-options', 'color'));
  // The drawn sign loses its stroke here and would look like something to choose, so it goes. The sentence stays.
  await openGallery(page, 'video');
  await expect(page.locator('#video-failed .a2ui-media-notice > span')).toBeVisible();
  expect(await page.locator('#video-failed .a2ui-media-notice > span').evaluate(notice => getComputedStyle(notice, '::before').display)).toBe('none');
});

/** Where an element is on the page, to a tenth of a pixel. */
const box = (page: Page, selector: string): Promise<{ x: number; y: number; right: number; bottom: number; width: number; height: number }> => page.locator(selector).first().evaluate(element => {
  const at = element.getBoundingClientRect(), { x, right, width, height } = at, [y, bottom] = [at.y + scrollY, at.bottom + scrollY];
  return Object.fromEntries(Object.entries({ x, y, right, bottom, width, height }).map(([name, value]) => [name, Math.round(value * 10) / 10])) as { x: number; y: number; right: number; bottom: number; width: number; height: number };
});
/** Where the first and the last sign of an element's words are drawn, from left to right. */
const ends = (page: Page, selector: string): Promise<{ first: number; last: number; text: string }> => page.locator(selector).first().evaluate(element => {
  const words = [...element.childNodes].find((node): node is Text => node.nodeType === Node.TEXT_NODE && (node as Text).data !== '')!, range = document.createRange();
  const at = (index: number): number => { range.setStart(words, index); range.setEnd(words, index + 1); return Math.round(range.getBoundingClientRect().x); };
  return { first: at(0), last: at(words.data.length - 1), text: words.data };
});
/** The sign of a sentence about what is not there: a circle that is drawn before it, or nothing. */
const sign = (page: Page, selector: string): Promise<string[]> => page.locator(selector).first().evaluate(element => { const { content, display, borderTopStyle, borderTopLeftRadius, width } = getComputedStyle(element, '::before'); return [content, display, borderTopStyle, borderTopLeftRadius, String(parseFloat(width) > 8)]; });
const SIGN = ['""', 'block', 'solid', '50%', 'true'];

test('the room that is kept looks like a picture that is loading, as wide as its place, and never like a card', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const look = (selector: string): Promise<string[]> => style(page, selector, 'background-color', 'border-top-left-radius', 'border-top-style', 'box-shadow', 'animation-name', 'animation-duration');
  await openGallery(page, 'image', 'theme=light');
  const picture = await look('#image-loading .a2ui-image');
  expect(picture.slice(2)).toEqual(['none', 'none', 'a2ui-wait', '1.6s']);
  await openGallery(page, 'arriving', 'theme=light');
  expect(await look('#arriving-open .a2ui-placeholder')).toEqual(picture);
  // A card has an edge and another fill.
  await openGallery(page, 'card', 'theme=light');
  const card = await style(page, '.a2ui-card', 'background-color', 'border-top-style');
  expect([card[0] === picture[0], card[1]]).toEqual([false, 'solid']);

  // It only moves for a person who did not ask for less motion.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openGallery(page, 'arriving');
  expect(await style(page, '#arriving-open .a2ui-placeholder', 'animation-name')).toEqual(['none']);
  // The sheet sets no height: it is the one that the agent asked for, in lines of the text around it.
  expect((await box(page, '#arriving-open .a2ui-placeholder')).height).toBe(3 * 24);
  expect(SHEET.match(/\.a2ui-placeholder \{[^}]*/g)!.join()).not.toMatch(/block-size|height/);

  // In a column it is as wide as the column, however the column places its children. Along a line it has a width too.
  const awaited = (component: string, more: object = {}): object[] => [
    { id: 'root', component, children: ['there', 'later'], ...more, '@metadata': { extensions: { dev_getforma_placeholder: { version: 1, lines: { later: 4 } } } } }, { id: 'there', component: 'Text', text: 'Here' },
  ];
  for (const [component, more] of [['Column', { align: 'start' }], ['Column', { align: 'center' }], ['List', {}]] as const) {
    await send(page, 'arriving-failed', awaited(component, more));
    const [room, around] = [await box(page, '#arriving-failed .a2ui-placeholder'), await box(page, '#arriving-failed [data-a2ui-id=root]')];
    expect([room.height, Math.round(around.width - room.width) <= 8], `${component} ${JSON.stringify(more)}`).toEqual([4 * 24, true]);
  }
  for (const [component, more] of [['Row', {}], ['Row', { align: 'start' }], ['List', { direction: 'horizontal' }]] as const) {
    await send(page, 'arriving-failed', awaited(component, more));
    const [room, text] = [await box(page, '#arriving-failed .a2ui-placeholder'), await box(page, '#arriving-failed [data-a2ui-id=there]')];
    expect(room.width, `${component} ${JSON.stringify(more)}`).toBeGreaterThanOrEqual(128);
    expect(room.height, `${component} ${JSON.stringify(more)}`).toBeGreaterThanOrEqual(4 * 24);
    expect(room.x, `${component} ${JSON.stringify(more)}`).toBeGreaterThanOrEqual(text.right);
  }
});

test('a part that is missing is said in the frame, under a line below what the agent drew, and an empty sentence takes no room', async ({ page }) => {
  await openGallery(page, 'video', 'theme=light');
  const player = await style(page, '#video-failed .a2ui-media-notice > span', 'color', 'font-size', 'display');
  await openGallery(page, 'arriving', 'theme=light');
  for (const id of ['arriving-ended', 'arriving-failed']) {
    const notice = `#${id} .a2ui-surface-notice`;
    // The sign and the tone of the sentence of a player.
    expect(await style(page, notice, 'color', 'font-size', 'display'), id).toEqual(player);
    expect(await sign(page, notice), id).toEqual(SIGN);
    // On the application's side: under the box that the agent draws in, after a line, and as the label is.
    const [frame, content, words, label] = [await box(page, `#${id} .a2ui-surface`), await box(page, `#${id} .a2ui-surface-content`), await box(page, notice), await box(page, `#${id} .a2ui-surface-label`)];
    expect(words.y, id).toBe(content.bottom);
    expect([words.x, words.right, frame.bottom - words.bottom], id).toEqual([frame.x + 1, frame.right - 1, 1]);
    expect(await style(page, notice, 'border-top-style', 'border-top-width', 'border-top-color', 'background-color', 'padding-left'), id)
      .toEqual(await style(page, `#${id} .a2ui-surface-label`, 'border-bottom-style', 'border-bottom-width', 'border-bottom-color', 'background-image', 'padding-left').then(([line, width, color, image, padding]) => [line, width, color, /rgba?\([^)]+\)|color\([^)]+\)|oklab\([^)]+\)/.exec(image!)![0], padding]));
    expect(words.height, id).toBe(label.height);
    // Between the two there is what the agent drew, or nothing: no empty band where the root never came.
    expect([content.height > 100, content.y - label.bottom], id).toEqual([id === 'arriving-ended', 0]);
    if (id === 'arriving-failed') expect(content.height).toBe(0);
  }
  // An English sentence on a page that runs from right to left: its words are in their own order, after the sign, which
  // stands where the line starts.
  await openGallery(page, 'arriving', 'theme=light&dir=rtl');
  const turned = await ends(page, '#arriving-ended .a2ui-surface-notice');
  expect([turned.text, turned.first < turned.last]).toEqual(['Part of this could not be shown.', true]);
  expect((await box(page, '#arriving-ended .a2ui-surface-notice')).right - turned.last).toBeGreaterThan(30);
  await openGallery(page, 'arriving', 'theme=light');
  // Before it says something it is on the page, for a screen reader, and takes no room.
  const [frame, content, words] = [await box(page, '#arriving-open .a2ui-surface'), await box(page, '#arriving-open .a2ui-surface-content'), await box(page, '#arriving-open .a2ui-surface-notice')];
  await expect(page.locator('#arriving-open .a2ui-surface-notice[role=status]')).toHaveCount(1);
  expect([words.height, frame.bottom - content.bottom]).toEqual([0, 1]);
  expect(await page.locator('#arriving-open .a2ui-surface-notice').evaluate(element => getComputedStyle(element, '::before').content)).toBe('none');
});

test('the status beside the surfaces looks like the frame that will be there, is one line when a surface failed, and takes no room when it says nothing', async ({ page, browserName }) => {
  await openGallery(page, 'status', 'theme=light');
  const edge = ['border-top-style', 'border-top-width', 'border-top-color', 'border-top-left-radius', 'background-color', 'color', 'font-size', 'line-height'];
  const making = '#status-building .a2ui-status';
  // The frame, and the sentence where the label will be.
  expect(await style(page, making, ...edge)).toEqual(await style(page, '#status-building .a2ui-surface', ...edge));
  const bar = ['padding-left', 'padding-top', 'border-bottom-style', 'border-bottom-width', 'border-bottom-color', 'font-size', 'line-height', 'color'];
  expect(await style(page, `${making} > .a2ui-status-text`, ...bar)).toEqual(await style(page, '#status-building .a2ui-surface-label', ...bar));
  const [frame, words, room, surface, label] = [await box(page, making), await box(page, `${making} > .a2ui-status-text`), await box(page, `${making} > .a2ui-placeholder`), await box(page, '#status-building .a2ui-surface'), await box(page, '#status-building .a2ui-surface-label')];
  expect([words.height, frame.width, frame.x]).toEqual([label.height, surface.width, surface.x]);
  // No sign: nothing is wrong yet.
  expect((await sign(page, `${making} > .a2ui-status-text`))[0]).toBe('none');
  // Room for six lines, as far in as the content of a frame is.
  expect([room.height, room.x - frame.x, room.y - words.bottom, frame.bottom - room.bottom]).toEqual([6 * 24, 17, 16, 17]);

  // A surface that could not be made: one line, with the sign and the broken edge of everything that is missing.
  const failed = '#status-failed .a2ui-status';
  expect(await style(page, failed, 'border-top-style', 'border-top-width')).toEqual(['dashed', '1px']);
  expect(await sign(page, `${failed} > .a2ui-status-text`)).toEqual(SIGN);
  expect((await box(page, failed)).height).toBeLessThan(45);
  expect((await box(page, failed)).width).toBe(surface.width);
  // Its words start where those of the surface over it do.
  expect(await style(page, `${failed} > .a2ui-status-text`, 'padding-left')).toEqual(await style(page, '#status-failed .a2ui-surface-content', 'padding-left'));
  await openGallery(page, 'audio-player', 'theme=light');
  const missing = await style(page, '#audio-player-failed .a2ui-media-notice > span', 'border-top-style', 'border-top-color', 'color', 'font-size');
  await openGallery(page, 'status', 'theme=light');
  expect(await style(page, failed, 'border-top-style', 'border-top-color')).toEqual(missing.slice(0, 2));
  expect(await style(page, `${failed} > .a2ui-status-text`, 'color', 'font-size')).toEqual(missing.slice(2));

  // From right to left the frame is the same, and an English sentence is still in its own order, where a line starts.
  await openGallery(page, 'status', 'theme=light&dir=rtl');
  for (const [selector, words] of [[making, 'This is being prepared.'], [failed, 'This could not be shown.']] as const) {
    const [said, around] = [await ends(page, `${selector} > .a2ui-status-text`), await box(page, selector)];
    expect([said.text, said.first < said.last], selector).toEqual([words, true]);
    expect(around.right - said.last, selector).toBeLessThan(60);
  }
  await openGallery(page, 'status', 'theme=light');
  // The two classes work for it as for a surface, on what is around it.
  await page.evaluate(() => document.querySelector('#status-building .g-host:has(.a2ui-status)')!.classList.add('a2ui-dark'));
  expect(await style(page, making, 'color-scheme')).toEqual(['dark']);
  expect(await painted(page, (await style(page, making, 'background-color'))[0]!)).toBe(await painted(page, DARK_PAGE[browserName]![0]));
  expect(await style(page, failed, 'color-scheme')).toEqual(['light']);

  await page.evaluate(() => document.querySelector('.g-host.a2ui-dark')!.classList.remove('a2ui-dark'));
  // An application may want no words while one is being made: the frame keeps its room, and has no bar without words in it.
  await page.evaluate(making => { document.querySelector(`${making} > .a2ui-status-text`)!.replaceChildren(document.createTextNode('')); }, making);
  const [bare, silent, kept] = [await box(page, making), await box(page, `${making} > .a2ui-status-text`), await box(page, `${making} > .a2ui-placeholder`)];
  expect([bare.width, bare.height, silent.height, kept.y - bare.y, kept.height]).toEqual([surface.width, 6 * 24 + 34, 0, 17, 6 * 24]);
  expect(await style(page, making, ...edge)).toEqual(await style(page, '#status-building .a2ui-surface', ...edge));

  // No surface is awaited: the same element says nothing. In a place with a gap it adds no room, and it has no edge.
  await openGallery(page, 'status', 'theme=light', served('.g-host { display: grid; gap: 40px; padding-block: 5px; } .g-host + .g-host { margin: 0; }'));
  const place = '#status-failed .g-host:has(.a2ui-status)';
  expect((await box(page, place)).height).toBeGreaterThan(30);
  await page.evaluate(() => { (globalThis as unknown as { gallery: { entries: { id: string; statuses?: object[] }[] } }).gallery.entries.find(entry => entry.id === 'status-failed')!.statuses = []; });
  await page.locator('#status-failed').getByRole('button', { name: 'Start again' }).click();
  await expect(page.locator(`${failed} > .a2ui-status-text[role=status]`)).toHaveText('');
  expect(await style(page, failed, 'border-top-style', 'display')).toEqual(['none', 'block']);
  expect([(await box(page, failed)).height, (await box(page, place)).height]).toEqual([0, 10]);
  // Beside something else in that place too, where a gap would count it.
  await page.evaluate(place => document.querySelector(place)!.prepend(Object.assign(document.createElement('p'), { textContent: 'A surface', style: 'margin: 0; height: 20px' })), place);
  expect((await box(page, place)).height).toBe(30);
});

test('the number that a filter leaves stands under the options, small and muted, and nothing above it moves when it comes and goes', async ({ page, browserName }) => {
  // Firefox counts in sixtieths of a point, and the place of a box on a scrolled page is a sum of two such numbers: to a
  // tenth it rounds either way. There the places are held to a whole point.
  const steady = <T>(boxes: T): T => (browserName === 'firefox' ? JSON.parse(JSON.stringify(boxes), (_name, value: unknown) => (typeof value === 'number' ? Math.round(value) : value)) as T : boxes);
  for (const [settings, width] of [['', 1280], ['dir=rtl', 1280], ['view=sheet', 358], ['view=sheet&size=200', 716]] as const) {
    await page.setViewportSize({ width, height: 900 });
    await openGallery(page, 'choice-picker', settings);
    const picker = '#choice-picker-filterable';
    const above = async (): Promise<unknown> => steady([await box(page, `${picker} .a2ui-choice > legend`), await box(page, `${picker} .a2ui-choice > input`), await box(page, `${picker} .a2ui-options`)]);
    const whole = async (): Promise<unknown> => steady([await above(), await box(page, `${picker} .a2ui-choice`), await box(page, `${picker} .a2ui-surface`)]);
    const empty = await whole();
    // Before it says something it is on the page, for a screen reader, and takes no room.
    await expect(page.locator(`${picker} .a2ui-count[role=status]`)).toHaveText('');
    const options = await box(page, `${picker} .a2ui-options`);
    expect([(await box(page, `${picker} .a2ui-count`)).height, (await box(page, `${picker} .a2ui-choice`)).bottom], settings).toEqual([0, options.bottom]);
    await page.locator(`${picker} input[type=search]`).fill('an');
    await expect(page.locator(`${picker} .a2ui-options label:visible`)).toHaveCount(3);
    const typed = await above();
    await expect(page.locator(`${picker} .a2ui-count`)).toHaveText('3 of 7');
    // It came, and the name, the field and the options are where they were.
    expect(await above(), settings).toEqual(typed);

    const [list, count, frame] = [await box(page, `${picker} .a2ui-options`), await box(page, `${picker} .a2ui-count`), await box(page, `${picker} .a2ui-surface`)];
    // Under the options, on one line, where a line starts, and in the frame.
    expect(count.y - list.bottom, settings).toBeGreaterThanOrEqual(2);
    expect(count.y - list.bottom, settings).toBeLessThanOrEqual(12);
    expect([count.x >= frame.x, count.right <= frame.right, count.bottom <= frame.bottom], settings).toEqual([true, true, true]);
    // The three is before the seven, also where a line runs the other way. And the words stand where the line of the
    // page starts, under the first sign of the options.
    const said = await ends(page, `${picker} .a2ui-count`);
    expect([said.text, said.first < said.last], settings).toEqual(['3 of 7', true]);
    expect(settings === 'dir=rtl' ? list.right - said.last : said.first - list.x, settings).toBeGreaterThan(-1);
    expect(settings === 'dir=rtl' ? list.right - said.last : said.first - list.x, settings).toBeLessThan(settings.includes('200') ? 30 : 15);
    // Small and muted, as what a rule says under a control.
    expect(await style(page, `${picker} .a2ui-count`, 'color', 'font-size', 'margin-bottom'), settings).toEqual([...await style(page, '#choice-picker-hint .a2ui-hint', 'color', 'font-size'), '0px']);
    expect(parseFloat((await style(page, `${picker} .a2ui-count`, 'font-size'))[0]!), settings).toBeLessThan(parseFloat((await style(page, `${picker} .a2ui-options`, 'font-size'))[0]!));

    await page.locator(`${picker} input[type=search]`).fill('');
    await expect(page.locator(`${picker} .a2ui-count`)).toHaveText('');
    expect(await whole(), settings).toEqual(empty);
  }
});

test('what an agent hides from a screen reader looks like a button that does nothing, and a text or a picture in it looks as always', async ({ page }) => {
  await openGallery(page, 'accessibility', 'theme=light');
  const entry = '#accessibility-hidden';
  const part = (side: string, name: string): string => `${entry} [data-a2ui-id=${side}_${name}]`;
  const edge = ['border-top-style', 'border-top-color', 'background-color', 'color'];
  // The button that a rule refuses, on the same page: a broken edge, no fill, the grey of a note.
  const refusedButton = await style(page, '#accessibility-button-label-disabled .a2ui-button', ...edge);
  expect(refusedButton.slice(0, 3)).toEqual(['dashed', await style(page, part('shown', 'field') + ' input', 'border-top-color').then(([color]) => color), 'rgba(0, 0, 0, 0)']);
  await expect(page.locator(`${entry} [inert][aria-hidden=true]`)).toHaveCount(6);

  expect(await style(page, part('hidden', 'button'), ...edge)).toEqual(refusedButton);
  expect(await style(page, part('hidden', 'field') + ' input', ...edge)).toEqual(refusedButton);
  expect(await style(page, part('hidden', 'size') + ' label:has(:checked)', ...edge)).toEqual(refusedButton);
  expect(await style(page, part('hidden', 'size') + ' label:not(:has(:checked))', ...edge)).toEqual(refusedButton);
  // A choice that the browser draws has no edge to break. It is grey, and so are its words.
  const [grey] = await style(page, part('hidden', 'field') + ' input', 'border-top-color');
  expect(await style(page, part('hidden', 'check') + ' input', 'accent-color')).toEqual([grey]);
  expect(await style(page, part('hidden', 'check') + ' label', 'color', 'border-top-style')).toEqual([refusedButton[3], 'none']);
  // The same components beside them, which nobody hid, look alive.
  const alive = await style(page, part('shown', 'button'), ...edge);
  expect([alive[0], alive[2] === 'rgba(0, 0, 0, 0)', alive[3] === refusedButton[3]]).toEqual(['solid', false, false]);
  expect((await style(page, part('shown', 'field') + ' input', ...edge))[0]).toBe('solid');
  expect((await style(page, part('shown', 'size') + ' label:has(:checked)', ...edge)).slice(0, 2)).toEqual(['solid', await painted(page, '#2f55c8').then(() => style(page, part('shown', 'button'), 'background-color')).then(([color]) => color)]);
  expect(await style(page, part('shown', 'check') + ' input', 'accent-color')).not.toEqual([grey]);
  // A text and an icon that are hidden are as those that are not, and so is the name of the hidden field.
  for (const name of ['icon', 'text']) await expect(page.locator(part('hidden', name) + '[inert][aria-hidden=true]'), name).toHaveCount(1);
  for (const name of ['icon', 'text']) expect(await style(page, part('hidden', name), 'color', 'opacity'), name).toEqual(await style(page, part('shown', name), 'color', 'opacity'));
  expect(await style(page, part('hidden', 'field') + ' .a2ui-label', 'color')).toEqual(await style(page, part('shown', 'field') + ' .a2ui-label', 'color'));
  // A text that the agent hides alone, and tabs: the open one keeps its line, grey and broken.
  await send(page, 'accessibility-text-label', [{ id: 'root', component: 'Column', children: ['words', 'tabs'], '@accessibility': { hidden: true } }, { id: 'words', component: 'Text', text: 'Said twice' },
    { id: 'tabs', component: 'Tabs', tabs: [{ title: 'Trip', child: 'a' }, { title: 'Cost', child: 'b' }] }, { id: 'a', component: 'Text', text: 'Lisbon' }, { id: 'b', component: 'Text', text: '300' }]);
  const tabs = '#accessibility-text-label .a2ui-tab';
  await expect(page.locator(tabs)).toHaveCount(2);
  expect(await style(page, '#accessibility-text-label [data-a2ui-id=words]', 'color')).toEqual(await style(page, part('shown', 'text'), 'color'));
  expect(await style(page, `${tabs}[aria-selected=true]`, 'border-bottom-style', 'border-bottom-color', 'color')).toEqual(['dashed', grey, refusedButton[3]]);
  expect(await style(page, `${tabs}[aria-selected=false]`, 'border-bottom-color', 'color')).toEqual(['rgba(0, 0, 0, 0)', refusedButton[3]]);

  // A component of the application takes a part of itself out of use with the same two attributes. No agent hid that part.
  const own = await page.evaluate(selector => {
    const looks = [false, true].map(isOff => {
      const box = document.querySelector(selector)!.appendChild(document.createElement('div'));
      box.toggleAttribute('inert', isOff);
      if (isOff) box.setAttribute('aria-hidden', 'true');
      return [document.createElement('input'), Object.assign(document.createElement('button'), { className: 'a2ui-button', textContent: 'Next' })].map(control => {
        box.append(control);
        const { color, borderTopStyle, borderTopColor, backgroundColor, accentColor } = getComputedStyle(control);
        return [color, borderTopStyle, borderTopColor, backgroundColor, accentColor].join(' ');
      });
    });
    return { inUse: looks[0]!, off: looks[1]! };
  }, `${entry} [data-a2ui-id=shown]`);
  expect(own.off).toEqual(own.inUse);
  expect(own.inUse.map(look => / dashed /.test(look))).toEqual([false, false]);

  // What is behind an open dialog is inert too, and nobody hid it: it keeps its look under the layer that dims it.
  await openGallery(page, 'modal', 'theme=light');
  await expect(page.locator('#modal-open .a2ui-surface-content > [inert]:not([aria-hidden])')).toHaveCount(1);
  expect(await style(page, '#modal-open .a2ui-surface-content > [inert] .a2ui-button', ...edge)).toEqual(await style(page, '#modal-default .a2ui-button', ...edge));
  expect((await style(page, '#modal-default .a2ui-button', ...edge))[0]).toBe('solid');
});

test('the line that is only heard stays out of sight with the stylesheet, and moves nothing in its frame', async ({ page }) => {
  await page.clock.install();
  await openGallery(page, 'button');
  const frame = '#button-default .a2ui-surface';
  const places = async (): Promise<unknown> => [await box(page, frame), await box(page, `${frame} > .a2ui-surface-label`), await box(page, `${frame} > .a2ui-surface-content`)];
  const before = await places();
  await expect(page.locator(`${frame} > .a2ui-surface-news`)).toHaveCount(0);
  for (let step = 0; step < 3; step++) await page.clock.fastForward(10_000);
  // It is the first thing in the frame, and it says something.
  await expect(page.locator(`${frame} > .a2ui-surface-news:first-child`)).toHaveText('Assistant: new content');
  expect(await places()).toEqual(before);
  const seen = await page.locator(`${frame} > .a2ui-surface-news`).evaluate(line => {
    const { width, height, x, y } = line.getBoundingClientRect(), { position, clipPath, overflow } = getComputedStyle(line);
    const frame = line.parentElement!.getBoundingClientRect();
    line.scrollIntoView();
    return { width, height, position, clipPath, overflow, inFrame: x >= frame.x - 1 && y >= frame.y - 1 && x <= frame.right && y <= frame.bottom, onTop: document.elementsFromPoint(line.getBoundingClientRect().x + 0.5, line.getBoundingClientRect().y + 0.5).includes(line) };
  });
  expect(seen).toEqual({ width: 1, height: 1, position: 'absolute', clipPath: 'inset(50%)', overflow: 'hidden', inFrame: true, onTop: false });
  // The sheet has no rule for it, and none that forces anything: what the package sets on the element itself stands.
  expect(SHEET.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/a2ui-surface-news|!important/);
});

test('in a forced palette the new parts keep their edges and their words, and lose only the drawn sign', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'WebKit has no forced palette: a test can say that the person has one, and nothing is painted with it');
  await page.emulateMedia({ forcedColors: 'active' });
  const system = (name: string): Promise<string> => page.evaluate(name => { const probe = document.body.appendChild(document.createElement('i')); probe.style.color = name; const { color } = getComputedStyle(probe); probe.remove(); return color; }, name).then(color => painted(page, color));
  await openGallery(page, 'arriving');
  await expect(page.locator('#arriving-ended .a2ui-surface-notice')).toBeVisible();
  expect((await sign(page, '#arriving-ended .a2ui-surface-notice'))[1]).toBe('none');
  expect((await style(page, '#arriving-ended .a2ui-surface-notice', 'border-top-style', 'border-top-width'))).toEqual(['solid', '1px']);
  // The room is still kept. Nothing is drawn in it, as in a picture that is loading.
  expect((await box(page, '#arriving-open .a2ui-placeholder')).height).toBe(72);

  await openGallery(page, 'status');
  expect((await sign(page, '#status-failed .a2ui-status-text'))[1]).toBe('none');
  await expect(page.locator('#status-failed .a2ui-status-text')).toBeVisible();
  expect(await style(page, '#status-failed .a2ui-status', 'border-top-style', 'border-top-width')).toEqual(['dashed', '1px']);
  expect(await style(page, '#status-building .a2ui-status', 'border-top-style', 'border-top-width')).toEqual(['solid', '1px']);
  expect((await style(page, '#status-building .a2ui-status-text', 'border-bottom-style', 'border-bottom-width'))).toEqual(['solid', '1px']);

  // What an agent hid has the palette's colour for what cannot be used, in its words and its edge.
  await openGallery(page, 'accessibility');
  const grey = await system('GrayText');
  const hidden = '#accessibility-hidden [data-a2ui-id=hidden_';
  for (const selector of [`${hidden}button]`, `${hidden}field] input`, `${hidden}size] label`]) {
    const [color, edge, line] = await style(page, selector, 'color', 'border-top-color', 'border-top-style');
    expect([await painted(page, color!), await painted(page, edge!), line], selector).toEqual([grey, grey, 'dashed']);
  }
  expect(await painted(page, (await style(page, `${hidden}check] label`, 'color'))[0]!)).toBe(grey);
  expect(await painted(page, (await style(page, '#accessibility-hidden [data-a2ui-id=shown_check] label', 'color'))[0]!)).not.toBe(grey);

  // The number that a filter leaves is a text of the palette.
  await openGallery(page, 'choice-picker');
  await arrived(page);
  await expect(page.locator('#choice-picker-filtered .a2ui-count')).toHaveText('3 of 7');
  // Firefox leaves a colour that is mixed from two of the palette as it is, and this one is mixed from its text and its page.
  if (browserName !== 'firefox') expect(await painted(page, (await style(page, '#choice-picker-filtered .a2ui-count', 'color'))[0]!)).toBe(await system('CanvasText'));
});

const WORD = 'Datenschutzgrundverordnungskonformitätserklärungsbestätigung';

test('on a phone a word that is longer than the line is broken in every component, and nothing leaves the frame', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 900 });
  await openGallery(page, 'text', 'view=sheet');
  const press = { event: { name: 'press' } }, value = { '@path': '/v' }, options = [{ label: WORD, value: 'a' }, { label: 'Kurz', value: 'b' }];
  const parts: Record<string, unknown>[] = [
    { id: 'box', component: 'CheckBox', label: `Ich akzeptiere die ${WORD}`, value: false }, { id: 'pick', component: 'ChoicePicker', label: WORD, options, value: ['a'], filterable: true },
    { id: 'chips', component: 'ChoicePicker', label: WORD, options, value: ['a'], displayStyle: 'chips' }, { id: 'press', component: 'Button', child: 'word', action: press }, { id: 'blue', component: 'Button', variant: 'primary', child: 'word', action: press },
    { id: 'modal', component: 'Modal', trigger: 'word', content: 'word' }, { id: 'field', component: 'TextField', label: WORD, value }, { id: 'slide', component: 'Slider', label: WORD, value: 1, max: 5 }, { id: 'day', component: 'DateTimeInput', label: WORD, value: '', enableDate: true },
    { id: 'card', component: 'Card', child: 'word' }, { id: 'tabs', component: 'Tabs', tabs: [{ title: 'Kurz', child: 'word' }] }, { id: 'sound', component: 'AudioPlayer', url: '/media/tone.wav', description: WORD },
  ];
  await send(page, 'text-default', [{ id: 'root', component: 'Column', children: parts.map(({ id }) => id) }, ...parts, { id: 'word', component: 'Text', text: WORD }]);
  // Where the letters themselves are, and not the boxes that they may stand out of.
  const out = await page.locator('#text-default .a2ui-surface').evaluate(surface => {
    const frame = surface.getBoundingClientRect(), found: string[] = [];
    const walk = document.createTreeWalker(surface.querySelector('.a2ui-surface-content')!, NodeFilter.SHOW_TEXT);
    let words = 0;
    while (walk.nextNode()) {
      const range = document.createRange();
      range.selectNodeContents(walk.currentNode);
      const { left, right, width } = range.getBoundingClientRect(), around = walk.currentNode.parentElement!.closest('button, .a2ui-card, [data-style=chips] label')?.getBoundingClientRect() ?? frame;
      if (width === 0) continue;
      if (width > 200) words += 1;
      if (left < around.left || right > around.right) found.push(`${walk.currentNode.parentElement!.closest('[data-a2ui-id]')!.getAttribute('data-a2ui-id')}: ${Math.round(left)} to ${Math.round(right)}`);
    }
    return { found, words, wide: document.documentElement.scrollWidth };
  });
  expect(out).toEqual({ found: [], words: expect.any(Number), wide: 360 });
  expect(out.words).toBeGreaterThanOrEqual(12);
});

test('the field that filters the options stands clear of the first of them', async ({ page }) => {
  await openGallery(page, 'choice-picker');
  const field = await box(page, '#choice-picker-filterable .a2ui-choice > input'), options = await box(page, '#choice-picker-filterable .a2ui-options');
  expect(options.y - field.bottom).toBeGreaterThanOrEqual(8);
});

// Here and not in gallery.spec.ts, so that every pull request runs it in WebKit: only there a date has no width of its own.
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

test('two frames beside each other do not touch, and what says nothing takes no room between them', async ({ page }) => {
  await openGallery(page, 'status', 'view=sheet');
  const gaps = await page.evaluate(() => {
    const host = document.querySelector('#status-building .g-host')!;
    const [surface] = host.children, frame = (): Node => surface!.cloneNode(true);
    const beside = (className: string, words: string): HTMLElement => {
      const element = Object.assign(document.createElement('div'), { className: `a2ui-${className}` });
      element.append(Object.assign(document.createElement('p'), { className: `a2ui-${className}-text`, textContent: words }));
      return element;
    };
    const between = (...parts: Node[]): number[] => {
      host.replaceChildren(...parts);
      const boxes = [...host.children].filter(each => getComputedStyle(each).position !== 'absolute').map(each => each.getBoundingClientRect());
      return boxes.slice(1).map(({ top }, index) => Math.round(top - boxes[index]!.bottom));
    };
    const all = [between(frame(), frame()), between(frame(), beside('status', 'Wait.'), beside('questions', 'Yes?')), between(frame(), beside('status', ''), beside('questions', 'Yes?')), between(beside('status', ''), beside('questions', ''), frame())];
    return [...all, Math.round(host.children[2]!.getBoundingClientRect().top - host.getBoundingClientRect().top)];
  });
  expect(gaps).toEqual([[16], [16, 16], [16], [], 0]);
});

test('every sentence of the package is read in its own direction, on a page that runs from right to left too', async ({ page }) => {
  for (const [name, selector] of [['video', '#video-absent .a2ui-media-notice > span'], ['arriving', '#arriving-ended .a2ui-surface-notice'], ['status', '#status-failed .a2ui-status-text'], ['question', '#question-default .a2ui-questions-text'], ['question', '#question-several .a2ui-questions [data-a2ui-id=text1]']] as const) {
    await openGallery(page, name, 'dir=rtl');
    const { text, first, last } = await ends(page, selector);
    // The full stop is on the right.
    expect([text.endsWith('.'), first < last], selector).toEqual([true, true]);
  }
});

/** Ink far above and below the line, as letters with a hundred marks have in some fonts. A shadow does the same in every font. */
const INK = Array.from({ length: 41 }, (_, step) => `0 ${(step - 20) * 8}px red`).join();

test('letters with a hundred marks cross out no word of the page, with the stylesheet and without it', async ({ page }) => {
  for (const isLinked of [true, false]) {
    await openGallery(page, 'arriving', 'view=sheet');
    if (!isLinked) await page.evaluate(() => { (document.querySelector('link[href="/basic.css"]') as HTMLLinkElement).disabled = true; });
    const frame = page.locator('#arriving-ended .a2ui-surface');
    // Without the edge, where the ring of a focus has four pixels.
    const look = async (part: string): Promise<string> => {
      await frame.locator(part).first().scrollIntoViewIfNeeded();
      const { x, y, width, height } = (await frame.locator(part).first().boundingBox())!;
      return (await page.screenshot({ clip: { x, y: y + 6, width, height: height - 12 } })).toString('base64');
    };
    const [label, notice, text] = [await look('.a2ui-surface-label'), await look('.a2ui-surface-notice'), await look('.a2ui-text')];
    await frame.locator('.a2ui-text').evaluateAll((texts, ink) => { for (const each of texts) (each as HTMLElement).style.textShadow = ink; }, INK);
    expect([await look('.a2ui-surface-label') === label, await look('.a2ui-surface-notice') === notice, await look('.a2ui-text') === text], String(isLinked)).toEqual([true, true, false]);
  }
});

test('and none of what the page says of a question', async ({ page }) => {
  await openGallery(page, 'question', 'view=sheet');
  const frame = page.locator('#question-several .a2ui-questions > .a2ui-surface').first();
  const ours = frame.locator('.a2ui-text', { hasText: 'More was asked for' });
  const look = async (): Promise<string> => (await ours.screenshot()).toString('base64');
  const before = await look();
  await frame.locator('.a2ui-text').first().evaluate((text, ink) => { text.style.textShadow = ink; }, INK);
  expect(await look() === before).toBe(true);
  // The ink is there.
  await frame.locator('.a2ui-text').first().evaluate(text => { text.style.overflow = 'visible'; });
  expect(await look() === before).toBe(false);
});

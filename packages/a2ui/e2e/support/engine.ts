// What a test needs so that it asks the same of Chromium, Firefox and WebKit. docs/design/agent-ui/CONFORMANCE.md,
// "Three engines", says which test runs where.
import { test as base, type CDPSession, type ConsoleMessage, type Locator, type Page } from '@playwright/test';

export const test = base.extend({
  page: async ({ page, browserName }, use) => {
    // On macOS the Tab key of Safari goes to fields only, and Option with Tab to every control: a setting of the
    // person's. A test's Tab is the key that goes to every control.
    if (browserName === 'webkit' && process.platform === 'darwin') {
      const press = page.keyboard.press.bind(page.keyboard);
      page.keyboard.press = (key, options) => press(/^(Shift\+)?Tab$/.test(key) ? `Alt+${key}` : key, options);
    }
    await use(page);
    // WebKit takes no charset from the Content-Type of an answer that a test gives, so the document has to name it.
    // Read as Latin-1, a text outside ASCII is another text, and core refuses to take such a surface over (FORMA-618).
    if (!page.isClosed() && page.url().startsWith('http')) base.expect(await page.evaluate(() => document.characterSet), 'the document of a test says that it is UTF-8').toBe('UTF-8');
  },
});
export { expect } from '@playwright/test';

/**
 * What Firefox and WebKit write to the console by themselves: when a film or a sound is not there, or is none. And what
 * Firefox says now and then of the host of a test, whose pages go on to others: that it takes it for a tracker.
 */
const OWN_WORDS: Record<string, (text: string, address: string) => boolean> = {
  firefox: text => /Load of media resource \S+ failed\.|Cannot play media\. No decoders for requested formats|has been classified as a bounce tracker\./.test(text),
  // WebKit has one sentence for whatever is not there, a stylesheet too, so the address says what it was.
  webkit: (text, address) => /^Failed to load resource: the server responded with a status of 404 \(Not Found\)$/.test(text) && /^[^?#]+\.(?:mp[34]|wav|ogg)(?:[?#]|$)/.test(address),
};
/**
 * Whether a line of the console is such a word of the browser, which a test must not count as a problem of the page. In
 * Chromium no line is one: there a test that leaves a film out takes the line away itself.
 */
export const isOwnWord = (message: ConsoleMessage): boolean => OWN_WORDS[message.page()?.context().browser()?.browserType().name() ?? '']?.(message.text(), message.location().url) ?? false;

/**
 * The keys that put the caret at the start and at the end of a line in a field. On macOS the Home and End keys move no
 * caret: the system has Command with an arrow for that, and Firefox and WebKit keep to it.
 */
export const [LINE_START, LINE_END] = process.platform === 'darwin' ? ['Meta+ArrowLeft', 'Meta+ArrowRight'] : ['Home', 'End'];

/**
 * The style that the page gives the box of a surface, as the attribute has it. WebKit has no `overflow-clip-margin`
 * and leaves it out, so there what stands outside the box, such as the ring of the focus, is cut at its edge.
 */
export const boxStyle = (page: Page): Promise<string> => page.evaluate(() => `contain: layout; overflow: clip;${CSS.supports('overflow-clip-margin', '4px') ? ' overflow-clip-margin: 4px;' : ''}`);

/** What a browser paints a dark page with by itself: the system's `Canvas` and `CanvasText` there, which each has its own. */
export const DARK_PAGE: Record<string, readonly [back: string, text: string]> = { chromium: ['#121212', '#fff'], firefox: ['#1c1b22', '#fbfbfe'], webkit: ['#1e1e1e', '#fff'] };

/**
 * Types the parts of a date into the browser's own control, which has the focus. After the digits of a part Chromium
 * and Firefox are in the next one. In WebKit a person goes there with an arrow key.
 */
export async function typeParts(page: Page, browserName: string, ...parts: string[]): Promise<void> {
  for (const [at, part] of parts.entries()) {
    if (at > 0 && browserName === 'webkit') await page.keyboard.press('ArrowRight');
    await page.keyboard.type(part);
  }
}

/** Whether this is the engine whose own protocol a test can speak: see `chromeSession`. */
export const isChromium = (page: Page): boolean => page.context().browser()?.browserType().name() === 'chromium';

/**
 * Whether a button, a box or a slider that is pressed with the mouse has the focus then. In Safari on macOS it has
 * not: the system gives the focus to fields only.
 */
export const pressGivesFocus = (browserName: string): boolean => !(browserName === 'webkit' && process.platform === 'darwin');

/**
 * A press with the mouse, for a test that goes on with the keyboard. Where the browser gave the control no focus
 * (Safari on macOS, and Firefox there for a slider), a person gets to it with the Tab key, and the test stands there at once.
 */
export async function pressAndStay(control: Locator): Promise<void> {
  await control.click();
  if (!(await control.evaluate(element => element === document.activeElement))) await control.focus();
}

/**
 * A session of Chrome's own protocol, for what no page can ask a browser: what a screen reader is told, an input
 * method in the middle of a word, a memory that is collected now, a slower processor. Firefox and WebKit have no such
 * protocol, so there the test ends at this call and counts as skipped.
 */
export async function chromeSession(page: Page): Promise<CDPSession> {
  test.skip(page.context().browser()?.browserType().name() !== 'chromium', "needs Chrome's own protocol, which Firefox and WebKit do not have");
  return page.context().newCDPSession(page);
}

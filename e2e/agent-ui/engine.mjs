// The browser of four files of this lane: `served.test.mjs`, `examples.test.mjs`, `starter.test.mjs` and
// `guides.test.mjs`. `FORMA_BROWSER` names its engine: chromium (the default), firefox or webkit. And what the engines do
// each in its own way, where a test of these files meets it. docs/design/agent-ui/CONFORMANCE.md, "Three engines", has
// which file runs where.
import { existsSync } from 'node:fs';
import * as engines from '@playwright/test';

export const ENGINE = process.env.FORMA_BROWSER ?? 'chromium';
if (!['chromium', 'firefox', 'webkit'].includes(ENGINE)) throw new Error(`FORMA_BROWSER is chromium, firefox or webkit, and not ${ENGINE}`);

/** Starts the browser. An installed Chrome stands in for a Chromium that Playwright has not installed. The other two have no stand-in. */
export function startBrowser() {
  const engine = engines[ENGINE];
  const channel = ENGINE === 'chromium' ? process.env.FORMA_BROWSER_CHANNEL ?? (existsSync(engine.executablePath()) ? undefined : 'chrome') : undefined;
  return engine.launch({ channel });
}

/**
 * What WebKit says on every page of a debug build of forma-server: such a build sends the Trusted Types policy a second
 * time, to report only and to nobody (`report_only_policy` in crates/forma-server/src/csp.rs). A release build does not.
 */
export const OF_A_DEBUG_BUILD = /was delivered in report-only mode, but does not specify a 'report-to'/;

/** The key that goes to every control. In Safari on macOS that is Option with Tab, and Tab alone goes to fields only: a setting of the person's. */
export const TAB = ENGINE === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';

/**
 * Types a day, such as `2027-03-24`, into the field that has the focus, part by part in the order in which the field
 * shows them. In Chromium that is the order of the language that the browser itself has, which the `locale` of a context
 * does not change, so its own protocol says it. Firefox and WebKit keep to the `locale` of the context, which is
 * American English where a test names none. After the last digit of a part the field goes on to the next one by itself,
 * and in WebKit a person goes there.
 */
export async function typeDay(page, day) {
  const [year, month, date] = day.split('-');
  let order = ['month', 'day', 'year'];
  if (ENGINE === 'chromium') {
    const session = await page.context().newCDPSession(page);
    await session.send('DOM.enable');
    const { nodes } = await session.send('DOM.getFlattenedDocument', { depth: -1, pierce: true });
    await session.detach();
    order = nodes.flatMap(({ attributes = [] }) => /-webkit-datetime-edit-(year|month|day)-field/.exec(attributes.join(' '))?.[1] ?? []);
    if (order.toSorted().join() !== 'day,month,year') throw new Error(`the page has one field for a day, and its parts are ${order}`);
  }
  for (const [at, part] of order.entries()) {
    if (at > 0 && ENGINE === 'webkit') await page.keyboard.press('ArrowRight');
    await page.keyboard.type({ year, month, day: date }[part]);
  }
}

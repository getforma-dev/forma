// A page of its own for a replay: an empty document in a frame, with the stylesheets of this one.
import { el } from './parts.js';

/** The rules of a sheet as text, those of the sheets it imports too. A sheet of another origin cannot be read. */
function rulesOf(sheet: CSSStyleSheet): string {
  return [...sheet.cssRules].map(rule => (rule instanceof CSSImportRule ? (rule.styleSheet ? rulesOf(rule.styleSheet) : '') : rule.cssText)).join('\n');
}

/** Looks as this page does. The rules are given as an object and not as an element, which a policy for styles would refuse. */
function dressAs(page: Document, frame: Document): void {
  const { CSSStyleSheet: Sheet } = frame.defaultView ?? globalThis as unknown as Window & typeof globalThis;
  const sheets: CSSStyleSheet[] = [];
  for (const from of [...page.styleSheets, ...page.adoptedStyleSheets]) {
    try {
      const sheet = new Sheet({ baseURL: from.href ?? page.baseURI, media: from.media.mediaText, disabled: from.disabled });
      sheet.replaceSync(rulesOf(from));
      sheets.push(sheet);
    } catch {
      // Of another origin. The page that asks for it once more gets it from the browser's memory.
      if (from.href) frame.head.append(Object.assign(frame.createElement('link'), { rel: 'stylesheet', href: from.href }));
    }
  }
  frame.adoptedStyleSheets = sheets;
  for (const [from, to] of [[page.documentElement, frame.documentElement], [page.body, frame.body]] as const) {
    for (const { name, value } of from.attributes) if (/^(class|dir|lang|data-.*)$/.test(name)) to.setAttribute(name, value);
  }
}

/** The frame, and `ready` with its empty body once it is on the page. */
export function pageOfItsOwn(title: string, ready: (body: HTMLElement) => void): HTMLIFrameElement {
  const frame = el('iframe', { title });
  frame.addEventListener('load', () => {
    const { contentDocument } = frame;
    if (contentDocument === null) return;
    dressAs(document, contentDocument);
    ready(contentDocument.body);
  }, { once: true });
  return frame;
}

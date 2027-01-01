import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBrowserAdapter, createRouter, type Router, type RouteAdapter, type RouterOptions } from '../src/index';

// FORMA-658. The recovery journal is there against loops. It knows three kinds of causes.
// The reader's act, a trusted click or a return to the tab, starts it anew. Back and Forward
// go however often their address was there before, but each takes a place, and at 32 without
// an act of the reader they stop. Everything else is counted as in 3.2.0: once for each
// address and reason. Where storage fails, only the reader's act goes.
// Happy DOM keeps one Document, so `reload()` stands for the fresh one a recovery
// loads: the same tab storage and history, a new root and a new coordinator.
// `load` and `reload` leave the router `age` milliseconds old, five seconds unless
// a test is about its first second.

const JOURNAL = 'forma-router:recovery', STOPPED = 'Recovery stopped. Refresh this page';
const ROUTES = [{ id: 'home', path: '/' }, { id: 'about', path: 'about' }];
const flush = async () => { for (let i = 0; i < 24; i++) await Promise.resolve(); };
let root: HTMLElement, router: Router | undefined, now: number;
let replace: ReturnType<typeof vi.spyOn>, assign: ReturnType<typeof vi.spyOn>;

function adapter(kind: RouteAdapter['kind'] = 'native'): RouteAdapter {
  return { kind, connect(container) { return {
    async initialize() { container.innerHTML = '<h1>Page</h1>'; },
    async prepare({ url }) { return { validate() {}, commit() { container.innerHTML = `<h1>${url.pathname}</h1>`; }, async activate() {}, dispose() {} }; },
    dispose() {},
  }; } };
}
async function load(path: string, options: Partial<RouterOptions> = {}, state: unknown = {}, age = 5000) {
  router?.dispose(); document.body.replaceChildren();
  history.replaceState(state, '', path);
  root = document.createElement('main'); document.body.append(root);
  router = createRouter({ root, adapter: adapter(), routes: ROUTES, ...options });
  await router.ready; now += age;
  return router;
}
const reload = (options: Partial<RouterOptions> = {}, age?: number) => load(location.pathname + location.search + location.hash, options, history.state, age);
const status = () => document.querySelector('[data-forma-router-status]')?.textContent ?? '';
const journal = () => JSON.parse(sessionStorage.getItem(JOURNAL) ?? '{"entries":[]}').entries as string[];
const hrefs = (spy: ReturnType<typeof vi.spyOn>) => spy.mock.calls.map(([url]) => String(url).replace(location.origin, ''));
function trusted<T extends Event>(event: T): T { Object.defineProperty(event, 'isTrusted', { value: true }); return event; }
// The browser's word about the tab. A return is "visible" after "hidden"; `see` alone is what a
// browser says that reports visible by itself, or the first view of a document that started hidden.
function visibility(state: 'hidden' | 'visible') { vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state); }
function see(state: 'hidden' | 'visible' = 'visible') { visibility(state); document.dispatchEvent(new Event('visibilitychange')); }
function tabReturn() { see('hidden'); see(); }
function outsideLink(href = '/sw.js') {
  const anchor = document.createElement('a'); anchor.href = href; anchor.innerHTML = '<span>Out of the group</span>'; root.append(anchor); return anchor;
}
// The document listener with a composed path, as in platform-contracts: Happy DOM
// would run an anchor's own default action too early.
function click(anchor: HTMLAnchorElement, real = true) {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, composed: true });
  vi.spyOn(event, 'composedPath').mockReturnValue([anchor.firstChild!, anchor, root, document, window]);
  document.dispatchEvent(real ? trusted(event) : event);
  return event;
}
// Back or Forward to an entry that an earlier Document of this tab wrote; with null, to an entry no router wrote.
function traverse(path: string, key: string | null = 'earlier-document') {
  const state = key === null ? null : { __formaRouter: { key, index: 0 } };
  history.replaceState(state, '', path); window.dispatchEvent(new PopStateEvent('popstate', { state }));
}

beforeEach(() => {
  sessionStorage.clear(); now = 5000; router = undefined;
  vi.spyOn(window.performance, 'now').mockImplementation(() => now);
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  replace = vi.spyOn(window.location, 'replace').mockImplementation(() => {});
  assign = vi.spyOn(window.location, 'assign').mockImplementation(() => {});
});
afterEach(() => { router?.dispose(); router = undefined; vi.restoreAllMocks(); document.body.replaceChildren(); });

const FULL = JSON.stringify({ build: 'default', entries: Array.from({ length: 32 }, (_, i) => `full:${i}`) });
const untouched = () => { expect(root.textContent).toBe('Page'); expect(status()).toBe('Page ready'); };

describe('the reader\'s act starts the journal anew: a trusted click, and a return to the tab', () => {
  it('takes a fresh document at every return to the tab, not only at the first', async () => {
    await load('/');
    for (let turn = 1; turn <= 3; turn++) {
      tabReturn();
      expect(hrefs(replace)).toHaveLength(turn); expect(hrefs(replace).at(-1)).toBe('/');
      expect(root.childNodes).toHaveLength(0); expect(status()).not.toContain(STOPPED);
      await reload(); expect(root.textContent).toBe('Page');
    }
  });

  it('follows a link out of the group at every click in a tab', async () => {
    await load('/', { adapter: adapter('browser') });
    for (let turn = 1; turn <= 3; turn++) {
      const event = click(outsideLink()); await flush();
      expect(event.defaultPrevented).toBe(true); expect(hrefs(assign)).toHaveLength(turn); expect(hrefs(assign).at(-1)).toBe('/sw.js');
      expect(status()).not.toContain(STOPPED);
      await load('/', { adapter: adapter('browser') });
    }
  });

  it('follows a link to a download as often as it is clicked in one Document', async () => {
    await load('/', { adapter: adapter('browser') }); const anchor = outsideLink('/report.csv');
    click(anchor); await flush(); click(anchor); await flush();
    expect(hrefs(assign)).toEqual(['/report.csv', '/report.csv']); expect(status()).not.toContain(STOPPED);
  });

  it('starts a full journal anew at a return, with the one entry of the act', async () => {
    sessionStorage.setItem(JOURNAL, FULL);
    await load('/'); tabReturn();
    expect(hrefs(replace)).toEqual(['/']); expect(journal()).toHaveLength(1); expect(journal()[0]).toMatch(/^[a-z0-9]+:[a-z0-9]+$/);
  });

  it('starts a full journal anew at a trusted click anywhere that reaches the document', async () => {
    sessionStorage.setItem(JOURNAL, FULL);
    await load('/'); document.dispatchEvent(trusted(new MouseEvent('click', { bubbles: true })));
    router!.invalidateContext();
    expect(hrefs(replace)).toEqual(['/']); expect(journal()).toHaveLength(1);
  });

  it('goes without storage where the reader acted, and refuses where the reader did not', async () => {
    const blocked = { getItem() { throw new DOMException('blocked', 'SecurityError'); }, setItem() { throw new DOMException('blocked', 'SecurityError'); } } as unknown as Storage;
    vi.spyOn(window, 'sessionStorage', 'get').mockReturnValue(blocked);
    await load('/'); router!.invalidateContext();
    expect(hrefs(replace)).toEqual([]); expect(status()).toContain(STOPPED); expect(root.childNodes).toHaveLength(0);
    await load('/'); tabReturn();
    expect(hrefs(replace)).toEqual(['/']); expect(status()).not.toContain(STOPPED);
  });

  // The click is marked before its own handlers run: they are what asks for the reload.
  const button = (onClick: (event: Event) => void) => { const element = document.createElement('button'); element.addEventListener('click', onClick); root.append(element); return element; };
  const press = (element: Element, real = true) => { const event = new MouseEvent('click', { bubbles: true, cancelable: true, composed: true }); element.dispatchEvent(real ? trusted(event) : event); };

  it('takes a "Log out" button whose handler changes the account at once, as the first click in a document that a reload made', async () => {
    await load('/'); router!.invalidateContext(); expect(hrefs(replace)).toEqual(['/']);
    for (let turn = 2; turn <= 4; turn++) {
      await reload(); press(button(() => router!.invalidateContext()));
      expect(hrefs(replace)).toHaveLength(turn); expect(status()).not.toContain(STOPPED); expect(journal()).toHaveLength(1);
    }
  });

  it('takes a click whose propagation a menu stops, where the account changes a moment later', async () => {
    await load('/'); router!.invalidateContext(); expect(hrefs(replace)).toEqual(['/']);
    await reload(); press(button(event => event.stopPropagation())); router!.invalidateContext();
    expect(hrefs(replace)).toEqual(['/', '/']); expect(status()).not.toContain(STOPPED);
  });

  it('takes a button that calls navigate() to an address in no route, at every click in a tab', async () => {
    // A browser runs the microtasks that a listener queued before it calls the next listener. So navigate()
    // from the button's own handler reaches recover() before the click has bubbled to the document.
    for (let turn = 1; turn <= 3; turn++) {
      await load('/', { adapter: adapter('browser') }); let result: Promise<unknown> | undefined;
      const event = () => trusted(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true }));
      window.dispatchEvent(event()); result = router!.navigate('/sw.js'); await flush(); document.dispatchEvent(event());
      expect(await result).toMatchObject({ kind: 'document-navigation' }); expect(hrefs(assign)).toHaveLength(turn);
    }
  });

  it('does not take such a click from a script', async () => {
    await load('/'); router!.invalidateContext(); expect(hrefs(replace)).toEqual(['/']);
    await reload(); press(button(() => router!.invalidateContext()), false);
    expect(hrefs(replace)).toEqual(['/']); expect(status()).toContain(STOPPED);
  });

  it('does not carry an act from one Document to the next', async () => {
    await load('/'); document.dispatchEvent(trusted(new MouseEvent('click', { bubbles: true }))); router!.invalidateContext();
    expect(hrefs(replace)).toEqual(['/']);
    await reload(); router!.invalidateContext();
    expect(hrefs(replace)).toEqual(['/']); expect(status()).toContain(STOPPED);
  });

  it('does not take a click that a script made for the reader', async () => {
    await load('/', { adapter: adapter('browser') }); click(outsideLink(), false); await flush(); expect(hrefs(assign)).toEqual(['/sw.js']);
    await load('/', { adapter: adapter('browser') }); click(outsideLink(), false); await flush();
    expect(hrefs(assign)).toEqual(['/sw.js']); expect(status()).toContain(STOPPED);
  });

  it('does not take a trusted pointerdown alone for an act: the click that follows it is', async () => {
    await load('/', { adapter: adapter('browser') }); document.body.dispatchEvent(trusted(new Event('pointerdown', { bubbles: true })));
    expect((await router!.navigate('/sw.js')).kind).toBe('document-navigation');
    await load('/', { adapter: adapter('browser') }); document.body.dispatchEvent(trusted(new Event('pointerdown', { bubbles: true })));
    expect(await router!.navigate('/sw.js')).toEqual({ kind: 'failed', code: 'ROUTER_RECOVERY_LIMIT' }); expect(hrefs(assign)).toEqual(['/sw.js']);
  });

  // A key press of the reader is an act like a click: not every key makes a click.
  const key = (element: Element, real = true) => { const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, composed: true }); element.dispatchEvent(real ? trusted(event) : event); };
  const field = () => { const form = document.createElement('form'), input = document.createElement('input'); form.append(input); root.append(form); return input; };

  it('takes a login by Enter in a form without a button, twice, each in a document that a reload made', async () => {
    // Enter in such a form submits it and makes no click. The form\'s handler then changes the account.
    await load('/'); router!.invalidateContext(); expect(hrefs(replace)).toEqual(['/']);
    for (let turn = 2; turn <= 3; turn++) {
      await reload(); key(field()); await flush(); router!.invalidateContext();
      expect(hrefs(replace)).toHaveLength(turn); expect(status()).not.toContain(STOPPED); expect(journal()).toHaveLength(1);
    }
  });

  it('takes a custom button that calls navigate() on keydown, at every press in a tab', async () => {
    for (let turn = 1; turn <= 3; turn++) {
      await load('/', { adapter: adapter('browser') }); let result: Promise<unknown> | undefined;
      const custom = document.createElement('div'); custom.tabIndex = 0; custom.addEventListener('keydown', () => { result = router!.navigate('/sw.js'); }); root.append(custom);
      key(custom); expect(await result).toMatchObject({ kind: 'document-navigation' }); expect(hrefs(assign)).toHaveLength(turn);
    }
  });

  it('does not take a key press that a script made', async () => {
    await load('/'); router!.invalidateContext(); expect(hrefs(replace)).toEqual(['/']);
    await reload(); key(field(), false); router!.invalidateContext();
    expect(hrefs(replace)).toEqual(['/']); expect(status()).toContain(STOPPED);
  });
});

describe('Back and Forward always go, and each takes a place in the journal', () => {
  const restored = () => window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));

  it('loads the document of the address at every Back and Forward after a reload', async () => {
    // Click to /about, reload, then Back, Forward, Back: each lands on an entry of the Document before.
    await load('/about');
    traverse('/', 'home-entry'); await flush(); expect(hrefs(replace)).toEqual(['/']);
    await reload(); traverse('/about', 'about-entry'); await flush(); expect(hrefs(replace)).toEqual(['/', '/about']);
    await reload(); traverse('/', 'home-entry'); await flush();
    expect(hrefs(replace)).toEqual(['/', '/about', '/']); expect(status()).not.toContain(STOPPED);
    // They do not start anew: three places are taken, two of them by the same address and reason.
    expect(journal()).toHaveLength(3); expect(journal()[2]).toBe(journal()[0]);
  });

  it('stops two pages that send each other Back and Forward, at the 32nd place', async () => {
    // The review\'s loop: /about calls history.back() at load, / calls history.forward().
    await load('/about');
    for (let turn = 0; turn < 40; turn++) { traverse(turn % 2 ? '/about' : '/', `entry-${turn % 2}`); await flush(); if (turn === 39) break; await reload(); }
    expect(hrefs(replace)).toHaveLength(32); expect(journal()).toHaveLength(32); expect(status()).toContain(STOPPED);
    // The reader\'s click starts anew.
    await load('/'); document.dispatchEvent(trusted(new MouseEvent('click', { bubbles: true }))); traverse('/about', 'entry-1'); await flush();
    expect(hrefs(replace)).toHaveLength(33); expect(journal()).toHaveLength(1);
  });

  it('is refused where storage fails, as in 3.2.0, unless the reader acted', async () => {
    vi.spyOn(window, 'sessionStorage', 'get').mockReturnValue({ getItem() { throw new DOMException('blocked', 'SecurityError'); }, setItem() { throw new DOMException('blocked', 'SecurityError'); } } as unknown as Storage);
    await load('/about'); traverse('/', 'home-entry'); await flush(); expect(hrefs(replace)).toEqual([]); expect(status()).toContain(STOPPED);
    await load('/about'); restored(); expect(hrefs(replace)).toEqual([]); expect(status()).toContain(STOPPED);
    await load('/about'); document.dispatchEvent(trusted(new MouseEvent('click', { bubbles: true }))); traverse('/', 'home-entry'); await flush();
    expect(hrefs(replace)).toEqual(['/']);
  });

  it('is refused where the journal cannot be written, as in 3.2.0', async () => {
    const storage = sessionStorage;
    vi.spyOn(window, 'sessionStorage', 'get').mockReturnValue({ getItem: storage.getItem.bind(storage), setItem() { throw new DOMException('full', 'QuotaExceededError'); } } as unknown as Storage);
    await load('/about'); traverse('/', 'home-entry'); await flush(); expect(hrefs(replace)).toEqual([]); expect(status()).toContain(STOPPED);
  });

  it('takes a page restored from the back/forward cache the same way: each time, a place each, and no further than 32', async () => {
    await load('/about');
    for (let turn = 1; turn <= 2; turn++) { restored(); expect(hrefs(replace)).toHaveLength(turn); expect(root.childNodes).toHaveLength(0); await reload(); }
    expect(journal()).toHaveLength(2);
    sessionStorage.setItem(JOURNAL, FULL); restored();
    expect(hrefs(replace)).toHaveLength(2); expect(status()).toContain(STOPPED);
  });

  it('counts a pop onto an entry that no router wrote, at another address, as before', async () => {
    await load('/about'); traverse('/', null); await flush(); expect(hrefs(replace)).toEqual(['/']);
    await load('/about'); traverse('/', null); await flush();
    expect(hrefs(replace)).toEqual(['/']); expect(status()).toContain(STOPPED);
    await load('/about'); traverse('/about?tab=2#x', null); await flush(); expect(hrefs(replace)).toEqual(['/', '/about?tab=2#x']);
  });

  it('leaves a move inside the page alone: a pop onto an entry without state that differs only in the fragment', async () => {
    // The review\'s case: a skip link outside the root, or location.hash = "s1" by a script, each time anew.
    await load('/about');
    for (const address of ['/about#s1', '/about#s2', '/about', '/about#s1']) {
      traverse(address, null); await flush();
      expect(hrefs(replace)).toEqual([]); untouched(); expect(sessionStorage.getItem(JOURNAL)).toBeNull();
      expect(router!.location().url.pathname + router!.location().url.hash).toBe('/about');
    }
    await load('/about?tab=1'); traverse('/about?tab=1#s', null); await flush(); expect(hrefs(replace)).toEqual([]); untouched();
  });
});

describe('everything else is counted as in 3.2.0: once for each address and reason', () => {
  it('stops the same address and reason at the second time', async () => {
    await load('/'); router!.invalidateContext(); expect(hrefs(replace)).toEqual(['/']);
    await reload(); router!.invalidateContext();
    expect(hrefs(replace)).toEqual(['/']); expect(status()).toContain(STOPPED); expect(root.childNodes).toHaveLength(0);
  });

  it('stops a Document that reloads by itself right after a reader\'s act', async () => {
    const checkContext = async () => false;
    await load('/', { checkContext }); tabReturn(); await flush(); expect(hrefs(replace)).toEqual(['/']); expect(journal()).toHaveLength(1);
    // The same address and reason as the act, by itself: stopped at once.
    await reload({ checkContext }); see(); await flush();
    expect(hrefs(replace)).toEqual(['/']); expect(status()).toContain(STOPPED); expect(root.childNodes).toHaveLength(0);
    // Another reason: once, and stopped at the second time.
    await reload(); router!.invalidateContext(); expect(hrefs(replace)).toEqual(['/', '/']); expect(journal()).toHaveLength(2);
    await reload(); router!.invalidateContext(); expect(hrefs(replace)).toEqual(['/', '/']); expect(status()).toContain(STOPPED);
  });

  it('keeps 32 in all', async () => {
    sessionStorage.setItem(JOURNAL, JSON.stringify({ build: 'default', entries: Array.from({ length: 32 }, (_, i) => `full:${i}`) }));
    await load('/'); router!.invalidateContext();
    expect(hrefs(replace)).toEqual([]); expect(status()).toContain(STOPPED); expect(journal()).toHaveLength(32);
  });

  // The journal is read by its outer shape, its length and its 32 places. What an entry holds is not checked:
  // the journal is the origin's own, and an odd entry does no harm where entries are compared.
  const padded = (length: number) => { const open = '{"build":"other","entries":[],"pad":"'; return open + 'x'.repeat(length - open.length - 2) + '"}'; };
  it.each<[string, string, boolean]>([
    ['an empty value', '', true],
    ['31 entries', JSON.stringify({ build: 'default', entries: Array.from({ length: 31 }, (_, i) => `e:${i}`) }), true],
    ['the journal of another build, whatever its entries', '{"build":"other","entries":[5,"BAD"]}', true],
    ['4096 characters', padded(4096), true],
    ['4097 characters', padded(4097), false],
    ['no JSON', '{', false],
    ['null', 'null', false], ['a number', '5', false], ['a text', '"text"', false], ['true', 'true', false], ['a list', '[]', false], ['an empty object', '{}', false],
    ['no entries', '{"build":"default"}', false],
    ['a build that is no text', '{"build":1,"entries":[]}', false],
    ['entries that are an object', '{"build":"default","entries":{}}', false],
    ['entries that are a text', '{"build":"default","entries":"x"}', false],
    ['entries of another build that are no list', '{"build":"other","entries":"x"}', false],
    ['an entry that is a number', '{"build":"default","entries":[5]}', true],
    ['an entry in capitals', '{"build":"default","entries":["UPPER"]}', true],
    ['an empty entry', '{"build":"default","entries":[""]}', true],
    ['an entry of 33 characters', JSON.stringify({ build: 'default', entries: ['x'.repeat(33)] }), true],
    ['32 odd entries', JSON.stringify({ build: 'default', entries: Array.from({ length: 32 }, (_, i) => i) }), false],
  ])('reads %s', async (_name, raw, allowed) => {
    sessionStorage.setItem(JOURNAL, raw);
    await load('/'); router!.invalidateContext();
    expect(hrefs(replace)).toEqual(allowed ? ['/'] : []); expect(status().includes(STOPPED)).toBe(!allowed);
    expect(sessionStorage.getItem(JOURNAL) === raw).toBe(!allowed);
  });

  it('refuses where the journal cannot be written', async () => {
    const storage = sessionStorage;
    vi.spyOn(window, 'sessionStorage', 'get').mockReturnValue({ getItem: storage.getItem.bind(storage), setItem() { throw new DOMException('full', 'QuotaExceededError'); } } as unknown as Storage);
    await load('/'); router!.invalidateContext();
    expect(hrefs(replace)).toEqual([]); expect(status()).toContain(STOPPED);
  });
});

describe('at the tab', () => {
  // A return is "visible" in a document that was seen and then left. Time does not tell a return.
  it('leaves two returns 300 ms apart with one fresh document, and gives the next after the router\'s first second', async () => {
    await load('/'); tabReturn(); expect(hrefs(replace)).toEqual(['/']);
    await reload({}, 300); tabReturn();
    expect(hrefs(replace)).toEqual(['/']); untouched(); expect(journal()).toHaveLength(1);
    now += 699; tabReturn(); expect(hrefs(replace)).toEqual(['/']); untouched();
    now += 1; tabReturn(); expect(hrefs(replace)).toEqual(['/', '/']); expect(root.childNodes).toHaveLength(0);
  });

  it('counts that second from the router\'s start and not from the navigation\'s: a slow answer, four documents in a row', async () => {
    for (let turn = 1; turn <= 4; turn++) {
      now = 3000 * turn; await load('/', {}, {}, 50); tabReturn();
      expect(hrefs(replace)).toEqual([]); untouched(); expect(journal()).toEqual([]);
    }
    now += 950; tabReturn(); expect(hrefs(replace)).toEqual(['/']);
  });

  it('does nothing where the document was in view since the router started: visible by itself, however late', async () => {
    // The review\'s loop: a browser that reports visible 1.5 s after each load. 3.2.0 reloaded once and stopped with an empty page.
    for (let turn = 1; turn <= 4; turn++) {
      await load('/', {}, {}, 1500); see(); see();
      expect(hrefs(replace)).toEqual([]); untouched(); expect(sessionStorage.getItem(JOURNAL)).toBeNull();
    }
    // It is seen and then left: now the next visible is a return.
    tabReturn(); expect(hrefs(replace)).toEqual(['/']);
  });

  it('gives the first view of a document that started hidden its fresh document, and a place like Back and Forward', async () => {
    visibility('hidden'); await load('/'); see('hidden'); expect(hrefs(replace)).toEqual([]);
    see(); expect(hrefs(replace)).toEqual(['/']); expect(root.childNodes).toHaveLength(0);
    // It goes however often this address and reason were there before: the same again in the next document.
    visibility('hidden'); await reload(); see();
    expect(hrefs(replace)).toEqual(['/', '/']); expect(status()).not.toContain(STOPPED); expect(journal()).toHaveLength(2);
  });

  it('never empties the page of a reader who comes back, leaves before the new document starts, and comes back again', async () => {
    // The return starts the journal anew with this address and reason. The document that is loaded then starts
    // hidden, because its reader has left already. The next return is its first view. Three times in a row.
    await load('/'); tabReturn(); expect(hrefs(replace)).toEqual(['/']); expect(journal()).toHaveLength(1);
    for (let turn = 1; turn <= 3; turn++) {
      visibility('hidden'); await reload(); see();
      expect(hrefs(replace)).toHaveLength(1 + turn); expect(status()).not.toContain(STOPPED); expect(journal()).toHaveLength(1 + turn);
    }
    // A document that was seen and is left: the next visible is a return, and the journal starts anew.
    visibility('visible'); await reload(); tabReturn();
    expect(hrefs(replace)).toHaveLength(5); expect(journal()).toHaveLength(1);
  });

  it('gives a tab that was opened in the background its first view, also with the journal of the page that opened it', async () => {
    // A browser copies sessionStorage into a tab that a page opens: the journal there has this address and reason already.
    await load('/'); tabReturn(); const copied = sessionStorage.getItem(JOURNAL)!; expect(hrefs(replace)).toEqual(['/']);
    sessionStorage.clear(); sessionStorage.setItem(JOURNAL, copied);
    visibility('hidden'); await load('/'); see();
    expect(hrefs(replace)).toEqual(['/', '/']); expect(status()).not.toContain(STOPPED);
  });

  it('stops a view that is shown late at each load when the 32 places are taken', async () => {
    // A web view that its app shows more than a second after each load, with nobody who clicks or returns.
    for (let turn = 1; turn <= 36; turn++) { visibility('hidden'); await load('/'); see(); }
    expect(hrefs(replace)).toHaveLength(32); expect(journal()).toHaveLength(32); expect(status()).toContain(STOPPED); expect(root.childNodes).toHaveLength(0);
  });

  it('takes a first view whose check is refused the same way', async () => {
    const checkContext = async () => false;
    for (let turn = 1; turn <= 2; turn++) { visibility('hidden'); await load('/', { checkContext }); see(); await flush(); expect(hrefs(replace)).toHaveLength(turn); }
    expect(status()).not.toContain(STOPPED); expect(journal()).toHaveLength(2);
  });

  it('leaves the first view alone in the router\'s first second, and the document is in view from then on', async () => {
    visibility('hidden'); await load('/', {}, {}, 300); see();
    expect(hrefs(replace)).toEqual([]); untouched();
    now += 5000; see(); expect(hrefs(replace)).toEqual([]); untouched();
  });

  it('asks checkContext at every visible as before, and takes only a return after the first second for the reader', async () => {
    const checkContext = vi.fn(async () => false);
    await load('/', { checkContext }); tabReturn(); await flush(); expect(checkContext).toHaveBeenCalledTimes(1); expect(hrefs(replace)).toEqual(['/']);
    // A return in the first second: asked, and counted.
    await reload({ checkContext }, 300); tabReturn(); await flush();
    expect(checkContext).toHaveBeenCalledTimes(2); expect(hrefs(replace)).toEqual(['/']); expect(status()).toContain(STOPPED);
  });

  it('stops a refused check where the browser reports visible by itself after each load', async () => {
    // The review\'s case with checkContext: 3.2.0 stops at the second document, and so does this.
    const checkContext = vi.fn(async () => false);
    await load('/', { checkContext }, {}, 1500); see(); await flush(); expect(hrefs(replace)).toEqual(['/']);
    await reload({ checkContext }, 1500); see(); await flush();
    expect(checkContext).toHaveBeenCalledTimes(2); expect(hrefs(replace)).toEqual(['/']); expect(status()).toContain(STOPPED);
  });

  it('keeps a page whose check holds', async () => {
    const checkContext = vi.fn(async () => true);
    await load('/', { checkContext }, {}, 300); tabReturn(); await flush();
    expect(checkContext).toHaveBeenCalledTimes(1); expect(hrefs(replace)).toEqual([]); untouched();
  });
});

describe('a page that was stopped waits for a refresh, as in 3.2.0', () => {
  // A counted reload was refused after the page was emptied, with nobody in the tab.
  async function stopped(options: Partial<RouterOptions> = {}) {
    await load('/', options); router!.invalidateContext(); expect(hrefs(replace)).toEqual(['/']);
    await reload(options); router!.invalidateContext();
    expect(hrefs(replace)).toEqual(['/']); expect(status()).toContain(STOPPED); expect(root.childNodes).toHaveLength(0);
  }

  it('stays empty with its message at a return to the tab and at a click', async () => {
    await stopped(); tabReturn(); document.dispatchEvent(trusted(new MouseEvent('click', { bubbles: true }))); await flush();
    expect(hrefs(replace)).toEqual(['/']); expect(status()).toContain(STOPPED); expect(root.childNodes).toHaveLength(0);
  });

  it('is not asked for its check', async () => {
    const checkContext = vi.fn(async () => true);
    await stopped({ adapter: adapter('browser'), checkContext }); tabReturn(); await flush();
    expect(hrefs(replace)).toEqual(['/']); expect(checkContext).not.toHaveBeenCalled();
  });

  it('leaves a page alone whose reload is under way', async () => {
    // Emptied, and its reload asked for: a return while the document is on its way does not ask again.
    await load('/'); router!.invalidateContext(); expect(hrefs(replace)).toEqual(['/']); expect(root.childNodes).toHaveLength(0);
    tabReturn(); tabReturn();
    expect(hrefs(replace)).toEqual(['/']); expect(status()).not.toContain(STOPPED);
  });
});

describe('a recovery always loads a document, fragment included', () => {
  // With the document's own address and a fragment, location.replace alone is a move
  // inside the document. The address steps aside first (the same path, one more "?"),
  // so the GET loads. `at` is where the document is when the GET starts.
  const path = () => location.href.replace(location.origin, '');
  function watch() {
    const at: string[] = [], state = vi.spyOn(history, 'replaceState'), push = vi.spyOn(history, 'pushState');
    replace.mockImplementation(() => { at.push(path()); }); assign.mockImplementation(() => { at.push(path()); });
    return { at, state, push, length: history.length };
  }

  it('loads /about#x at a return to the tab', async () => {
    await load('/about#x'); const seen = watch(); tabReturn();
    expect(hrefs(replace)).toEqual(['/about#x']);
    // When the GET starts, the document is at another address than its target, so it is no move inside it.
    expect(seen.at).toEqual(['/about?']);
    expect(seen.push).not.toHaveBeenCalled(); expect(history.length).toBe(seen.length);
  });

  it('keeps the query of the target', async () => {
    await load('/about?tab=2#x'); const seen = watch(); tabReturn();
    expect(hrefs(replace)).toEqual(['/about?tab=2#x']); expect(seen.at).toEqual(['/about?tab=2?']);
  });

  it('loads a target with a fragment from Back', async () => {
    await load('/'); const seen = watch();
    traverse('/about#x', 'about-entry'); await flush();
    expect(hrefs(replace)).toEqual(['/about#x']); expect(seen.at).toEqual(['/about?']);
    expect(seen.push).not.toHaveBeenCalled(); expect(history.length).toBe(seen.length);
  });

  it('loads an empty fragment too', async () => {
    await load('/about#'); const seen = watch(); tabReturn();
    expect(hrefs(replace)).toEqual(['/about#']); expect(seen.at).toEqual(['/about?']);
  });

  it('loads its own address where that is in no route, and never by assign alone', async () => {
    await load('/elsewhere#x', { adapter: adapter('browser') }); const seen = watch();
    expect((await router!.revalidate()).kind).toBe('document-navigation');
    expect(hrefs(assign)).toEqual([]); expect(hrefs(replace)).toEqual(['/elsewhere#x']); expect(seen.at).toEqual(['/elsewhere?']);
    expect(seen.push).not.toHaveBeenCalled(); expect(history.length).toBe(seen.length);
  });

  it('leaves an address without a fragment alone', async () => {
    await load('/about?tab=2'); const seen = watch(); tabReturn();
    expect(hrefs(replace)).toEqual(['/about?tab=2']); expect(seen.at).toEqual(['/about?tab=2']);
    expect(seen.state).not.toHaveBeenCalled(); expect(seen.push).not.toHaveBeenCalled();
  });

  it('leaves a target at another address alone, with a fragment or without', async () => {
    await load('/#top', { adapter: adapter('browser') }); const seen = watch();
    click(outsideLink('/sw.js#x')); await flush();
    expect(hrefs(assign)).toEqual(['/sw.js#x']); expect(seen.at).toEqual(['/#top']);
    expect(seen.state).not.toHaveBeenCalled(); expect(seen.push).not.toHaveBeenCalled();
  });
});

describe('with the browser adapter, as in the dashboard starter', () => {
  // The published dashboard starter has the router with createBrowserAdapter, and showed two of the faults.
  const routes = [{ id: 'home', path: '/', render: () => Object.assign(document.createElement('h1'), { textContent: 'Home' }) }, { id: 'reports', path: 'reports', render: () => Object.assign(document.createElement('h1'), { textContent: 'Reports' }) }];
  const dashboard = (path: string, state: unknown = {}) => load(path, { adapter: createBrowserAdapter(), routes }, state);

  it('follows a link out of the routes at the second click in a tab, and at the third', async () => {
    for (let turn = 1; turn <= 3; turn++) {
      await dashboard('/'); expect(root.textContent).toBe('Home');
      const event = click(outsideLink('/help/guide.html')); await flush();
      expect(event.defaultPrevented).toBe(true); expect(hrefs(assign)).toHaveLength(turn); expect(status()).not.toContain(STOPPED);
    }
  });

  it('loads an address with a fragment: at Back onto it, and where the app changes the account on it', async () => {
    await dashboard('/'); let at = ''; replace.mockImplementation(() => { at = location.href.replace(location.origin, ''); });
    traverse('/reports#totals', 'reports-entry'); await flush();
    expect(hrefs(replace)).toEqual(['/reports#totals']); expect(at).toBe('/reports?');
    await dashboard('/reports#totals'); expect(root.textContent).toBe('Reports'); router!.invalidateContext();
    expect(hrefs(replace)).toEqual(['/reports#totals', '/reports#totals']); expect(at).toBe('/reports?'); expect(root.childNodes).toHaveLength(0);
  });

  it('takes no fresh document at a return to the tab, which is the native adapter\'s', async () => {
    await dashboard('/reports'); tabReturn();
    expect(hrefs(replace)).toEqual([]); expect(root.textContent).toBe('Reports');
  });
});

describe('what stays as it was', () => {
  it('asks beforeLeave before a link leaves the group', async () => {
    await load('/', { adapter: adapter('browser') }); const asked: string[] = [];
    router!.beforeLeave(next => { asked.push(next.pathname); return false; });
    click(outsideLink()); await flush();
    expect(asked).toEqual(['/sw.js']); expect(hrefs(assign)).toEqual([]);
  });

  it('empties the page before the reload, and leaves it empty with its message where the reload is refused', async () => {
    await load('/about'); let children = -1; replace.mockImplementation(() => { children = root.childNodes.length; });
    router!.invalidateContext(); expect(children).toBe(0);
    await reload(); router!.invalidateContext();
    expect(root.childNodes).toHaveLength(0); expect(status()).toContain(STOPPED); expect(hrefs(replace)).toHaveLength(1);
  });

  it('removes on dispose every listener that it added', async () => {
    const spies = [document, window].map(target => [vi.spyOn(target, 'addEventListener'), vi.spyOn(target, 'removeEventListener')] as const);
    await load('/'); router!.dispose(); router = undefined;
    const names = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.map(([type, , capture]) => `${type}:${capture === true}`).sort();
    for (const [added, removed] of spies) expect(names(removed)).toEqual(names(added));
    // One function marks the reader's click and key press, in the capture phase at the window; none waits for a pointer.
    expect(names(spies[0][0])).toEqual(['click:false', 'submit:false', 'visibilitychange:false']);
    expect(names(spies[1][0])).toEqual(['click:true', 'keydown:true', 'pageshow:false', 'popstate:false']);
  });
});

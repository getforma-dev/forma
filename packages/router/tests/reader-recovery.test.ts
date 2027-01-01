import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRouter, type Router, type RouteAdapter, type RouterOptions } from '../src/index';

// FORMA-658. The recovery journal is there against loops. What the reader did in a
// Document (a trusted click, pointerdown or keydown, a return to the tab, Back or
// Forward) is never a loop, so it is not counted; what a page does by itself is.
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
function tabReturn() {
  const visibility = vi.spyOn(document, 'visibilityState', 'get');
  visibility.mockReturnValue('hidden'); document.dispatchEvent(new Event('visibilitychange'));
  visibility.mockReturnValue('visible'); document.dispatchEvent(new Event('visibilitychange'));
}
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
// Back or Forward to an entry that an earlier Document of this tab wrote.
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

describe('what the reader did is never a loop', () => {
  it('takes a fresh document at every return to the tab, not only at the first', async () => {
    await load('/');
    for (let turn = 1; turn <= 3; turn++) {
      tabReturn();
      expect(hrefs(replace)).toHaveLength(turn); expect(hrefs(replace).at(-1)).toBe('/');
      expect(root.childNodes).toHaveLength(0); expect(status()).not.toContain(STOPPED);
      await reload(); expect(root.textContent).toBe('Page');
    }
  });

  it('loads the document of the address at every Back and Forward after a reload', async () => {
    // Click to /about, reload, then Back, Forward, Back: each lands on an entry of the Document before.
    await load('/about');
    traverse('/', 'home-entry'); await flush(); expect(hrefs(replace)).toEqual(['/']);
    await reload(); traverse('/about', 'about-entry'); await flush(); expect(hrefs(replace)).toEqual(['/', '/about']);
    await reload(); traverse('/', 'home-entry'); await flush();
    expect(hrefs(replace)).toEqual(['/', '/about', '/']); expect(status()).not.toContain(STOPPED);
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

  it.each(['pointerdown', 'keydown'])('takes a trusted %s anywhere in the Document for the reader', async type => {
    for (let turn = 1; turn <= 2; turn++) {
      await load('/', { adapter: adapter('browser') });
      document.body.dispatchEvent(trusted(new Event(type, { bubbles: true })));
      expect((await router!.navigate('/sw.js')).kind).toBe('document-navigation'); expect(hrefs(assign)).toHaveLength(turn);
    }
  });

  it('takes a page restored from the back/forward cache for the reader each time', async () => {
    await load('/about');
    for (let turn = 1; turn <= 2; turn++) {
      window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
      expect(hrefs(replace)).toHaveLength(turn); await reload();
    }
  });

  it('starts the journal anew with the one entry of the reader\'s act', async () => {
    sessionStorage.setItem(JOURNAL, JSON.stringify({ build: 'default', entries: Array.from({ length: 32 }, (_, i) => `full:${i}`) }));
    await load('/'); tabReturn();
    expect(hrefs(replace)).toEqual(['/']); expect(journal()).toHaveLength(1); expect(journal()[0]).toMatch(/^[a-z0-9]+:[a-z0-9]+$/);
  });

  it('goes without storage where the reader acted, and refuses where the reader did not', async () => {
    const blocked = { getItem() { throw new DOMException('blocked', 'SecurityError'); }, setItem() { throw new DOMException('blocked', 'SecurityError'); } } as unknown as Storage;
    vi.spyOn(window, 'sessionStorage', 'get').mockReturnValue(blocked);
    await load('/'); router!.invalidateContext();
    expect(hrefs(replace)).toEqual([]); expect(status()).toContain(STOPPED); expect(root.childNodes).toHaveLength(0);
    await load('/'); tabReturn();
    expect(hrefs(replace)).toEqual(['/']); expect(status()).not.toContain(STOPPED);
  });
});

describe('what a page does by itself is counted as before', () => {
  it('stops the same address and reason at the second time', async () => {
    await load('/'); router!.invalidateContext(); expect(hrefs(replace)).toEqual(['/']);
    await reload(); router!.invalidateContext();
    expect(hrefs(replace)).toEqual(['/']); expect(status()).toContain(STOPPED); expect(root.childNodes).toHaveLength(0);
  });

  it('stops a Document that reloads by itself right after a reader\'s act', async () => {
    const checkContext = async () => false;
    await load('/', { checkContext }); tabReturn(); await flush(); expect(hrefs(replace)).toEqual(['/']); expect(journal()).toHaveLength(1);
    // The same address and reason as the act, in the router's first second (a browser that reports visible at each load): stopped at once.
    await reload({ checkContext }, 300); tabReturn(); await flush();
    expect(hrefs(replace)).toEqual(['/']); expect(status()).toContain(STOPPED); expect(root.childNodes).toHaveLength(0);
    // Another reason: once, and stopped at the second time.
    await reload(); router!.invalidateContext(); expect(hrefs(replace)).toEqual(['/', '/']); expect(journal()).toHaveLength(2);
    await reload(); router!.invalidateContext(); expect(hrefs(replace)).toEqual(['/', '/']); expect(status()).toContain(STOPPED);
  });

  it('does not carry an act from one Document to the next', async () => {
    await load('/'); document.body.dispatchEvent(trusted(new Event('keydown', { bubbles: true }))); router!.invalidateContext();
    expect(hrefs(replace)).toEqual(['/']);
    await reload(); router!.invalidateContext();
    expect(hrefs(replace)).toEqual(['/']); expect(status()).toContain(STOPPED);
  });

  it('does not take a click that a script made for the reader', async () => {
    await load('/', { adapter: adapter('browser') }); click(outsideLink(), false); await flush(); expect(hrefs(assign)).toEqual(['/sw.js']);
    await load('/', { adapter: adapter('browser') }); click(outsideLink(), false); await flush();
    expect(hrefs(assign)).toEqual(['/sw.js']); expect(status()).toContain(STOPPED);
  });

  it('does not take a move inside the page, which lands on an entry no router wrote, for Back or Forward', async () => {
    // location.hash = 'x' by a script fires popstate too, on a new entry without state.
    await load('/about'); traverse('/about#x', null); await flush(); expect(hrefs(replace)).toEqual(['/about#x']);
    await load('/about#x'); traverse('/about#y', null); await flush();
    expect(hrefs(replace)).toEqual(['/about#x']); expect(status()).toContain(STOPPED);
  });

  it('keeps 32 in all', async () => {
    sessionStorage.setItem(JOURNAL, JSON.stringify({ build: 'default', entries: Array.from({ length: 32 }, (_, i) => `full:${i}`) }));
    await load('/'); router!.invalidateContext();
    expect(hrefs(replace)).toEqual([]); expect(status()).toContain(STOPPED); expect(journal()).toHaveLength(32);
  });

  // The journal is read as before: anything but a journal of its own shape refuses like a full one.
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
    ['an entry that is a number', '{"build":"default","entries":[5]}', false],
    ['an entry in capitals', '{"build":"default","entries":["UPPER"]}', false],
    ['an empty entry', '{"build":"default","entries":[""]}', false],
    ['an entry of 33 characters', JSON.stringify({ build: 'default', entries: ['x'.repeat(33)] }), false],
  ])('reads %s as before', async (_name, raw, allowed) => {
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

describe('the first second after the router starts', () => {
  // The document has just come from the server, which is what a fresh document is for. A return to
  // the tab then does nothing without checkContext, and is never the reader's act.
  const untouched = () => { expect(root.textContent).toBe('Page'); expect(status()).toBe('Page ready'); };

  it('leaves two returns 300 ms apart with one fresh document, and gives the next after a second', async () => {
    await load('/'); tabReturn(); expect(hrefs(replace)).toEqual(['/']);
    await reload({}, 300); tabReturn();
    expect(hrefs(replace)).toEqual(['/']); untouched(); expect(journal()).toHaveLength(1);
    now += 699; tabReturn(); expect(hrefs(replace)).toEqual(['/']); untouched();
    now += 1; tabReturn(); expect(hrefs(replace)).toEqual(['/', '/']); expect(root.childNodes).toHaveLength(0);
  });

  it('counts from the router\'s start and not from the navigation\'s: a slow answer and visible at once, four documents in a row', async () => {
    for (let turn = 1; turn <= 4; turn++) {
      now = 3000 * turn; await load('/', {}, {}, 50); tabReturn();
      expect(hrefs(replace)).toEqual([]); untouched(); expect(journal()).toEqual([]);
    }
    now += 950; tabReturn(); expect(hrefs(replace)).toEqual(['/']);
  });

  it('asks checkContext as before, and does not take the return for the reader', async () => {
    const checkContext = vi.fn(async () => false);
    await load('/', { checkContext }); tabReturn(); await flush(); expect(checkContext).toHaveBeenCalledTimes(1); expect(hrefs(replace)).toEqual(['/']);
    await reload({ checkContext }, 300); tabReturn(); await flush();
    expect(checkContext).toHaveBeenCalledTimes(2); expect(hrefs(replace)).toEqual(['/']); expect(status()).toContain(STOPPED);
  });

  it('keeps a page whose check holds', async () => {
    const checkContext = vi.fn(async () => true);
    await load('/', { checkContext }, {}, 300); tabReturn(); await flush();
    expect(checkContext).toHaveBeenCalledTimes(1); expect(hrefs(replace)).toEqual([]); untouched();
  });
});

describe('a page that was stopped gets its reader back', () => {
  // A counted reload was refused after the page was emptied, with nobody in the tab. The reader's
  // return, after the router's first second, asks once more.
  async function stopped(options: Partial<RouterOptions> = {}) {
    await load('/', options); router!.invalidateContext(); expect(hrefs(replace)).toEqual(['/']);
    await reload(options, 300); router!.invalidateContext();
    expect(hrefs(replace)).toEqual(['/']); expect(status()).toContain(STOPPED); expect(root.childNodes).toHaveLength(0);
  }

  it('takes its fresh document at the return, and starts the journal anew', async () => {
    await stopped();
    tabReturn(); expect(hrefs(replace)).toEqual(['/']);
    now += 700; tabReturn(); expect(hrefs(replace)).toEqual(['/', '/']); expect(journal()).toHaveLength(1);
  });

  it('does so with a browser adapter and without asking checkContext', async () => {
    const checkContext = vi.fn(async () => true);
    await stopped({ adapter: adapter('browser'), checkContext });
    now += 700; tabReturn(); await flush();
    expect(hrefs(replace)).toEqual(['/', '/']); expect(checkContext).not.toHaveBeenCalled();
  });

  it('leaves a page alone whose reload is under way', async () => {
    // Emptied, and its reload asked for: a return while the document is on its way does not ask again.
    await load('/'); router!.invalidateContext(); expect(hrefs(replace)).toEqual(['/']); expect(root.childNodes).toHaveLength(0);
    tabReturn(); tabReturn();
    expect(hrefs(replace)).toEqual(['/']); expect(status()).not.toContain(STOPPED);
  });

  it('does not while the tab is hidden', async () => {
    await stopped(); now += 700;
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden'); document.dispatchEvent(new Event('visibilitychange'));
    expect(hrefs(replace)).toEqual(['/']);
  });

  it('does not where the router is disposed', async () => {
    await stopped(); now += 700; const disposed = router!; disposed.dispose(); router = undefined;
    tabReturn(); await flush();
    expect(hrefs(replace)).toEqual(['/']);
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
    const added = vi.spyOn(document, 'addEventListener'), removed = vi.spyOn(document, 'removeEventListener');
    await load('/'); router!.dispose(); router = undefined;
    const names = (spy: typeof added) => spy.mock.calls.map(([type, , capture]) => `${type}:${capture === true}`).sort();
    expect(names(removed as typeof added)).toEqual(names(added));
    expect(names(added)).toEqual(expect.arrayContaining(['click:true', 'keydown:true', 'pointerdown:true']));
  });
});

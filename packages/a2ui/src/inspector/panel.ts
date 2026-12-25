// The panel: a button in a corner of the page, and behind it the tabs. It stands in a shadow root beside the body, so
// that no rule and no selector of the page meets it. Nothing in it is a live region, so a screen reader hears of it only
// from whoever goes there.
import type { Catalog } from '../engine/catalog.js';
import type { ComponentImplementation } from '../renderer/types.js';
import { select, type Desk, type Tab, type TabName } from './desk.js';
import { eventsTab } from './events-tab.js';
import { messagesTab } from './messages-tab.js';
import { button, cut, el } from './parts.js';
import { errorsIn, problemsTab } from './problems-tab.js';
import type { Recording } from './recording.js';
import { replayTab } from './replay-tab.js';
import type { ReplayOptions } from './replay.js';
import { runsTab } from './runs-tab.js';
import { STYLE } from './style.js';
import { dataTab, surfacesTab } from './surfaces-tab.js';

/** The least time between two looks at what has changed. */
const PAUSE_MS = 200;
/** What a person does in the panel is nothing that the page should answer. */
const THEIRS = ['click', 'dblclick', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'keydown', 'keyup', 'input', 'change', 'wheel', 'touchstart', 'touchend', 'focusin', 'focusout', 'copy', 'paste'];

export interface PanelOptions extends Omit<Desk, 'run' | 'go' | 'replay' | 'save'> {
  /** A file's name and its text. */
  save(run: Parameters<Desk['save']>[0], isScrubbed: boolean): { readonly name: string; readonly text: string };
  record(run: Parameters<Desk['replay']>[0]): Recording;
  readonly replaying: Omit<ReplayOptions, 'catalogs'>;
  readonly catalogs: readonly Catalog<ComponentImplementation>[];
}

export function mountPanel({ save, record, replaying, catalogs, ...shared }: PanelOptions): () => void {
  const { log } = shared;
  const host = document.createElement('forma-a2ui-inspector');
  const root = host.attachShadow({ mode: 'open' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(STYLE);
  root.adoptedStyleSheets = [sheet];
  for (const type of THEIRS) host.addEventListener(type, event => event.stopPropagation());

  const runs = select('Run', () => refresh());
  const desk: Desk = {
    ...shared,
    run: () => log.runs.find(Number(runs.value || NaN)),
    go(name, id) {
      open(name);
      // A row that the choice of a run hides cannot be shown.
      if (runs.value !== '') runs.clear();
      refresh();
      tabs.get(name)?.tab.choose?.(id);
      tabs.get(name)?.tab.element.querySelector<HTMLElement>('.list')?.focus();
    },
    replay(run) {
      replays.load(record(run));
      open('Replay');
    },
    save(run, isScrubbed) {
      const { name, text } = save(run, isScrubbed);
      const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      const link = el('a', { href: url, download: name, hidden: '' });
      root.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url));
    },
  };
  const replays = replayTab(catalogs, replaying);
  const all: Readonly<Record<TabName, Tab>> = {
    Runs: runsTab(desk), Events: eventsTab(desk), Messages: messagesTab(desk), Surfaces: surfacesTab(desk), Data: dataTab(desk), Problems: problemsTab(desk), Replay: replays,
  };

  let isOpen = false;
  let current: TabName = 'Runs';
  const bar = el('div', { class: 'tabs', role: 'tablist', 'aria-label': 'What to look at' });
  const tabs = new Map((Object.entries(all) as [TabName, Tab][]).map(([name, tab]) => {
    const head = el('button', { type: 'button', role: 'tab', id: `tab-${name}`, 'aria-controls': `panel-${name}` }, name);
    head.addEventListener('click', () => open(name));
    bar.append(head);
    const { element } = tab;
    element.id = `panel-${name}`;
    element.setAttribute('role', 'tabpanel');
    element.setAttribute('aria-labelledby', head.id);
    return [name, { tab, head }];
  }));
  bar.addEventListener('keydown', event => {
    const names = [...tabs.keys()];
    const to = { ArrowRight: names.indexOf(current) + 1, ArrowLeft: names.indexOf(current) - 1, Home: 0, End: names.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    const name = names.at(to % names.length) as TabName;
    open(name);
    tabs.get(name)?.head.focus();
  });

  const tall = button('Taller', () => {
    const isTall = panel.dataset.size === 'tall';
    panel.dataset.size = isTall ? '' : 'tall';
    tall.textContent = isTall ? 'Taller' : 'Shorter';
    refresh();
  });
  const show = button('Inspector', () => {
    isOpen = true;
    open(errorsIn(log) > 0 ? 'Problems' : current);
    tabs.get(current)?.head.focus();
  });
  show.className = 'open';
  const hide = (): void => {
    isOpen = false;
    tabs.get(current)?.tab.leave?.();
    panel.hidden = true;
    show.hidden = false;
    refresh();
    show.focus();
  };
  const panel = el('section', { class: 'panel', 'aria-label': 'Agent inspector', hidden: '' }, el('div', { class: 'bar' }, bar, runs.element, tall, button('Close', hide)), ...[...tabs.values()].map(({ tab }) => tab.element));
  panel.addEventListener('keydown', ({ key }) => { if (key === 'Escape') hide(); });

  const open = (name: TabName): void => {
    if (name !== current) tabs.get(current)?.tab.leave?.();
    current = name;
    panel.hidden = !isOpen;
    show.hidden = isOpen;
    for (const [each, { tab, head }] of tabs) {
      tab.element.hidden = each !== name;
      head.setAttribute('aria-selected', String(each === name));
      head.tabIndex = each === name ? 0 : -1;
    }
    refresh();
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  const refresh = (): void => {
    clearTimeout(timer);
    timer = undefined;
    const errors = errorsIn(log);
    const said = errors === 0 ? '' : ` (${errors})`;
    show.textContent = `Inspector${errors === 0 ? '' : `: ${errors} ${errors === 1 ? 'error' : 'errors'}`}`;
    const { head } = tabs.get('Problems') ?? {};
    if (head && head.textContent !== `Problems${said}`) head.textContent = `Problems${said}`;
    if (!isOpen) return;
    runs.options([['', 'All'], ...log.runs.items.map(({ seq, id = '', status }) => [String(seq), cut(`${id} ${status}`, 40)] as const)]);
    // Only the tab in sight looks at anything.
    tabs.get(current)?.tab.refresh();
  };
  log.changed = () => { timer ??= setTimeout(refresh, PAUSE_MS); };

  root.append(el('div', { class: 'whole' }, panel, show));
  open(current);
  document.documentElement.append(host);
  return () => {
    log.changed = () => {};
    clearTimeout(timer);
    replays.dispose();
    host.remove();
  };
}

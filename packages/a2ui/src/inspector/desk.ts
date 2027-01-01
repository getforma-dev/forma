// What the tabs of the panel share. Each tab reads the log, or the live surfaces, when it is asked to, and keeps nothing of them.
import { readAt } from '../engine/data-model.js';
import { parsePointer } from '../engine/pointer.js';
import type { MessageProcessor } from '../engine/processor.js';
import type { SurfaceView } from '../renderer/mount.js';
import { aboutReport } from './explain.js';
import { bodyOf, valueOf, type Log, type LoggedReport, type LoggedRun } from './log.js';
import type { Drawn } from './meter.js';
import { button, cut, el, List, preview, rowsOf, Side, table, type Row, type Rows } from './parts.js';

export type TabName = 'Runs' | 'Events' | 'Messages' | 'Surfaces' | 'Data' | 'Problems' | 'Replay';

/** What the tabs share. */
export interface Desk {
  readonly log: Log;
  readonly processor: MessageProcessor;
  /** Whether the page gave its views, without which nothing on the page is counted. */
  readonly hasViews: boolean;
  view(surfaceId: string): SurfaceView | undefined;
  /** Why the page did not keep what a server drew of this surface, in the words that the console was given. Nothing if it kept it, or no server drew it. */
  notKept(surfaceId: string): string | undefined;
  /** The run that is looked at, or all of them. */
  run(): LoggedRun | undefined;
  /** Goes to a row of another tab. */
  go(tab: TabName, id: string): void;
  replay(run: LoggedRun | undefined): void;
  save(run: LoggedRun | undefined, isScrubbed: boolean): void;
}

export interface Tab {
  readonly element: HTMLElement;
  /** Called while the tab is in sight, and something has changed. */
  refresh(): void;
  /** Called when it is out of sight. A tab that shows something live lets go of it. */
  leave?(): void;
  choose?(id: string): void;
}

export const time = (ms: number): string => `${(ms / 1_000).toFixed(3)} s`.padStart(11);

/** Rows of what has a number. The numbers only grow, so one is found by halves. */
export const numbered = <T extends { readonly seq: number }>(items: readonly T[], rowOf: (item: T) => Row): Rows => ({
  ...rowsOf(items, ({ seq }) => String(seq), rowOf),
  find(id) {
    const seq = Number(id);
    let [low, high] = [0, items.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((items[middle] as T).seq < seq) low = middle + 1;
      else high = middle;
    }
    return items[low]?.seq === seq ? low : -1;
  },
});

/** A list beside what is said of the row that is chosen. */
export function split(tools: readonly Node[], list: List, side: Side): HTMLElement {
  return el('div', { class: 'tab' }, el('div', { class: 'tools' }, ...tools), el('div', { class: 'split' }, list.element, side.element));
}

export function select(label: string, changed: () => void): { readonly element: HTMLElement; readonly value: string; options(list: readonly (readonly [value: string, name: string])[]): void; clear(): void } {
  const field = el('select');
  field.addEventListener('change', changed);
  let from = '';
  return {
    element: el('label', {}, label, field),
    get value() { return field.value; },
    clear() { field.value = ''; },
    options(list) {
      const now = JSON.stringify(list);
      if (now === from) return;
      from = now;
      const { value } = field;
      field.replaceChildren(...list.map(([value, name]) => el('option', { value }, name)));
      if (list.some(each => each[0] === value)) field.value = value;
    },
  };
}

export const ofRun = <T extends { readonly seq: number }>({ log, run }: Desk, items: readonly T[]): readonly T[] => (run() ? items.filter(log.isOf(run())) : items);

export const countsOf = ({ built, changed, left, gone }: Drawn): string => `built ${built}, changed ${changed}, left alone ${left}${gone > 0 ? `, gone ${gone}` : ''}`;
/** What is wrong, in words, with the value that the message has at that place. */
export function aboutOne(desk: Desk, report: LoggedReport): HTMLElement {
  const { code, level, message, surfaceId, path, componentId, detail, step: seq, origin } = report;
  const step = desk.log.steps.find(seq);
  let there: string | undefined;
  if (step?.refused && path !== undefined && step.text !== undefined) try {
    there = preview(readAt(bodyOf(valueOf(step.text)) as Parameters<typeof readAt>[0], parsePointer(path)));
  } catch {
    // The path is one of the data.
  }
  return el('div', {},
    el('h2', {}, `${level === 'error' ? 'Error' : 'Warning'}: ${code}`), el('p', {}, cut(message, 2_000)), el('p', {}, aboutReport(code)),
    table([
      ['Surface', surfaceId], ['Component', componentId], ['Place', path], ['The message has there', there], ['Detail', detail],
      ['Caused by', { message: 'what the agent sent', renderer: 'the page\'s components and functions', host: 'a callback of the application' }[origin]],
    ]));
}

export const jump = (desk: Desk, tab: TabName, seq: number | undefined, label: string): Node | undefined =>
  (seq === undefined ? undefined : button(label, () => desk.go(tab, String(seq))));

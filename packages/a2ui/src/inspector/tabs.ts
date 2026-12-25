// The tabs of the panel. Each reads the log, or the live surfaces, when it is asked to, and keeps nothing of them.
import { untrack } from '@getforma/core';
import { readAt } from '../engine/data-model.js';
import { isObject } from '../engine/json.js';
import { parsePointer } from '../engine/pointer.js';
import type { MessageProcessor } from '../engine/processor.js';
import type { SurfaceModel } from '../engine/surface.js';
import type { SurfaceView } from '../renderer/mount.js';
import { aboutFailure, aboutReport, aboutStatus, aboutWarning } from './explain.js';
import { valueOf, type Log, type LoggedEvent, type LoggedReport, type LoggedRun, type LoggedStep } from './log.js';
import type { Drawn, Named } from './meter.js';
import { button, counted, cut, duration, el, List, preview, rowsOf, Side, size, table, Tree, type Row, type Rows } from './parts.js';
import { aboutState, readersOf, readingsOf, shownIn } from './surfaces.js';

export type TabName = 'Runs' | 'Events' | 'Messages' | 'Surfaces' | 'Data' | 'Problems' | 'Replay';

/** What the tabs share. */
export interface Desk {
  readonly log: Log;
  readonly processor: MessageProcessor;
  /** Whether the page gave its views, without which nothing on the page is counted. */
  readonly hasViews: boolean;
  view(surfaceId: string): SurfaceView | undefined;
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

const KINDS = ['createSurface', 'updateComponents', 'updateDataModel', 'deleteSurface'];
const time = (ms: number): string => `${(ms / 1_000).toFixed(3)} s`.padStart(11);

/** Rows of what has a number. The numbers only grow, so one is found by halves. */
const numbered = <T extends { readonly seq: number }>(items: readonly T[], rowOf: (item: T) => Row): Rows => ({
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
function split(tools: readonly Node[], list: List, side: Side): HTMLElement {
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

const ofRun = <T extends { readonly seq: number }>({ log, run }: Desk, items: readonly T[]): readonly T[] => (run() ? items.filter(log.isOf(run())) : items);

const kindOf = ({ text, end, by, surfaceId = '' }: LoggedStep): { readonly kind: string; readonly surfaceId: string } => {
  if (end) return { kind: end === 'complete' ? 'the run is complete' : 'the run broke off', surfaceId };
  if (text === undefined) return { kind: 'no JSON', surfaceId };
  // The start of a message says what it is. One of a megabyte is not read for it.
  const [, name = '', id] = /^\{(?:"version":"[^"]{0,20}",)?"(\w+)":\{(?:"surfaceId":("(?:[^"\\]|\\.)*"))?/.exec(text) ?? [];
  const kind = by === 'person' ? 'a person changed' : by === 'page' ? 'the page removed' : KINDS.includes(name) ? name : 'unknown';
  return { kind, surfaceId: id === undefined ? surfaceId : JSON.parse(id) as string };
};

export const countsOf = ({ built, changed, left, gone }: Drawn): string => `built ${built}, changed ${changed}, left alone ${left}${gone > 0 ? `, gone ${gone}` : ''}`;
const namesOf = (names: readonly Named[]): string => names.map(({ id, places }) => (places > 1 ? `${id} ×${places}` : id)).join(', ');

function outcomeOf({ log, hasViews }: Desk, step: LoggedStep): string {
  if (step.refused) {
    const report = log.reports.items.find(each => each.step === step.seq && each.level === 'error');
    return `REFUSED ${report ? `${report.path ? `at ${report.path} ` : ''}${report.code}` : ''}`;
  }
  if (!hasViews || step.by === 'person') return '';
  return step.drawn ? countsOf(step.drawn) : 'drawn at once with the next';
}

/** What is wrong, in words, with the value that the message has at that place. */
function aboutOne(desk: Desk, report: LoggedReport): HTMLElement {
  const { code, level, message, surfaceId, path, componentId, detail, step: seq, origin } = report;
  const step = desk.log.steps.find(seq);
  let there: string | undefined;
  if (step?.refused && path !== undefined && step.text !== undefined) try {
    const sent = valueOf(step.text);
    const body = isObject(sent) ? Object.values(sent).find(isObject) : undefined;
    there = preview(readAt(body as Parameters<typeof readAt>[0], parsePointer(path)));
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

const jump = (desk: Desk, tab: TabName, seq: number | undefined, label: string): Node | undefined =>
  (seq === undefined ? undefined : button(label, () => desk.go(tab, String(seq))));

// ── Runs ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The sentence beside the switch that leaves everything in an exported file. */
export const LEAVE_IN = 'The file then holds what people typed and what the agent said, as it was: names, addresses, messages, tokens. Do not commit it, and send it to nobody who may not see them.';

export function runsTab(desk: Desk): Tab {
  const { log } = desk;
  const side = new Side('The run');
  const list = new List({ label: 'Runs', choose: () => refresh() });
  const request = new Tree('The request');
  const isWhole = el('input', { type: 'checkbox' });
  const warning = el('p', {}, 'Stand-ins of the same length take the place of what people typed and what the agent said. Only names of the standards and of your catalogs, yes and no, and numbers of one digit stay.');
  const scrubbed = warning.textContent;
  isWhole.addEventListener('change', () => { warning.textContent = isWhole.checked ? LEAVE_IN : scrubbed; });
  const runOf = (): LoggedRun | undefined => log.runs.find(Number(list.chosen));
  const actions = el('div', {},
    el('div', { class: 'tools' }, button('Replay', () => desk.replay(runOf())), button('Export to a file', () => desk.save(runOf(), !isWhole.checked)), el('label', {}, isWhole, 'Leave everything in')), warning);

  const refresh = (): void => {
    const { items } = log.runs;
    list.chosen ??= 'all';
    list.show({
      count: items.length + 1,
      at: index => {
        const run = items[index - 1];
        if (run === undefined) return { cells: ['Everything that is kept'] };
        const { at, ended, status, id = '', bytes, events } = run;
        return { cells: [time(at), status.toUpperCase().padEnd(9), (ended === undefined ? '' : duration(ended - at)).padStart(10), counted(events, 'event').padStart(12), `${bytes.toLocaleString('en')} B`.padStart(13), id], ...(status !== 'finished' && status !== 'open' && { mark: 'bad' as const }) };
      },
      id: index => String(items[index - 1]?.seq ?? 'all'),
      find: id => (id === 'all' ? 0 : items.findIndex(({ seq }) => String(seq) === id) + 1 || -1),
    });
    const run = runOf();
    const steps = log.steps.items.filter(log.isOf(run));
    const sum = (of: 'built' | 'changed' | 'left'): string => steps.reduce((all, { drawn, end }) => all + (end ? 0 : drawn?.[of] ?? 0), 0).toLocaleString('en');
    const messages = steps.filter(({ end, by }) => !end && by === 'agent');
    const errors = log.reports.items.filter(log.isOf(run)).filter(({ level }) => level === 'error').length;
    const counters: readonly (readonly [string, string | undefined])[] = [
      ['Took', run?.ended === undefined ? undefined : duration(run.ended - run.at)], ['Received', run && `${run.bytes.toLocaleString('en')} B in ${counted(run.events, 'event')}`],
      ['Messages', `${messages.length.toLocaleString('en')}, ${messages.filter(({ refused }) => refused).length} refused`],
      ...(desk.hasViews ? [['Built anew', sum('built')], ['Changed in place', sum('changed')], ['Left alone', sum('left')]] as const : []),
      ['Errors', String(errors)],
    ];
    side.show([run?.seq, run?.status, run?.request?.length, run?.warnings.length, counters], () => {
      const { failure, warnings = [], request: sent } = run ?? {};
      return [
        el('h2', {}, run ? `Run ${cut(run.id ?? '')}` : 'Everything that is kept'), run && el('p', {}, aboutStatus(run.status)),
        failure && el('p', {}, `${cut(String(failure.message ?? ''), 1_000)} ${aboutFailure(failure)}`), failure && table(Object.entries(failure).map(([name, value]) => [name, String(value)])),
        table(counters), ...warnings.slice(0, 100).map(warning => el('p', {}, `Warning: ${warning}. ${aboutWarning(warning)}`)),
        sent && el('h2', {}, 'The request'), sent && request.show(valueOf(sent), run?.seq).list.element,
      ];
    });
  };
  const element = split([], list, side);
  element.append(actions);
  return { element, refresh, choose: id => list.choose(id) };
}

// ── Events ────────────────────────────────────────────────────────────────────────────────────────────────────────

export function eventsTab(desk: Desk): Tab {
  const { log } = desk;
  const side = new Side('The event');
  const tree = new Tree('The event as it came');
  const list = new List({ label: 'Events', choose: () => about() });
  const type = select('Type', () => refresh());
  const note = el('span');
  const about = (): void => {
    const event = log.events.find(Number(list.chosen));
    if (event === undefined) return side.none('Choose an event.');
    side.show(event.seq, () => {
      const run = log.runs.find(event.run);
      return [
        el('h2', {}, event.type), table([['Run', run?.id], ['After', run && duration(event.at - run.at)], ['Size', size(event.text)]]),
        jump(desk, 'Messages', log.steps.items.find(({ event: seq }) => seq === event.seq)?.seq, 'What it did to the surfaces'),
        tree.show(valueOf(event.text || 'null'), event.seq, ['/content', '/patch']).list.element,
      ];
    });
  };
  const refresh = (): void => {
    const run = desk.run();
    const { items, dropped } = log.events;
    type.options([['', 'All'], ...[...new Set(items.map(({ type }) => type))].sort().map(name => [name, name] as const)]);
    const wanted = type.value;
    const shown = run || wanted ? items.filter(event => (run === undefined || event.run === run.seq) && (wanted === '' || event.type === wanted)) : items;
    note.textContent = dropped > 0 ? `${counted(dropped, 'earlier event')} not kept.` : '';
    const starts = new Map(log.runs.items.map(({ seq, at }) => [seq, at]));
    list.show(numbered(shown, ({ at, run, type, text }: LoggedEvent) => ({
      cells: [`+${duration(at - (starts.get(run) ?? 0))}`.padStart(11), type.padEnd(22), size(text).padStart(10), text.slice(1, 300).replace(/"type":"[^"]*",?/, '')], ...(type === 'RUN_ERROR' && { mark: 'bad' }),
    })), log.runs.items.length === 0 ? 'No run yet. Give the inspector the client that your page calls run() on.' : 'No event.');
  };
  about();
  return { element: split([type.element, note], list, side), refresh, choose: id => list.choose(id) };
}

// ── Messages ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** Of the components that a message names, which were built anew, changed, or neither. */
function namedIn(message: unknown, { builtNames, changedNames }: Drawn): string | undefined {
  const body = isObject(message) ? Object.values(message).find(isObject) : undefined;
  if (!Array.isArray(body?.components)) return undefined;
  const has = (names: readonly Named[], id: unknown): boolean => names.some(name => name.id === id && name.surfaceId === body.surfaceId);
  const ids = body.components.flatMap(component => (isObject(component) && typeof component.id === 'string' ? [component.id] : []));
  const built = ids.filter(id => has(builtNames, id));
  const changed = ids.filter(id => !built.includes(id) && has(changedNames, id));
  return `${counted(ids.length, 'component')}: ${built.length} built anew, ${changed.length} changed in place, ${ids.length - built.length - changed.length} left alone or not in sight`;
}

export function messagesTab(desk: Desk): Tab {
  const { log } = desk;
  const side = new Side('The message');
  const tree = new Tree('The message as it came');
  const list = new List({ label: 'Messages', choose: () => about() });
  const note = el('span');
  const about = (): void => {
    const step = log.steps.find(Number(list.chosen));
    if (step === undefined) return side.none('Choose a message.');
    const call = log.steps.items.filter(({ call }) => call === step.call);
    const drawn = call.at(-1)?.drawn;
    const reports = log.reports.items.filter(({ step: seq }) => seq === step.seq);
    // A message is counted a moment after it came, and what a person types goes on.
    side.show([step.seq, step.text?.length, drawn, reports.length], () => {
      const message = valueOf(step.text);
      const { kind, surfaceId } = kindOf(step);
      return [
        el('h2', {}, `${kind} ${cut(surfaceId)}`), step.refused && el('p', {}, 'The page refused this message, so it changed nothing.'),
        ...reports.slice(0, 20).map(report => aboutOne(desk, report)),
        drawn && desk.hasViews && !step.refused && table([
          [call.length > 1 ? `The ${call.length} messages of this call` : 'It did', countsOf(drawn)], ['What it names', namedIn(message, drawn)],
          ['Built anew', namesOf(drawn.builtNames)], ['Changed in place', namesOf(drawn.changedNames)],
        ]),
        call.length > 1 && !step.refused && el('p', {}, 'The page drew these messages at once, so nothing on it tells which of them did what. The replay takes them one by one.'),
        jump(desk, 'Events', step.event, 'The event that carried it'),
        step.text !== undefined && tree.show(message, step.seq, ['/updateComponents', '/createSurface', '/updateDataModel', '/updateComponents/components', '/createSurface/components']).list.element,
      ];
    });
  };
  const refresh = (): void => {
    const { items, dropped } = log.steps;
    note.textContent = dropped > 0 ? `${counted(dropped, 'earlier message')} not kept. The replay begins with the surfaces that they made.` : '';
    list.show(numbered(ofRun(desk, items), step => {
      const { kind, surfaceId } = kindOf(step);
      return { cells: [time(step.at), kind.padEnd(20), cut(surfaceId, 24).padEnd(16), (step.text === undefined ? '' : size(step.text)).padStart(10), outcomeOf(desk, step)], ...(step.refused && { mark: 'bad' }) };
    }), 'No message yet.');
    about();
  };
  return { element: split([note], list, side), refresh, choose: id => list.choose(id) };
}

// ── Surfaces and their data ───────────────────────────────────────────────────────────────────────────────────────

function surfaceSelect(desk: Desk, changed: () => void): { readonly element: HTMLElement; now(): SurfaceModel | undefined } {
  const field = select('Surface', changed);
  return {
    element: field.element,
    now() {
      const ids = desk.processor.surfaceIds();
      field.options(ids.map(id => [id, cut(id, 60)]));
      return desk.processor.surface(field.value);
    },
  };
}

export function surfacesTab(desk: Desk): Tab {
  const side = new Side('The component');
  const tree = new Tree('The component as it was sent');
  let shown: ReturnType<typeof shownIn> = [];
  const list = new List({ label: 'Components', isTree: true, choose: () => about() });
  const surfaces = surfaceSelect(desk, () => { list.chosen = undefined; refresh(); });
  const note = el('span');
  const about = (): void => {
    const surface = surfaces.now();
    const at = shown[Number(list.chosen ?? -1)];
    if (surface === undefined || at === undefined) return side.none('Choose a component.');
    const definition = untrack(() => surface.component(at.id).definition());
    const readings = readingsOf(surface, at.id, at.scope).map(({ path, value, hint }) => [`Reads ${cut(path, 80)}`, hint ?? preview(value)] as const);
    side.show([surface.id, at, readings, definition], () => [
      el('h2', {}, `${at.type ?? '(no type)'} ${cut(at.id)}`), el('p', {}, aboutState(at.state)),
      table([['Row', at.index === undefined ? undefined : `${at.index} of a list, at ${at.scope}`], ...readings]),
      definition && tree.show(definition, `${surface.id} ${at.id}`).list.element,
    ]);
  };
  const refresh = (): void => {
    const surface = surfaces.now();
    shown = surface ? shownIn(surface, desk.view(surface.id)?.instances) : [];
    const absent = shown.filter(({ state }) => state !== 'resolved').length;
    note.textContent = surface ? `${counted(shown.length, 'component')}, ${absent} not on the page. Catalog: ${cut(surface.catalogId ?? 'none', 120)}` : '';
    list.show(rowsOf(shown.map((each, index) => ({ ...each, key: String(index) })), ({ key }) => key, ({ id, type = '?', state, index, level, scope }) => {
      // Asked for the rows in sight only: a value that never arrives is no error, and is what most often goes wrong.
      const nothing = surface && state === 'resolved' ? readingsOf(surface, id, scope).filter(({ hint }) => hint !== undefined).map(({ path }) => path) : [];
      return {
        level, cells: [`${type} ${cut(id, 80)}${index === undefined ? '' : ` [${index}]`}`, nothing.length > 0 ? `nothing at ${cut(nothing.join(', '), 100)}` : state === 'resolved' ? '' : state],
        ...((nothing.length > 0 || state !== 'resolved') && { mark: nothing.length > 0 || state === 'pending' ? 'quiet' : 'bad' }),
      };
    }), 'No surface.');
    about();
  };
  return {
    element: split([surfaces.element, note], list, side), refresh,
    leave() {
      shown = [];
      list.show(rowsOf([], String, () => ({ cells: [] })));
      side.none('');
      tree.show(undefined, undefined);
    },
  };
}

export function dataTab(desk: Desk): Tab {
  const side = new Side('The place in the data');
  const surfaces = surfaceSelect(desk, () => refresh());
  const tree = new Tree('Data', path => {
    const surface = surfaces.now();
    if (surface === undefined) return;
    const at = path.split('/…')[0] || '/';
    const readers = readersOf(surface, desk.view(surface.id)?.instances, at);
    side.show([surface.id, at, readers], () => [el('h2', {}, cut(at)), el('p', {}, readers.length === 0
      ? 'No component reads it. Compare the path with the "@path" of the component that was meant to show it.'
      : `Read by ${readers.slice(0, 50).map(id => cut(id, 60)).join(', ')}${readers.length > 50 ? ` and ${readers.length - 50} more` : ''}.`)]);
  });
  side.none('Choose a place in the data to see who reads it.');
  const refresh = (): void => {
    const surface = surfaces.now();
    tree.show(surface?.dataModel.get('/'), surface?.id);
  };
  return { element: split([surfaces.element], tree.list, side), refresh, leave: () => void tree.show(undefined, surfaces.now()?.id) };
}

// ── Problems ──────────────────────────────────────────────────────────────────────────────────────────────────────

interface Problem { readonly key: string; readonly at: number; readonly isError: boolean; readonly name: string; readonly said: string; readonly report?: LoggedReport; readonly run?: LoggedRun }

const FAILED = new Set(['failed', 'rejected', 'truncated', 'refused']);

/** How many errors there are, for the button that opens the panel. */
export const errorsIn = ({ reports, runs }: Log): number => reports.items.filter(({ level }) => level === 'error').length + runs.items.filter(({ status }) => FAILED.has(status)).length;

export function problemsTab(desk: Desk): Tab {
  const { log } = desk;
  const side = new Side('The problem');
  let problems: Problem[] = [];
  const list = new List({ label: 'Problems', choose: () => about() });
  const about = (): void => {
    const problem = problems.find(({ key }) => key === list.chosen);
    if (problem === undefined) return side.none('Choose a problem.');
    const { key, report, run, name, said } = problem;
    side.show(key, () => {
      if (report) {
        const step = log.steps.find(report.step);
        return [aboutOne(desk, report), jump(desk, 'Messages', step?.seq, step?.refused ? 'The message' : 'The last message before it')];
      }
      if (!run) return [];
      return [
        el('h2', {}, name), el('p', {}, cut(said, 2_000)), el('p', {}, key.startsWith('w') ? aboutWarning(said) : `${aboutStatus(run.status)} ${run.failure ? aboutFailure(run.failure) : ''}`),
        jump(desk, 'Runs', run.seq, 'The run'), jump(desk, 'Events', log.events.items.filter(event => event.run === run.seq).at(-1)?.seq, 'Its last event'),
      ];
    });
  };
  const refresh = (): void => {
    const only = desk.run();
    problems = [
      ...ofRun(desk, log.reports.items).map((report): Problem => ({ key: `r${report.seq}`, at: report.at, isError: report.level === 'error', name: report.code, said: [report.componentId, report.message].filter(Boolean).join('  '), report })),
      ...log.runs.items.filter(run => only === undefined || run === only).flatMap((run): Problem[] => [
        ...(FAILED.has(run.status) ? [{ key: `f${run.seq}`, at: run.ended ?? run.at, isError: true, name: `run ${run.status}`, said: String(run.failure?.message ?? aboutStatus(run.status)), run }] : []),
        ...run.warnings.map((said, index) => ({ key: `w${run.seq}:${index}`, at: run.ended ?? run.at, isError: false, name: 'run warning', said, run })),
      ]),
    ].sort((a, b) => a.at - b.at);
    list.chosen ??= problems[0]?.key;
    list.show(rowsOf(problems, ({ key }) => key, ({ at, isError, name, said }) => ({ cells: [time(at), isError ? 'ERROR  ' : 'warning', name.padEnd(25), cut(said, 400)], ...(isError && { mark: 'bad' }) })), 'Nothing went wrong.');
    about();
  };
  return { element: split([], list, side), refresh, choose: id => list.choose(id) };
}

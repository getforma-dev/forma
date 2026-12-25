// The A2UI messages, with what became of each.
import { isObject } from '../engine/json.js';
import { aboutOne, countsOf, jump, numbered, ofRun, split, time, type Desk, type Tab } from './desk.js';
import { valueOf, type LoggedStep } from './log.js';
import type { Drawn, Named } from './meter.js';
import { counted, cut, el, List, Side, size, table, Tree } from './parts.js';

const KINDS = ['createSurface', 'updateComponents', 'updateDataModel', 'deleteSurface'];
const kindOf = ({ text, end, by, surfaceId = '' }: LoggedStep): { readonly kind: string; readonly surfaceId: string } => {
  if (end) return { kind: end === 'complete' ? 'the run is complete' : 'the run broke off', surfaceId };
  if (text === undefined) return { kind: 'no JSON', surfaceId };
  // The start of a message says what it is. One of a megabyte is not read for it.
  const [, name = '', id] = /^\{(?:"version":"[^"]{0,20}",)?"(\w+)":\{(?:"surfaceId":("(?:[^"\\]|\\.)*"))?/.exec(text) ?? [];
  const kind = by === 'person' ? 'a person changed' : by === 'page' ? 'the page removed' : KINDS.includes(name) ? name : 'unknown';
  return { kind, surfaceId: id === undefined ? surfaceId : JSON.parse(id) as string };
};

const namesOf = (names: readonly Named[]): string => names.map(({ id, places }) => (places > 1 ? `${id} ×${places}` : id)).join(', ');

function outcomeOf({ log, hasViews }: Desk, step: LoggedStep): string {
  if (step.refused) {
    const report = log.reports.items.find(each => each.step === step.seq && each.level === 'error');
    return `REFUSED ${report ? `${report.path ? `at ${report.path} ` : ''}${report.code}` : ''}`;
  }
  if (!hasViews || step.by === 'person') return '';
  return step.drawn ? countsOf(step.drawn) : 'drawn at once with the next';
}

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

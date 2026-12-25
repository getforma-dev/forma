// The events as they came.
import { jump, numbered, select, split, type Desk, type Tab } from './desk.js';
import { valueOf, type LoggedEvent } from './log.js';
import { counted, duration, el, List, Side, size, table, Tree } from './parts.js';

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
        tree.show(valueOf(event.text || 'null'), event.seq, ['/content', '/patch', '/metadata', '/metadata/forma']).list.element,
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

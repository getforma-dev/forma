// The runs, what each did in numbers, and the two things that can be done with one: replay it and export it.
import { split, time, type Desk, type Tab } from './desk.js';
import { aboutFailure, aboutStatus, aboutWarning } from './explain.js';
import { valueOf, type LoggedRun } from './log.js';
import { button, counted, cut, duration, el, List, Side, table, Tree } from './parts.js';

/** The sentence beside the switch that leaves everything in an exported file. */
const LEAVE_IN = 'The file then holds what people typed and what the agent said, as it was: names, addresses, messages, tokens. Do not commit it, and send it to nobody who may not see them.';

export function runsTab(desk: Desk): Tab {
  const { log } = desk;
  const side = new Side('The run');
  const list = new List({ label: 'Runs', choose: () => refresh() });
  const request = new Tree('The request');
  const isWhole = el('input', { type: 'checkbox' });
  const warning = el('p', {}, 'Stand-ins of the same length take the place of what people typed and what the agent said. Only names of the standards and of your catalogs, yes and no, numbers of one digit, and the places of items in a list stay.');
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
    side.show([run?.seq, run?.status, run?.text?.length, run?.warnings.length, counters], () => {
      const { failure, warnings = [], text: sent } = run ?? {};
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

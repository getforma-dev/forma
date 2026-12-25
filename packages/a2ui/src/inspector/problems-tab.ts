// Everything that went wrong, with what it means.
import { aboutOne, jump, ofRun, split, time, type Desk, type Tab } from './desk.js';
import { aboutFailure, aboutStatus, aboutWarning } from './explain.js';
import type { Log, LoggedReport, LoggedRun } from './log.js';
import { cut, el, List, rowsOf, Side } from './parts.js';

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

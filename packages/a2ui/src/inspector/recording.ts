// A recording: what a page was given, as JSON that a file can hold. It is made of a log, and read back from a file.
import { check, type Schema } from '../../../shared/check.js';
import type { Action } from './engine.js';
import { actionOf, valueOf, type Log, type LoggedReport, type LoggedRun } from './log.js';
import type { Drawn } from './meter.js';

export interface RecordedStep extends Action {
  /** Milliseconds since the recording began. */
  readonly at: number;
  /** Steps of one number were drawn at once. */
  readonly call: number;
  /** Calls of one number followed each other at once, as those for the events of one part of a stream do. */
  readonly turn: number;
  readonly by: 'agent' | 'person' | 'page';
  /** On the last step of a call, what that call did to the page. */
  readonly drawn?: Drawn;
}

export interface RecordedRun {
  readonly id?: string;
  readonly at: number;
  readonly ended?: number;
  readonly status: string;
  readonly failure?: Readonly<Record<string, unknown>>;
  readonly warnings: readonly string[];
  readonly request?: unknown;
  readonly bytes: number;
  readonly events: readonly { readonly at: number; readonly event: unknown }[];
  /** Events that came before these and were not kept. */
  readonly missing: number;
}

export type RecordedReport = Omit<LoggedReport, 'seq' | 'step'> & {
  /** The step it is about, counted from 0. */
  readonly step?: number;
};

export interface Recording {
  readonly format: 'forma-a2ui-recording';
  readonly version: 1;
  /** Whether stand-ins are in the place of everything that a person or an agent wrote. */
  readonly scrubbed: boolean;
  /** The page's clock at the start, its language and its time zone: what a date in a surface depends on. */
  readonly startedAt: string;
  readonly locale?: string;
  readonly timeZone?: string;
  /** The catalogs the page was built with, by id. */
  readonly catalogs: readonly string[];
  /** What the page called each surface. */
  readonly labels: readonly { readonly surfaceId: string; readonly label: string }[];
  /** What brings an empty page to where the recording begins. */
  readonly before: readonly Action[];
  readonly steps: readonly RecordedStep[];
  readonly runs: readonly RecordedRun[];
  readonly reports: readonly RecordedReport[];
}

export interface Origin { readonly catalogs: readonly string[]; readonly locale?: string; readonly timeZone?: string }

/** Everything that is kept, or one run with all that came before the next one. `fold` is as in `Log`. */
export function recordingOf(log: Log, origin: Origin, fold: (actions: readonly Action[]) => readonly Action[], only?: LoggedRun): Recording {
  const isIn = log.isOf(only);
  const steps = log.steps.items.filter(isIn);
  const earlier = only ? log.steps.items.filter(({ seq }) => seq < only.seq) : [];
  const places = new Map(steps.map(({ seq }, index) => [seq, index]));
  const begin = only?.at ?? 0;
  const since = (at: number): number => Math.round((at - begin) * 10) / 10;
  return JSON.parse(JSON.stringify({
    format: 'forma-a2ui-recording', version: 1, scrubbed: false, startedAt: new Date(log.startedAt + begin).toISOString(), ...origin,
    labels: [...log.labels].map(([surfaceId, label]) => ({ surfaceId, label })),
    before: earlier.length > 0 ? fold([...log.before, ...earlier.map(actionOf)]) : log.before,
    steps: steps.map(step => ({ at: since(step.at), call: step.call, turn: step.turn, by: step.by, ...actionOf(step), drawn: step.drawn })),
    runs: log.runs.items.filter(isIn).map(({ seq, id, at, ended, status, failure, warnings, request, bytes, events: count }) => {
      const events = log.events.items.filter(({ run }) => run === seq);
      return {
        id, at: since(at), ended: ended === undefined ? undefined : since(ended), status, failure, warnings, request: request ? valueOf(request) : undefined, bytes,
        events: events.map(({ at, text }) => ({ at: since(at), event: valueOf(text || 'null') })), missing: count - events.length,
      };
    }),
    reports: log.reports.items.filter(isIn).map(({ seq: _, step, at, ...report }) => ({ ...report, at: since(at), step: step === undefined ? undefined : places.get(step) })),
  } satisfies { readonly [name in keyof Recording]: unknown })) as Recording;
}

/** What a file must hold to be read, as a table for `check`. More may be in it. */
const TABLE: Schema = [
  /* 0 */ { p: { format: 'forma-a2ui-recording', version: 5, scrubbed: 2, startedAt: 1, catalogs: 4, labels: 6, before: 8, steps: 10, runs: 12, reports: 14, locale: 1, timeZone: 1 }, q: 10 },
  /* 1 */ { t: 'string' },
  /* 2 */ { t: 'boolean' },
  /* 3 */ { t: 'number' },
  /* 4 */ { t: 'array', i: 1 },
  /* 5 */ { v: [1] },
  /* 6 */ { t: 'array', i: 7 },
  /* 7 */ { p: { surfaceId: 1, label: 1 }, q: 2 },
  /* 8 */ { t: 'array', i: 9 },
  /* 9 */ { p: { end: 16, surfaceId: 1, refused: 2 }, q: 0 },
  /* 10 */ { t: 'array', i: 11 },
  /* 11 */ { p: { at: 3, call: 3, turn: 3, by: 17, end: 16, surfaceId: 1, refused: 2, drawn: 18 }, q: 4 },
  /* 12 */ { t: 'array', i: 13 },
  /* 13 */ { p: { at: 3, status: 1, warnings: 4, bytes: 3, events: 20, missing: 3, id: 1, ended: 3, failure: 21 }, q: 6 },
  /* 14 */ { t: 'array', i: 15 },
  /* 15 */ { p: { at: 3, code: 1, level: 1, origin: 1, message: 1, surfaceId: 1, step: 3, path: 1, componentId: 1, detail: 1 }, q: 6 },
  /* 16 */ { v: ['complete', 'settle'] },
  /* 17 */ { v: ['agent', 'person', 'page'] },
  /* 18 */ { p: { built: 3, changed: 3, left: 3, gone: 3, builtNames: 19, changedNames: 19 }, q: 6 },
  /* 19 */ { t: 'array', i: 23 },
  /* 20 */ { t: 'array', i: 22 },
  /* 21 */ { t: 'object' },
  /* 22 */ { p: { at: 3 }, q: 1 },
  /* 23 */ { p: { surfaceId: 1, id: 1, places: 3 }, q: 3 },
];

/** The recording in the text of a file. Throws a TypeError that says what is wrong with any other text. */
export function readRecording(text: string): Recording {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new TypeError('This is no recording: it is not JSON.');
  }
  const [issue] = check(TABLE, 0, value, 1);
  if (issue) throw new TypeError(`This is no recording that can be read: ${issue.path || 'the whole of it'} is ${issue.kind === 'missing' ? 'missing' : 'not right'}.`);
  return value as Recording;
}

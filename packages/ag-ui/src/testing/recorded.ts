// The runs in a file that the inspector of `@getforma/a2ui` exported, as answers for `scriptAgent`.
import { check, type Schema } from '../../../shared/check.js';
import type { Event as AgUiEvent, RunAgentInput } from '../generated/types.js';
import { cut, hang, refuse, type Answer, type Step } from './agent.js';

/** What of a run is needed here. The whole format is in packages/a2ui/src/inspector/recording.ts. */
interface RecordedRun {
  readonly status: string;
  readonly failure?: { readonly kind?: unknown; readonly status?: number; readonly code?: string; readonly message?: string };
  readonly request?: RunAgentInput;
  readonly events: readonly { readonly event: AgUiEvent }[];
  readonly missing: number;
}

const TABLE: Schema = [
  /* 0 */ { p: { format: 'forma-a2ui-recording', version: 1, runs: 2 }, q: 3 },
  /* 1 */ { v: [1] },
  /* 2 */ { t: 'array', i: 3 },
  /* 3 */ { p: { status: 4, events: 5, missing: 9, request: 8, failure: 10 }, q: 3 },
  /* 4 */ { t: 'string' },
  /* 5 */ { t: 'array', i: 6 },
  /* 6 */ { p: { event: 7 }, q: 1 },
  /* 7 */ { p: { type: 4 }, q: 1 },
  /* 8 */ { p: { threadId: 4, runId: 4 }, q: 2 },
  /* 9 */ { t: 'number' },
  /* 10 */ { p: { status: 9, code: 4, message: 4 }, q: 0 },
];

/**
 * The answers that the page got while the inspector of `@getforma/a2ui` watched it, one for each request it sent. `text`
 * is the file that the inspector exported. They come without the time that was between their events. Throws a TypeError
 * for any other file, and for one that has not kept all of the events.
 */
export function recordedAnswers(text: string): Answer[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new TypeError('This is no recording: it is not JSON.');
  }
  const [issue] = check(TABLE, 0, value, 1);
  if (issue) throw new TypeError(`This is no recording that can be read: ${issue.path || 'the whole of it'} is ${issue.kind === 'missing' ? 'missing' : 'not right'}.`);
  const { runs } = value as { readonly runs: readonly RecordedRun[] };
  // One without a request was refused by the page itself, and nothing was sent.
  return runs.flatMap((run, index) => (run.request ? [answerOf(run, run.request, index)] : []));
}

function answerOf({ status, failure, events, missing }: RecordedRun, sent: RunAgentInput, index: number): Answer {
  if (missing > 0) throw new TypeError(`This recording is not whole: ${missing} events of /runs/${index} were not kept.`);
  if (failure?.kind === 'http') return refuse(failure.status ?? 500, failure.code ?? '', failure.message);
  if (events.length === 0 && failure?.kind === 'network') return () => { throw new TypeError(failure.message); };
  const isOver = status === 'finished' || status === 'failed';
  // The page waited for more when it was stopped, when its patience ended, and when the file was made in the middle of a run.
  const end = isOver ? [] : [status === 'aborted' || status === 'open' || failure?.kind === 'timeout' ? hang : cut];
  // A run has another id each time, and what the page finds in the answer has to be its own.
  return ({ threadId, runId }) => [
    ...events.map(({ event }): Step => {
      if (event.type !== 'RUN_STARTED' && event.type !== 'RUN_FINISHED') return event;
      return { ...event, threadId: event.threadId === sent.threadId ? threadId : event.threadId, runId: event.runId === sent.runId ? runId : event.runId };
    }),
    ...end,
  ];
}

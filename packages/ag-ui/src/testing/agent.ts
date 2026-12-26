// An agent that a test writes down: what it answers to each request of the page, and when.
import type { Event as AgUiEvent, RunAgentInput, RunFinishedEvent, RunStartedEvent, TextMessageContentEvent, TextMessageEndEvent, TextMessageStartEvent } from '../generated/types.js';

type WithoutIds<E extends { threadId: string; runId: string }> = Omit<E, 'threadId' | 'runId'> & Partial<Pick<E, 'threadId' | 'runId'>>;

/** What an agent does next: it sends an event, or one of `pause`, `cut` and `hang`. The start and the end of a run get the ids of the request if they have none. */
export type ScriptStep = Exclude<AgUiEvent, RunStartedEvent | RunFinishedEvent> | WithoutIds<RunStartedEvent> | WithoutIds<RunFinishedEvent> | Wire;
type Wire = { readonly wire: 'pause'; readonly ms: number } | { readonly wire: 'cut' } | { readonly wire: 'hang' };

/**
 * The steps of one answer. They are what lies between the start and the end of a run, which are added. A list that
 * begins with `RUN_STARTED` is the whole of it, and goes out as it stands. An async generator is always put into a run.
 */
export type Script = Iterable<ScriptStep> | AsyncIterable<ScriptStep>;

/** The answer to one request, or what makes it of the request. One that throws is a connection that was never made. */
export type Answer = Script | Response | ((request: RunAgentInput) => Script | Response | Promise<Script | Response>);

export interface ScriptedAgent {
  /** Give this to `createAgUiClient` as `fetch`, or put it in place of the page's own. */
  readonly fetch: typeof fetch;
  /** Each request so far, as the page sent it. */
  readonly requests: readonly RunAgentInput[];
  /** How many answers the page is still reading. */
  readonly open: number;
  /** Adds answers for the requests that come next. */
  answer(...more: Answer[]): void;
}

/** The agent says nothing for so long. It waits with `setTimeout`, so the clock of your test runner moves it: a little further than the pause, because the reader waits a turn after it. */
export const pause = (ms: number): ScriptStep => ({ wire: 'pause', ms });
/** The connection is lost here. */
export const cut: ScriptStep = { wire: 'cut' };
/** Nothing more comes, and the connection stays open until the page lets go of it. */
export const hang: ScriptStep = { wire: 'hang' };

/** A whole message of the agent, in as many pieces as there are texts. */
export const message = (messageId: string, ...texts: string[]): [TextMessageStartEvent, ...TextMessageContentEvent[], TextMessageEndEvent] => [
  { type: 'TEXT_MESSAGE_START', messageId },
  ...texts.map((delta): TextMessageContentEvent => ({ type: 'TEXT_MESSAGE_CONTENT', messageId, delta })),
  { type: 'TEXT_MESSAGE_END', messageId },
];

/** A server that starts no run, and says why as `forma-ag-ui` does. */
export const refuse = (status: number, code: string, error = 'The request was refused.'): Response =>
  new Response(JSON.stringify({ error, code }), { status, headers: { 'Content-Type': 'application/json' } });

/** An agent that gives the first answer to the first request, the second to the second, and so on. */
export function scriptAgent(...answers: Answer[]): ScriptedAgent {
  const requests: RunAgentInput[] = [];
  let open = 0;
  return {
    requests,
    get open() { return open; },
    answer(...more) { answers.push(...more); },
    async fetch(url, init) {
      const signal = init?.signal;
      // It was given up before it went out, so the agent hears nothing of it.
      signal?.throwIfAborted();
      const request = requestIn(init?.body);
      if (request === undefined) throw new Error(`the scripted agent was asked for something that is no run: ${init?.method ?? 'GET'} ${url instanceof Request ? url.url : String(url)}`);
      requests.push(request);
      const next = answers.shift();
      if (next === undefined) throw new Error(`the script has no answer to request ${requests.length} of the page (run "${request.runId}")`);
      const answer = typeof next === 'function' ? await untilGivenUp(async () => next(request), signal) : next;
      if (answer instanceof Response) return answer;
      open += 1;
      return new Response(play(whole(request, answer), signal, () => { open -= 1; }), { headers: { 'Content-Type': 'text/event-stream' } });
    },
  };
}

/** What `work` gives, or the reason of the signal as soon as the request is given up, whatever `work` still does. */
function untilGivenUp<T>(work: () => Promise<T>, signal: AbortSignal | null | undefined): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = (): void => reject(signal?.reason);
    signal?.addEventListener('abort', abort);
    void work().then(resolve, reject).finally(() => signal?.removeEventListener('abort', abort));
  });
}

/** The page may ask for other things with the same `fetch`. */
function requestIn(body: unknown): RunAgentInput | undefined {
  try {
    const request = JSON.parse(String(body)) as Partial<RunAgentInput> | null;
    return typeof request?.threadId === 'string' && typeof request.runId === 'string' ? request as RunAgentInput : undefined;
  } catch {
    return undefined;
  }
}

/** The steps with the start and the end of the run, and with the ids of the request. */
async function* whole({ threadId, runId }: RunAgentInput, script: Script): AsyncGenerator<ScriptStep> {
  const start: ScriptStep = { type: 'RUN_STARTED', threadId, runId };
  let isWhole: boolean | undefined;
  let isOver = false;
  // Whoever thinks before the first step has said that the run began.
  if (Symbol.asyncIterator in script) {
    isWhole = false;
    yield start;
  }
  for await (const step of script) {
    const type = 'type' in step ? step.type : undefined;
    if (isWhole === undefined) {
      isWhole = type === 'RUN_STARTED';
      if (!isWhole) yield start;
    }
    yield type === 'RUN_STARTED' || type === 'RUN_FINISHED' ? { threadId, runId, ...step } as ScriptStep : step;
    isOver = type === 'RUN_FINISHED' || type === 'RUN_ERROR';
  }
  if (isWhole === undefined) yield start;
  if (!isWhole && !isOver) yield { type: 'RUN_FINISHED', threadId, runId };
}

/** The bytes of the steps, as a server sends them. `left` is called once, when nobody reads or sends any more. */
function play(steps: AsyncGenerator<ScriptStep>, signal: AbortSignal | null | undefined, left: () => void): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let leave = (): void => undefined;
  const gone = new Promise<void>(resolve => { leave = resolve; });
  let isOver = false;
  const over = (): void => {
    if (isOver) return;
    isOver = true;
    left();
    leave();
  };
  return new ReadableStream({
    // As a browser does for a request that is given up.
    start(out) {
      const abort = (): void => { if (!isOver) { over(); out.error(signal?.reason); } };
      if (signal?.aborted) abort();
      signal?.addEventListener('abort', abort, { once: true });
      void gone.then(() => signal?.removeEventListener('abort', abort));
    },
    async pull(out) {
      try {
        // Until there is something to read: a pull that gives nothing is not asked again.
        for (;;) {
          const { done, value } = await steps.next();
          if (isOver) return;
          if (done) {
            over();
            return out.close();
          }
          if (!('wire' in value)) return out.enqueue(encoder.encode(`data: ${JSON.stringify(value)}\n\n`));
          if (value.wire === 'cut') throw new TypeError('the connection was lost');
          let timer: ReturnType<typeof setTimeout> | undefined;
          await Promise.race([gone, new Promise<void>(resolve => { if (value.wire === 'pause') timer = setTimeout(resolve, value.ms); })]);
          clearTimeout(timer);
        }
      } catch (error) {
        if (isOver) return;
        over();
        out.error(error);
      }
    },
    cancel: over,
  });
}

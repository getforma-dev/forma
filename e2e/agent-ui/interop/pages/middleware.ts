// The other side of a conversation: CopilotKit's A2UI middleware over an agent of a few lines, both in the page, because
// no code of theirs runs in Node here. What comes out is encoded by the official encoder and handed to our reader as the
// body of a response, so our side reads the bytes that a server with that middleware sends.
import { AbstractAgent, EventType, type BaseEvent, type RunAgentInput } from '@ag-ui/client';
import { EventEncoder } from '@ag-ui/encoder';
import { A2UIMiddleware, type A2UIMiddlewareConfig } from '@ag-ui/a2ui-middleware';
import { from, type Observable } from 'rxjs';

type Script = (input: RunAgentInput) => Iterable<BaseEvent | Record<string, unknown>>;
/** An agent that sends what a script says, each event in a task of its own, as over a network. */
class Scripted extends AbstractAgent {
  constructor(private readonly script: Script) { super(); }
  run(input: RunAgentInput): Observable<BaseEvent> {
    const { script } = this;
    return from((async function* () {
      for (const event of script(input)) {
        await new Promise(resolve => setTimeout(resolve));
        yield event as BaseEvent;
      }
    })());
  }
  clone(): Scripted { return new Scripted(this.script); }
}

/** A call of the tool that the middleware gives to an agent, with its arguments in pieces, as a model writes them. */
function* call(toolCallId: string, args: object, pieces = 12) {
  const text = JSON.stringify(args);
  const size = Math.ceil(text.length / pieces);
  yield { type: EventType.TOOL_CALL_START, toolCallId, toolCallName: 'render_a2ui' };
  for (let at = 0; at < text.length; at += size) yield { type: EventType.TOOL_CALL_ARGS, toolCallId, delta: text.slice(at, at + size) };
  yield { type: EventType.TOOL_CALL_END, toolCallId };
}

const components = [
  { id: 'root', component: 'Column', children: ['title', 'lines', 'note', 'order'] },
  { id: 'title', component: 'Text', text: { '@path': '/title' } },
  { id: 'lines', component: 'List', children: { componentId: 'line', path: '/lines' } },
  { id: 'line', component: 'Text', text: { '@path': 'name' } },
  { id: 'note', component: 'TextField', label: 'Note', value: { '@path': '/note' } },
  { id: 'order', component: 'Button', child: 'order_label', action: { event: { name: 'order', context: { note: { '@path': '/note' } } } } },
  { id: 'order_label', component: 'Text', text: 'Order' },
];

/** A bakery. It draws a list with its first answer, and with the next one what was ordered. */
export function* bakery(input: RunAgentInput) {
  const { threadId, runId, messages } = input;
  yield { type: EventType.RUN_STARTED, threadId, runId };
  const last = messages.at(-1);
  const isAnswered = last?.role === 'tool';
  const pressed = last?.role === 'user' && /"name":"order"/.test(String(last.content)) ? /"note":"([^"]*)"/.exec(String(last.content))?.[1] : undefined;
  if (!isAnswered && pressed === undefined) {
    yield* call(`draw-${runId}`, { surfaceId: 'bread', components, data: { title: 'Bread for Saturday', lines: [{ name: 'Rye' }, { name: 'Spelt' }], note: 'sliced' } });
  } else if (!isAnswered) {
    yield* call(`draw-${runId}`, { surfaceId: 'bread', components, data: { title: `Ordered: ${pressed}`, lines: [{ name: 'Rye' }], note: '' } });
  }
  yield { type: EventType.RUN_FINISHED, threadId, runId };
}

const encoder = new EventEncoder();
/** What a page asks, and the events that it was answered with, for the test. */
const seen: { requests: RunAgentInput[]; events: BaseEvent[] } = { requests: [], events: [] };
const serve = (script: Script, config: A2UIMiddlewareConfig = { injectA2UITool: true }) => async (_url: unknown, init: RequestInit): Promise<Response> => {
  const input = JSON.parse(String(init.body)) as RunAgentInput;
  seen.requests.push(input);
  const events = new A2UIMiddleware(config).run(input, new Scripted(script));
  let reading: { unsubscribe(): void };
  const body = new ReadableStream<Uint8Array>({
    start(out) {
      reading = events.subscribe({
        next(event) { seen.events.push(event); out.enqueue(new TextEncoder().encode(encoder.encodeSSE(event))); },
        error(error) { out.error(error); },
        complete() { out.close(); },
      });
    },
    cancel() { reading.unsubscribe(); },
  });
  return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
};
Object.assign(globalThis, { theirs: { serve, seen, bakery, recorded: (events: object[]) => () => events } });

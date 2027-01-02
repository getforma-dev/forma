// The page's half of a conversation, as somebody writes it who draws with a renderer that is not ours: the official
// AG-UI client, with the A2UI that it brings handed to the renderer, and a press handed to the next request.
import { HttpAgent, type Message } from '@ag-ui/client';

export type A2ui = Record<string, any>;
export interface Renderer {
  /** Takes messages of A2UI. */
  process(messages: A2ui[]): void;
  isLive(surfaceId: string): boolean;
  /** What a page says with each request: what it can draw, and what stands in the fields of the surfaces that return it. */
  says(): { context?: { description: string; value: string }[]; a2ui?: { a2uiRendererCapabilities?: object; a2uiRendererDataModel?: object } };
}

const surfacesIn = (messages: A2ui[]): string[] => messages.flatMap(({ createSurface }) => createSurface?.surfaceId ?? []);

/** Joins the two. What it returns is for the test: what was pressed, what went wrong, and the ways to ask for a run. */
export function connect(renderer: Renderer) {
  const agent = new HttpAgent({ url: '/agent' });
  const handed = new Map<string, A2ui[]>();
  const presses: A2ui[] = [];
  const problems: string[] = [];
  /** Which of our marks were on the wire: a page that is not ours passes over them. */
  const marks = new Set<string>();
  const saysNothing = location.search === '?silent';

  /** An activity is a list of messages. What it gained goes to the renderer. A list that is another one is drawn anew. */
  const draw = (messages: readonly Message[]): void => {
    for (const message of messages) {
      if (message.role !== 'activity' || message.activityType !== 'a2ui-surface') continue;
      const now: A2ui[] = message.content.a2ui_operations ?? [];
      const before = handed.get(message.id) ?? [];
      const hasGrown = before.every((each, at) => JSON.stringify(each) === JSON.stringify(now[at]));
      handed.set(message.id, structuredClone(now));
      try {
        if (!hasGrown) for (const surfaceId of new Set([...surfacesIn(before), ...surfacesIn(now)])) {
          if (renderer.isLive(surfaceId)) renderer.process([{ version: '1.0', deleteSurface: { surfaceId } }]);
        }
        const added = hasGrown ? now.slice(before.length) : now;
        if (added.length > 0) renderer.process(structuredClone(added));
      } catch (error) { problems.push(String(error)); }
    }
  };

  const run = async (asks: { action?: A2ui; resume?: any[] } = {}) => {
    const { context, a2ui } = saysNothing ? {} : renderer.says();
    let end: unknown;
    await agent.runAgent({
      runId: crypto.randomUUID(), ...(context && { context }), ...(asks.resume && { resume: asks.resume }),
      forwardedProps: {
        ...(asks.action && { a2uiAction: { userAction: asks.action } }),
        // A2UI gives these objects their names and leaves their place to the transport. A server of Forma reads them here.
        ...(a2ui && { forma: { a2ui: { version: 1, ...a2ui } } }),
      },
    }, {
      onEvent: ({ event }) => { for (const mark of Object.keys((event.metadata?.forma ?? {}) as object)) marks.add(mark); },
      onMessagesChanged: ({ messages }) => draw(messages),
      onRunFinishedEvent: ({ event }) => { end = event.outcome ?? { type: 'success' }; },
      onRunErrorEvent: ({ event }) => { end = { code: event.code, message: event.message }; },
      onCustomEvent: ({ event }) => { problems.push(`${event.name} ${JSON.stringify(event.value)}`); },
      onRunFailed: ({ error }) => { end = { failed: String(error) }; },
    }).catch(error => { end ??= { failed: String(error) }; });
    return end;
  };

  let pressed: Promise<unknown> = Promise.resolve();
  return {
    presses, problems, marks: () => [...marks], run, draw: (messages: A2ui[]) => renderer.process(messages),
    /** The handler of the renderer. `settled` waits for the run of the last press. */
    press(action: A2ui) { presses.push(structuredClone(action)); pressed = run({ action }); },
    settled: () => pressed,
    async open(threadId: string) { agent.threadId = threadId; return run(); },
    say(content: string) { agent.addMessage({ id: crypto.randomUUID(), role: 'user', content }); return run(); },
    answer: (payload: unknown) => run({ resume: agent.pendingInterrupts.map(({ id }) => ({ interruptId: id, status: 'resolved', payload })) }),
    asked: () => agent.pendingInterrupts.map(({ message }) => message),
    heard: () => agent.messages.filter(({ role }) => role === 'assistant').map(({ content }) => content),
  };
}

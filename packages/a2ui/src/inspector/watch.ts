// Listens to a page's client, engine and surfaces, and writes down what it hears. It puts a function of its own before
// four of theirs, on these objects alone, and each of them passes everything on as it came. What it does itself can
// not throw into the page, reads no signal that an effect of the page would then follow, and is taken back by `stop`.
// Verified by: packages/a2ui/e2e/inspector.spec.ts > "a page behaves the same with the inspector and without it"
import { untrack } from '@getforma/core';
import type { A2uiReport } from '../engine/errors.js';
import { isObject } from '../engine/json.js';
import type { MessageProcessor } from '../engine/processor.js';
import type { SurfaceModel } from '../engine/surface.js';
import { stateOf } from './engine.js';
import { bodyOf, textOf, valueOf, type Log, type LoggedRun, type LoggedStep } from './log.js';
import { Meter, type FrameOf } from './meter.js';

/** The part of `AgUiClient` that is read. By its shape, so that a page without `@getforma/ag-ui` needs none of its types. */
export interface InspectedClient {
  readonly store: { status(): string; warnings(): string[] };
  run(request: never, hooks?: never): Promise<unknown>;
}

interface Hooks { onRequest?(input: unknown): void; onEvent?(event: unknown): void; onBytes?(total: number): void }

/** Characters of a sentence, a path or an id in a report. An agent chooses what is in them, and a thousand reports are kept. */
const LONGEST = 4_000;
const short = (text: string): string => text.slice(0, LONGEST);

/** What the inspector does for itself. If it fails, the page goes on. */
function quietly(work: () => void): void {
  try {
    untrack(work);
  } catch (error) {
    globalThis.reportError?.(error);
  }
}

/** Puts `ours` before a method of one object. Gives the way back, after which it passes on everything, also where someone has put another function before it. */
function around<A extends unknown[], R>(target: object, name: string, ours: (original: (...args: A) => R, args: A) => R): () => void {
  const had = Object.getOwnPropertyDescriptor(target, name);
  const original = Reflect.get(target, name) as (this: unknown, ...args: A) => R;
  let isOn = true;
  const replacement = function (this: unknown, ...args: A): R {
    const pass = (...args: A): R => original.apply(this, args);
    return isOn ? ours(pass, args) : pass(...args);
  };
  Reflect.defineProperty(target, name, { value: replacement, configurable: true, writable: true, enumerable: had?.enumerable ?? false });
  return () => {
    isOn = false;
    if (Reflect.get(target, name) !== replacement) return;
    if (had) Reflect.defineProperty(target, name, had);
    else Reflect.deleteProperty(target, name);
  };
}

function lastOf<T>(items: readonly T[], isIt: (item: T) => boolean): T | undefined {
  for (let index = items.length - 1; index >= 0; index -= 1) if (isIt(items[index] as T)) return items[index];
  return undefined;
}

const textOfDetail = (detail: unknown): string => {
  try {
    return (detail instanceof Error ? `${detail.name}: ${detail.message}` : textOf(detail) ?? String(detail));
  } catch {
    return 'What was thrown cannot be written as text.';
  }
};

export interface Watched { readonly processor: MessageProcessor; readonly client?: InspectedClient | undefined; readonly frameOf: FrameOf }

export function watch(log: Log, { processor, client, frameOf }: Watched): () => void {
  const meter = new Meter(() => processor.surfaceIds(), frameOf);
  const stops: (() => void)[] = [];
  /** The run that is open, and the event of it that is being handled. */
  let run: LoggedRun | undefined;
  let event: number | undefined;
  /** How many calls into the engine are open, one inside the other. */
  let depth = 0;
  let calls = 0;
  /** The step that the engine works on, and whether an error now means that it refused it. */
  let current: LoggedStep | undefined;
  let isJudged = false;
  /** Whether the last call's drawing is not counted yet, and the last step of that call. */
  let isCounting = false;
  let last: LoggedStep | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The messages that the page may not have drawn yet, with the components that each names. */
  let undrawn: { readonly step: LoggedStep; readonly ids: ReadonlySet<unknown> }[] = [];

  const step = (more: Pick<LoggedStep, 'call' | 'by'> & Partial<LoggedStep>): LoggedStep => {
    const added = log.steps.add({ ...log.stamp(), ...(event !== undefined && { event }), ...more });
    log.changed();
    return added;
  };

  /**
   * The step that a report is about. The page draws after a message was read, and often after several, so an error from
   * there belongs to the last message for its surface, and before that to one that sent its component just now.
   */
  const causeOf = ({ surfaceId, componentId }: A2uiReport): LoggedStep | undefined => {
    // The engine is reading this message, or ending a run.
    if (current && (isJudged || current.end)) return current;
    const { items } = log.steps;
    const surface = short(surfaceId);
    const named = componentId === undefined ? undefined : lastOf(undrawn, ({ step, ids }) => !step.refused && step.about === surface && ids.has(componentId));
    // An end without a surface is one for all of them.
    return named?.step ?? lastOf(items, ({ refused, about, surfaceId, end }) => !refused && (about ?? surfaceId ?? (end && surface)) === surface) ?? items.at(-1);
  };

  /** Writes down what the page calls each surface that it shows. */
  const name = (): void => {
    for (const id of processor.surfaceIds()) {
      const label = frameOf(id)?.getAttribute('aria-label');
      if (label != null) log.name(id, label);
    }
  };

  /** Writes down what the last call did to the page. */
  const count = (): void => {
    clearTimeout(timer);
    if (!isCounting) return;
    isCounting = false;
    const drawn = meter.end();
    if (last) last.drawn = drawn;
    name();
    log.changed();
  };

  /** Around a call into the engine. `work` is the page's own, and gets through whatever happens to ours. */
  const call = <R>(begin: (call: number) => void, work: () => R): R => {
    const outer = { current, isJudged };
    if (depth === 0) quietly(() => {
      count();
      calls += 1;
      meter.begin();
    });
    depth += 1;
    quietly(() => begin(calls));
    try {
      return work();
    } finally {
      depth -= 1;
      ({ current, isJudged } = outer);
      if (depth === 0) quietly(() => {
        isCounting = true;
        const step = log.steps.items.at(-1);
        last = step?.call === calls ? step : undefined;
        // Some of the drawing is done in the microtasks after a call.
        timer = setTimeout(() => {
          undrawn = [];
          quietly(count);
        });
      });
    }
  };

  /** The same list for the engine. It reads one message after the other, so each report can be told whose it is. */
  const spied = (list: readonly unknown[], call: number): readonly unknown[] => {
    let last = -1;
    return new Proxy(list, {
      get(target, key) {
        const value: unknown = Reflect.get(target, key);
        // The engine asks for the length before each message, and once more after the last one. What it draws comes after that.
        if (key === 'length') isJudged = false;
        const index = typeof key === 'string' && /^\d+$/.test(key) ? Number(key) : -1;
        if (index > last) {
          last = index;
          quietly(() => {
            const text = textOf(value);
            current = step({ call, by: 'agent', ...(text !== undefined && { text }) });
            isJudged = true;
            // From the text: to read the message itself once more could run code of the page.
            const { surfaceId, components } = bodyOf(valueOf(text)) ?? {};
            if (typeof surfaceId === 'string') current.about = short(surfaceId);
            if (Array.isArray(components)) undrawn.push({ step: current, ids: new Set(components.map(component => (isObject(component) ? component.id : undefined))) });
          });
        }
        return value;
      },
    });
  };

  stops.push(around<[unknown, ...unknown[]], unknown>(processor, 'processMessages', (original, [messages, ...rest]) => {
    let given = messages;
    return call(number => {
      if (Array.isArray(messages)) given = spied(messages, number);
      else if (isObject(messages) && Array.isArray(messages.messages) && Object.keys(messages).length === 1) given = { messages: spied(messages.messages, number) };
      else given = spied([messages], number);
    }, () => original(given, ...rest));
  }));
  // `complete` settles too, and that is one step.
  let isEnding = false;
  for (const end of ['complete', 'settle'] as const) stops.push(around<[surfaceId?: string], unknown>(processor, end, (original, args) => {
    if (isEnding) return original(...args);
    isEnding = true;
    try {
      return call(number => {
        current = step({ call: number, by: 'page', end, ...(args[0] !== undefined && { surfaceId: args[0] }) });
      }, () => original(...args));
    } finally {
      isEnding = false;
    }
  }));

  /** What a person changes in the data of a surface. What the agent changes comes with a message. */
  const written = new Map<string, () => void>();
  const follow = (surface: SurfaceModel): void => {
    const { id: surfaceId, dataModel } = surface;
    written.get(surfaceId)?.();
    written.set(surfaceId, around<[path: string, value: unknown], unknown>(dataModel, 'set', (original, args) => {
      const result = original(...args);
      if (depth === 0) quietly(() => {
        const [path, value = null] = args;
        const text = textOf({ version: '1.0', updateDataModel: { surfaceId, path, value } });
        const before = log.steps.items.at(-1);
        // A text is typed letter by letter, and is one step.
        if (before?.by === 'person' && before.surfaceId === surfaceId && before.path === path && text !== undefined) log.steps.rewrite(before, text);
        else step({ call: calls += 1, by: 'person', surfaceId, path, ...(text !== undefined && { text }) });
        log.changed();
      });
      return result;
    }));
  };
  stops.push(processor.onSurfaceCreated(surface => quietly(() => follow(surface))));
  stops.push(processor.onSurfaceDeleted(surfaceId => quietly(() => {
    written.delete(surfaceId);
    if (depth === 0) step({ call: calls += 1, by: 'page', text: JSON.stringify({ version: '1.0', deleteSurface: { surfaceId } }) });
  })));
  stops.push(processor.onReport((report: A2uiReport) => quietly(() => {
    const { detail, code, level, origin, message, surfaceId, path, componentId } = report;
    if (current && isJudged && level === 'error' && origin !== 'host') current.refused = true;
    const about = causeOf(report);
    log.reports.add({
      ...log.stamp(), ...(about && { step: about.seq }), code, level, origin, message: short(message), surfaceId: short(surfaceId),
      ...(path !== undefined && { path: short(path) }), ...(componentId !== undefined && { componentId: short(componentId) }), ...(detail !== undefined && { detail: short(textOfDetail(detail)) }),
    });
    log.changed();
  })));

  if (client) stops.push(around<[request: unknown, hooks?: Hooks], Promise<unknown>>(client, 'run', (original, [request, hooks = {}]) => {
    const mine: LoggedRun = { ...log.stamp(), status: 'open', warnings: [], bytes: 0, events: 0 };
    const isAlone = run === undefined && client.store.status() !== 'running';
    quietly(() => {
      const id = isObject(request) ? request.runId : undefined;
      if (typeof id === 'string') mine.id = id;
      log.runs.add(mine);
      log.changed();
    });
    const told: Hooks = {
      onRequest(input) {
        run = mine;
        quietly(() => log.runs.rewrite(mine, textOf(input) ?? ''));
        hooks.onRequest?.(input);
      },
      onEvent(received) {
        const outer = event;
        quietly(() => {
          const type = isObject(received) && typeof received.type === 'string' ? received.type : '';
          mine.events += 1;
          event = log.events.add({ ...log.stamp(), run: mine.seq, type, text: textOf(received) ?? '' }).seq;
          log.changed();
        });
        try {
          hooks.onEvent?.(received);
        } finally {
          event = outer;
        }
      },
      onBytes(total) {
        mine.bytes = total;
        hooks.onBytes?.(total);
      },
    };
    const end = (status: string, failure?: unknown): void => quietly(() => {
      mine.status = status;
      mine.ended = log.stamp().at;
      if (isObject(failure)) mine.failure = Object.fromEntries(Object.entries(failure).map(([name, value]) => [name, typeof value === 'number' ? value : short(String(value))]));
      if (status !== 'refused') mine.warnings = client.store.warnings();
      if (run === mine) run = undefined;
      log.changed();
    });
    const settled = (result: unknown): void => (isObject(result) ? end(String(result.status), result.failure) : end('finished'));
    if (isAlone) {
      run = mine;
      const promise = original(request, told);
      // Nothing is open on the client, and then this never rejects. The page gets its own promise.
      void promise.then(settled);
      return promise;
    }
    // A subscriber may start a run in the moment in which the last one ends. Any other is refused.
    return original(request, told).then(result => {
      settled(result);
      return result;
    }, (error: unknown) => {
      end('refused', { kind: 'refused', message: 'A run was already open on this client. Nothing was sent.' });
      throw error;
    });
  }));

  quietly(() => {
    for (const id of processor.surfaceIds()) {
      const surface = processor.surface(id);
      if (surface) follow(surface);
    }
    name();
    log.before = stateOf(processor);
  });

  return () => {
    clearTimeout(timer);
    for (const stop of [...stops, ...written.values()]) stop();
    meter.stop();
  };
}

// A conversation with an agent on a page, from the first response to the last: the engine, the client and the bridge,
// what a server drew, and one door that every request goes through. The server's half is `forma_a2ui::conversation`.
//
// The state of the thread is the server's. This sends none and keeps none, so a page that is older than its thread
// cannot save over it. It names the last run that it has (`forwardedProps.forma.follows`), and a server that has a
// later one sends everything again.
import {
  activities, createAgUiClient, interrupts, resume, selectInterrupts, snapshots, text,
  type AgUiClient, type EventFamily, type Limits, type Message, type ResumeEntry, type RunRequest, type RunResult,
} from '@getforma/ag-ui';
import type { Served } from '../adopt/surfaces.js';
import { createSurfaceBridge, type BridgeRequest, type SurfaceBridge } from '../bridge/index.js';
import type { Catalog } from '../engine/catalog.js';
import { HELD } from '../engine/judged.js';
import { MessageProcessor } from '../engine/processor.js';
import { keepEntry } from '../renderer/gestures.js';
import { untold, type Messages } from '../renderer/messages.js';
import { renderSurfaces, type SurfaceView } from '../renderer/mount.js';
import type { ComponentImplementation } from '../renderer/types.js';
import type { PageTools } from './tools.js';

/**
 * What became of something that was to go to the agent. Once the agent has called a tool of the page, this speaks of
 * the request that carried the results, and no longer of the first one: the agent got what the person asked for with
 * that one, and may have done a part, also after `busy` and after a failure of the kind `http` or `network`. Then
 * `afterTool` is there.
 * - `done`: the agent has it, and answered. With the code `NOT_FINISHED` an earlier answer never came to its end, as when the page was loaded again in the middle of it: what it had said so far stands there, and a surface that it began to write was taken away. Not where a request with something of the person's broke off, which they know.
 * - `sent`: only for `tell`, before each request of the page goes out. What was told of the last one is over.
 * - `busy`, `asked`: the agent has nothing of it. Another request of this page is under way, or the server has one of the thread. The agent waits for an answer to its question, which this page may have heard of only now.
 * - `refused`: the agent got it and did not do it. `code` says why: `PRESS_REFUSED` for a button that the page should not have shown any more, or a code of your own agent. `TOO_LARGE` comes as this or as `failed`, by what the agent made of it. Nothing was changed either way.
 * - `cut`: the answer broke off, or the page ended the run itself (`talk.client.stop()`). The agent may have done it all the same. So it is for what answers a question of the agent (`talk.answer`) when its request failed and no server refused it with a status from 400 to 499: no network, a server that is down. `code` and `status` say what came.
 * - `failed`: the agent did not get it, or it stopped with an error, or the page could not read its answer to the end: then `result.failure.kind` is neither `http` nor `network`, and it may have done a part or all of it. `code` and `status` say why, where the server did. `TOOL_ROUNDS`, for an agent that called the page's tools again and again, has no `result`, and has `afterTool`.
 * - `waiting`: only while the conversation opens. With a `result`, the page cannot have its thread or its screen yet, because a run of another page is open or too much was asked for, and asks again. Without one, it is what a person asked for meanwhile: the agent has nothing of it, and it is not sent later.
 * - `behind`: the thread or the screen did not come when the conversation opened, so the page may not show everything.
 * - `missing`: something of the page is not there. A surface that the server drew is not live, the page names no thread, or, at any time, the file that reads the pattern of a rule did not come.
 */
export interface Outcome {
  readonly kind: 'done' | 'sent' | 'busy' | 'asked' | 'refused' | 'cut' | 'failed' | 'waiting' | 'behind' | 'missing';
  /** The server's code for a refusal, such as `THREAD_NOT_YOURS`, or the agent's for its error. `REDIRECTED` where the request was sent on and got no run there: a sign-in that sent it to its page. Without a `status` that page is on another origin, most often. */
  readonly code?: string;
  /** The HTTP status of a refusal: 401 from a sign-in that has ended. */
  readonly status?: number;
  /** What the client gave, when a request went out. */
  readonly result?: RunResult;
  /** The agent called a tool of the page for this, so it had the request of the person, and may have acted on it, whatever `kind` says of the request with the results. Not to be asked for again before the person has looked at the page. */
  readonly afterTool?: true;
}

/** The surfaces of the page. */
interface Drawn {
  view(surfaceId: string): SurfaceView | undefined;
  readonly served?: readonly Served[];
  dispose(): void;
}
/** What draws them: `renderSurfaces`, or `hydrateWhenReady` of `@getforma/a2ui/adopt`, which may have a file to wait for. */
type Draw = (processor: MessageProcessor<ComponentImplementation>, host: (surfaceId: string) => Element | undefined, options?: { label?: string; labelOf?(surfaceId: string): string | undefined; mediaOrigins?: readonly string[]; messages?: Messages }) => Drawn | Promise<Drawn>;

export interface ConversationOptions {
  /** The agent's route, on the page's own origin. */
  url: string;
  /** The catalogs that the page was built with. */
  catalogs: readonly Catalog<ComponentImplementation>[];
  /**
   * Where the surfaces stand: the place that the server filled (`<div data-forma-place>`), or any element of a page that
   * no server drew into. Give what `querySelector` gave: without an element the person is told, and nothing throws.
   * While a press, a sentence or an answer of this page is on its way, it has the attribute `data-forma-working`.
   */
  place: Element | null;
  /** Hears what became of each thing, a request that was not sent included: `tellPerson(element)`, or your own. It is first called after `conversation` has returned. */
  tell(outcome: Outcome): void;
  /**
   * For a page that arrives drawn: `hydrateWhenReady` of `@getforma/a2ui/adopt`, which takes over what the server drew.
   * A page that leaves it out does not carry the takeover.
   */
  hydrate?: Draw;
  /** Asked before a button of a surface opens an address, an e-mail or a call. Only `true` opens it. As for `MessageProcessor`. */
  onOpenUrl?(url: string): boolean;
  /** Where pictures, sound and films may come from, in place of the page's own origin alone. As `Options::media_origins` of the server that drew the page: it refuses what was drawn with another list, and draws it again. */
  mediaOrigins?: readonly string[];
  /** The time zone of dates, such as `Europe/Berlin`. A page that a server drew takes the server's `Options::time_zone` where this is left out, and is drawn again where this names another. */
  timeZone?: string;
  /** For a surface that stands elsewhere than in `place`: its element. */
  placeOf?(surfaceId: string): Element | undefined;
  /** The thread, as the server made it (`ThreadId::of`). Only for a page into whose place no server wrote it. */
  threadId?: string;
  /** What the application calls the frame around each surface: one name for all. A served place brings the one that its server drew with. */
  label?: string;
  /** The label of one surface, by its id. Where it gives nothing, `label` holds. As `Options::label_of` of the server that drew the page: the page writes its own over another. */
  labelOf?(surfaceId: string): string | undefined;
  /**
   * The words of the page's language, in place of the English ones that the package says to a person in a surface and in
   * the forms of `askPerson`: the names of `messages.json` of the package, all of them or some. A file of JSON with
   * them is also what `Options::messages` of the server takes, which draws the page with two of them: give both sides
   * the same file. A build for development says which names are left in English.
   */
  messages?: Messages;
  /** The tools that the page runs: `pageTools(registry)`. */
  tools?: PageTools;
  /** A `fetch` of your own, as for a header with each request. */
  fetch?: typeof fetch;
  /**
   * The caps of the client, as `createAgUiClient` takes them: each number that is named here in place of its default.
   * `responseTimeoutMs` is how long one request may take, whatever came until then: five minutes, and then the page
   * ends it and the outcome is `cut`. An agent that needs longer says so here. A number that is no positive whole
   * one throws a `RangeError`, as the client does.
   */
  limits?: Partial<Limits>;
}

export interface Conversation {
  /** The thread that every request names. Empty when the page has none. */
  readonly threadId: string;
  /** What the application calls the frame around each surface: `label` of the options, or else the one that the server wrote into the place. `askPerson` and `askYesOrNo` name their question with it. */
  readonly label?: string | undefined;
  /** The words that the conversation was given, which `askPerson` draws its forms with. */
  readonly messages?: Messages | undefined;
  /** What a person says in words. Until it gives `done`, the words are the page's to keep. */
  say(words: string): Promise<Outcome>;
  /** One request through the same door. `asks` is for the bridge, as `{ paint: true }`, and `more` are members of the request itself. */
  send(asks?: BridgeRequest, more?: Partial<RunRequest>): Promise<Outcome>;
  /** The answers to what the agent stopped to ask: one entry for each open question. */
  answer(entries: readonly ResumeEntry[]): Promise<Outcome>;
  /** Settles when the page has what its document did not bring, or has said that it cannot get it. It never rejects. */
  readonly opened: Promise<Outcome>;
  /** The parts, for an application that has outgrown the rest. They are the ones that the conversation uses. */
  readonly client: AgUiClient;
  readonly processor: MessageProcessor<ComponentImplementation>;
  readonly bridge: SurfaceBridge;
  /** On a page that arrived drawn they are there when `opened` has settled. Before, there are none. */
  readonly surfaces: Drawn;
  /** Lets go of everything: the run that is open, a wait, the surfaces, the listeners. Nothing is sent after it. What `showTalk`, `askPerson` and `askYesOrNo` gave lets go of their elements. */
  dispose(): void;
}

const MARK = ':scope > template[data-forma-thread]';
const FRAME = 'section[data-a2ui-surface]';
/** A run may be open: of another tab, or of this page before it was loaded again, until the server sees that it has gone. */
const LATER = ['THREAD_BUSY', 'TOO_MANY_RUNS', 'TOO_MANY_REQUESTS'];
/** The server's custom event for what was not done in a run that came to its end: `forma_a2ui::conversation::REFUSED`. */
const REFUSED = 'forma.conversation.refused';
/** And the one for what an earlier run left unfinished: `forma_a2ui::conversation::NOT_FINISHED`. */
const NOT_FINISHED = 'forma.conversation.not_finished';
/** How often the results of the page's tools go back before the agent has to be done. */
const MAX_ROUNDS = 8;
/** How often the thread may have changed between the two requests of a page that opens, before the person is told. */
const MAX_CHANGES = 5;
/** What a page is told that is asked to go, and that goes. */
const LEAVES = ['beforeunload', 'pagehide'];
/** How long a page may take to go once it was asked to, in milliseconds. After that it has stayed, as after a link to a file that is saved. */
const STAYS = 5_000;
/** On the place while a request of this page is on its way. A stylesheet shows it: that of the Basic Catalog does, after half a second. */
const WORKING = 'data-forma-working';

/** The icons that a catalog can draw by name, as its table has them. Only for what a build for development says. */
function iconsOf({ components }: Catalog): string[] {
  const { schema, at } = components.Icon?.table ?? {};
  const place = schema?.[at ?? -1]?.p?.name;
  if (!schema || typeof place !== 'number') return [];
  // A name, or beside it a drawing of the agent's own.
  return [place, ...schema[place]?.u ?? []].flatMap(at => schema[at]?.v ?? []).map(String);
}

/**
 * Opens the conversation of a page. Call it once, from the page's entry, before anything else of the page starts: it
 * takes over what the server drew. It does not throw, but for a number in `limits` that is none: what is wrong with
 * the page is told to the person through `tell`, and reported to the developer.
 */
export function conversation(options: ConversationOptions): Conversation {
  const { place, tools } = options;
  const mark = place?.querySelector(MARK);
  const threadId = mark?.getAttribute('data-forma-thread') ?? options.threadId ?? '';
  const isOther = (options.threadId ?? threadId) !== threadId;
  /** What keeps the page from holding a conversation at all, by its number in docs/agent-ui/troubleshooting.md, or 0. */
  const dead = !place ? 1 : threadId === '' ? 2 : isOther ? 3 : !options.hydrate && place.querySelector(FRAME) ? 4 : 0;
  // A build does not check types, so a page can come without it. It then talks, and the developer hears why nobody is told.
  const hears = typeof options.tell === 'function';
  for (const cause of [dead, hears ? 0 : 5]) if (cause) globalThis.reportError?.(new Error(`conversation: ${process.env.NODE_ENV === 'production' ? cause : [
    '`place` is no element',
    'the place names no thread: Conversations::serve writes it, or pass `threadId`',
    '`threadId` is not the thread of the place',
    'the place arrives drawn: pass `hydrate: hydrateWhenReady`',
    '`tell` is no function',
  ][cause - 1]}`));
  // A translation that is not whole shows two languages on one page, and nobody sees it who reads only one of them.
  if (process.env.NODE_ENV !== 'production' && options.messages) {
    const english = untold(options.messages, options.catalogs.flatMap(iconsOf));
    if (english.length > 0) console.warn(`[forma] conversation: \`messages\` has no ${english.map(name => `"${name}"`).join(', ')}. A person reads these in English. \`messages.json\` of @getforma/a2ui lists every name with its English sentence.`);
  }

  // An option that one of the three parts takes has its name there too, so each is handed all of them.
  const processor = new MessageProcessor<ComponentImplementation>({ ...options, catalogs: [...options.catalogs] });
  /** What the request on its way brings to the conversation: the words of the person. */
  let brought: readonly Message[] = [];
  /** Whether its run only asked an open question once more. The end of the run then has a mark of `forma-ag-ui`: the agent did not run, and nothing of the request was kept. */
  let isAsked = false;
  /** So the words are not in the conversation here either. They are the person's still, as after every request that the agent did not get. */
  const unheard: EventFamily = {
    name: 'unheard', types: ['RUN_FINISHED'], init: () => undefined,
    reduce(event, { conversation }) {
      isAsked = event.type === 'RUN_FINISHED' && !!(event.metadata?.forma as { askedAgain?: unknown } | undefined)?.askedAgain;
      if (isAsked) conversation.replace(conversation.all().filter(({ id }) => !brought.some(each => each.id === id)));
    },
  };
  const client = createAgUiClient({ ...options, families: [text(), activities(), snapshots(), interrupts(), unheard, ...(tools ? [tools.family] : [])] });
  const { store } = client;
  const bridge = createSurfaceBridge(processor);
  const label = options.label ?? mark?.getAttribute('data-label') ?? undefined;
  const host = (surfaceId: string): Element | undefined => options.placeOf?.(surfaceId) ?? place ?? undefined;
  let isDisposed = false;
  let surfaces: Drawn = { view: () => undefined, dispose() {} };
  let served: readonly Served[] = [];
  /** The bridge learns what the server painted, so that the first run keeps these nodes. */
  const tellBridge = (): void => { for (const { paint } of served) if (paint) bridge.served(paint); };
  const take = (drawn: Drawn): void => {
    surfaces = drawn;
    ({ served = [] } = drawn);
    if (isDisposed) drawn.dispose();
    else tellBridge();
  };

  /**
   * What a person entered into the surfaces since the last request that could carry it, as what enters it again, with
   * the field that they used last at the end. What was entered before this ran is entered again by the takeover, and is
   * heard here too. A group of radio buttons has one entry, by its name: who chose another one took the first back, also
   * when the agent takes the other away.
   */
  const entered = new Map<unknown, ReturnType<typeof keepEntry>>();
  const hear = ({ target }: Event): void => {
    const field = target as HTMLInputElement;
    if (!field.matches?.('input, textarea') || !processor.surface(field.closest(FRAME)?.getAttribute('data-a2ui-surface') ?? '')) return;
    const id = (field.type === 'radio' && field.name) || field;
    entered.delete(id);
    entered.set(id, keepEntry(field));
  };
  document.addEventListener('input', hear);

  // A page that cannot hold a conversation draws nothing: what the server wrote stays to be read.
  // Without a label, what draws takes the word of the page's language.
  const drawn = dead ? surfaces : (options.hydrate ?? renderSurfaces)(processor, host, { ...options, label: label as string });
  /** The takeover, while it waits for a file. Until it is done the page is the server's, and the door is shut. */
  const taking = drawn instanceof Promise ? drawn.then(take) : take(drawn);

  /**
   * Whether the document did not bring all of it. The server says that the thread has more than the document shows: a
   * run that is open, a question, words, a surface that a model wrote, or a surface that it could not draw. A page
   * that no server wrote has nothing yet. And a frame of the server that is not live: the page refused it and could
   * not draw it itself.
   */
  const isMissing = (): boolean => served.some(({ surfaceId }) => !surfaces.view(surfaceId));
  const isBehind = (): boolean => !mark || mark.hasAttribute('data-more') || isMissing();
  /** Why the door is shut, as whoever asks is told: until the page has its thread, and while a request is under way. */
  let shut: 'waiting' | 'busy' | undefined = dead || taking || isBehind() ? 'waiting' : undefined;
  /**
   * The last run of the thread that this page has all of. The server sends changes only to a page that names its last one.
   * Null once a request with something of the person's broke off or failed, until a run ends well: they read that, or
   * ended it themselves, so nothing more is said of what it left unfinished. Not after one for the thread or the screen,
   * which the page sends by itself: what an earlier answer left unfinished is news to the person still.
   */
  let lastRun: string | null | undefined;
  let hasStarted = false;
  /** What an earlier run never finished: the surfaces that were taken away, and the messages that stand there, whose ids are of no surface. The server says it once, so it is kept until an answer came to its end and nothing else is to be told. */
  let halves: unknown[] = [];
  /**
   * There once the page is about to go, and settled when it is back out of the browser's memory, or has stayed. An answer
   * that broke off with the page waits for that: a screen reader would say what is written into a page that goes.
   */
  let back: Promise<unknown> | undefined;
  const leave = (): void => { back = new Promise(resolve => { addEventListener('pageshow', resolve, { once: true }); setTimeout(resolve, STAYS); }); };
  /** Ends a wait: for the next try while the thread opens. */
  let wake: (() => void) | undefined;

  /** One request, and what became of it. Whoever calls holds the door. */
  const once = async (asks: BridgeRequest = {}, more: Partial<RunRequest> = {}): Promise<Outcome> => {
    // What was entered goes with the request. One for the thread or the screen carries nothing of the person's, so there it waits.
    const carried = new Map(asks.replay || asks.paint ? [] : entered);
    /** What the person entered after it went out. */
    const since = () => [...entered].filter(([id, enter]) => carried.get(id) !== enter);
    const runId = crypto.randomUUID();
    let refused: string | undefined;
    isAsked = false;
    const { onRequest, onEvent } = bridge.hooks(store);
    const said = await bridge.input(asks);
    // Beside what the bridge says under `forma`: the run that this page has all of the thread up to.
    const forwardedProps = { ...said.forwardedProps, forma: { ...(said.forwardedProps as { forma?: object } | undefined)?.forma, ...(lastRun && { follows: { version: 1, runId: lastRun } }) } };
    const had = store.conversation();
    const request = { threadId, runId, messages: had, ...said, forwardedProps, ...more };
    brought = request.messages.filter(message => !had.includes(message));
    // Firefox and WebKit end the answer as soon as the page is asked to leave, and it stays until the next one comes. Heard
    // only while a request is open: a browser may not keep a page in its memory that listens for the first of the two.
    for (const type of LEAVES) addEventListener(type, leave);
    const result = await client.run(request, {
      onRequest,
      onEvent(event) {
        hasStarted ||= event.type === 'RUN_STARTED';
        if (event.type === 'CUSTOM') {
          if (event.name === REFUSED) refused ??= String((event.value as { code?: unknown } | null)?.code ?? '');
          const value = event.value as { surfaces?: unknown; messages?: unknown } | null;
          if (event.name === NOT_FINISHED && lastRun !== null) halves = halves.concat(value?.surfaces ?? [], value?.messages ?? []);
        }
        // An activity and the messages draw. What the person entered since stands in place of the agent's value at once,
        // and a mark that comes back with it is not read out again. Every field on the page hears the switch, so it is
        // turned only where there is something to put back.
        processor[HELD][1](/^[AM]/.test(event.type) && since().length > 0);
        try {
          onEvent(event);
          for (const [, enter] of since()) enter(true);
        } finally { processor[HELD][1](false); }
      },
    });
    for (const type of LEAVES) removeEventListener(type, leave);
    const { status, failure: { code, status: http = 0 } = {} } = result;
    if (status !== 'finished') {
      lastRun = http || asks.replay || asks.paint ? lastRun && undefined : null;
      await back;
    } else if (!asks.replay) lastRun = runId;
    bridge.settled(result);
    // The bridge trusts nothing after a request that failed. Before any run the page shows what the server painted.
    if (!hasStarted) tellBridge();
    // Cut: the answer broke off, or the page ended it, so the run is neither finished, nor failed, nor refused. And an
    // answer to a question whose request was refused by no server. It allows what may not be undone, so nobody is told
    // to send it again on a guess: only a status from 400 to 499 says that nothing was taken.
    const isCut = status !== 'failed' && (status !== 'rejected' || (more.resume && !/^4/.test(String(http))));
    const kind = status === 'finished' ? (isAsked && !asks.paint ? 'asked' : refused === undefined ? 'done' : 'refused') : isCut ? 'cut' : LATER.includes(code ?? '') ? 'busy' : 'failed';
    // What went with it is the agent's now, but where the person has entered something else since. What the agent did not
    // take is still the person's, also when the server drew the screen again without it. Not after an answer that broke
    // off: the agent may have taken it.
    if (kind === 'done' || kind === 'cut') for (const [id, enter] of carried) if (entered.get(id) === enter) entered.delete(id);
    // The agent answers what was asked before, and may empty a field with it. While a person types in a field, the
    // renderer keeps what they typed since. This is for every other: what they entered goes into the data again, in
    // their order, as if they did it now, with what went along where the agent did not take it. Only a refusal, which has
    // a status, painted nothing: an answer that could not be read to its end may have painted before that.
    // A copy, because each is heard here again.
    if (!http) for (const enter of [...entered.values()]) enter();
    const why = refused ?? code;
    return { kind, ...(why !== undefined && { code: why }), ...(http && { status: http }), result };
  };

  /** Says that an earlier run left something unfinished, where nothing else is to be told and it is still not there: the agent may call a tool of the page first, and write a surface in the run after. After a question, a refusal or a failure the next answer says it. */
  const whole = (outcome: Outcome): Outcome =>
    // In this order: they are kept until it is said, or is not true any more.
    (outcome.kind === 'done' && selectInterrupts(store).length === 0 && halves.splice(0).some(id => !processor.surface(String(id))) ? { ...outcome, code: 'NOT_FINISHED' } : outcome);

  /** A request, and then the page's tools for as long as the agent calls them. The door is held all the while, also while a person is asked for consent. */
  const request = async (asks?: BridgeRequest, more?: Partial<RunRequest>): Promise<Outcome> => {
    let outcome = await once(asks, more);
    let round = 0;
    for (; tools && outcome.kind === 'done' && !isDisposed && selectInterrupts(store).length === 0 && await tools.run(store); round += 1) {
      if (isDisposed) break;
      outcome = round === MAX_ROUNDS ? { kind: 'failed', code: 'TOOL_ROUNDS' } : await once();
    }
    return whole(round ? { ...outcome, afterTool: true } : outcome);
  };

  const told = (outcome: Outcome): Outcome => {
    // What the application does with it stops nothing here.
    if (!isDisposed && hears) try { options.tell(outcome); } catch (error) { globalThis.reportError?.(error); }
    return outcome;
  };

  /** The one door: what a person asks for goes out here, or is told why not. */
  const send = async (asks?: BridgeRequest, more?: Partial<RunRequest>): Promise<Outcome> => {
    if (isDisposed || dead) return told({ kind: 'missing' });
    if (shut) return told({ kind: shut });
    // Nothing else goes out before the answer: the agent would only ask once more.
    if (more?.resume === undefined && selectInterrupts(store).length > 0) return told({ kind: 'asked' });
    shut = 'busy';
    // Until the agent is done, with the rounds of the page's tools. Not `aria-busy`: a screen reader may leave out what is under it.
    place?.setAttribute(WORKING, '');
    told({ kind: 'sent' });
    try {
      return told(await request(asks, more));
    } finally {
      shut = undefined;
      place?.removeAttribute(WORKING);
    }
  };
  const stopActions = processor.onAction(action => void send({ action }));
  // Without what reads a pattern a right value is marked as wrong for good, and only a new page asks for the file again.
  /** What was told of a file that did not come. */
  let lacks: Outcome | undefined;
  const stopReports = processor.onReport(({ isFileMissing }) => { if (isFileMissing) lacks = told({ kind: 'missing' }); });

  /** Waits for the takeover, and brings what the document did not: the rest of the thread, or all of it. */
  const open = async (): Promise<Outcome> => {
    await taking;
    if (dead || isDisposed) return told({ kind: 'missing' });
    // Told, so that what a press or a sentence was told while the page waited for a file goes: the door is open now.
    if (!isBehind()) return told(lacks ?? { kind: 'done' });
    let came: Outcome = { kind: 'missing' };
    let asks: BridgeRequest = { replay: true };
    let changes = 0;
    for (let wait = 200; !isDisposed; wait = Math.min(2 * wait, 5_000)) {
      came = await once(asks);
      // The thread has what its last run painted, and the screen may show more than that by now: rows of a database.
      // So the screen is asked for as it is. While a question is open nothing is painted, and the answer brings the rest.
      if (came.kind === 'done' && asks.replay && !isDisposed && selectInterrupts(store).length === 0) came = await once(asks = { paint: true });
      // Somebody wrote between the two, so the page begins again with the thread. The fifth time it gives up.
      if (came.code === 'THREAD_CHANGED' && (changes += 1) < MAX_CHANGES) asks = { replay: true };
      else if (came.kind !== 'busy') break;
      told({ kind: 'waiting', result: came.result as RunResult });
      // As long as the page waits by itself, or as the server names, but not for ever.
      const named = 1_000 * Math.min(came.result?.failure?.retryAfter ?? 0, 30);
      await new Promise<void>(resolve => { wake = resolve; setTimeout(resolve, Math.max(wait, named)); });
    }
    if (isDisposed) return came;
    return told(isMissing() ? { ...came, kind: 'missing' } : came.kind === 'done' ? whole(came) : { ...came, kind: 'behind' });
  };
  const fails = (error: unknown): Outcome => {
    globalThis.reportError?.(error);
    return told({ kind: 'missing' });
  };

  return {
    threadId,
    label,
    messages: options.messages,
    send,
    say: words => send({}, { messages: [...store.conversation(), { id: crypto.randomUUID(), role: 'user', content: words }] }),
    answer: async entries => {
      // The client sends no yes to a question whose time is over. Said here, so that nobody is told to try again.
      const isLate = selectInterrupts(store).some(({ id, expired }) => expired && entries.some(({ interruptId, status }) => interruptId === id && status === 'resolved'));
      return isLate ? told({ kind: 'failed', code: 'INTERRUPT_EXPIRED' }) : send({}, resume(store, [...entries]));
    },
    // Nobody has to wait for it: an agent may take long, or never answer. `tell` may name what this returns, so it is not called before.
    opened: shut ? open().catch(fails).finally(() => { shut = undefined; }) : Promise.resolve({ kind: 'done' }),
    client, processor, bridge,
    get surfaces() { return surfaces; },
    dispose() {
      isDisposed = true;
      place?.removeAttribute(WORKING);
      wake?.();
      document.removeEventListener('input', hear);
      stopActions();
      stopReports();
      client.dispose();
      bridge.dispose();
      surfaces.dispose();
    },
  };
}

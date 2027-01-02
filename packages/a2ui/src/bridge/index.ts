// A2UI carried by AG-UI, the page's half. docs/design/agent-ui/BRIDGE.md is the contract, and the numbers in the
// comments are its sections. Nothing here touches the DOM.
import type { Event as AgUiEvent, RunAgentInput, RunHooks, RunResult, RunStore } from '@getforma/ag-ui';
import { batch, createSignal } from '@getforma/core';
import { toWireError } from '../engine/errors.js';
import { jsonEquals } from '../engine/json.js';
import { JUDGED } from '../engine/judged.js';
import type { MessageProcessor } from '../engine/processor.js';
import type { ErrorMessage, UserAction } from '../generated/types.js';
import { countValues, wellFormed } from '../../../shared/json.js';
import { activityOf, addedBy, carriesCalls, formaIn, holdsLeftBehind, isRestated, isSurfaceActivity, messagesIn, notCarriedBy, statusIn, writeRequest, type Content, type Status } from './carriage.js';
import { changesTo, createdBy, deletedBy, isComplete, removal, targetOf, tried } from './repaint.js';

export interface BridgeOptions {
  /** Describes the page's catalogs to the agent too. Only for an agent that is known to take them. The default is false. */
  inlineCatalogs?: boolean;
}

export interface BridgeRequest {
  /** What a person did, from `MessageProcessor.onAction`. */
  action?: UserAction;
  /** Asks for the surface of the state in the request, and nothing else: Undo. */
  paint?: boolean;
  /** Asks for the thread as the server has it, and nothing else: a page that was just opened. Not a run of the agent. */
  replay?: boolean;
  /** The state that the surface on the page was drawn from. Only when the request's `state` is another one. */
  shows?: unknown;
}

/** An activity that has a status in place of a surface, or of one of its surfaces. The words for it are the page's. */
export interface SurfaceStatus {
  readonly messageId: string;
  readonly status: Status;
}

export interface SurfaceBridge {
  /** Give these to `client.run`, for each run. They draw what the run brings as it arrives. */
  hooks(store: RunStore): Required<Pick<RunHooks, 'onRequest' | 'onEvent'>>;
  /**
   * Call it with what `client.run` gave, before the next `input()`. A replay or a paint that the server refused with a
   * status from 400 to 499 changes nothing here: no run took place, and the surfaces are as sure as before.
   */
  settled(result: RunResult): void;
  /**
   * A full paint that came in the document: what `hydrateSurfaces` of `@getforma/a2ui/adopt` gives as `paint` for a
   * surface that a server drew. Call it at once, before the first `input()`: a surface that is gone by then counts as
   * one that the page refused. The surface then counts as painted in a run that finished, so the full paint of the
   * first run keeps it as it is, with the focus and what a person has typed. That run paints in full: the store has no
   * activity yet that a change could be made to, so no request names the surface before. The state it was drawn from
   * goes to `client.run`, as `state`.
   */
  served(paint: { readonly messageId: string; readonly messages: readonly unknown[] }): void;
  /** What the next request says for A2UI. Lay it beside the request's own members. */
  input(request?: BridgeRequest): Promise<Pick<RunAgentInput, 'forwardedProps' | 'context'>>;
  /** Tracked: the activities that have a status now, in the order in which they came. */
  statuses(): readonly SurfaceStatus[];
  /**
   * Whether the page is still what the server painted: it has a surface, and none that the agent drew is in doubt or was
   * refused since the last full paint. If not, the next request asks for a full paint of what is in doubt. Nobody can
   * know it while a run is open, so it is false then.
   */
  trusted(): boolean;
  /** Stops following. The surfaces stay, and are the processor's. */
  dispose(): void;
}

/** 2.4: an activity with more messages is due for a full paint, which starts it anew. */
const MAX_MESSAGES = 200;
/**
 * 2.4: and so is one with more JSON values. The reader takes 100,000 after a change, and a server sends changes of up to
 * the other half. And of the press, the data and the state in a request together: a server takes 100,000 in all of it,
 * and the rest needs room as well.
 */
const MAX_VALUES = 50_000;
/** 3.1: the first ones are kept. */
const MAX_WAITING = 32;
/** Characters of one report. A longer one repeats an id of the agent's, and would grow every request until one gets through. */
const MAX_REPORT = 4_096;
/**
 * Bytes of the press, the data and the state that a surface was drawn from, together: half of what a request may hold.
 * A server takes no more data than this back, and a request that is too large never gets through.
 */
const MAX_DATA = 1_048_576;
/** 4.1: the bytes of all the names that a request has beside the first one. */
const MAX_OTHERS = 1_024;
/** Each counts as this many at least, so there are 16 at the most. */
const MIN_OTHER = 64;

/** By surface id, the activity that has it now. Empty when none changes hands. */
type Heirs = ReadonlyMap<string, string>;

/** 3.1: whether a server takes this much. It counts values as `forma-ag-ui` does, before it reads them. */
function isTaken(json: string): boolean {
  if (new TextEncoder().encode(json).length > MAX_DATA) return false;
  let values = 1;
  let isText = false;
  for (let index = 0; index < json.length; index += 1) {
    const char = json.charAt(index);
    if (char === '"') isText = !isText;
    else if (isText) index += Number(char === '\\');
    else if (',[{'.includes(char)) values += 1;
  }
  return values <= MAX_VALUES;
}

/** One bridge, with its processor, serves one client: the data of a surface goes to the agent that made it. */
export function createSurfaceBridge(processor: MessageProcessor, { inlineCatalogs = false }: BridgeOptions = {}): SurfaceBridge {
  /** The content of each surface activity, as far as it was drawn. */
  const contents = new Map<string, Content>();
  /** 2.5: the activity that drew each surface last. */
  const owners = new Map<string, string>();
  const states = new Map<string, SurfaceStatus>();
  const [statuses, setStatuses] = createSignal<readonly SurfaceStatus[]>([]);
  /** 2.7: the surfaces that had a full paint and nothing in doubt since, the last one at the end. */
  const sure = new Set<string>();
  /** 2.6: by activity, the surfaces that it was to leave on the page and that the page refused. */
  const lost = new Map<string, Set<string>>();
  /** How often something was in doubt since a surface had its last full paint. */
  let doubts = 0;
  let waiting: ErrorMessage[] = [];
  let sent: RunAgentInput | undefined;
  let source: RunStore | undefined;
  let isCancelled = false;
  let isDisposed = false;

  /** Of one surface, when it is known that only that one may be another than the server painted. */
  const doubt = (surfaceId = ''): void => {
    doubts += 1;
    if (surfaceId) sure.delete(surfaceId);
    else sure.clear();
  };

  const stopReports = processor.onReport(report => {
    const error = toWireError(report);
    if (error === undefined) return;
    doubt(report.surfaceId);
    // As the client will send it, because what was sent is compared with what waits.
    const json = wellFormed(JSON.stringify(error));
    if (waiting.length < MAX_WAITING && json.length <= MAX_REPORT) waiting.push({ version: '1.0', error: JSON.parse(json) as typeof error });
  });
  const stopDeletions = processor.onSurfaceDeleted(surfaceId => {
    owners.delete(surfaceId);
    sure.delete(surfaceId);
  });
  // The surface is there after all, whoever made it.
  const stopCreations = processor.onSurfaceCreated(({ id }) => { for (const activity of lost.keys()) release(activity, id); });

  /** For the developer. An error also goes to the agent, and puts the surfaces in doubt. */
  const say = (level: 'error' | 'warning', message: string, surfaceId = ''): void =>
    processor.report({ code: level === 'error' ? 'INTEGRITY_ERROR' : 'VALIDATION_FAILED', level, origin: 'message', message, surfaceId });

  /** Whether the page took all of them. */
  const apply = (messages: readonly unknown[]): boolean => {
    const before = doubts;
    processor.processMessages(messages);
    return doubts === before;
  };

  const note = (messageId: string, status: Status | undefined): void => {
    if (states.get(messageId)?.status === status) return;
    if (status) states.set(messageId, { messageId, status });
    else states.delete(messageId);
    setStatuses([...states.values()]);
  };

  /** A surface of this activity is not lost, or not any more. Without a lost one the activity has not failed. */
  const release = (activity: string, surfaceId: string): void => {
    const surfaces = lost.get(activity);
    if (!surfaces?.delete(surfaceId) || surfaces.size > 0) return;
    lost.delete(activity);
    note(activity, undefined);
  };

  /** Whether an activity may send this. A surface is its last activity's, and an older one draws nothing on it. */
  const mayDraw = (activity: string, message: unknown, created: ReadonlySet<string>): boolean => {
    const surfaceId = targetOf(message) ?? '';
    if (created.has(surfaceId) || owners.get(surfaceId) === activity || !processor.surface(surfaceId)) return true;
    say('error', `Another activity has the surface: ${surfaceId}.`, surfaceId);
    return false;
  };

  /** What these messages created is the activity's now, and had its full paint. What they were to create and did not is lost. */
  const own = (activity: string, messages: readonly unknown[], isRight: boolean): void => {
    const created = createdBy(messages);
    for (const surfaceId of created) if (processor.surface(surfaceId)) {
      owners.set(surfaceId, activity);
      sure.delete(surfaceId);
      if (isRight) {
        sure.add(surfaceId);
        doubts = 0;
      }
    }
    // In their order: one that is deleted after it was refused is not missed, and one that is refused after that is.
    for (const message of messages) {
      for (const surfaceId of createdBy([message])) if (!processor.surface(surfaceId)) lost.set(activity, (lost.get(activity) ?? new Set()).add(surfaceId));
      for (const surfaceId of deletedBy([message])) release(activity, surfaceId);
    }
  };

  /**
   * 2.3: draws an activity from its start. What it drew before, and does not any more, goes, unless this is a part of it.
   * `isSame`: this activity has painted these very messages, and the agent has touched nothing since. So a surface that
   * is still the activity's keeps its data, also when it is in doubt.
   */
  const paint = (activity: string, messages: readonly unknown[], isWhole = true, isSame = false): void => {
    const created = createdBy(messages);
    if (isWhole) for (const surfaceId of lost.get(activity) ?? []) release(activity, surfaceId);
    const kept = new Map<string, unknown[]>();
    /** What the root of these does not reach is no mistake. */
    const judged = new Set(holdsLeftBehind(contents.get(activity)) ? created : []);
    const isOwn = (surfaceId: string): boolean => isSame && owners.get(surfaceId) === activity;
    if ([...created].some(surfaceId => processor.surface(surfaceId))) {
      const next = tried(processor, messages);
      for (const surfaceId of created) {
        const [live, fresh] = [processor.surface(surfaceId), next?.surface(surfaceId)];
        const changes = live && fresh && (isOwn(surfaceId) || sure.has(surfaceId)) && changesTo(live, fresh, isOwn(surfaceId));
        if (!next || !changes) continue;
        kept.set(surfaceId, changes);
        // The changes bring every component at once, so the live surface cannot tell which of them a message left behind.
        if (isComplete(next, surfaceId)) judged.add(surfaceId);
      }
    }
    const attempt = (): boolean => apply([
      ...processor.surfaceIds().filter(surfaceId => !kept.has(surfaceId) && (created.has(surfaceId) || (isWhole && owners.get(surfaceId) === activity))).map(removal),
      ...messages.filter(message => !kept.has(targetOf(message) ?? '') && mayDraw(activity, message, created)),
      ...[...kept.values()].flat(),
    ]);
    let isRight = attempt();
    // The way from the old surface to the new one can pass a cap that neither of them does.
    if (!isRight && kept.size > 0) {
      kept.clear();
      isRight = attempt();
    }
    for (const surfaceId of judged) processor[JUDGED](surfaceId);
    own(activity, messages, isRight);
  };

  /** 2.4: the messages that came after the others. */
  const append = (activity: string, added: readonly unknown[], all: readonly unknown[]): void => {
    const created = createdBy(added);
    // It takes a surface over, and the page needs all of it for that.
    if ([...created].some(surfaceId => processor.surface(surfaceId) && owners.get(surfaceId) !== activity)) return paint(activity, all);
    own(activity, added, apply(added.filter(message => mayDraw(activity, message, created))));
  };

  const draw = (activity: string, content: Content, heirs: Heirs, isSame = false): void => {
    contents.set(activity, content);
    const messages = messagesIn(content);
    const status = messages ? undefined : statusIn(content);
    if (!messages && !status) say('warning', 'A surface activity holds neither messages nor a known status.');
    const created = createdBy(messages ?? []);
    paint(activity, (messages ?? []).filter(message => {
      const surfaceId = targetOf(message) ?? '';
      return !created.has(surfaceId) || (heirs.get(surfaceId) ?? activity) === activity;
    }), true, isSame);
    // After the paint, which may take back that another activity failed. Else the page would say that for a moment.
    note(activity, status);
  };

  const drop = (activity: string): void => {
    contents.delete(activity);
    note(activity, undefined);
    paint(activity, []);
  };

  /** 2.5: for each surface that a restated conversation draws otherwise than before, the last activity that makes it. */
  const heirsIn = (live: ReadonlyMap<string, Content>): Heirs => {
    const heirs = new Map<string, string>();
    const surfacesOf = (content: Content | undefined): Set<string> => createdBy(messagesIn(content) ?? []);
    const changed = new Set([...contents.keys(), ...live.keys()].filter(activity => !jsonEquals(contents.get(activity), live.get(activity)))
      .flatMap(activity => [...surfacesOf(contents.get(activity)), ...surfacesOf(live.get(activity))]));
    if (changed.size > 0) for (const [activity, content] of live) for (const surfaceId of surfacesOf(content)) if (changed.has(surfaceId)) heirs.set(surfaceId, activity);
    return heirs;
  };

  /** An activity that stayed as it was gets the surfaces that another one had until now. */
  const inherit = (activity: string, content: Content, heirs: Heirs): void => {
    if (heirs.size === 0) return;
    const messages = (messagesIn(content) ?? []).filter(message => {
      const surfaceId = targetOf(message) ?? '';
      return heirs.get(surfaceId) === activity && owners.get(surfaceId) !== activity;
    });
    if (messages.length > 0) paint(activity, messages, false);
  };

  /**
   * Brings the page to what the store holds after this event. `SurfacePage` of `forma-a2ui`
   * (crates/forma-a2ui/src/testing.rs) does the same for a test of an agent, and tests/fixtures/second-tab.json holds
   * the two to one case.
   */
  const follow = (event: AgUiEvent, store: RunStore): void => {
    const live = new Map(store.conversation().filter(isSurfaceActivity).map(({ id, content }) => [id, content]));
    const heirs: Heirs = event.type === 'MESSAGES_SNAPSHOT' ? heirsIn(live) : new Map();
    for (const activity of contents.keys()) if (!live.has(activity)) drop(activity);

    const about = activityOf(event);
    // The store took nothing: there is no such activity, or a message of another kind has the id.
    if (about !== undefined && !live.has(about)) doubt();
    for (const [activity, content] of live) {
      const before = contents.get(activity);
      const change = activity === about ? event : undefined;
      const added = change?.type === 'ACTIVITY_DELTA' ? addedBy(change.patch) : undefined;
      // The store keeps the content when a snapshot says the same, and the page may still have changed since.
      if (before === undefined || (change?.type === 'ACTIVITY_SNAPSHOT' && change.replace !== false)) draw(activity, content, heirs, before !== undefined && isRestated(event) && jsonEquals(messagesIn(content), messagesIn(before)));
      else if (content === before) {
        // The patch did not apply. Or it changed nothing, and then this costs one full paint.
        if (change?.type === 'ACTIVITY_DELTA') doubt();
        inherit(activity, content, heirs);
      } else if (added !== undefined) {
        contents.set(activity, content);
        append(activity, added, messagesIn(content) ?? []);
      } else if (jsonEquals(content, before)) inherit(activity, content, heirs);
      else draw(activity, content, heirs);
    }
  };

  /** 4.1: the surfaces that the next request names: by choice the one it is about, and then the last that was painted. */
  const nameable = (wanted = ''): string[] => {
    let room = MAX_OTHERS;
    return sent ? [] : [...new Set([wanted, ...[...sure].reverse()])].filter(surfaceId => {
      const content = contents.get(owners.get(surfaceId) ?? '');
      return sure.has(surfaceId) && content && (messagesIn(content) ?? []).length <= MAX_MESSAGES && countValues(content) <= MAX_VALUES;
    }).filter((surfaceId, at) => !at || (room -= Math.max(MIN_OTHER, new TextEncoder().encode(surfaceId).length)) >= 0);
  };

  return {
    hooks: store => ({
      onRequest(input) {
        // The last run was never settled, so nobody knows how it ended.
        if (sent !== undefined) doubt();
        sent = input;
        source = store;
        isCancelled = false;
      },
      onEvent(event) {
        if (isDisposed) return;
        if (event.type === 'RUN_STARTED') {
          if (sent !== undefined && event.runId === sent.runId) waiting = notCarriedBy(sent, waiting);
          isCancelled = false;
        } else if (event.type === 'RUN_ERROR') doubt();
        else if (event.type === 'RUN_FINISHED') {
          isCancelled = event.outcome?.type === 'cancelled';
          if (isCancelled) doubt();
        } else if (event.type === 'ACTIVITY_SNAPSHOT' || event.type === 'ACTIVITY_DELTA' || event.type === 'MESSAGES_SNAPSHOT') follow(event, store);
        else if (carriesCalls(event)) say('warning', 'Function calls between agent and renderer are not supported. The message was ignored.');
      },
    }),

    settled({ status, failure: { status: http = 0 } = {} }) {
      // No request went out, as when a question is open and the person pressed something else. So nothing is in doubt.
      if (sent === undefined) return;
      const { paint, replay } = formaIn(sent);
      sent = undefined;
      // 2.7: the server would not say again what it has. No run took place, so there is no end of one to act on.
      if ((paint || replay) && http >= 400 && http < 500) return;
      // What is still missing now is reported, which is a doubt.
      if (status === 'finished' && !isCancelled) processor.complete();
      else {
        processor.settle();
        doubt();
      }
      // The page then has another state than the one the surface was drawn from, and would name the wrong one.
      if (source?.warnings().some(warning => warning.startsWith('patch-not-applied:STATE'))) doubt();
      // 2.6: a run that is over sends no other state.
      batch(() => {
        for (const messageId of states.keys()) note(messageId, 'failed');
        // A surface that was refused has no frame in which anybody could say that it is missing.
        for (const messageId of lost.keys()) note(messageId, 'failed');
      });
    },

    served({ messageId, messages }) {
      // The page has applied them, so what they made is the activity's and sure. The activity has no content here before
      // the store has: a change to it could not be applied (2.4).
      own(messageId, messages, true);
    },

    async input({ action, paint = false, replay = false, shows } = {}) {
      const capabilities = await processor.getRendererCapabilities({ includeInlineCatalogs: inlineCatalogs });
      // Nothing waits from here on, so the rest is of one moment.
      const held = processor.getRendererDataModel();
      // They share the room. The press goes first: it arrives without the data, and without the state the server paints in full.
      const press = action ? JSON.stringify(action) : '';
      const data = held && isTaken(JSON.stringify(held) + press) ? held : undefined;
      const isShown = shows === undefined || isTaken(JSON.stringify([shows, data]) + press);
      return writeRequest({
        // No run has brought these yet: an empty field there is the document's, and no word of the person.
        fromDocument: [...owners].flatMap(([surfaceId, activity]) => (contents.has(activity) ? [] : surfaceId)),
        action, paint, replay, shows, capabilities, data, messages: [...waiting], surfaces: isShown ? nameable(action?.surfaceId) : [], catalog: processor.catalogs[0],
      });
    },

    statuses,
    trusted: () => nameable().length > 0 && (doubts === 0 || (lost.size === 0 && [...owners.keys()].every(id => sure.has(id)))),
    dispose() {
      isDisposed = true;
      stopReports();
      stopDeletions();
      stopCreations();
    },
  };
}

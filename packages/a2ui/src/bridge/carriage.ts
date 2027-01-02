// The names that docs/design/agent-ui/BRIDGE.md gives to the places in an event and in a request. They are read and
// written here and nowhere else. The numbers are the sections of that document.
import type { ActivityMessage, Event as AgUiEvent, JsonPatch, Message, RunAgentInput } from '@getforma/ag-ui';
import type { Catalog } from '../engine/catalog.js';
import { isObject, jsonEquals } from '../engine/json.js';
import type { RendererCapabilities, RendererDataModel, RendererToAgentMessage, UserAction } from '../generated/types.js';

/** 2.1 */
const ACTIVITY = 'a2ui-surface';
const OPERATIONS = 'a2ui_operations';
/** 2.3 */
const LEFT_BEHIND = 'forma.leftBehind';
/** 3.3: upstream's middleware finds the page's catalog by this sentence. */
const CATALOG_CONTEXT = 'A2UI Component Schema — available components for generating UI surfaces. Use these component names and properties when creating A2UI operations.';
/** 2.6 */
const STATUSES = ['building', 'retrying', 'failed'] as const;

export type Status = (typeof STATUSES)[number];
export type Content = ActivityMessage['content'];

export const isSurfaceActivity = (message: Message): message is ActivityMessage => message.role === 'activity' && message.activityType === ACTIVITY;

/** 2.3: the event that paints an activity with these messages. */
export const paintOf = (messageId: string, messages: readonly unknown[]) => ({ type: 'ACTIVITY_SNAPSHOT' as const, messageId, activityType: ACTIVITY, replace: true, content: { [OPERATIONS]: messages } });

/** The activity that an event paints or changes, if it carries a surface. */
export const activityOf = (event: AgUiEvent): string | undefined =>
  ((event.type === 'ACTIVITY_SNAPSHOT' || event.type === 'ACTIVITY_DELTA') && event.activityType === ACTIVITY ? event.messageId : undefined);

/**
 * 2.3: whether a full paint only says again what the thread has, because the page did not say that it has it. The agent
 * has not touched the surface in this run, so what a person typed there is still theirs.
 */
export function isRestated(event: AgUiEvent): boolean {
  const forma = event.type === 'ACTIVITY_SNAPSHOT' ? event.metadata?.forma : undefined;
  return isObject(forma) && isObject(forma.restated) && forma.restated.version === 1;
}

/** The A2UI messages in an activity's content. Undefined when it has none, which a status has not. */
export function messagesIn(content: Content | undefined): readonly unknown[] | undefined {
  const messages = content?.[OPERATIONS];
  return Array.isArray(messages) ? messages : undefined;
}

/** 2.3: whether the server says that what the root does not reach in its paint was left behind by an update. */
export const holdsLeftBehind = (content: Content | undefined): boolean => content?.[LEFT_BEHIND] === true;

export const statusIn = (content: Content): Status | undefined => STATUSES.find(status => status === content.status);

/** 2.4: the messages that a patch adds at the end. Undefined when it does anything else. */
export function addedBy(patch: JsonPatch): unknown[] | undefined {
  const added = patch.flatMap(operation => (operation.op === 'add' && operation.path === `/${OPERATIONS}/-` ? [operation.value] : []));
  return added.length === patch.length ? added : undefined;
}

/** 4.4: the event that will carry function calls. */
export const carriesCalls = (event: AgUiEvent): boolean => event.type === 'CUSTOM' && event.name === 'forma.a2ui';

/** What the next request says for A2UI. */
export interface Outgoing {
  readonly action: UserAction | undefined;
  /** The surfaces that are still what the server painted. `shows` is of the first one. */
  readonly surfaces: readonly string[];
  readonly shows: unknown;
  readonly paint: boolean;
  readonly replay: boolean;
  readonly messages: readonly RendererToAgentMessage[];
  readonly capabilities: RendererCapabilities;
  readonly data: RendererDataModel | undefined;
  /** 3.3: the surfaces whose data is that of the document, and what a person entered since. */
  readonly fromDocument: readonly string[];
  /** The page's preferred one. */
  readonly catalog: Catalog | undefined;
}

/** 3.2, 3.3 and 4. */
export function writeRequest({ action, surfaces: [surfaceId, ...others], shows, paint, replay, messages, capabilities, data, fromDocument, catalog }: Outgoing): Pick<RunAgentInput, 'forwardedProps' | 'context'> {
  const version = 1;
  return {
    forwardedProps: {
      ...(action && { a2uiAction: { userAction: action } }),
      forma: {
        ...(surfaceId !== undefined && { surface: { version, surfaceId, shows, ...(others.length > 0 && { others }) } }),
        ...(paint && { paint: { version } }),
        ...(replay && { replay: { version } }),
        a2ui: {
          version,
          ...(messages.length > 0 && { messages }),
          a2uiRendererCapabilities: capabilities,
          ...(data && { a2uiRendererDataModel: data, ...(fromDocument[0] && { fromDocument }) }),
        },
      },
    },
    context: catalog ? [{ description: CATALOG_CONTEXT, value: describe(catalog, capabilities) }] : [],
  };
}

/** The names of the components, and their schemas when the page sends its catalogs. */
function describe({ id: catalogId, protocolVersion, components }: Catalog, capabilities: RendererCapabilities): string {
  const document = capabilities['1.0'].inlineCatalogs?.find(inline => inline.catalogId === catalogId);
  return JSON.stringify({ catalogId, protocolVersion, components: document?.components ?? Object.fromEntries(Object.keys(components).map(name => [name, {}])) });
}

/** What a request says under `forma`. An application may have sent one without what the bridge gave it. */
export const formaIn = ({ forwardedProps }: RunAgentInput): { paint?: unknown; replay?: unknown; a2ui?: { messages?: unknown } } => (forwardedProps as { forma?: object } | undefined)?.forma ?? {};

/** Of the messages that wait, those that a request does not carry. */
export function notCarriedBy<M extends RendererToAgentMessage>(request: RunAgentInput, waiting: readonly M[]): M[] {
  const carried = formaIn(request).a2ui?.messages;
  return waiting.filter(message => !(Array.isArray(carried) && carried.some(each => jsonEquals(each, message))));
}

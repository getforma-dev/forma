import type { Event as AgUiEvent, EventType } from './generated/types.js';
import { ProtocolViolation, type SequenceRule } from './sequence.js';

/** What one kind of chunk stands for. */
interface Shorthand {
  readonly id: 'messageId' | 'toolCallId';
  /** What the chunk that opens an item must carry. */
  readonly needs: readonly string[];
  /** The start, the content and the end. */
  readonly events: readonly [EventType, EventType, EventType];
}

// A kind of chunk that is not here passes unexpanded. FORMA-522 adds the reasoning chunks.
const SHORTHANDS: Partial<Record<EventType, Shorthand>> = {
  TEXT_MESSAGE_CHUNK: { id: 'messageId', needs: ['messageId'], events: ['TEXT_MESSAGE_START', 'TEXT_MESSAGE_CONTENT', 'TEXT_MESSAGE_END'] },
  TOOL_CALL_CHUNK: { id: 'toolCallId', needs: ['toolCallId', 'toolCallName'], events: ['TOOL_CALL_START', 'TOOL_CALL_ARGS', 'TOOL_CALL_END'] },
};

/** What describes an item. A later chunk may repeat it, with the same value only. */
const DESCRIBES = ['role', 'name', 'toolCallName', 'parentMessageId', 'subagentRunId'];

/** These close no chunk stream. Every other event closes the one in its lane. */
const ASIDE = /^(RAW|ACTIVITY_.*|REASONING_ENCRYPTED_VALUE|SUBAGENT_STARTED)$/;
/** These close the chunk stream of every lane. */
const RUN_LEVEL = /^(RUN_.*|MESSAGES_SNAPSHOT)$/;

/** Any event, read by the names of its fields. */
interface Fields extends Readonly<Record<string, unknown>> {
  readonly type: EventType;
  readonly messageId?: string;
  readonly toolCallId?: string;
  readonly parentMessageId?: string;
  readonly subagentRunId?: string;
}

interface ChunkStream {
  readonly shorthand: Shorthand;
  readonly id: string;
  /** Whose work it is: a subagent's, by its `subagentRunId`, or the agent's own. */
  readonly lane: string | undefined;
  /** What the first chunk said about the item. */
  readonly opened: Readonly<Record<string, unknown>>;
}

/** One of the events that a chunk stands for. As JSON has it, a field that is undefined is absent. */
const write = ({ shorthand, id, lane }: ChunkStream, part: 0 | 1 | 2, more?: object): Fields =>
  JSON.parse(JSON.stringify({ ...more, type: shorthand.events[part], [shorthand.id]: id, subagentRunId: lane })) as Fields;

/**
 * Gives the stage that writes chunks out as the start, content and end events they stand for. It is called with
 * every event of one response, because what comes after a chunk is what ends it. A lane has one open chunk stream.
 */
export function createChunkExpander(): (event: AgUiEvent) => AgUiEvent[] {
  let open: readonly ChunkStream[] = [];
  // The lane of whoever opened an item, because an event that goes on with one, and a call on its message, need not say so.
  const owners = new Map<string | undefined, string | undefined>();

  const expand = (event: Fields): Fields[] => {
    const { type, messageId, toolCallId, parentMessageId, subagentRunId: tag, delta, metadata, rawEvent } = event;
    if (ASIDE.test(type)) return [event];

    // A message and a call may share an id. A result belongs to its call. Some events have neither.
    const item = toolCallId === undefined ? messageId : `call ${toolCallId}`;
    // A call belongs to whoever has the message that holds it.
    const lane = tag ?? owners.get(item) ?? owners.get(parentMessageId);
    const close = (): Fields[] => {
      for (const each of [item, parentMessageId]) if (each !== undefined && !owners.has(each)) owners.set(each, lane);
      const closing = open.filter(stream => stream.lane === lane || RUN_LEVEL.test(type));
      open = open.filter(stream => !closing.includes(stream));
      return closing.map(stream => write(stream, 2));
    };
    const shorthand = SHORTHANDS[type];
    if (!shorthand) return [...close(), event];

    const refuse = (rule: SequenceRule, what: string) => { throw new ProtocolViolation(rule, `${type}: ${what}`); };
    const id = event[shorthand.id];
    const alike = open.filter(stream => stream.shorthand === shorthand);
    // Without an id it goes on with what is open in its lane, and without a lane with the agent's own or the only one there is.
    let stream = alike.find(each => (id === undefined ? each.lane === tag : each.id === id));
    if (!stream && id === undefined && tag === undefined) {
      if (alike.length > 1) refuse('incomplete-chunk', `no ${shorthand.id}, and several are open`);
      stream = alike[0];
    }
    const expanded: Fields[] = [];
    if (stream) {
      for (const name of DESCRIBES) if (event[name] !== undefined && event[name] !== stream.opened[name]) refuse('conflicting-chunk', `not the ${name} that ${stream.id} was opened with`);
    } else {
      for (const name of shorthand.needs) if (event[name] === undefined) refuse('incomplete-chunk', `an item opens with a ${name}`);
      expanded.push(...close());
      // A role that is left out is the assistant's.
      stream = { shorthand, id: id as string, lane, opened: { role: 'assistant', ...event, subagentRunId: lane } };
      open = [...open, stream];
      expanded.push(write(stream, 0, { ...event, delta: undefined, timestamp: undefined }));
    }
    // A last chunk may bring only metadata, which still has to reach the item.
    if (delta !== undefined || (!expanded.length && (metadata ?? rawEvent) !== undefined)) expanded.push(write(stream, 1, { delta: delta ?? '', metadata, rawEvent }));
    return expanded;
  };

  return expand as unknown as (event: AgUiEvent) => AgUiEvent[];
}

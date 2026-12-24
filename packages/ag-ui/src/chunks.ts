import type { Event as AgUiEvent, EventType } from './generated/types.js';
import { ProtocolViolation, type SequenceRule } from './sequence.js';

/** What one kind of chunk stands for. */
interface Shorthand {
  readonly id: 'messageId' | 'toolCallId';
  /** What describes the item. A later chunk may repeat it, with the same value only. */
  readonly describes: readonly string[];
  /** What else the chunk that opens an item must carry, beside the id. */
  readonly needs?: string;
  /** The start, the content and the end. */
  readonly events: readonly [EventType, EventType, EventType];
}

// A kind of chunk that is not here passes unexpanded. FORMA-522 adds the reasoning chunks.
const SHORTHANDS: Partial<Record<EventType, Shorthand>> = {
  TEXT_MESSAGE_CHUNK: { id: 'messageId', describes: ['role', 'name'], events: ['TEXT_MESSAGE_START', 'TEXT_MESSAGE_CONTENT', 'TEXT_MESSAGE_END'] },
  TOOL_CALL_CHUNK: { id: 'toolCallId', describes: ['toolCallName', 'parentMessageId'], needs: 'toolCallName', events: ['TOOL_CALL_START', 'TOOL_CALL_ARGS', 'TOOL_CALL_END'] },
};

/** These close no chunk stream. Every other event closes the one in its lane. */
const ASIDE: readonly EventType[] = ['RAW', 'ACTIVITY_SNAPSHOT', 'ACTIVITY_DELTA', 'REASONING_ENCRYPTED_VALUE', 'SUBAGENT_STARTED'];
/** These close the chunk stream of every lane. */
const RUN_LEVEL: readonly EventType[] = ['RUN_STARTED', 'RUN_FINISHED', 'RUN_ERROR', 'MESSAGES_SNAPSHOT'];

/** Any event, read by the names of its fields. */
interface Fields extends Readonly<Record<string, unknown>> {
  readonly type: EventType;
  readonly messageId?: string;
  readonly toolCallId?: string;
  readonly subagentRunId?: string;
}

/** The work of the agent itself, or of one subagent by its `subagentRunId`. */
type Lane = string | undefined;

interface ChunkStream {
  readonly shorthand: Shorthand;
  readonly id: string;
  /** The first chunk. */
  readonly opener: Fields;
}

/** An event without the fields that are undefined. */
const eventOf = (fields: Fields): Fields => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as Fields;

/**
 * Gives the stage that writes chunks out as the start, content and end events they stand for. It is called with
 * every event of one response, because what comes after a chunk is what ends it. A lane has one open chunk stream.
 */
export function createChunkExpander(): (event: AgUiEvent) => AgUiEvent[] {
  const open = new Map<Lane, ChunkStream>();
  // Which subagent has an item, because an event that goes on with one need not say so.
  const owners = new Map<string, string>();

  const close = (lane: Lane): Fields[] => {
    const stream = open.get(lane);
    open.delete(lane);
    return stream ? [eventOf({ type: stream.shorthand.events[2], [stream.shorthand.id]: stream.id, subagentRunId: lane })] : [];
  };

  const expand = (event: Fields): Fields[] => {
    const { type, messageId, toolCallId, subagentRunId: tag, delta, metadata, rawEvent } = event;
    if (ASIDE.includes(type)) return [event];
    if (RUN_LEVEL.includes(type)) return [...[...open.keys()].flatMap(close), event];

    // A message and a call may share an id. A result belongs to its call. Some events have neither.
    const item = toolCallId !== undefined ? `call ${toolCallId}` : messageId !== undefined ? `message ${messageId}` : '';
    let lane: Lane = tag ?? owners.get(item);
    const own = () => { if (item && lane !== undefined) owners.set(item, lane); };
    const shorthand = SHORTHANDS[type];
    if (!shorthand) {
      own();
      return [...close(lane), event];
    }

    const refuse = (rule: SequenceRule, what: string) => { throw new ProtocolViolation(rule, `${type}: ${what}`); };
    const { id: key, describes, needs = key, events } = shorthand;
    const id = event[key];
    const alike = [...open].filter(([, stream]) => stream.shorthand === shorthand);
    if (id === undefined && tag === undefined && !alike.some(([each]) => each === undefined)) {
      // Not the agent's own, so it goes on with the one item of its kind that is open.
      if (alike.length > 1) refuse('incomplete-chunk', `it has no ${key}, and more than one item is open`);
      lane = alike[0]?.[0];
    }
    let stream = open.get(lane);
    const expanded: Fields[] = [];
    const base = { subagentRunId: lane, metadata, rawEvent };
    const goesOn = stream?.shorthand === shorthand && (id === undefined || id === stream.id);
    if (goesOn) {
      const conflict = describes.find(name => event[name] !== undefined && event[name] !== (stream?.opener[name] ?? (name === 'role' ? 'assistant' : undefined)));
      if (conflict) refuse('conflicting-chunk', `${conflict} is not what ${stream?.id} was opened with`);
    } else {
      if (id === undefined || event[needs] === undefined) return refuse('incomplete-chunk', `the first chunk of an item needs its ${id === undefined ? key : needs}`);
      if (alike.some(([, each]) => each.id === id)) refuse('conflicting-chunk', `subagentRunId is not what ${id} was opened with`);
      expanded.push(...close(lane), eventOf({ type: events[0], [key]: id, ...base, ...Object.fromEntries(describes.map(name => [name, event[name]])) }));
      open.set(lane, stream = { shorthand, id, opener: event });
      own();
    }
    // A last chunk may bring only metadata, which still has to reach the item.
    if (delta !== undefined || (goesOn && (metadata ?? rawEvent) !== undefined)) expanded.push(eventOf({ type: events[1], [key]: stream?.id, ...base, delta: delta ?? '' }));
    return expanded;
  };

  return expand as unknown as (event: AgUiEvent) => AgUiEvent[];
}

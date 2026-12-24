import { readFileSync } from 'node:fs';

// A stream as a newer producer would send it: with events and members that 1.0 does not know. Where a member may be
// added is read from the official schema, and not from our own tables, which are what is being tested.

interface Schema {
  $ref?: string; allOf?: Schema[]; oneOf?: Schema[]; properties?: Record<string, Schema>; items?: Schema;
  const?: unknown; type?: string; unevaluatedProperties?: boolean;
}
const { $defs } = JSON.parse(readFileSync(new URL('../../../../spec/vendor/ag-ui/upstream/spec/1.0/schema.json', import.meta.url), 'utf8')) as { $defs: Record<string, Schema> };

/**
 * The members that the draft of 1.1 adds, each optional, by the definition they stand in. From `spec/draft/schema.json`
 * at the vendored commit (`spec/vendor/ag-ui/PROVENANCE.json`). The draft is not vendored, because it still changes.
 */
export const DRAFT: Record<string, Record<string, unknown>> = {
  ToolCallResultEvent: { error: 'the tool was too slow' },
  ReasoningEncryptedValueEvent: { encryptedValueType: 'signature' },
  BaseMessage: { encryptedValueType: 'signature' },
  ToolMessage: { encryptedValueType: 'signature' },
  ReasoningMessage: { encryptedValueType: 'redacted' },
  ToolCall: { encryptedValueType: 'signature' },
};

export const UNKNOWN_EVENT = { type: 'FUTURE_EVENT', messageId: 'm', delta: 'nobody reads this', nested: { type: 'RUN_ERROR' } };
const UNKNOWN_MEMBER = { futureMember: { role: 'system', content: ['nobody reads this'] } };

/** The definitions a value is held to, by name, with those they build on. */
function parts(schema: Schema, value: unknown): [name: string, Schema][] {
  if (schema.$ref) {
    const name = schema.$ref.slice('#/$defs/'.length);
    const target = $defs[name];
    if (!target) throw new Error(`no definition ${name}`);
    return [[name, target], ...parts({ ...target, $ref: undefined }, value).slice(1)];
  }
  const branches = [...schema.allOf ?? [], ...(schema.oneOf ?? []).filter(branch => fits(branch, value))];
  return [['', schema], ...branches.flatMap(branch => parts(branch, value))];
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Whether a branch of a union is the one for this value, by its constants or its JSON type. */
function fits(branch: Schema, value: unknown): boolean {
  if (branch.type === 'array') return Array.isArray(value);
  if (!isObject(value)) return false;
  const constants = parts(branch, value).flatMap(([, { properties = {} }]) => Object.entries(properties).filter(([, member]) => member.const !== undefined));
  // A constant may be optional, as the role of a tool result is.
  const present = constants.filter(([key]) => Object.hasOwn(value, key));
  return present.length > 0 && present.every(([key, member]) => value[key] === member.const);
}

/** Adds what 1.0 does not know wherever the schema describes an object, and leaves the open ones alone. `planted` counts by definition. */
function decorate(schema: Schema, value: unknown, planted: Map<string, number>): unknown {
  const held = parts(schema, value);
  if (Array.isArray(value)) {
    const items = held.find(([, part]) => part.items)?.[1].items;
    return items ? value.map(item => decorate(items, item, planted)) : value;
  }
  if (!isObject(value)) return value;
  const members = Object.fromEntries(Object.entries(value).map(([key, member]) => {
    const described = held.find(([, { properties = {} }]) => Object.hasOwn(properties, key))?.[1].properties?.[key];
    return [key, described ? decorate(described, member, planted) : member];
  }));
  if (!held.some(([, part]) => part.unevaluatedProperties === false)) return members;
  const added: Record<string, unknown> = { ...UNKNOWN_MEMBER };
  for (const [name] of held) if (DRAFT[name]) {
    Object.assign(added, DRAFT[name]);
    planted.set(name, (planted.get(name) ?? 0) + 1);
  }
  return { ...added, ...members };
}

/** The stream with an unknown event before, between and after its events, and unknown members in them. */
export function decorateStream(stream: readonly unknown[], planted = new Map<string, number>()): unknown[] {
  return [UNKNOWN_EVENT, ...stream.flatMap(event => {
    const decorated = decorate({ $ref: '#/$defs/Event' }, event, planted);
    return [isObject(decorated) && decorated.type === 'RUN_STARTED' ? { ...decorated, protocolVersion: '1.1' } : decorated, UNKNOWN_EVENT];
  })];
}

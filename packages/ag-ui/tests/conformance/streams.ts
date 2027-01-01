import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { expect } from 'vitest';
import { answerFor, suitesFor, type Outcome } from '../../../../scripts/agent-ui-profile.mjs';
import { activities, createAgUiClient, interrupts, metadata, selectState, snapshots, state, steps, text, tools, usage, type Event as AgUiEvent, type EventFamily, type Message, type RunFailure, type RunStore } from '../../src/index.js';
import { scriptAgent } from '../../src/testing.js';
import { wire } from '../support.js';

// Upstream's event streams, replayed through the whole reader. docs/design/agent-ui/CONFORMANCE.md has the rules.
export const SUITE = 'spec/1.0/conformance/streams';
export const STREAMS = new URL(`../../../../spec/vendor/ag-ui/upstream/${SUITE}/`, import.meta.url);
/** A case that hangs counts as a failure. Each takes a millisecond or two, so only a hang is this slow. */
export const TIME_LIMIT_MS = 10_000;

/** Every family. A ticket that adds one adds it here, before `metadata()`. */
const FAMILIES = [text(), steps(), activities(), state(), snapshots(), usage(), interrupts(), tools(), metadata()];

/**
 * Why each stream that must be refused is refused, by our own rule: a protocol rule, or the place of the malformed
 * value. `errorContains` in the fixture is the reference client's wording, so it is not compared.
 */
export const REFUSED_FOR: Record<string, { rule: string } | { malformed: string }> = {
  'chunk-conflicting-role-fatal': { rule: 'conflicting-chunk' },
  'chunk-conflicting-tool-name-fatal': { rule: 'conflicting-chunk' },
  'content-without-start-fatal': { rule: 'not-open' },
  'custom-closes-chunk-stream-fatal': { rule: 'incomplete-chunk' },
  'event-after-run-finished-fatal': { rule: 'event-after-close' },
  'first-chunk-missing-id-fatal': { rule: 'incomplete-chunk' },
  'first-event-not-run-started-fatal': { rule: 'first-event' },
  'first-tool-chunk-missing-name-fatal': { rule: 'incomplete-chunk' },
  'malformed-known-field-fatal': { malformed: 'TEXT_MESSAGE_CONTENT/delta' },
  'nested-run-started-fatal': { rule: 'nested-run' },
  'open-message-at-run-finished-fatal': { rule: 'open-at-finish' },
  'reasoning-message-wrong-role-fatal': { malformed: 'REASONING_MESSAGE_START/role' },
  'step-finished-without-start-fatal': { rule: 'not-open' },
  'subagent-started-missing-name-fatal': { malformed: 'SUBAGENT_STARTED/name' },
  'unknown-outcome-array-fatal': { malformed: 'RUN_FINISHED/outcome' },
};

/** Our code for each warning a fixture names, which again is the reference client's wording. */
export const WARNED_AS: Record<string, string> = {
  'producer-declares-newer-version-warns': 'newer-version:1.1',
  'producer-declares-uninterpretable-version-warns': 'unreadable-version:draft',
  'state-delta-unappliable-warns-and-keeps': 'patch-not-applied:STATE_DELTA: /absent/deeper does not resolve',
  'state-delta-unknown-op-dropped': 'stripped:STATE_DELTA/delta/0',
  'unknown-event-dropped': 'dropped-event:FUTURE_EVENT',
  'unknown-outcome-stripped': 'stripped:RUN_FINISHED/outcome',
  'unknown-part-in-message-list': 'stripped:MESSAGES_SNAPSHOT/messages/0/content/1',
  'unknown-property-stripped': 'stripped:TEXT_MESSAGE_CONTENT/futureProp',
};

/** Passes that nearly any reader would give, and why. Printed apart. */
export const WEAK: Record<string, string> = {
  'activity-delta-missing-target-tolerated': 'a page without activities() passes too, because no message is all it expects',
  'run-finished-interrupt-outcome-accepted': 'a page without interrupts() passes too, because only the event is looked at. tests/interrupts/ has the rest',
  'encrypted-value-unknown-entity-tolerated': 'we do not reduce encrypted values, so nothing looks for the item',
};

export interface Fixture {
  name: string;
  input?: { threadId?: string; runId?: string; messages?: Message[] };
  stream: unknown[];
  expect: {
    outcome?: 'completed' | 'failed'; errorContains?: string; runError?: true | string;
    eventTypes?: string[]; eventTypesAbsent?: string[]; eventPaths?: Record<string, unknown>; eventAbsentPaths?: string[];
    warnings?: string[]; noWarnings?: boolean; messageCount?: number; messages?: unknown[]; state?: unknown; request?: unknown;
  };
}
// A key that is ignored is a check that never ran. `expectOverrides` describes another client and is skipped on purpose.
const KEYS = {
  fixture: ['name', 'area', 'description', 'specPage', 'kill', 'input', 'stream', 'expect', 'expectOverrides'],
  input: ['threadId', 'runId', 'messages'],
  expect: ['outcome', 'errorContains', 'runError', 'eventTypes', 'eventTypesAbsent', 'eventPaths', 'eventAbsentPaths', 'warnings', 'noWarnings', 'messageCount', 'messages', 'state', 'request'],
};

/** The file as it is. One that the profile leaves out may expect things this harness does not know. */
export const load = (name: string): Fixture => JSON.parse(readFileSync(new URL(`${name}.json`, STREAMS), 'utf8')) as Fixture;

export function readFixture(name: string): Fixture {
  const fixture = load(name);
  const strange = (value: object | undefined, known: string[]) => Object.keys(value ?? {}).filter(key => !known.includes(key));
  expect([...strange(fixture, KEYS.fixture), ...strange(fixture.input, KEYS.input), ...strange(fixture.expect, KEYS.expect)], 'keys this harness does not know').toEqual([]);
  expect(fixture.name).toBe(name);
  return fixture;
}

/** The value at a dotted path, in a list of one, or an empty list when it is absent. */
function at(root: unknown, path: string): unknown[] {
  let value = root;
  for (const key of path.split('.')) {
    if (typeof value !== 'object' || value === null || !Object.hasOwn(value, key)) return [];
    value = (value as Record<string, unknown>)[key];
  }
  return [value];
}

function refusalOf(failure: RunFailure | undefined): { rule: string } | { malformed: string } | undefined {
  if (failure?.kind === 'protocol') return { rule: String(failure.rule) };
  return failure?.kind === 'malformed' ? { malformed: failure.message.split(':')[0] ?? '' } : undefined;
}

/** What a reader made of a stream: all that an expectation may be about. */
export interface Reading {
  status: string;
  failure?: RunFailure;
  events: AgUiEvent[];
  warnings: string[];
  conversation: Message[];
  state: unknown;
  request?: unknown;
}

/** Reads the events with our reader and every family it has, or with fewer. */
export async function read({ input }: Fixture, stream: readonly unknown[], families: readonly EventFamily[] = FAMILIES): Promise<Reading & { store: RunStore }> {
  const events: AgUiEvent[] = [];
  const replay = scriptAgent(wire(...stream));
  const client = createAgUiClient({ url: '/run', families, fetch: replay.fetch });
  const { store } = client;
  const { status, failure } = await client.run({ threadId: 't', runId: 'r', messages: [], ...input }, { onEvent: event => events.push(event) });
  return { status, failure, events, warnings: store.warnings(), conversation: store.conversation(), state: selectState(store), request: replay.requests[0], store };
}

/** Throws unless the reading is what upstream expects of the stream. */
export function judge({ name, stream, expect: wanted }: Fixture, { status, failure, events, warnings, conversation, state: held, request }: Reading): void {
  if (wanted.outcome === 'failed') {
    expect(status).toBe('rejected');
    expect(REFUSED_FOR, 'a refusal needs its own rule here').toHaveProperty([name]);
    expect(refusalOf(failure)).toEqual(REFUSED_FOR[name]);
  } else {
    // The reference client raises every error a run reports. Ours hands each one on, and the last run decides how it settles.
    const errors = events.flatMap(event => (event.type === 'RUN_ERROR' ? [event.message] : []));
    expect(errors).toEqual(wanted.runError === undefined ? [] : [typeof wanted.runError === 'string' ? expect.stringContaining(wanted.runError) : expect.any(String)]);
    const last = stream.map(event => (event as { type: string }).type).filter(type => type === 'RUN_STARTED' || type === 'RUN_ERROR').at(-1);
    expect({ status, kind: failure?.kind }).toEqual(last === 'RUN_ERROR' ? { status: 'failed', kind: 'run-error' } : { status: 'finished', kind: undefined });
  }

  const types = events.map(event => event.type);
  if (wanted.eventTypes) expect(types).toEqual(wanted.eventTypes);
  for (const type of wanted.eventTypesAbsent ?? []) expect(types).not.toContain(type);
  for (const [path, value] of Object.entries(wanted.eventPaths ?? {})) expect(at(events, path), path).toEqual([value]);
  for (const path of wanted.eventAbsentPaths ?? []) expect(at(events, path), path).toEqual([]);

  if (wanted.warnings) {
    expect(WARNED_AS, 'a warning needs our own code here').toHaveProperty([name]);
    expect(warnings).toContain(WARNED_AS[name]);
  }
  if (wanted.noWarnings) expect(warnings).toEqual([]);

  if (wanted.messageCount !== undefined) expect(conversation).toHaveLength(wanted.messageCount);
  if (wanted.messages) expect(conversation).toMatchObject(wanted.messages);
  // Not toEqual: it takes undefined for an absent state.
  if ('state' in wanted) expect(isDeepStrictEqual(held, wanted.state), JSON.stringify(held)).toBe(true);
  if (wanted.request) expect(request).toMatchObject(wanted.request);
}

/** Every stream of the corpus, by the profile's list. */
export const names: readonly string[] = suitesFor('reader').find(({ path }) => path === SUITE)?.cases ?? [];
export const runs = names.filter(name => answerFor('reader', SUITE, name).answer === 'run');

/** Runs one stream, and says why it did not pass. */
export async function attempt(name: string): Promise<{ outcome: Outcome; error?: unknown }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error('took too long')), TIME_LIMIT_MS); });
  const run = async () => {
    const fixture = readFixture(name);
    judge(fixture, await read(fixture, fixture.stream));
  };
  try {
    await Promise.race([run(), late]);
    return { outcome: 'passed' };
  } catch (error) {
    return { outcome: 'failed', error };
  } finally {
    clearTimeout(timer);
  }
}

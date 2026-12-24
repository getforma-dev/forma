import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { afterAll, describe, expect, it } from 'vitest';
import { answerFor, judgeRun, suitesFor, type Outcome, type Pending } from '../../../../scripts/agent-ui-profile.mjs';
import { activities, createAgUiClient, interrupts, metadata, selectState, snapshots, state, steps, text, tools, usage, type Event as AgUiEvent, type Message, type RunFailure } from '../../src/index.js';
import { replayFetch } from '../../src/testing.js';

// Upstream's event streams, replayed through the whole reader. docs/design/agent-ui/CONFORMANCE.md has the rules.
const SUITE = 'spec/1.0/conformance/streams';
const STREAMS = new URL(`../../../../spec/vendor/ag-ui/upstream/${SUITE}/`, import.meta.url);
const PENDING = JSON.parse(readFileSync(new URL('./pending.json', import.meta.url), 'utf8')) as Pending;
/** A case that hangs counts as a failure. Each takes a millisecond or two, so only a hang is this slow. */
const TIME_LIMIT_MS = 10_000;

/** Every family. A ticket that adds one adds it here, before `metadata()`. */
const FAMILIES = [text(), steps(), activities(), state(), snapshots(), usage(), interrupts(), tools(), metadata()];

/**
 * Why each stream that must be refused is refused, by our own rule: a protocol rule, or the place of the malformed
 * value. `errorContains` in the fixture is the reference client's wording, so it is not compared.
 */
const REFUSED_FOR: Record<string, { rule: string } | { malformed: string }> = {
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
const WARNED_AS: Record<string, string> = {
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
const WEAK: Record<string, string> = {
  'encrypted-value-unknown-entity-tolerated': 'we do not reduce encrypted values, so nothing looks for the item',
};

interface Fixture {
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

function readFixture(name: string): Fixture {
  const fixture = JSON.parse(readFileSync(new URL(`${name}.json`, STREAMS), 'utf8')) as Fixture;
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

async function runCase(name: string): Promise<void> {
  const { input, stream, expect: wanted } = readFixture(name);
  const events: AgUiEvent[] = [];
  const replay = replayFetch(stream);
  const client = createAgUiClient({ url: '/run', families: FAMILIES, fetch: replay.fetch });
  const { store } = client;
  const { status, failure } = await client.run({ threadId: 't', runId: 'r', messages: [], ...input }, { onEvent: event => events.push(event) });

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
    expect(store.warnings()).toContain(WARNED_AS[name]);
  }
  if (wanted.noWarnings) expect(store.warnings()).toEqual([]);

  if (wanted.messageCount !== undefined) expect(store.conversation()).toHaveLength(wanted.messageCount);
  if (wanted.messages) expect(store.conversation()).toMatchObject(wanted.messages);
  // Not toEqual: it takes undefined for an absent state.
  if ('state' in wanted) expect(isDeepStrictEqual(selectState(store), wanted.state), JSON.stringify(selectState(store))).toBe(true);
  if (wanted.request) expect(replay.requests[0]).toMatchObject(wanted.request);
}

const names = suitesFor('reader').find(({ path }) => path === SUITE)?.cases ?? [];
const pendingTicket = (name: string) => Object.keys(PENDING).find(ticket => PENDING[ticket]?.[SUITE]?.includes(name));
const outcomes: Record<string, Outcome> = {};
const reasons: Record<string, string> = {};

describe('AG-UI event streams', () => {
  it('finds every stream upstream lists', () => {
    const listed = readFileSync(new URL('MANIFEST.txt', STREAMS), 'utf8').split('\n').filter(line => line.endsWith('.json')).map(line => line.slice(0, -'.json'.length));
    expect(listed).toHaveLength(68);
    expect([...names].sort()).toEqual(listed.sort());
  });

  for (const name of names) {
    const answer = answerFor('reader', SUITE, name);
    if (answer.answer !== 'run') continue;
    const ticket = pendingTicket(name);
    it(ticket ? `${name} (pending: ${ticket})` : name, async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error('took too long')), TIME_LIMIT_MS); });
      const error = await Promise.race([runCase(name), late]).then(() => undefined, (reason: unknown) => reason);
      clearTimeout(timer);
      outcomes[name] = error === undefined ? 'passed' : 'failed';
      reasons[name] = error instanceof Error ? error.message.split('\n')[0] ?? '' : '';
      // A pending case may fail, but it may not pass: then its ticket is done with it.
      if (ticket) expect(error, `${name} passes, so take it off the list of ${ticket}`).toBeDefined();
      else if (error !== undefined) throw error;
    }, TIME_LIMIT_MS + 1_000);
  }

  it('leaves nothing unexplained', () => {
    expect(judgeRun('reader', { [SUITE]: outcomes }, PENDING, { suites: [SUITE] })).toEqual([]);
  });

  it('has a reason only for streams that exist', () => {
    for (const name of [...Object.keys(REFUSED_FOR), ...Object.keys(WARNED_AS), ...Object.keys(WEAK)]) expect(names).toContain(name);
  });

  afterAll(() => {
    const all = Object.entries(outcomes);
    const passed = all.filter(([, outcome]) => outcome === 'passed').map(([name]) => name);
    const left = names.filter(name => !(name in outcomes));
    console.log([
      `AG-UI streams: ${passed.length} passed, ${all.length - passed.length} failed, ${left.length} left out by the profile, ${names.length} in all`,
      ...all.filter(([, outcome]) => outcome === 'failed').map(([name]) => `  ${pendingTicket(name) ?? 'UNEXPLAINED'} ${name}: ${reasons[name]}`),
      ...passed.filter(name => WEAK[name]).map(name => `  weak pass ${name}: ${WEAK[name]}`),
    ].join('\n'));
  });
});

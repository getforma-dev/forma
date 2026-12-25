import { describe, expect, it } from 'vitest';
import { check, MAX_DEPTH, MAX_ISSUES, MAX_PATHS, type Schema } from '../../shared/check.js';
import { AG_UI_SCHEMA, EVENT, RUN_AGENT_INPUT } from '../src/generated/schema.js';

const event = (value: unknown) => check(AG_UI_SCHEMA, EVENT, value);

describe('what the checker reports', () => {
  // One small table with every key a node can have.
  const TABLE: Schema = [
    /* 0 */ { p: { kind: 'note', id: 1, tags: 2, score: 3, extra: 4, body: 5, link: 6 }, q: 2, c: 1 },
    /* 1 */ { t: 'string', x: /^[a-z]+$/u },
    /* 2 */ { t: 'array', i: 7, j: 1 },
    /* 3 */ { t: 'integer', l: 0, h: 10 },
    /* 4 */ { n: 1 },
    /* 5 */ { u: [8, 2] },
    /* 6 */ { d: 'via', m: { url: 9, file: 10 } },
    /* 7 */ { v: ['a', 'b'] },
    /* 8 */ { t: 'string' },
    /* 9 */ { p: { via: 'url', href: 8 }, q: 2, c: 1 },
    /* 10 */ { p: { via: 'file', name: 8 }, q: 2 },
  ];
  const note = (changes: Record<string, unknown>) => check(TABLE, 0, { kind: 'note', id: 'abc', ...changes });

  it('accepts a value that satisfies every node, and leaves it untouched', () => {
    const value = Object.freeze({ kind: 'note', id: 'abc', tags: Object.freeze(['a', 'b']), score: 10, extra: false, body: 'text', link: Object.freeze({ via: 'file', name: 'n', more: 1 }) });
    expect(check(TABLE, 0, value)).toEqual([]);
  });

  it('shows each value it reads with its nodes and the way to it, and nothing that no node describes', () => {
    const seen: unknown[] = [];
    check(TABLE, 0, { kind: 'note', id: 'abc', other: [1], body: ['a'], link: { via: 'file', name: 'n', more: 1 } }, undefined, (node, value, way) => seen.push([way.join('/'), TABLE.indexOf(node), value]));
    expect(seen).toEqual([
      ['', 0, expect.anything()], ['id', 1, 'abc'], ['body', 5, ['a']], ['body', 2, ['a']], ['body/0', 7, 'a'], ['link', 6, expect.anything()], ['link', 10, expect.anything()], ['link/name', 8, 'n'],
    ]);
  });

  it.each([
    ['unknown', { other: 1 }, { path: '/other', kind: 'unknown' }],
    ['value, for a property that must equal one string', { kind: 'memo' }, { path: '/kind', kind: 'value', expected: ['note'] }],
    ['type', { id: 7 }, { path: '/id', kind: 'type', expected: 'string' }],
    ['pattern', { id: 'ABC' }, { path: '/id', kind: 'pattern', expected: '^[a-z]+$' }],
    ['minItems', { tags: [] }, { path: '/tags', kind: 'minItems', expected: 1 }],
    ['value, inside an array', { tags: ['a', 'c'] }, { path: '/tags/1', kind: 'value', expected: ['a', 'b'] }],
    ['type, for a number that is not whole', { score: 1.5 }, { path: '/score', kind: 'type', expected: 'integer' }],
    ['minimum', { score: -1 }, { path: '/score', kind: 'minimum', expected: 0 }],
    ['maximum', { score: 11 }, { path: '/score', kind: 'maximum', expected: 10 }],
    ['type, for null where any other value is allowed', { extra: null }, { path: '/extra', kind: 'type', expected: 'not null' }],
    ['type, for a union chosen by JSON type', { body: 5 }, { path: '/body', kind: 'type', expected: ['string', 'array'] }],
    ['the member a union by JSON type chose', { body: ['z'] }, { path: '/body/0', kind: 'value', expected: ['a', 'b'] }],
    ['variant', { link: { via: 'pigeon' } }, { path: '/link/via', kind: 'variant', expected: ['url', 'file'] }],
    ['missing, for the property that chooses', { link: {} }, { path: '/link/via', kind: 'missing' }],
    ['type, for a choosing property that is not a string', { link: { via: 1 } }, { path: '/link/via', kind: 'type', expected: 'string' }],
    ['the chosen member\'s own field, not "no member matched"', { link: { via: 'url', href: 5 } }, { path: '/link/href', kind: 'type', expected: 'string' }],
    ['unknown, in the chosen member that is closed', { link: { via: 'url', href: 'h', more: 1 } }, { path: '/link/more', kind: 'unknown' }],
  ])('%s', (_name, changes, issue) => {
    expect(note(changes)).toEqual([issue]);
  });

  it('reports a missing required property at the property, and only the required ones', () => {
    expect(check(TABLE, 0, {})).toEqual([{ path: '/kind', kind: 'missing' }, { path: '/id', kind: 'missing' }]);
  });

  it('reports every fault in one pass, so a caller can remove some and refuse on others', () => {
    expect(note({ other: 1, score: 99, id: 'A' }).map(issue => `${issue.kind} ${issue.path}`).sort()).toEqual(['maximum /score', 'pattern /id', 'unknown /other']);
  });

  it('writes the path as a JSON Pointer', () => {
    expect(check(TABLE, 9, { via: 'url', href: 'h', 'a/b~c': 1 })).toEqual([{ path: '/a~1b~0c', kind: 'unknown' }]);
  });
});

describe('a hostile value', () => {
  it('reads own properties only: an inherited property is missing, not present', () => {
    const inherited = Object.assign(Object.create({ messageId: 'm1' }) as Record<string, unknown>, { type: 'TEXT_MESSAGE_END' });
    expect(event(inherited)).toEqual([{ path: '/messageId', kind: 'missing' }]);
    expect(event({ type: 'TEXT_MESSAGE_END', messageId: 'm1' })).toEqual([]);
  });

  it('treats a prototype key as one more unknown property and never follows it', () => {
    const value = JSON.parse('{"type":"TEXT_MESSAGE_END","__proto__":{"messageId":"m1"},"constructor":{"prototype":{}}}') as unknown;
    expect(event(value).map(issue => `${issue.kind} ${issue.path}`).sort()).toEqual(['missing /messageId', 'unknown /__proto__', 'unknown /constructor']);
    expect(({} as Record<string, unknown>).messageId).toBeUndefined();
  });

  it.each(['__proto__', 'constructor', 'toString', 'hasOwnProperty'])('does not take %s for an event type', type => {
    const issues = event({ type });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ path: '/type', kind: 'variant' });
    expect(issues[0]?.expected).toContain('RUN_STARTED');
  });

  it('stops at MAX_DEPTH and says where, however deep the value goes', () => {
    // A table that holds itself: an array of arrays.
    const nested: Schema = [{ t: 'array', i: 0 }];
    const tower = (height: number): unknown => {
      let value: unknown = [];
      for (let level = 0; level < height; level++) value = [value];
      return value;
    };
    expect(check(nested, 0, tower(MAX_DEPTH))).toEqual([]);
    expect(check(nested, 0, tower(MAX_DEPTH + 1))).toEqual([{ path: '/0'.repeat(MAX_DEPTH + 1), kind: 'depth', expected: MAX_DEPTH }]);
    expect(check(nested, 0, tower(200_000))).toEqual([{ path: '/0'.repeat(MAX_DEPTH + 1), kind: 'depth', expected: MAX_DEPTH }]);
  });

  it('does not read into a value the table leaves open', () => {
    let deep: unknown = 'state';
    for (let level = 0; level < 200_000; level++) deep = { deep };
    expect(event({ type: 'STATE_SNAPSHOT', snapshot: deep })).toEqual([]);
  });

  it('refuses what is not JSON at all', () => {
    for (const value of [undefined, 7n, Symbol('s'), () => 'f', Number.NaN]) {
      expect(event({ type: 'TEXT_MESSAGE_END', messageId: value })).toEqual([{ path: '/messageId', kind: 'type', expected: 'string' }]);
    }
    expect(event([])).toEqual([{ path: '', kind: 'type', expected: 'object' }]);
    expect(event(null)).toEqual([{ path: '', kind: 'type', expected: 'object' }]);
  });
});

describe('what is reported is bounded', () => {
  const LIST: Schema = [{ t: 'array', i: 1 }, { p: { id: 2 }, q: 1, c: 1 }, { t: 'string' }, { a: 1 }];

  it('ends with one `limit` when there is more to report than the caller asks for', () => {
    const three = [{}, { id: 'a' }, { id: 1 }, { id: 'b', more: 1 }];
    const all = [{ path: '/0/id', kind: 'missing' }, { path: '/2/id', kind: 'type', expected: 'string' }, { path: '/3/more', kind: 'unknown' }];
    expect(check(LIST, 0, three, 3)).toEqual(all);
    expect(check(LIST, 0, three, 2)).toEqual([...all.slice(0, 2), { path: '', kind: 'limit', expected: 2 }]);
    expect(check(LIST, 0, three, 1)).toEqual([all[0], { path: '', kind: 'limit', expected: 1 }]);
    expect(check(LIST, 0, [{ id: 'a' }], 0)).toEqual([]);
  });

  it('stops reading there: what comes after is not touched', () => {
    const list = Object.defineProperty([{}, {}, {}], 2, { get() { throw new Error('read'); } });
    expect(() => check(LIST, 0, list)).toThrow('read');
    expect(check(LIST, 0, list, 1).map(issue => issue.kind)).toEqual(['missing', 'limit']);
    const wide = { id: 'a', x: 1, y: 1, get z(): string { throw new Error('read'); } };
    expect(check([{ p: { id: 1 }, a: 1 }, { t: 'string' }], 0, wide, 1).map(issue => issue.kind)).toEqual(['type', 'limit']);
  });

  it('has a default, so that a full event gives no more than that many', () => {
    const usage = (length: number) => event({ type: 'RUN_FINISHED', threadId: 't', runId: 'r', usage: Array.from({ length }, () => 1) });
    expect(usage(MAX_ISSUES)).toHaveLength(MAX_ISSUES);
    expect(usage(MAX_ISSUES).at(-1)?.kind).toBe('type');
    const issues = usage(500_000);
    expect(issues).toHaveLength(MAX_ISSUES + 1);
    expect(issues.at(-1)).toEqual({ path: '', kind: 'limit', expected: MAX_ISSUES });
  });

  it('counts the text as well: one long name above many faults does not multiply', () => {
    const name = 'n'.repeat(100_000);
    const value = (faults: number) => ({ [name]: Object.fromEntries([['id', 'a'], ...Array.from({ length: faults }, (_, index) => [`x${index}`, 0])]) });
    const text = (issues: ReturnType<typeof check>) => issues.reduce((sum, issue) => sum + issue.path.length, 0);
    const few = check(LIST, 3, value(5));
    expect(few.map(issue => issue.path)).toEqual([0, 1, 2, 3, 4].map(index => `/${name}/x${index}`));
    const many = check(LIST, 3, value(12_500));
    expect(text(many)).toBeLessThanOrEqual(MAX_PATHS);
    expect(many.length).toBeGreaterThan(5);
    expect(many.at(-1)?.kind).toBe('limit');
  });
});

it('a place the table has no node for is an error, never a value that conforms', () => {
  expect(() => check(AG_UI_SCHEMA, -1, 5)).toThrow(RangeError);
  expect(() => check(AG_UI_SCHEMA, AG_UI_SCHEMA.length, {})).toThrow(RangeError);
  expect(() => check([{ p: { a: 7 }, c: 1 }], 0, { a: { evil: 1 } })).toThrow('no node 7');
});

describe('the AG-UI tables', () => {
  it('name the event\'s own field when a known event is malformed', () => {
    expect(event({ type: 'TEXT_MESSAGE_CONTENT', messageId: 'm1', delta: 5 })).toEqual([{ path: '/delta', kind: 'type', expected: 'string' }]);
    expect(event({ type: 'TEXT_MESSAGE_CONTENT', messageId: 'm1' })).toEqual([{ path: '/delta', kind: 'missing' }]);
  });

  it('tell an unknown event type, an unknown property and an unknown union member apart from a malformed value', () => {
    expect(event({ type: 'SOMETHING_NEWER', anything: 1 })).toMatchObject([{ path: '/type', kind: 'variant' }]);
    expect(event({ type: 'RUN_ERROR', message: 'm', somethingNewer: true })).toEqual([{ path: '/somethingNewer', kind: 'unknown' }]);
    expect(event({ type: 'RUN_FINISHED', threadId: 't', runId: 'r', outcome: { type: 'paused' } })).toMatchObject([{ path: '/outcome/type', kind: 'variant' }]);
    expect(event({ type: 'RUN_ERROR', message: 7 })).toEqual([{ path: '/message', kind: 'type', expected: 'string' }]);
  });

  it('give a reader enough to remove what is unknown and keep the rest: the rule is the caller\'s', () => {
    const received = { type: 'RUN_FINISHED', threadId: 't', runId: 'r', newer: 1, outcome: { type: 'success', alsoNewer: [2] }, usage: [{ inputTokens: 3, 'a/b': 0 }] };
    const issues = event(received);
    expect(issues.map(issue => issue.kind)).toEqual(['unknown', 'unknown', 'unknown']);
    // One caller's rule: remove every unknown property, by its pointer.
    for (const { path } of issues) {
      const parts = path.split('/').slice(1).map(part => part.replace(/~1/g, '/').replace(/~0/g, '~'));
      const last = parts.pop() ?? '';
      const holder = parts.reduce<unknown>((value, part) => (value as Record<string, unknown>)[part], received) as Record<string, unknown>;
      delete holder[last];
    }
    expect(received).toEqual({ type: 'RUN_FINISHED', threadId: 't', runId: 'r', outcome: { type: 'success' }, usage: [{ inputTokens: 3 }] });
    expect(event(received)).toEqual([]);
    // Another caller's rule: the same issues are refusals. The checker took no side.
    expect(issues.every(issue => issue.path !== '' && issue.expected === undefined)).toBe(true);
  });

  it('keep what the schema leaves open: metadata keys, and members of a JSON Patch operation', () => {
    expect(event({ type: 'STATE_DELTA', delta: [{ op: 'remove', path: '/a', value: 'left over' }], metadata: { anything: null } })).toEqual([]);
  });

  it('check a run input down to a content part\'s source', () => {
    const input = { threadId: 't', runId: 'r', messages: [{ id: 'm', role: 'user', content: [{ type: 'image', source: { type: 'url' } }] }] };
    expect(check(AG_UI_SCHEMA, RUN_AGENT_INPUT, input)).toEqual([{ path: '/messages/0/content/0/source/value', kind: 'missing' }]);
  });
});

// BB-039 (bug bash round 2, T1.8): the paging next line of `forma check`
// carries the flags of the run that printed it. With --log, page 1 said
// `forma check --cursor 40`; run as printed, that line checked no log and
// answered "no findings", exit 0, so findings 41 to 60 were never shown.

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { flagsFor, run } from '../../src/cli.js';
import { checkCommand } from '../../src/commands/check.js';
import { infoCommand, INFO_MORE } from '../../src/commands/info.js';
import { pastTheEnd } from '../../src/core/cursor.js';
import { checkAgain, CHECK_NEXT, type CheckFlags } from '../../src/core/render.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir } from '../fixtures.js';
import { call, connect } from '../mcp-client.js';

interface Answer {
  ok: boolean;
  total: number;
  next: string[];
  info: string[];
  cursor?: number;
  truncated?: boolean;
  diagnostics: Array<{ code: string; prop_path?: string }>;
}

/** `n` BIND-101 lines, each its own finding (the props path differs). */
function bindLog(n: number): string {
  return Array.from({ length: n }, (_, i) => `BIND-101 route / props label${i}: TypeScript declares "label${i}", but Rust has no such field; TypeScript app.tsx:4:39; Rust src/main.rs:20:8`).join('\n') + '\n';
}

async function forma(cwd: string, argv: string[], stdin?: string): Promise<{ exit: number; body: Answer }> {
  let out = '';
  const exit = await run([...argv, '--json'], {
    cwd,
    env: {},
    reexec: false,
    stdout: { write: (s: string) => (out += s) },
    stderr: { write: () => true },
    ...(stdin !== undefined ? { stdin: Readable.from([Buffer.from(stdin)]) } : {}),
  });
  return { exit, body: JSON.parse(out) as Answer };
}

function app(lines = 60): string {
  const root = makeCheckApp(tempDir());
  writeFileSync(path.join(root, 'server.log'), bindLog(lines));
  return root;
}

describe('check --log: the paging next line carries the run\'s flags (BB-039)', () => {
  it('page 1 names --log and --no-types, and each next line run word for word reaches every finding', async () => {
    const root = app();
    const first = await forma(root, ['check', '--no-types', '--log', 'server.log']);
    expect([first.exit, first.body.total, first.body.truncated]).toEqual([2, 60, true]);
    const shownCount = first.body.diagnostics.length;
    expect(first.body.next[0]).toBe(`forma check --no-types --log server.log --cursor ${shownCount}`);
    // Follow the printed line, as an agent does, until an answer names no further page.
    const seen = first.body.diagnostics.map((d) => d.prop_path);
    let answer = first;
    for (let pages = 1; answer.body.cursor !== undefined; pages++) {
      expect(pages).toBeLessThan(60);
      const [bin, ...argv] = answer.body.next[0].split(' ');
      expect(bin).toBe('forma');
      answer = await forma(root, argv);
      expect([answer.exit, answer.body.ok, answer.body.total]).toEqual([2, false, 60]);
      seen.push(...answer.body.diagnostics.map((d) => d.prop_path));
    }
    expect(seen).toEqual(Array.from({ length: 60 }, (_, i) => `label${i}`));
  });

  it('a cursor past the end names the same flags for the first page', async () => {
    const root = app(3);
    const past = await forma(root, ['check', '--no-types', '--log', 'server.log', '--cursor', '9']);
    expect(past.body.info[0]).toBe('cursor 9 is past the end: 3 findings in all; run forma check --no-types --log server.log for the first page');
  });
});

// The class (the triage's audit): every line that sends the caller to another
// page. One helper (render.ts checkAgain) builds check's two; info has no
// other flag and docs' line carries its slug.
describe('paging lines carry every flag of the run: the rest of the class (BB-039)', () => {
  /** The sentence used when the log cannot stand in a line as a plain token. */
  const SAME = (n: number) => `Run the same forma check --log command again with --cursor ${n}`;

  it('each flag alone, both, and none', () => {
    expect(CHECK_NEXT.more(40)).toBe('forma check --cursor 40');
    expect(CHECK_NEXT.more(40, {})).toBe('forma check --cursor 40');
    expect(CHECK_NEXT.more(40, { noTypes: false })).toBe('forma check --cursor 40');
    expect(CHECK_NEXT.more(40, { noTypes: true })).toBe('forma check --no-types --cursor 40');
    expect(CHECK_NEXT.more(40, { log: 'server.log' })).toBe('forma check --log server.log --cursor 40');
    expect(CHECK_NEXT.more(40, { noTypes: true, log: 'logs/run-1/server.log' })).toBe('forma check --no-types --log logs/run-1/server.log --cursor 40');
  });

  it('every input of check but the cursor has a place in the line: a new flag must join CheckFlags', () => {
    // The flags of the command, from its schema, each with a value that can stand in a line.
    const all: Required<CheckFlags> = { noTypes: true, log: 'server.log' };
    const inputs = flagsFor(checkCommand).filter((f) => f.key !== 'cursor');
    expect(inputs.map((f) => f.key).sort()).toEqual(Object.keys(all).sort());
    const line = CHECK_NEXT.more(40, all);
    for (const f of inputs) expect(line.split(' '), f.flag).toContain(f.flag);
    expect(checkAgain(all)).toBe('forma check --no-types --log server.log');
  });

  it('no caller text enters the line: a log that is no plain relative token gives a constant sentence', () => {
    const root = '/Users/someone/app';
    for (const log of ['-', 'a b$(id).log', '`id`.log', '-x.log', `${root}/server.log`, 'C:\\app\\server.log', 'log;rm -rf ~', 'x'.repeat(201), 'caf\u00e9.log']) {
      const line = CHECK_NEXT.more(40, { noTypes: true, log });
      expect(line, log).toBe(SAME(40));
      expect(checkAgain({ log }), log).toBeNull();
    }
    expect(CHECK_NEXT.more(Number.NaN, { log: '-' })).toBe(SAME(0));
  });

  it('a log on stdin: page 1 and a cursor past the end both say to run the same command', async () => {
    const root = makeCheckApp(tempDir());
    const first = await forma(root, ['check', '--no-types', '--log', '-'], bindLog(60));
    expect([first.exit, first.body.total, first.body.truncated]).toEqual([2, 60, true]);
    expect(first.body.next[0]).toBe(SAME(first.body.diagnostics.length));
    const rest = await forma(root, ['check', '--no-types', '--log', '-', '--cursor', String(first.body.cursor)], bindLog(60));
    expect(rest.body.diagnostics[0].prop_path).toBe(`label${first.body.cursor}`);
    const past = await forma(root, ['check', '--no-types', '--log', '-', '--cursor', '99'], bindLog(60));
    expect(past.body.info[0]).toBe('cursor 99 is past the end: 60 findings in all; run the same forma check --log command without --cursor for the first page');
  });

  it('an absolute log path inside the root never reaches a next line', async () => {
    const root = app();
    const first = await forma(root, ['check', '--no-types', '--log', path.join(root, 'server.log')]);
    expect(first.body.total).toBe(60);
    expect(first.body.next[0]).toBe(SAME(first.body.diagnostics.length));
    expect(JSON.stringify(first.body.next)).not.toContain(root);
  });

  it('the MCP check tool names the same line, and its arguments page the same list', async () => {
    const root = app();
    const client = await connect(root);
    const first = (await call(client, 'check', { log: 'server.log', noTypes: true })).structuredContent as unknown as Answer;
    expect(first.next[0]).toBe(`forma check --no-types --log server.log --cursor ${first.cursor}`);
    const second = (await call(client, 'check', { log: 'server.log', noTypes: true, cursor: first.cursor })).structuredContent as unknown as Answer;
    expect([second.total, second.diagnostics[0].prop_path]).toEqual([60, `label${first.cursor}`]);
  });

  it('without --log the lines are as before', async () => {
    const root = makeCheckApp(tempDir());
    const past = await forma(root, ['check', '--cursor', '9']);
    expect(past.body.info[0]).toMatch(/^cursor 9 is past the end: \d+ findings? in all; run forma check for the first page$/);
    expect(pastTheEnd(9, 3, 'finding', 'check')).toBe('cursor 9 is past the end: 3 findings in all; run forma check for the first page');
    // With --no-types alone the first-page line stays the bare command (bb-021.test.ts pins it): that first page loses nothing.
    const noTypes = await forma(root, ['check', '--no-types', '--cursor', '9']);
    expect(noTypes.body.info[0]).toMatch(/; run forma check for the first page$/);
  });

  it('info pages with its cursor alone: it has no other flag to carry', () => {
    expect(flagsFor(infoCommand).map((f) => f.key)).toEqual(['cursor']);
    expect(INFO_MORE(40)).toBe('forma info --cursor 40');
    expect(pastTheEnd(9, 2, 'page', 'info')).toBe('cursor 9 is past the end: 2 pages in all; run forma info for the first page');
  });
});

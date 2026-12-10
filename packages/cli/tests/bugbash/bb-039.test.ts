// BB-039 (bug bash round 2, T1.8): the paging next line of `forma check`
// carries the flags of the run that printed it. With --log, page 1 said
// `forma check --cursor 40`; run as printed, that line checked no log and
// answered "no findings", exit 0, so findings 41 to 60 were never shown.

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir } from '../fixtures.js';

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

// BB-181 (bug bash round 7, A.4): a log collector writes each line of the
// server as one JSON record (Docker's {"log": ...}, journald's MESSAGE, Cloud
// Logging's textPayload). check --log read the record as one bare line, so a
// finding lost both places, and a wrapped tracing JSON line at ERROR whose code
// stood in a field gave no finding at all.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseServerLog, type ResolveContext } from '../../src/core/bind-parse.js';
import { readBuildConfig } from '../../src/core/entries.js';
import { findProject } from '../../src/core/project.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir } from '../fixtures.js';

function context(): ResolveContext {
  const root = makeCheckApp(tempDir());
  return { manifest: null, config: readBuildConfig(findProject(root)), root };
}

const BIND = 'BIND-101 route / props count: missing; TypeScript app.tsx:3:20; Rust src/main.rs:20:8';
const TRACING = JSON.stringify({ timestamp: 't', level: 'ERROR', fields: { message: 'render failed', code: 'RENDER-401' }, target: 'm' });

describe("a collector's one-line JSON record is read as the server's lines it holds (BB-181)", () => {
  it.each([
    ['Docker', { log: `${BIND}\n`, stream: 'stderr', time: 'x' }],
    ['journald', { MESSAGE: BIND, _PID: '1' }],
    ['Cloud Logging', { textPayload: BIND, severity: 'ERROR' }],
  ])('%s: the finding is the bare line\'s, with both places', (_name, record) => {
    const ctx = context();
    const want = parseServerLog(`${BIND}\n`, ctx);
    expect(want).toMatchObject([{ code: 'BIND-101', file: path.join(ctx.root, 'admin', 'src', 'home', 'app.tsx'), line: 3 }]);
    expect(parseServerLog(`${JSON.stringify(record)}\n`, ctx)).toEqual(want);
  });

  it('a wrapped tracing JSON line at ERROR is read as that line', () => {
    const ctx = context();
    const found = parseServerLog(`${JSON.stringify({ log: `${TRACING}\n`, stream: 'stdout' })}\n`, ctx);
    expect(found.map((d) => [d.code, d.severity])).toEqual([['RENDER-401', 'error']]);
  });

  it('one level only: a record inside the record is not opened', () => {
    const ctx = context();
    const inner = JSON.stringify({ log: BIND });
    const found = parseServerLog(`${JSON.stringify({ log: inner })}\n`, ctx);
    expect(found.map((d) => [d.code, d.line])).toEqual([['BIND-101', 0]]);
  });
});

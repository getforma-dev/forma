// BB-100 (bug bash round 4, B.2): a server that logs JSON (tracing's .json())
// or logs the error as a field (`tracing::error!(%error, "page failed")`).
// The code then follows a quote or a `=`, where the parser read none:
// `forma check --log` of a failed page said "no findings", exit 0.

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { parseServerLog, parseServerOutput, type ResolveContext } from '../../src/core/bind-parse.js';
import { readBuildConfig } from '../../src/core/entries.js';
import { findProject } from '../../src/core/project.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir } from '../fixtures.js';

function context(): ResolveContext {
  const root = makeCheckApp(tempDir());
  return { manifest: null, config: readBuildConfig(findProject(root)), root };
}

const TIME = '2026-12-11T06:17:51.604321Z';
type Fields = Record<string, unknown>;
/** The event as tracing's .json() prints it, and with flatten_event(true). */
const json = (level: string, message: string | undefined, fields: Fields = {}, rest: Fields = {}) =>
  JSON.stringify({ timestamp: TIME, level, fields: { ...(message === undefined ? {} : { message }), ...fields }, target: 'minimal', ...rest });
const flat = (level: string, message: string, fields: Fields = {}) => JSON.stringify({ timestamp: TIME, level, message, ...fields, target: 'minimal' });
/** The same event in the default format. */
const text = (level: string, message: string) => `${TIME} ${level.padStart(5)} minimal: ${message}`;

const BUDGET = 'RENDER-301 /: rendered output exceeded the limit of 100 bytes (after 3 nodes, 101 bytes, 0 list rows)';
const PROPS = 'BIND-101 route / props count: TypeScript declares "count", but Rust has no such field (Rust fields: ["total"]); TypeScript app.tsx:3:20; Rust src/main.rs:20:8';
const EXTRA = 'BIND-201 route / props extra: extra Rust field is ignored and never encoded; Rust src/main.rs:22:5';
const LOAD = 'route /about: IR file about.87b21233.ir: LOAD-102 bad signature';

describe("tracing's JSON lines are read as the same event in the default format (BB-100)", () => {
  const EVENTS: Array<[string, string, Fields, string]> = [
    ['ERROR', BUDGET, { code: 'RENDER-301', route: '/' }, ' code="RENDER-301" route="/"'],
    ['ERROR', PROPS, { code: 'BIND-101', route: '/' }, ' code="BIND-101" route="/"'],
    ['WARN', EXTRA, { code: 'BIND-201', route: '/', path: 'extra' }, ' code="BIND-201" route=/ path=extra'],
    ['ERROR', LOAD, {}, ''],
    ['WARN', 'HEAD-102 title is not text', {}, ''],
    ['INFO', `startup replay: ${PROPS}`, { code: 'BIND-101' }, ' code="BIND-101"'],
    ['DEBUG', BUDGET, {}, ''],
    ['TRACE', 'nothing', {}, ''],
  ];
  it.each(EVENTS)('%s %s', (level, message, fields, tail) => {
    const ctx = context();
    const want = parseServerLog(`${text(level, message)}${tail}\n`, ctx);
    expect(want).toHaveLength(level === 'ERROR' || level === 'WARN' ? 1 : 0);
    const spans = { span: { method: 'GET', uri: '/', name: 'request' }, spans: [{ method: 'GET', uri: '/', name: 'request' }] };
    for (const line of [json(level, message, fields), flat(level, message, fields), json(level, message, fields, spans), `app-1  | ${json(level, message, fields)}`]) {
      expect(parseServerLog(`${line}\n`, ctx), line).toEqual(want);
      expect(parseServerOutput(`${line}\n`, '', ctx), line).toEqual(want);
      expect(parseServerOutput('', `${line}\n`, ctx), line).toEqual(want);
    }
  });

  it('a message of several lines, and one with escaped quotes, is the message', () => {
    const ctx = context();
    expect(parseServerLog(`${json('ERROR', `${PROPS}\n`)}\n`, ctx)).toEqual(parseServerLog(`${PROPS}\n`, ctx));
    expect(parseServerLog(`${json('ERROR', 'startup refused\nMANIFEST-101 bad manifest')}\n`, ctx)).toMatchObject([{ code: 'MANIFEST-101', message: 'bad manifest' }]);
  });

  // A Vec<PropsError> has no Display of its own: a server joins its errors with line breaks.
  const FIRST = 'BIND-101 route / props count: gone; TypeScript app.tsx:3:20; Rust src/main.rs:20:8';
  const SECOND = 'BIND-102 route /about props x: wrong; Rust src/main.rs:24:8';
  // The default format's later lines are bare ones, which another pass reads first: the order is not the question here.
  const byCode = (found: ReturnType<typeof parseServerLog>) => [...found].sort((a, b) => a.code.localeCompare(b.code));
  const SEVERAL: Array<[string, string, number]> = [
    ['two refusals', `${FIRST}\n${SECOND}`, 2],
    ['two refusals, CRLF', `${FIRST}\r\n${SECOND}\r\n`, 2],
    ['a first line of text', `startup refused\n${FIRST}\n${SECOND}`, 2],
    ['a first line of text that holds a code no rule reads', `startup refused (BIND-110)\n${FIRST}\n${SECOND}`, 3],
    ['a load refusal after a props one', `${FIRST}\n${LOAD}`, 2],
    ['a line with no code between them', `${FIRST}\nand:\n${SECOND}`, 2],
    ['a quoted String on a later line', `called \`Result::unwrap()\` failed:\nError: "${FIRST}\\n${SECOND}"`, 2],
  ];
  it.each(SEVERAL)('a message of several lines gives each line its own finding: %s', (_name, message, count) => {
    const ctx = context();
    const want = byCode(parseServerLog(`${text('ERROR', message)}\n`, ctx));
    expect(want).toHaveLength(count);
    for (const line of [json('ERROR', message), flat('ERROR', message), `app-1  | ${json('ERROR', message)}`]) {
      expect(byCode(parseServerLog(`${line}\n`, ctx)), line).toEqual(want);
      expect(byCode(parseServerOutput(`${line}\n`, '', ctx)), line).toEqual(want);
    }
  });

  it('a field of several lines, as the default format reads it; a later line has the level of its event', () => {
    const ctx = context();
    const errors = `${FIRST}\n${SECOND}`;
    const want = byCode(parseServerLog(`${text('ERROR', `startup refused errors=${errors}`)}\n`, ctx));
    expect(want.map((d) => d.code)).toEqual(['BIND-101', 'BIND-102']);
    expect(byCode(parseServerLog(`${json('ERROR', errors, { code: 'BIND-101', route: '/' })}\n`, ctx)).map((d) => [d.code, d.rust?.line])).toEqual([['BIND-101', 20], ['BIND-102', 24]]);
    expect(byCode(parseServerLog(`${json('ERROR', 'startup refused', { errors })}\n`, ctx))).toEqual(want);
    expect(parseServerLog(`${json('WARN', `startup refused\n${errors}`)}\n`, ctx)).toMatchObject([
      { code: 'BIND-101', severity: 'warning', route: '/', rust: { line: 20, col: 8 } },
      { code: 'BIND-102', severity: 'warning', route: '/about', rust: { line: 24, col: 8 } },
    ]);
    for (const level of ['INFO', 'DEBUG', 'TRACE']) expect(parseServerLog(`${json(level, errors)}\n`, ctx), level).toEqual([]);
  });

  it('a JSON line with no level, or of another level, gives what it gave: an access log line that holds a code is no finding', () => {
    const ctx = context();
    const lines = [
      '{"path":"/x?ref=BIND-101","status":200}',
      '{"code":"RENDER-301","status":500}',
      '{"log":"ok","stream":"stdout"}',
      json('INFO', 'GET /', { code: 'RENDER-301' }),
      json('WARN', 'slow page', { code: 'RENDER-301' }),
      '10.0.0.1 - - "GET /x?ref=BIND-101 HTTP/1.1" 200',
      '2026-12-11 GET /docs/(BIND-101) 200',
    ];
    for (const line of lines) expect(parseServerLog(`${line}\n`, ctx), line).toEqual([]);
  });

  it('a JSON line that is no object, or does not parse, is a plain line', () => {
    const ctx = context();
    expect(parseServerLog('{"level":"ERROR","fields":{"message":"cut BIND-101\n["ERROR"]\n"ERROR"\n{}\nnull\n', ctx)).toMatchObject([{ code: 'BIND-101' }]);
    expect(parseServerLog('{"level":"ERROR","fields":null,"__proto__":{"message":"BIND-101"}}\n', ctx)).toMatchObject([{ code: 'BIND-101' }]);
  });
});

it('a JSON line nested past what JSON.stringify prints is no crash (BB-100)', () => {
  const deep = `{"level":"ERROR","fields":{"message":"x","a":${'['.repeat(200_000)}${']'.repeat(200_000)}}}`;
  expect(parseServerLog(`${deep}\nBIND-101 x\n`, context())).toMatchObject([{ code: 'BIND-101' }]);
});

describe('an ERROR line that holds a server code is never "no findings" (BB-100)', () => {
  it('the error as a field, in either format: the code, the text of the line, no place', () => {
    const ctx = context();
    const whole = `page failed error=${BUDGET}`;
    const want = [{ layer: 'serve', code: 'RENDER-301', severity: 'error', file: '', line: 0, column: 0, message: whole }];
    expect(parseServerLog(`${text('ERROR', whole)}\n`, ctx)).toEqual(want);
    expect(parseServerLog(`${json('ERROR', 'page failed', { error: BUDGET })}\n`, ctx)).toEqual(want);
    expect(parseServerLog(`${flat('ERROR', 'page failed', { error: BUDGET })}\n`, ctx)).toEqual(want);
    expect(parseServerOutput(`${text('ERROR', whole)}\n`, '', ctx)).toEqual(want);
  });

  it('wherever the code stands: a field tracing writes last, quotes, brackets, a span, a JSON field that is not text', () => {
    const ctx = context();
    const lines = [
      text('ERROR', 'page failed code="RENDER-301" route="/"'),
      text('ERROR', 'page failed (RENDER-301)'),
      `${TIME} ERROR request{code=RENDER-301}: minimal: page failed`,
      json('ERROR', 'page failed', { code: 'RENDER-301' }),
      json('ERROR', undefined, { code: 'RENDER-301' }),
      json('ERROR', 'page failed', { error: { code: 'RENDER-301' } }),
      json('ERROR', 'page failed', {}, { span: { code: 'RENDER-301', name: 'request' } }),
    ];
    for (const line of lines) {
      const found = parseServerLog(`${line}\n`, ctx);
      expect(found, line).toMatchObject([{ code: 'RENDER-301', severity: 'error', file: '', line: 0 }]);
      expect(found[0].message, line).toContain('RENDER-301');
    }
  });

  it('each family is one, a code inside a longer word is none, and BIND-2xx is still a warning (D45)', () => {
    const ctx = context();
    for (const code of ['BIND-101', 'LOAD-101', 'RENDER-301', 'MANIFEST-101', 'HEAD-101', 'FRAME-101']) {
      expect(parseServerLog(`${text('ERROR', `failed code=${code}`)}\n`, ctx), code).toMatchObject([{ code, severity: 'error' }]);
    }
    for (const word of ['DOWNLOAD-2025', 'xBIND-101', 'BIND-1011', 'BIND-101-a', 'HTTP-500']) {
      expect(parseServerLog(`${text('ERROR', `failed code=${word}`)}\n${json('ERROR', 'failed', { code: word })}\n`, ctx), word).toEqual([]);
    }
    expect(parseServerLog(`${text('ERROR', 'extra field code=BIND-201')}\n`, ctx)).toMatchObject([{ code: 'BIND-201', severity: 'warning' }]);
  });

  it('a line of another level stays as it is', () => {
    const ctx = context();
    for (const level of ['WARN', 'INFO', 'DEBUG', 'TRACE']) expect(parseServerLog(`${text(level, `page failed error=${BUDGET}`)}\n`, ctx), level).toEqual([]);
  });

  // `tracing::error!(error = %e, "page failed")`: e's Display after `error=`, where `"page failed: {e}"` has it after `: `.
  const ONE = 'RENDER-402 /: RENDER-402 route / props label: expected a string, got "x" (a=b); TypeScript app.tsx:4:39; Rust src/main.rs:20:8';
  const ERRORS: Array<[string, string, number]> = [
    ['a RenderError that holds a PropsError', ONE, 1],
    ['a PropsError', PROPS, 1],
    ['a PropsError with one place', 'BIND-102 route /about props <root>: wrong; Rust src/main.rs:24:8', 1],
    ['a PropsError with no place', 'BIND-110 route /about props <root>: SSR module about.ir has no verified handler', 1],
    ['the errors of a reload', `RENDER-405 /; ${PROPS}; BIND-102 route /about props x: wrong; Rust src/main.rs:24:8`, 2],
  ];
  it.each(ERRORS)('an error logged as a field gives what it gives after ": ": %s', (_name, error, count) => {
    const ctx = context();
    const want = parseServerLog(`${text('ERROR', `page failed: ${error}`)}\n`, ctx);
    expect(want).toHaveLength(count);
    for (const d of want) expect(d).toMatchObject({ route: expect.any(String), prop_path: expect.any(String) });
    const lines = [
      text('ERROR', `page failed error=${error}`),
      text('ERROR', `error=${error}`),
      text('ERROR', `page failed path="/" error=${error}`),
      // A String (`error = e.to_string()`): its Debug form.
      text('ERROR', `page failed error=${JSON.stringify(error)} path="/"`),
      json('ERROR', 'page failed', { error }),
      json('ERROR', undefined, { error }),
      flat('ERROR', 'page failed', { path: '/', error }),
      `app-1  | ${json('ERROR', 'page failed', { error })}`,
    ];
    // Fields after the error: its places say where it ends.
    if (want[0].file) lines.push(text('ERROR', `page failed error=${error} path="/about us" status=500`), json('ERROR', 'page failed', { error, path: '/', status: 500 }));
    for (const line of lines) expect(parseServerLog(`${line}\n`, ctx), line).toEqual(want);
  });

  // `tracing::error!(code = error.code(), error = %error, "page failed")`: the code has a field of its own, before the error's.
  it.each(ERRORS)("an error logged as a field after tracing's other fields gives the same: %s", (_name, error) => {
    const ctx = context();
    const want = parseServerLog(`${text('ERROR', `page failed error=${error}`)}\n`, ctx);
    const lines = [
      text('ERROR', `page failed code="RENDER-402" error=${error}`),
      text('ERROR', `page failed path="/about us" code="RENDER-402" status=500 error=${error}`),
      text('ERROR', `code="RENDER-402" error=${error}`),
      text('ERROR', `page failed kind=RENDER-402 error=${JSON.stringify(error)}`),
      text('ERROR', `page failed code="RENDER-402" error=${JSON.stringify(error)} path="/"`),
      json('ERROR', 'page failed', { code: 'RENDER-402', error }),
      json('ERROR', undefined, { code: 'RENDER-402', error }),
      flat('ERROR', 'page failed', { code: 'RENDER-402', path: '/', error }),
      `app-1  | ${json('ERROR', 'page failed', { code: 'RENDER-402', error })}`,
    ];
    for (const line of lines) expect(parseServerLog(`${line}\n`, ctx), line).toEqual(want);
  });

  it('a message whose own words name a code stays whole: it has no route and no place', () => {
    const ctx = context();
    for (const words of ['MANIFEST-101 bad manifest', 'startup refused (BIND-110)', 'page failed code="RENDER-402" twice']) {
      for (const line of [text('ERROR', `${words} code="RENDER-402" error=${ONE}`), json('ERROR', words, { code: 'RENDER-402', error: ONE })]) {
        const found = parseServerLog(`${line}\n`, ctx);
        expect(found, line).toHaveLength(1);
        expect([found[0].route, found[0].file, found[0].line], line).toEqual([undefined, '', 0]);
      }
    }
  });

  it('linear time (D60): an error field, and fields after a place', () => {
    const ctx = context();
    for (const unit of ['error=RENDER-402 /: ', 'code="RENDER-402" error=RENDER-402 /: RENDER-402 route / ', 'code="RENDER-402" ', `x=BIND-101 route / props x: y; Rust a:1:1 `, ':1:1 a=b ', ':1:1  ', '1:1']) {
      const log = `${text('ERROR', unit.repeat(Math.floor(500_000 / unit.length)))}\n`;
      let best = Infinity;
      for (let k = 0; k < 3 && best >= 2000; k++) {
        const t0 = performance.now();
        parseServerLog(log, ctx);
        best = Math.min(best, performance.now() - t0);
      }
      expect(best, unit).toBeLessThan(2000);
    }
  });

  it('the same failure logged twice is one finding', () => {
    const ctx = context();
    const line = (time: string) => `${time} ERROR minimal: page failed error=${BUDGET}\n`;
    expect(parseServerLog(line('2026-12-11T06:17:51Z') + line('2026-12-11T06:17:52Z'), ctx)).toHaveLength(1);
  });

  it('forma check --log: exit 2 for a failed page in JSON and as a field', async () => {
    for (const line of [json('ERROR', BUDGET, { code: 'RENDER-301', route: '/' }), text('ERROR', `page failed error=${BUDGET}`)]) {
      const root = makeCheckApp(tempDir());
      writeFileSync(path.join(root, 'server.log'), `${line}\n`);
      const result = await checkCommand.run({ log: 'server.log', noTypes: true }, { cwd: root, cliVersion: ownVersion() });
      expect([result.exit, result.data.diagnostics.map((d) => d.code)], line).toEqual([2, ['RENDER-301']]);
    }
  });

  it('a UTF-16 log of JSON lines that name a code at INFO is read, not called a mix of encodings', async () => {
    const root = makeCheckApp(tempDir());
    writeFileSync(path.join(root, 'server.log'), Buffer.from(`﻿${json('INFO', 'GET / ✓', { code: 'RENDER-301' })}\r\n`, 'utf16le'));
    const result = await checkCommand.run({ log: 'server.log', noTypes: true }, { cwd: root, cliVersion: ownVersion() });
    expect([result.exit, result.data.diagnostics]).toEqual([0, []]);
  });
});

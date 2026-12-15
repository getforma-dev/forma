// BB-093 (bug bash round 4, A.7 and D.1): VERIFY-003 gave the first line of
// stderr as the cause: an INFO line when the app logs there, and only the
// place of a panic, whose text is on the next line.

import { describe, expect, it } from 'vitest';
import { serveOutcome, type RunState } from '../../src/commands/verify.js';

const INFO = '\x1b[2m2026-12-11T06:19:35.695035Z\x1b[0m \x1b[32m INFO\x1b[0m \x1b[2mforma_server::ir\x1b[0m\x1b[2m:\x1b[0m Loaded IR module for SSR route=/about';
const PANIC = "\nthread 'main' (22813378) panicked at src/main.rs:102:45:\nDATABASE_URL must be set: NotPresent\nnote: run with `RUST_BACKTRACE=1` environment variable to display a backtrace";
/** The same event as tracing's .json() writes it (BB-100). */
const JSON_LOG = (level: string, message: string) => JSON.stringify({ timestamp: '2026-12-11T06:19:36.0Z', level, fields: { message }, target: 'app' });
const PREFIX = 'the server exited with 101 before it listened';

/** The message of the VERIFY-003 for a server that exited before it listened. */
function message(stderr: string, stdout = ''): string {
  const st: RunState = { diagnostics: [], info: [], steps: {}, next: [] };
  serveOutcome({ url: null, loopback: false, exitedEarly: true, exitCode: 101, stdout, stderr, findings: [], pages: 0 }, { manifest: null, config: null, root: '/work/app' }, () => null, st);
  expect(st.diagnostics.map((d) => d.code)).toEqual(['VERIFY-003']);
  return st.diagnostics[0].message;
}

describe('BB-093: VERIFY-003 gives what stopped the server', () => {
  for (const [what, stderr, cause] of [
    ['the last panic, with its text, after log lines', `${INFO}\nthread 'w' panicked at src/old.rs:1:1:\nold\n${PANIC}`, 'panicked at src/main.rs:102:45: DATABASE_URL must be set: NotPresent'],
    ['a panic text of several lines, up to a blank line', "thread 'main' panicked at src/main.rs:2:5:\nassertion failed\n  left: 1\n right: 2\n\nmore", 'panicked at src/main.rs:2:5: assertion failed left: 1 right: 2'],
    ['a panic text ends at a log line', `thread 'w' panicked at src/main.rs:2:5:\nsecond\n${INFO}\nbye`, 'panicked at src/main.rs:2:5: second'],
    ['a panic text ends at an Error line', "thread 'w' panicked at src/main.rs:2:5:\nsecond\nError: real cause", 'panicked at src/main.rs:2:5: second'],
    ['a panic text that starts with Error', "thread 'w' panicked at src/main.rs:2:5:\nerror: no database\nError: real cause", 'panicked at src/main.rs:2:5: error: no database'],
    ['the last Error line', `Error: first\n${INFO}\nError: address in use (os error 48)\nbye`, 'Error: address in use (os error 48)'],
    ['the last ERROR log line', `${INFO}\n2026-12-11T06:19:36.0Z ERROR app: no database\n${INFO}\nbye`, '2026-12-11T06:19:36.0Z ERROR app: no database'],
    ['the last line that is no log line', `first\nfatal runtime error: stack overflow\n${INFO}\n${INFO.replace('INFO', 'WARN')}`, 'fatal runtime error: stack overflow'],
    ['a panic text ends at a log line in JSON', `thread 'w' panicked at src/main.rs:2:5:\nsecond\n${JSON_LOG('INFO', 'bye')}\nbye`, 'panicked at src/main.rs:2:5: second'],
    ['the last ERROR log line in JSON', `${JSON_LOG('ERROR', 'no database')}\n${JSON_LOG('INFO', 'bye')}\nbye`, JSON_LOG('ERROR', 'no database')],
    ['the last line that is no log line, after log lines in JSON', `fatal runtime error: stack overflow\n${JSON_LOG('INFO', 'bye')}`, 'fatal runtime error: stack overflow'],
    ['the last line when all are log lines', `${INFO}\n${INFO.replace('/about', '/last')}\n`, '2026-12-11T06:19:35.695035Z INFO forma_server::ir: Loaded IR module for SSR route=/last'],
  ] as const) {
    it(what, () => expect(message(stderr).replace(/ +/g, ' ')).toBe(`${PREFIX}: ${cause}`));
  }

  it('stdout, when stderr says nothing of it', () => {
    expect(message('', '2026-12-11T06:19:36.0Z ERROR app: no database\n')).toBe(`${PREFIX}: 2026-12-11T06:19:36.0Z ERROR app: no database`);
    expect(message(INFO, 'cannot open the port\n')).toBe(`${PREFIX}: cannot open the port`);
    expect(message('', '')).toBe(PREFIX);
  });
});

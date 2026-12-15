// BB-160 (bug bash round 6, A.5 and C.7): the server printed its ready line
// on stderr or through a logger, and VERIFY-005 said, above that very line,
// that the server printed no FORMA_LISTENING line and never listened.

import { describe, expect, it } from 'vitest';
import type { ProcessSession, Spawned } from '../../src/core/exec.js';
import { serveAndProbe } from '../../src/core/serve-probe.js';
import { VERIFY_CATALOGUE } from '../../src/core/verify-codes.js';

/** What serveAndProbe makes of a server that prints this and runs on: the time for the ready line is over at once. */
async function printed(stdout: string, stderr = '') {
  let asked = 0;
  const server: Spawned = { pid: 0, exited: new Promise(() => {}), ended: () => null, stdout: () => stdout, stderr: () => stderr };
  const session = {
    spawn: (_command: string, _args: string[], opts: { onStdoutLine?: (line: string) => void }) => {
      for (const line of stdout.split('\n').slice(0, -1)) opts.onStdoutLine?.(line);
      return server;
    },
    remainingMs: () => (asked++ === 0 ? 1 : 60_000),
    stop: async () => {},
  } as unknown as ProcessSession;
  return serveAndProbe(session, 'app', '.', {}, null);
}

const LINE = 'FORMA_LISTENING http://127.0.0.1:53191';
const ANOTHER_FORM =
  'the server printed FORMA_LISTENING, but not alone on a line of stdout (FORMA_LISTENING http://<address>): print it with println!, not through a logger';

describe('BB-160: the ready line in another form', () => {
  for (const [what, stdout, stderr] of [
    ['on stderr', '', `${LINE}\n`],
    ['inside a log line', `2026-12-11T13:48:56.012028Z  INFO minimal: ${LINE}\n`, ''],
    ['inside a log line on stderr', 'ready\n', `INFO minimal: ${LINE}\n`],
    ['with text after it', `${LINE} (press ^C)\n`, ''],
    ['an address that is no URL', 'FORMA_LISTENING 127.0.0.1:53191\n', ''],
  ] as const) {
    it(`${what}: VERIFY-005 says so, and no address is taken`, async () => {
      const r = await printed(stdout, stderr);
      expect(r.findings.map((d) => [d.code, d.message])).toEqual([['VERIFY-005', ANOTHER_FORM]]);
      expect(r.url).toBeNull();
      expect(r.pages).toBe(0);
    });
  }

  it('none printed: VERIFY-005 says that, as it did', async () => {
    const r = await printed('starting\n', 'INFO minimal: opening the database\n');
    expect(r.findings.map((d) => [d.code, d.message])).toEqual([['VERIFY-005', 'the server printed no FORMA_LISTENING line within 30 s']]);
  });

  it('the explanation states the form, and neither says that the server never listened', () => {
    const entry = VERIFY_CATALOGUE['VERIFY-005'];
    expect(`${entry.title} ${entry.why} ${entry.fix}`).not.toMatch(/never listened|neither printed/);
    expect(entry.why).toContain('FORMA_LISTENING http://<address> alone on a line of stdout');
    expect(entry.fix).toContain('println!');
    expect(entry.fix).toContain('not through a logger');
  });
});

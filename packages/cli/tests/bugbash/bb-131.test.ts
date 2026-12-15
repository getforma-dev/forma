// BB-131 (bug bash round 5): tokio catches a handler's panic, so the server
// lives and the page gets no answer; VERIFY-004 said only that, and dropped the
// panic the server printed, with its place.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { tempDir, write } from '../fixtures.js';
import { listens, verifyServer } from './r4-verify-app.js';

/** Node source: at `url`, prints `lines` on stderr and closes the connection, as a handler that panics does. */
const panics = (url: string, ...lines: string[]) => `if (req.url === '${url}') return process.stderr.write(${JSON.stringify(lines.map((l) => `${l}\n`).join(''))}, () => req.socket.destroy());\n`;
const at = (place: string) => `thread 'tokio-rt-worker' (4242) panicked at ${place}:`;

describe.skipIf(process.platform === 'win32')('BB-131: a handler that panics', () => {
  it('its panic is the finding’s text and place; another page is given none of it', async () => {
    const outside = path.join(tempDir(), 'lib.rs');
    write(outside, 'fn f() {}\n');
    const r = await verifyServer(
      listens(
        `${panics('/about', '', at('src/main.rs:3:61'), 'content/about.md is missing: Os { code: 2 }', 'note: run with `RUST_BACKTRACE=1` environment variable to display a backtrace')}` +
          `${panics('/quiet')}${panics('/crate', at(`${outside}:1:4`), 'no row')}${panics('/gone', at('src/nowhere.rs:1:4'), 'no row')}res.end('ok');`,
      ),
      ['/', '/about', '/quiet', '/crate', '/gone'],
    );
    const of = (route: string) => r.data.diagnostics.find((d) => d.route === route);
    expect(r.data.diagnostics.map((d) => d.code)).toEqual(Array(4).fill('VERIFY-004'));
    expect(of('/about')).toMatchObject({
      file: 'src/main.rs',
      line: 3,
      column: 61,
      message: 'GET /about answered nothing (no response): panicked at src/main.rs:3:61: content/about.md is missing: Os { code: 2 }',
    });
    // Nothing was printed while it was requested.
    expect(of('/quiet')).toMatchObject({ file: '', line: 0, message: 'GET /quiet answered nothing (no response)' });
    // A place outside the app, or that is no file of it, is the text's only.
    expect(of('/crate')).toMatchObject({ file: '', line: 0, message: expect.stringMatching(/^GET \/crate answered nothing \(no response\): panicked at <outside-root>.*no row$/) });
    expect(of('/gone')).toMatchObject({ file: '', line: 0, message: 'GET /gone answered nothing (no response): panicked at src/nowhere.rs:1:4: no row' });
    expect(r.data.steps.pages).toBe('failed');
  }, 60_000);
});

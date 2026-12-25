// BB-261 (3.2.5 round 2, A.1): on a src/main.rs that starts with a UTF-8 byte
// order mark, forma add page said that main.rs lacks the imports of its first
// use line. The mark belongs to the file: forma add matches each source
// without it and writes it back at the start.

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { call, connect } from '../mcp-client.js';
import { forma, read, scaffold } from '../scaffold-app.js';

const MARK = '\uFEFF';
const SOURCES = ['src/main.rs', 'admin/build.ts', 'admin/src/home/app.tsx'];
const PAGE = ['add', 'page', 'signup', '--route', '/signup'];
const ISLAND = ['add', 'island', 'Clock', '--page', 'home'];

/** The minimal template with `change` made to each source, and a mark before it when asked. */
function app(mark: string, change: (text: string) => string = (text) => text): string {
  const root = scaffold('minimal');
  for (const rel of SOURCES) writeFileSync(path.join(root, rel), mark + change(read(root, rel)));
  return root;
}

const crlf = (text: string) => text.replace(/\n/g, '\r\n');

describe('BB-261: a byte order mark is the file\'s, not its first line\'s', () => {
  it.each([['LF', undefined], ['CRLF', crlf]] as const)('page and island: the files as without the mark, each with its one mark first (%s)', async (_what, change) => {
    const [plain, marked] = [app('', change), app(MARK, change)];
    for (const argv of [PAGE, ISLAND]) {
      for (const root of [plain, marked]) expect(await forma(root, [...argv, '--write'])).toMatchObject({ exit: 0 });
    }
    for (const rel of SOURCES) expect(read(marked, rel)).toBe(MARK + read(plain, rel));
    expect(readFileSync(path.join(marked, 'admin/src/signup/app.tsx'), 'utf8')).toBe(read(plain, 'admin/src/signup/app.tsx'));
  });

  it('code put in at the first line goes after the mark', async () => {
    const root = scaffold('minimal');
    // The struct first, its imports below: the new struct goes in above it.
    const main = read(root, 'src/main.rs');
    const from = main.indexOf('#[derive(Clone)]\nstruct AppState');
    const at = from === -1 ? main.indexOf('struct AppState') : from;
    const end = main.indexOf('\n}\n', at) + 3;
    writeFileSync(path.join(root, 'src/main.rs'), MARK + main.slice(at, end) + main.slice(0, at) + main.slice(end));
    expect(await forma(root, [...PAGE, '--write'])).toMatchObject({ exit: 0 });
    const after = read(root, 'src/main.rs');
    expect(after.lastIndexOf(MARK)).toBe(0);
    expect(after.indexOf('struct SignupProps')).toBeLessThan(after.indexOf('struct AppState'));
  });

  it('the MCP tool scaffold plans it too', async () => {
    const result = await call(await connect(app(MARK)), 'scaffold', { kind: 'page', name: 'signup', route: '/signup' });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({ diff: expect.stringContaining('+++ b/src/main.rs') });
  });
});

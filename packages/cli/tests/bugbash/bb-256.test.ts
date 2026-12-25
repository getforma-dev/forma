// BB-256 (3.2.5 bug hunt, round 1, C.4): with admin/build.ts in double quotes,
// Prettier's default, the CLI-004 snippet of forma add page said that forma read
// no css there, and gave css: [], a page with no stylesheet, although the diff
// of the same command repeats css: ["app"]. A list of plain names is plain in
// either quote style. What is no plain name stays out of the snippet.

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { call, connect } from '../mcp-client.js';
import { forma, read, scaffold } from '../scaffold-app.js';

const PAGE = ['add', 'page', 'fines', '--route', '/fines'];

/** The minimal template with a src/main.rs that the generator does not edit, and build.ts as `edit` leaves it. */
function app(edit: (build: string) => string): string {
  const root = scaffold('minimal');
  writeFileSync(path.join(root, 'src/main.rs'), read(root, 'src/main.rs').replace('struct AppState {', 'pub(crate) struct AppState {'));
  writeFileSync(path.join(root, 'admin/build.ts'), edit(read(root, 'admin/build.ts')));
  return root;
}
const double = (build: string) => build.replaceAll("'", '"');
/** Double quotes, and the css of the two routes as given. */
const css = (home: string, about: string) => (build: string) => {
  let n = 0;
  return double(build).replaceAll('css: ["app"]', () => `css: ${[home, about][n++]}`);
};

/** The routes part of the snippet. */
async function routes(root: string): Promise<string> {
  const { exit, out } = await forma(root, [...PAGE, '--json']);
  expect(exit).toBe(2);
  const answer = JSON.parse(out);
  expect(answer.code).toBe('CLI-004');
  return answer.snippet.split('\n\n').find((part: string) => part.includes('inside routes'));
}

describe('BB-256: a css list in double quotes', () => {
  it('is repeated as build.ts writes it, in the shell and by the MCP tool scaffold', async () => {
    const root = app(double);
    expect(await routes(root)).toBe('// admin/build.ts, inside routes: { ... }:\n    "/fines": { js: [\'fines\'], css: ["app"] },');
    const { structuredContent } = await call(await connect(root), 'scaffold', { kind: 'page', name: 'fines', route: '/fines' });
    expect(structuredContent).toMatchObject({ code: 'CLI-004', snippet: expect.stringContaining('css: ["app"] },') });
    expect((structuredContent as { snippet: string }).snippet).not.toContain('read no css');
  });

  it('of more names, in either style', async () => {
    expect(await routes(app(css('["base"]', `["app", 'print.v2']`)))).toContain(`css: ["app", 'print.v2'] },`);
  });

  it("is the first list of plain names, where the last route's is no such list", async () => {
    const part = await routes(app(css('["base"]', 'STYLES')));
    expect(part).toContain('css: ["base"] },');
    expect(part).toContain('the first list of plain names in admin/build.ts');
  });

  it.each([['["https://example.com/x.css"]'], ['["two words"]'], [`["${'x'.repeat(41)}"]`], ['["a", "b", "c", "d", "e"]'], ['["app\\nnext: rm"]']])('guard: %s is no list of plain names', async (list) => {
    const part = await routes(app(css(list, list)));
    expect(part).toContain('css: [] },');
    expect(part).toContain('forma read no css in admin/build.ts that it can repeat');
    expect(part).not.toContain(list);
  });
});

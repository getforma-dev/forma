// BB-260 (3.2.5 bug hunt, round 1, H1.3): forma add page without --props wrote
// "/// TypeScript: admin/src/nosebleed/app.tsx NosebleedProps" into src/main.rs,
// and the page file that it generated declares no such type. The comment now
// names only the page file there. With props it is as it was, and true.

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { call, connect } from '../mcp-client.js';
import { forma, read, scaffold } from '../scaffold-app.js';

const PAGE = ['add', 'page', 'nosebleed', '--route', '/nosebleed'];
/** The Rust doc comments, and the types of the page file, in the text of a diff or a snippet. */
const comments = (text: string) => [...text.matchAll(/^\+?(\/\/\/ .*)$/gm)].map((m) => m[1]);
const types = (text: string) => [...text.matchAll(/^\+?type (\w+) =/gm)].map((m) => m[1]);

describe("BB-260: the comment above a page's props struct", () => {
  it.each(['minimal', 'native-router'] as const)('%s, no props: it names the page file and no type, in the shell and by the MCP tool scaffold', async (template) => {
    const root = scaffold(template);
    const { diff } = JSON.parse((await forma(root, [...PAGE, '--json'])).out);
    const tool = await call(await connect(root), 'scaffold', { kind: 'page', name: 'nosebleed', route: '/nosebleed' });
    for (const text of [diff, (tool.structuredContent as { diff: string }).diff]) {
      expect(types(text)).toEqual([]);
      expect(comments(text)).toEqual(['/// admin/src/nosebleed/app.tsx takes no props']);
      expect(text).toContain('+pub struct NosebleedProps {}');
    }
  });

  it('the snippet to place by hand has the same', async () => {
    const root = scaffold('minimal');
    writeFileSync(path.join(root, 'src/main.rs'), read(root, 'src/main.rs').replace('struct AppState {', 'pub struct AppState {'));
    const { code, snippet } = JSON.parse((await forma(root, [...PAGE, '--json'])).out);
    expect(code).toBe('CLI-004');
    expect(comments(snippet)).toEqual(['/// admin/src/nosebleed/app.tsx takes no props']);
  });

  it('guard: with props it names the type that the page file declares', async () => {
    const { diff } = JSON.parse((await forma(scaffold('minimal'), [...PAGE, '--props', 'side:String', '--json'])).out);
    expect(types(diff)).toEqual(['NosebleedProps']);
    expect(comments(diff)).toEqual(['/// TypeScript: admin/src/nosebleed/app.tsx NosebleedProps']);
  });
});

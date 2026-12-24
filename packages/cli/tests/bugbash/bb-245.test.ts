// BB-245 (3.2.4 bug hunt, round 1, C.3): on an app whose Cargo.toml has no
// forma-ir (the dashboard template with ssr turned on), the CLI-004 snippet of
// forma add page uses forma_ir and said nothing of the crate. With every part
// placed, forma check was clean and the Rust build failed with eight errors.
// The snippet now has a part for Cargo.toml: the command that adds the crate at
// this Forma minor. An app that has it gets the snippet it always got.

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { call, connect } from '../mcp-client.js';
import { forma, read, scaffold } from '../scaffold-app.js';

const PAGE = ['add', 'page', 'status', '--route', '/status'];
const ADD = 'cargo add forma-ir@^3.2.0';

const edit = (root: string, rel: string, from: string, to: string) => {
  const text = read(root, rel);
  expect(text).toContain(from);
  writeFileSync(path.join(root, rel), text.replace(from, to));
};

/** The dashboard template on its way to a first page that Rust renders, its Cargo.toml then with `cargo` in it. */
function dashboard(cargo = ''): string {
  const root = scaffold('dashboard');
  edit(root, 'admin/build.ts', "  outputDir: 'dist',", "  outputDir: 'dist',\n  ssr: true,\n  ssrEntryPoints: {\n  },");
  edit(root, 'Cargo.toml', 'forma-server = "^3.2.0"\n', `forma-server = "^3.2.0"\n${cargo}`);
  return root;
}

/** The parts of the snippet that forma add page prints in `root`. */
async function snippet(root: string): Promise<string[]> {
  const { exit, out } = await forma(root, [...PAGE, '--json']);
  expect(exit).toBe(2);
  const answer = JSON.parse(out);
  expect(answer.code).toBe('CLI-004');
  return answer.snippet.split('\n\n// ').map((part: string) => part.replace(/^\/\/ /, ''));
}
const cargoParts = (parts: string[]) => parts.filter((part) => part.startsWith('Cargo.toml'));

describe('BB-245: the snippet of a page names the crate it needs', () => {
  it('Cargo.toml without forma-ir: a part of its own, before the Rust that uses it', async () => {
    const parts = await snippet(dashboard());
    expect(cargoParts(parts)).toEqual([expect.stringMatching(/forma-ir.*app root:\n/)]);
    expect(cargoParts(parts)[0].split('\n')[1]).toBe(ADD);
    expect(parts.findIndex((part) => part.startsWith('Cargo.toml'))).toBeLessThan(parts.findIndex((part) => part.includes('use forma_ir::PageProps;')));
  });

  it('the text form and the MCP tool scaffold give it too', async () => {
    const root = dashboard();
    expect((await forma(root, PAGE)).err).toContain(`\n${ADD}\n`);
    const { structuredContent } = await call(await connect(root), 'scaffold', { kind: 'page', name: 'status', route: '/status' });
    expect(structuredContent).toMatchObject({ code: 'CLI-004', snippet: expect.stringContaining(`\n${ADD}\n`) });
  });

  it('a crate that only the tests have is not there for the server', async () => {
    expect(cargoParts(await snippet(dashboard('\n[dev-dependencies]\nforma-ir = "^3.2.0"\n\n[dependencies.anyhow]\nversion = "1"\n')))).toHaveLength(1);
  });

  it.each([
    ['a line', 'forma-ir = "^3.2.0"\n'],
    ['a table', '\n[dependencies.forma-ir]\nversion = "^3.2.0"\n\n[features]\n'],
    ["the workspace's", 'forma-ir.workspace = true\n'],
    ['another name', 'ir = { package = "forma-ir", version = "^3.2.0" }\n'],
  ])('guard: a Cargo.toml that has it as %s leaves the snippet as it was', async (_name, cargo) => {
    const without = await snippet(dashboard());
    const parts = await snippet(dashboard(cargo));
    expect(parts).toEqual(without.filter((part) => !part.startsWith('Cargo.toml')));
  });

  it('guard: so does the minimal template with an edited main.rs, and a Cargo.toml that cannot be read', async () => {
    const root = scaffold('minimal');
    edit(root, 'src/main.rs', 'struct AppState {', 'pub struct AppState {');
    expect(cargoParts(await snippet(root))).toEqual([]);
    const broken = dashboard();
    edit(broken, 'Cargo.toml', '[dependencies]', '[dependencies');
    expect(cargoParts(await snippet(broken))).toEqual([]);
  });
});

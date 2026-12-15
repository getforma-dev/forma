// BB-073 (bug bash stage 1 round 3, T4.1): `forma check` said 'no findings',
// ok:true, exit 0 for a browser entry (ssr:false) that does not parse. The
// lint layer's parser rejected the file, analyzeFile answered 'no findings' as
// it does for a clean one, and no other layer reads a browser entry when the
// types layer is off or n/a: adding a syntax error to a file with a CHECK-101
// finding turned a red check green, while the app's build failed.
//
// D68(c): for a browser entry and the modules it imports that forma's parser
// rejects, the installed esbuild's own transform is asked. It rejects the
// file: CHECK-001 at that file, line and column, exit 2 (the app's build fails
// the same way). It accepts the file: an info line says the file was not
// checked. Only when no other layer reports the file. The esbuild is the real
// one (r2-fixtures.ts); the door is the built bin, then the MCP door.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeStack, tempDir, write } from '../fixtures.js';
import { call, connect } from '../mcp-client.js';
import { installRealEsbuild, realEsbuildApp } from './r2-fixtures.js';
import { checkBin, type CheckAnswer } from './r3-fixtures.js';

const READ_ONCE = "import { createSignal, h, mount } from '@getforma/core';\nconst [count, setCount] = createSignal(0);\nmount(() => <button onClick={() => setCount(count() + 1)}>{count()}</button>, '#app');\n";

/** A stack app with no compiler, the real esbuild and one browser entry, src/main.tsx. */
function browserApp(files: Record<string, string>): string {
  const root = makeStack(path.join(tempDir(), 'app'), { core: '3.2.0', build: '3.2.0' });
  const admin = path.join(root, 'admin');
  installRealEsbuild(admin);
  write(
    path.join(admin, 'build.ts'),
    "import { build } from '@getforma/build';\nawait build({ app: 't', ssr: true, entryPoints: [{ entry: 'src/main.tsx', outfile: 'app.js', ssr: false }], routes: { '/': { js: ['app'], css: [] } }, outputDir: 'dist' });\n",
  );
  for (const [name, text] of Object.entries(files)) write(path.join(admin, 'src', name), text);
  return root;
}

function shown(body: CheckAnswer) {
  return body.diagnostics.map((d) => [d.code, d.file, d.line, d.column, d.message]);
}

describe('BB-073: a browser entry that does not parse is never "no findings"', () => {
  it('control: the entry parses, and its read-once is CHECK-101, exit 2', () => {
    const r = checkBin(browserApp({ 'main.tsx': READ_ONCE }));
    expect(r.body!.diagnostics.map((d) => d.code)).toEqual(['CHECK-101']);
    expect(r.exit).toBe(2);
  });

  it('a syntax error added to that entry: CHECK-001 at the file, line and column esbuild names, exit 2', () => {
    const r = checkBin(browserApp({ 'main.tsx': `${READ_ONCE}const x = (;\n` }));
    expect(r.body!.ok).toBe(false);
    expect(shown(r.body!)).toEqual([['CHECK-001', 'admin/src/main.tsx', 4, 12, 'Unexpected ";"']]);
    expect(r.body!.diagnostics[0]).toMatchObject({ page: 'app', severity: 'error' });
    expect(r.body!.layers).toMatchObject({ compiler: 'n/a', lint: 'ran', types: 'skipped' });
    expect(r.exit).toBe(2);
  });

  it('a module the entry imports does not parse: CHECK-001 names the module', () => {
    const r = checkBin(browserApp({ 'main.tsx': "import { label } from './label';\nexport const x = label;\n", 'label.ts': "export const label = 'a';\nfunction (\n" }));
    expect(shown(r.body!)).toEqual([['CHECK-001', 'admin/src/label.ts', 2, 10, 'Expected identifier but found "("']]);
    expect(r.exit).toBe(2);
  });

  it("a file only forma's parser rejects (a decorator; esbuild takes it): an info line says it was not checked, exit 0", () => {
    const r = checkBin(browserApp({ 'main.tsx': "import './widget';\n", 'widget.ts': 'declare const tag: ClassDecorator;\n@tag\nexport class Widget {}\n' }));
    expect(r.body!.diagnostics).toEqual([]);
    expect(r.body!.info).toContain("admin/src/widget.ts was not checked: forma's parser could not read it at 2:1");
    expect(r.body!.ok).toBe(true);
    expect(r.exit).toBe(0);
  });

  it('the MCP door, on its own thread: the same CHECK-001', async () => {
    const root = browserApp({ 'main.tsx': `${READ_ONCE}const x = (;\n` });
    const client = await connect(root);
    const answer = await call(client, 'check', { noTypes: true });
    expect(shown(answer.structuredContent as unknown as CheckAnswer)).toEqual([['CHECK-001', 'admin/src/main.tsx', 4, 12, 'Unexpected ";"']]);
    expect(answer.structuredContent).toMatchObject({ ok: false });
  });

  it('control: a server-rendered page that does not parse keeps its one CHECK-001 from the compiler layer, and gets no second line', () => {
    const root = realEsbuildApp();
    write(path.join(root, 'admin', 'src', 'home', 'app.tsx'), "import { mount } from '@getforma/core';\nconst x = (;\n");
    const r = checkBin(root);
    expect(r.body!.diagnostics.map((d) => [d.code, d.file, d.line])).toEqual([['CHECK-001', 'admin/src/home/app.tsx', 2]]);
    expect(r.body!.info.filter((l) => l.includes('was not checked'))).toEqual([]);
    expect(r.exit).toBe(2);
  });
});

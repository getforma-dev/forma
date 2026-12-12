// BB-063 (bug bash round 3, T1.6): verify full could never say done when the
// build or the server wrote a file in the app tree. An input was every file
// under the root, compared by mtime, so a generated file rewritten with the
// same bytes, a server.log or a database in the app root made every run
// `stale: true`, exit 2, with a next line that looped and named no file.
//
// An input is now what a step reads, compared by content: the files under the
// npm folder (outside node_modules and the output), and for the cargo step
// Cargo.toml, Cargo.lock, build.rs, the cargo config and the sources the
// binary's dep-info names. A changed input is named in an info line and in
// the next line. A build that writes new bytes into a file under admin/ on
// every run stays stale, by name (by decision).

import { appendFileSync, utimesSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { inputsChanged, snapshotInputs } from '../../src/commands/verify.js';
import { tempDir, write } from '../fixtures.js';
import { stackApp, stubCargo, verify, WRITES_MANIFEST } from './r3-verify-app.js';

const POSIX = process.platform !== 'win32';

describe('BB-063: what counts as a changed input', () => {
  it('a file rewritten with the same bytes and a newer mtime did not change', () => {
    const dir = tempDir();
    const file = path.join(dir, 'src', 'main.rs');
    write(file, 'fn main() {}');
    const before = snapshotInputs(dir);
    const later = new Date(Date.now() + 60_000);
    write(file, 'fn main() {}');
    utimesSync(file, later, later);
    expect(inputsChanged(before, snapshotInputs(dir))).toBe(false);
  });

  it('a log or a database the server writes in the app root is not an input', () => {
    const dir = tempDir();
    write(path.join(dir, 'Cargo.toml'), '[package]\nname = "app"\nversion = "0.1.0"\n');
    write(path.join(dir, 'src', 'main.rs'), 'fn main() {}');
    const before = snapshotInputs(dir);
    write(path.join(dir, 'server.log'), 'listening\n');
    write(path.join(dir, 'data', 'app.db'), 'rows');
    expect(inputsChanged(before, snapshotInputs(dir))).toBe(false);
  });

  it('an edited Rust source, Cargo.toml or Cargo.lock did change', () => {
    for (const rel of ['src/main.rs', 'Cargo.toml', 'Cargo.lock', 'build.rs']) {
      const dir = tempDir();
      write(path.join(dir, 'Cargo.toml'), '[package]\nname = "app"\nversion = "0.1.0"\n');
      write(path.join(dir, 'Cargo.lock'), 'version = 4\n');
      write(path.join(dir, 'build.rs'), 'fn main() {}');
      write(path.join(dir, 'src', 'main.rs'), 'fn main() {}');
      const before = snapshotInputs(dir);
      appendFileSync(path.join(dir, ...rel.split('/')), '\n// edited\n');
      expect(inputsChanged(before, snapshotInputs(dir)), rel).toBe(true);
    }
  });
});

describe('BB-063: verify build, the frontend inputs', () => {
  it('a build that rewrites a generated source with the same bytes is not stale', async () => {
    const root = stackApp(`${WRITES_MANIFEST()}fs.writeFileSync('src/gen.json', '{"a":1}\\n');\n`);
    write(path.join(root, 'admin', 'src', 'gen.json'), '{"a":1}\n');
    const r = await verify(root, 'build');
    expect(r.data.diagnostics).toEqual([]);
    expect(r.data.stale).toBe(false);
    expect(r.exit).toBe(0);
  }, 60_000);

  it('a file the run writes in the app root, outside the npm folder, is not an input', async () => {
    const root = stackApp(`${WRITES_MANIFEST()}fs.writeFileSync('../server.log', String(Date.now()));\n`);
    const r = await verify(root, 'build');
    expect(r.data.stale).toBe(false);
    expect(r.exit).toBe(0);
  }, 60_000);

  it('a build that writes new bytes under admin/ on every run stays stale, and the file is named', async () => {
    const root = stackApp(`${WRITES_MANIFEST()}fs.writeFileSync('.last-build', String(process.hrtime.bigint()));\n`);
    const r = await verify(root, 'build');
    expect(r.data.stale).toBe(true);
    expect(r.exit).toBe(2);
    expect(r.data.info.filter((l) => l.includes('admin/.last-build'))).toHaveLength(1);
    expect(r.data.next[0]).toContain('admin/.last-build');
    expect(r.data.next[0]).toContain('forma verify build again');
  }, 60_000);

  it('a source folder named dist or target under admin/src is an input', async () => {
    const root = stackApp(`${WRITES_MANIFEST()}fs.appendFileSync('src/dist/helper.ts', '// edited\\n');\n`);
    write(path.join(root, 'admin', 'src', 'dist', 'helper.ts'), 'export const a = 1;\n');
    const r = await verify(root, 'build');
    expect(r.data.stale).toBe(true);
    expect(r.data.next[0]).toContain('admin/src/dist/helper.ts');
  }, 60_000);
});

describe.skipIf(!POSIX)('BB-063: verify full, the inputs of the cargo step', () => {
  /** A cargo that does `sh` in the app root and then fails as rustc does, so the run ends at the cargo step. */
  const failingCargo = (sh: string) => stubCargo(`${sh}\necho 'error: could not compile \`app\`' >&2\nexit 101`);
  const app = () => stackApp(WRITES_MANIFEST());

  it('a Rust source edited while verify ran is stale, by name', async () => {
    const r = await verify(app(), 'full', failingCargo("echo '// edited' >> src/main.rs"));
    expect(r.data.steps.cargo).toBe('failed');
    expect(r.data.stale).toBe(true);
    expect(r.data.info.filter((l) => l.includes('src/main.rs'))).toHaveLength(1);
    expect(r.data.next[0]).toContain('src/main.rs');
    expect(r.data.next[0]).toContain('forma verify full again');
  }, 60_000);

  it('a log and a database written in the app root while verify ran are not', async () => {
    const r = await verify(app(), 'full', failingCargo('date > server.log; mkdir -p data; date > data/app.db'));
    expect(r.data.steps.cargo).toBe('failed');
    expect(r.data.stale).toBe(false);
  }, 60_000);

  it("a file the binary's dep-info names is an input; a file beside it that nothing reads is not", async () => {
    const root = app();
    const at = (rel: string) => path.join(root, ...rel.split('/'));
    write(at('templates/page.html'), '<p>one</p>\n');
    write(at('templates/notes.txt'), 'notes\n');
    write(at('target/debug/app.d'), `${at('target/debug/app')}: ${at('src/main.rs')} ${at('templates/page.html')}\n`);
    const quiet = await verify(root, 'full', failingCargo("echo more >> templates/notes.txt"));
    expect(quiet.data.stale).toBe(false);
    const r = await verify(root, 'full', failingCargo("echo '<p>two</p>' >> templates/page.html"));
    expect(r.data.stale).toBe(true);
    expect(r.data.next[0]).toContain('templates/page.html');
    expect(r.data.next[0]).not.toContain('notes.txt');
  }, 60_000);
});

// The small items of the bug bash round 1 integration (after #254 to #257):
// - verify's fileStamp reads the manifest through the bounded read;
// - CHECK-103 for a build.ts with no build call is located at 1:1, not 0:0;
// - the source guard's walk says when it stops at its bound.

import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { fileStamp } from '../../src/commands/verify.js';
import { guardBoundInfo, type CheckData } from '../../src/core/render.js';
import { GUARD_MAX_FILES, oddSourceFrom } from '../../src/core/source-guard.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir, write } from '../fixtures.js';

const POSIX = process.platform !== 'win32';
const CLI = ownVersion();

describe('verify fileStamp reads the manifest through the bounded read', () => {
  it.skipIf(!POSIX)('a FIFO at the manifest is no stamp, at once', () => {
    const file = path.join(tempDir(), 'manifest.json');
    const r = spawnSync('mkfifo', [file]);
    if (r.status !== 0) throw new Error(`mkfifo failed: ${r.stderr}`);
    const t0 = performance.now();
    expect(fileStamp(file)).toBeNull();
    expect(performance.now() - t0).toBeLessThan(5_000);
  });

  it('a directory at the manifest is no stamp; a regular file keeps its size and a hash of its text', () => {
    const dir = tempDir();
    expect(fileStamp(dir)).toBeNull();
    const file = path.join(dir, 'manifest.json');
    write(file, '{"routes":{}}');
    const a = fileStamp(file);
    expect(a).toMatchObject({ size: 13 });
    expect(a?.hash).toMatch(/^[0-9a-f]{64}$/);
    write(file, '{"routes":[]}');
    expect(fileStamp(file)?.hash).not.toBe(a?.hash);
  });
});

describe('CHECK-103 for a build.ts with no build call', () => {
  const NO_BUILD_CALL = "import { run } from './run.js';\n\nawait run();\n";

  it('is located at line 1, column 1 of build.ts, not 0:0', async () => {
    const root = makeCheckApp(tempDir(), {}, NO_BUILD_CALL);
    const r = (await checkCommand.run({ noTypes: true }, { cwd: root, cliVersion: CLI })) as { exit: number; data: CheckData };
    const found = r.data.diagnostics.filter((d) => d.code === 'CHECK-103');
    expect(found.map((d) => `${d.file}:${d.line}:${d.column}`)).toEqual(['admin/build.ts:1:1']);
    expect(found[0].message).toContain('(build call)');
    expect(found[0]).toMatchObject({ layer: 'lint', severity: 'note' });
    expect(r.exit).toBe(0);
  });
});

describe("the source guard's bound on the files one entry's walk visits", () => {
  /** A chain a0 -> a1 -> ... -> a(n-1) of modules under admin/src. */
  function chain(n: number): { root: string; entry: string } {
    const root = tempDir();
    const src = path.join(root, 'admin', 'src');
    for (let i = 0; i < n; i++) write(path.join(src, `a${i}.ts`), i + 1 < n ? `import './a${i + 1}';\n` : 'export {};\n');
    return { root, entry: path.join(src, 'a0.ts') };
  }

  it('says so when it stops at the bound with files still to look at', () => {
    const { root, entry } = chain(6);
    const hit: number[] = [];
    expect(oddSourceFrom(entry, root, { maxFiles: 3, onBound: (max) => hit.push(max) })).toBeNull();
    expect(hit).toEqual([3]);
  });

  it('says nothing when the walk ends within the bound, or exactly on it', () => {
    const { root, entry } = chain(3);
    const hit: number[] = [];
    expect(oddSourceFrom(entry, root, { maxFiles: 3, onBound: (max) => hit.push(max) })).toBeNull();
    expect(oddSourceFrom(entry, root, { onBound: (max) => hit.push(max) })).toBeNull();
    expect(hit).toEqual([]);
  });

  it.skipIf(!POSIX)('a file past the bound is not looked at, which is what the info line says', () => {
    const { root, entry } = chain(6);
    const last = path.join(root, 'admin', 'src', 'a5.ts');
    rmSync(last);
    const r = spawnSync('mkfifo', [last]);
    if (r.status !== 0) throw new Error(`mkfifo failed: ${r.stderr}`);
    // Within the bound the FIFO is found; past it, it is not, and onBound fires.
    expect(oddSourceFrom(entry, root)).toEqual({ file: last, why: 'not-file' });
    const hit: number[] = [];
    expect(oddSourceFrom(entry, root, { maxFiles: 3, onBound: (max) => hit.push(max) })).toBeNull();
    expect(hit).toEqual([3]);
  });

  it('the info line names the page (quoted when it needs it) and the bound', () => {
    expect(GUARD_MAX_FILES).toBe(5000);
    expect(guardBoundInfo('home', GUARD_MAX_FILES)).toBe(
      'page home: its build reads more than 5000 files; the files past the first 5000 were not looked at for one that is not a regular file or is larger than the CLI reads',
    );
  });
});

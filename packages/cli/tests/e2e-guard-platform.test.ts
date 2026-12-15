// The e2e table's "every plant is used" guard (tests/e2e-guard.test.ts) must
// hold wherever the table loads, not only on the platform this suite runs on.
// Rows that need a FIFO are left out on Windows, and rows that need a folder
// without write permission are left out on Windows and for root; a plant whose
// only rows are left out must be left out with them, or the guard fails there
// (the Windows blocker from #256's review).
//
// The table reads the platform once, when it loads, so each case loads it in a
// child process that poses as the platform first.

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

const TABLE = pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'e2e-table.mjs')).href;

const GATED_PLANTS = ['app-root-read-only', 'fifo-imported-module', 'fifo-tsconfig'];

interface Loaded {
  plants: string[];
  used: string[];
  problems: string[];
}

/** Loads the table in a child process that poses as `platform` (and as uid `uid`, when given). */
function loadAs(platform: string, uid: number | null): Loaded {
  const script = [
    `Object.defineProperty(process, 'platform', { value: ${JSON.stringify(platform)} });`,
    uid === null ? 'process.getuid = undefined;' : `process.getuid = () => ${uid};`,
    `const t = await import(${JSON.stringify(TABLE)});`,
    'const used = [...new Set(t.ROWS.flatMap((r) => (r.plant ? [r.plant] : [])))].sort();',
    'const problems = t.ROWS.filter((r) => r.plant !== undefined && !t.PLANTS[r.plant]).map((r) => r.id);',
    'process.stdout.write(JSON.stringify({ plants: Object.keys(t.PLANTS).sort(), used, problems }));',
  ].join('\n');
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 30_000 });
  expect(r.stderr, `${platform} uid ${uid}`).toBe('');
  expect(r.status, `${platform} uid ${uid}`).toBe(0);
  return JSON.parse(r.stdout) as Loaded;
}

describe('e2e coverage guard: platform-gated plants', () => {
  it('every plant is used on Windows, where the FIFO and permission rows are left out', () => {
    const win = loadAs('win32', null);
    expect(win.used).toEqual(win.plants);
    expect(win.problems).toEqual([]);
    for (const plant of GATED_PLANTS) expect(win.plants, plant).not.toContain(plant);
  });

  it('every plant is used for root, where the permission row is left out and the FIFO rows stay', () => {
    const root = loadAs('linux', 0);
    expect(root.used).toEqual(root.plants);
    expect(root.problems).toEqual([]);
    expect(root.plants).not.toContain('app-root-read-only');
    expect(root.plants).toEqual(expect.arrayContaining(['fifo-imported-module', 'fifo-tsconfig']));
  });

  it('every plant is used for an ordinary user off Windows, with all three gated plants', () => {
    const user = loadAs('linux', 1000);
    expect(user.used).toEqual(user.plants);
    expect(user.problems).toEqual([]);
    expect(user.plants).toEqual(expect.arrayContaining(GATED_PLANTS));
  });
});

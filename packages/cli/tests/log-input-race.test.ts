// forma check --log: a FIFO swapped in between the stat and the open (D60,
// plan §10 A3). The stat is made to see a regular file, as it would before the
// swap; the open must not block on the FIFO, and fstat refuses it.
import { execFileSync, spawn } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();
  const statSync = ((p: string, o?: object) => {
    const st = fs.statSync(p, o as never);
    // The FIFO reads as a regular file at the stat: the swap comes after it.
    return st && String(p).endsWith('swapped.log') ? Object.assign(Object.create(Object.getPrototypeOf(st)), st, { isFile: () => true }) : st;
  }) as typeof fs.statSync;
  return { ...fs, default: { ...fs, statSync }, statSync };
});

const { UsageError } = await import('../src/core/codes.js');
const { LOG_NEXT, readLog } = await import('../src/core/log-input.js');
const { makeCheckApp } = await import('./check-fixtures.js');
const { tempDir } = await import('./fixtures.js');

describe('ingest: a FIFO swapped in after the stat', () => {
  it.skipIf(process.platform === 'win32')('is refused at once: the open does not block, and fstat refuses it', async () => {
    const root = makeCheckApp(tempDir());
    const fifo = path.join(root, 'swapped.log');
    execFileSync('mkfifo', [fifo]);
    // A writer that opens the FIFO after 2 s: a blocking open would wait for it.
    const writer = spawn('sh', ['-c', `sleep 2; exec 3>"${fifo}"; sleep 1`], { stdio: 'ignore' });
    try {
      const t0 = performance.now();
      const err = await readLog({ log: 'swapped.log', cwd: root, root }).catch((e: unknown) => e);
      expect(performance.now() - t0).toBeLessThan(1000);
      expect(err).toBeInstanceOf(UsageError);
      expect((err as InstanceType<typeof UsageError>).message).toContain('is not a regular file');
      expect((err as InstanceType<typeof UsageError>).next).toEqual([LOG_NEXT]);
    } finally {
      writer.kill('SIGKILL');
    }
  });
});

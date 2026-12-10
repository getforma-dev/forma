// BB-035: the one case in which a staged write can still end part-way: a
// rename that fails after every file was staged (the folder changed in
// between). The refusal then says exactly which files were written, in its
// message and in `files`, and removes the temp files that were left. In its
// own file: node:fs is mocked for the whole of it.

import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>();
  const renameSync = (from: string, to: string) => {
    if (String(to).endsWith('second.md')) throw Object.assign(new Error("EACCES: permission denied, rename"), { code: 'EACCES' });
    return real.renameSync(from, to);
  };
  return { ...real, renameSync, default: { ...real, renameSync } };
});

const { CliRefusal } = await import('../../src/core/codes.js');
const { writeAllSafe } = await import('../../src/core/safe-write.js');
const { tempDir } = await import('../fixtures.js');

describe('writeAllSafe: a rename that fails after staging (BB-035)', () => {
  it('names the files already written, in the message and in files[], and leaves no temp file', () => {
    const root = tempDir();
    let err: unknown;
    try {
      writeAllSafe(root, [
        { rel: 'first.md', text: '1' },
        { rel: 'second.md', text: '2' },
        { rel: 'third.md', text: '3' },
      ]);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(CliRefusal);
    expect(err).toMatchObject({ code: 'CLI-019', message: 'forma cannot write second.md or its folder; already written: first.md', detail: { files: ['first.md'] } });
    expect(readdirSync(root)).toEqual(['first.md']);
    expect(readFileSync(path.join(root, 'first.md'), 'utf8')).toBe('1');
  });

  it('a rename that fails on the first file wrote nothing, and says nothing was written', () => {
    const root = tempDir();
    let err: unknown;
    try {
      writeAllSafe(root, [{ rel: 'second.md', text: '2' }, { rel: 'third.md', text: '3' }]);
    } catch (e) {
      err = e;
    }
    expect(err).toMatchObject({ code: 'CLI-019', message: 'forma cannot write second.md or its folder' });
    expect(readdirSync(root)).toEqual([]);
  });
});

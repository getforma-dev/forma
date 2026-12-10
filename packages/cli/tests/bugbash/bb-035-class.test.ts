// BB-035, the members of its class (the fix commit's tests): every
// multi-file write that can refuse part-way, and what its refusal says.

import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { newCommand, newSeams } from '../../src/commands/new.js';
import { CliRefusal } from '../../src/core/codes.js';
import { writeAllSafe, writeSafe } from '../../src/core/safe-write.js';
import { ownVersion } from '../../src/core/versions.js';
import { tempDir, write } from '../fixtures.js';

const POSIX = process.platform !== 'win32';
const ROOT_USER = typeof process.getuid === 'function' && process.getuid() === 0;

afterEach(() => vi.restoreAllMocks());

function refusalOf(fn: () => unknown): CliRefusal {
  try {
    fn();
  } catch (err) {
    if (err instanceof CliRefusal) return err;
    throw err;
  }
  throw new Error('expected a refusal');
}

describe('writeAllSafe: stage every file, then rename (BB-035)', () => {
  it('writes every file, in order, and leaves no temp file', () => {
    const root = tempDir();
    writeFileSync(path.join(root, 'old.md'), 'before');
    chmodSync(path.join(root, 'old.md'), 0o640);
    expect(writeAllSafe(root, [{ rel: 'old.md', text: 'after' }, { rel: 'a/b/new.md', text: 'new' }])).toEqual(['old.md', 'a/b/new.md']);
    expect(readFileSync(path.join(root, 'old.md'), 'utf8')).toBe('after');
    expect(readFileSync(path.join(root, 'a', 'b', 'new.md'), 'utf8')).toBe('new');
    expect(readdirSync(root).sort()).toEqual(['a', 'old.md']);
    expect(readdirSync(path.join(root, 'a', 'b'))).toEqual(['new.md']);
    writeSafe(root, 'one.md', 'x');
    expect(readFileSync(path.join(root, 'one.md'), 'utf8')).toBe('x');
  });

  it.skipIf(!POSIX || ROOT_USER)('a later file that cannot be staged: earlier files are as they were, and the folders this call made are gone', () => {
    const root = tempDir();
    writeFileSync(path.join(root, 'old.md'), 'before');
    mkdirSync(path.join(root, 'locked'));
    chmodSync(path.join(root, 'locked'), 0o555);
    try {
      const err = refusalOf(() =>
        writeAllSafe(root, [
          { rel: 'old.md', text: 'after' },
          { rel: 'made/here/new.md', text: 'new' },
          { rel: 'locked/deep/last.md', text: 'x' },
        ]),
      );
      expect(err).toMatchObject({ code: 'CLI-019', message: 'forma cannot write locked/deep/last.md or its folder' });
      expect(readFileSync(path.join(root, 'old.md'), 'utf8')).toBe('before');
      // No temp file, and the folders made for the second file were taken back.
      expect(readdirSync(root).sort()).toEqual(['locked', 'old.md']);
      expect(readdirSync(path.join(root, 'locked'))).toEqual([]);
    } finally {
      chmodSync(path.join(root, 'locked'), 0o755);
    }
  });

  it('a symlink at a later target (CLI-017): nothing of the earlier files changed, and a folder that already existed stays', () => {
    const root = tempDir();
    write(path.join(root, 'kept', 'mine.md'), 'mine');
    writeFileSync(path.join(root, 'old.md'), 'before');
    mkdirSync(path.join(root, 'dir'));
    const err = refusalOf(() => writeAllSafe(root, [{ rel: 'old.md', text: 'after' }, { rel: 'kept/new.md', text: 'n' }, { rel: 'dir', text: 'x' }]));
    expect(err).toMatchObject({ code: 'CLI-017' });
    expect(readFileSync(path.join(root, 'old.md'), 'utf8')).toBe('before');
    expect(readdirSync(path.join(root, 'kept'))).toEqual(['mine.md']);
  });
});

describe('forma new --agents names what exists when the agent files are refused (BB-035)', () => {
  it.skipIf(!POSIX)('the app was created, its AGENTS.md is a link: CLI-017 that says the folder exists and no agent file was written', async () => {
    const cwd = tempDir();
    const outside = path.join(tempDir(), 'elsewhere.md');
    writeFileSync(outside, '# not the app\'s\n');
    // create-app's stand-in: the app's skeleton, with AGENTS.md a link out of it.
    const script = `
      const fs = require('fs'); const path = require('path');
      const root = path.join(process.cwd(), process.argv[1]);
      fs.mkdirSync(path.join(root, 'admin'), { recursive: true });
      fs.writeFileSync(path.join(root, 'Cargo.toml'), '[package]\\nname = "app"\\nversion = "0.1.0"\\n');
      fs.writeFileSync(path.join(root, 'admin', 'package.json'), JSON.stringify({ name: 'admin', dependencies: { '@getforma/core': '=3.2.0' } }));
      fs.symlinkSync(${JSON.stringify(outside)}, path.join(root, 'AGENTS.md'));
    `;
    vi.spyOn(newSeams, 'spawn').mockImplementation(((cmd: string, args: string[], options: object) => spawn(cmd, ['-e', script, args[1]], options)) as typeof spawn);
    let err: unknown;
    try {
      await newCommand.run({ name: 'my-app', template: 'minimal', agents: 'claude' }, { cwd, cliVersion: ownVersion(), env: {} });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(CliRefusal);
    const refusal = err as CliRefusal;
    expect(refusal.code).toBe('CLI-017');
    expect(refusal.message).toBe('my-app/ was created, but its agent files were not written: AGENTS.md is a symlink; forma writes no file through a link');
    expect(refusal.next).toEqual(['Fix what the message names, then run forma agents --client claude in my-app/']);
    expect(existsSync(path.join(cwd, 'my-app', 'CLAUDE.md'))).toBe(false);
    expect(readFileSync(outside, 'utf8')).toBe("# not the app's\n");
  });
});

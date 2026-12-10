// BB-002 (bug bash T1.2, T1.3): the CLI's own reads of admin/build.ts and
// Cargo.lock, and the lint pass's read of an entry, are contained, regular-file
// only and size-capped. A link out of the root is not read, a FIFO or device
// never hangs or eats memory, and each case is named in an info line.
// FIFO cases run the built bin in a child with a timeout: a blocking open in
// this worker could not be interrupted.

import { spawnSync } from 'node:child_process';
import { symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { infoCommand, type InfoData } from '../src/commands/info.js';
import { readRegular } from '../src/core/project.js';
import { cargoLock, makeStack, tempDir, write } from './fixtures.js';
import { ownVersion } from '../src/core/versions.js';

const CLI = ownVersion();
const BIN = fileURLToPath(new URL('../bin/forma.js', import.meta.url));
const POSIX = process.platform !== 'win32';

const BUILD = `import { build } from '@getforma/build';
await build({
  entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }],
  routes: { '/': { js: ['home'] } },
  outputDir: 'dist',
  ssr: true,
  ssrEntryPoints: { home: 'src/home/app.tsx' },
});
`;

const OUTSIDE_BUILD = BUILD.replace("'/': { js: ['home'] }", "'/SECRET_FROM_OUTSIDE': { js: ['home'] }");

function app(): string {
  const root = makeStack(tempDir(), { core: '3.2.0', build: '3.2.0' });
  write(path.join(root, 'admin', 'build.ts'), BUILD);
  write(path.join(root, 'admin', 'src', 'home', 'app.tsx'), "import { h, mount } from '@getforma/core';\nmount(() => <p>hi</p>, '#app');\n");
  return root;
}

function info(root: string): { exit: number; data: InfoData } {
  return infoCommand.run({}, { cwd: root, cliVersion: CLI }) as { exit: number; data: InfoData };
}

function bin(cwd: string, argv: string[]) {
  const env = { ...process.env };
  delete env.FORMA_CLI_REEXEC;
  const r = spawnSync(process.execPath, [BIN, ...argv], { cwd, env, encoding: 'utf8', timeout: 15_000 });
  return { exit: r.status, signal: r.signal, out: r.stdout, err: r.stderr };
}

function mkfifo(file: string): void {
  unlinkSync(file);
  const r = spawnSync('mkfifo', [file]);
  if (r.status !== 0) throw new Error(`mkfifo failed: ${r.stderr}`);
}

describe('build.ts and Cargo.lock reads are contained and bounded (BB-002)', () => {
  it.skipIf(!POSIX)('a build.ts linked out of the root is not read; info names it', () => {
    const root = app();
    const outside = path.join(tempDir(), 'build.ts');
    writeFileSync(outside, OUTSIDE_BUILD);
    unlinkSync(path.join(root, 'admin', 'build.ts'));
    symlinkSync(outside, path.join(root, 'admin', 'build.ts'));
    const r = info(root);
    expect(r.exit).toBe(0);
    expect(JSON.stringify(r.data)).not.toContain('SECRET_FROM_OUTSIDE');
    expect(r.data.info?.some((l) => l.includes('build.ts') && l.includes('outside the app root'))).toBe(true);
  });

  it.skipIf(!POSIX)('a Cargo.lock linked out of the root is not read: no CLI-001 on foreign data', () => {
    const root = app();
    const outside = path.join(tempDir(), 'Cargo.lock');
    writeFileSync(outside, cargoLock({ 'forma-server': '9.9.9', 'forma-ir': '9.9.9' }));
    unlinkSync(path.join(root, 'Cargo.lock'));
    symlinkSync(outside, path.join(root, 'Cargo.lock'));
    const r = info(root);
    expect(r.exit).toBe(0);
    expect(r.data.code).toBeUndefined();
    expect(JSON.stringify(r.data)).not.toContain('9.9.9');
    expect(r.data.info?.some((l) => l.includes('Cargo.lock') && l.includes('outside the app root'))).toBe(true);
  });

  it('an oversized build.ts is not read; info names it', () => {
    const root = app();
    write(path.join(root, 'admin', 'build.ts'), `${OUTSIDE_BUILD}\n${'// pad\n'.repeat(400_000)}`);
    const r = info(root);
    expect(r.exit).toBe(0);
    expect(JSON.stringify(r.data)).not.toContain('SECRET_FROM_OUTSIDE');
    expect(r.data.info?.some((l) => l.includes('build.ts') && l.includes('larger than'))).toBe(true);
  });

  it.skipIf(!POSIX)('a FIFO at build.ts: info answers, exit 0, with an info line', () => {
    const root = app();
    mkfifo(path.join(root, 'admin', 'build.ts'));
    const r = bin(root, ['info', '--json']);
    expect(r.signal).toBeNull();
    expect(r.exit).toBe(0);
    const body = JSON.parse(r.out) as InfoData;
    expect(body.info?.some((l) => l.includes('build.ts') && l.includes('not a regular file'))).toBe(true);
  });

  it.skipIf(!POSIX)('a FIFO at Cargo.lock: info answers, exit 0, with an info line', () => {
    const root = app();
    mkfifo(path.join(root, 'Cargo.lock'));
    const r = bin(root, ['info', '--json']);
    expect(r.signal).toBeNull();
    expect(r.exit).toBe(0);
    const body = JSON.parse(r.out) as InfoData;
    expect(body.info?.some((l) => l.includes('Cargo.lock') && l.includes('not a regular file'))).toBe(true);
  });

  it.skipIf(!POSIX)('a FIFO at an SSR entry: check answers, the page is skipped with an info line', () => {
    const root = app();
    mkfifo(path.join(root, 'admin', 'src', 'home', 'app.tsx'));
    const r = bin(root, ['check', '--no-types', '--json']);
    expect(r.signal).toBeNull();
    expect([0, 2]).toContain(r.exit);
    const body = JSON.parse(r.out) as { info: string[] };
    expect(body.info.some((l) => l.includes('home') && l.includes('not a regular file'))).toBe(true);
  });
});

// The review's nit: readRegular sizes its buffer from fstat, not from the cap.
describe('readRegular reads exactly the file, within the cap', () => {
  it('returns the whole text of an empty, a small and a cap-sized file', () => {
    const dir = tempDir();
    for (const text of ['', 'x', 'héllo\n'.repeat(1000), 'a'.repeat(4096)]) {
      const file = path.join(dir, 'f.txt');
      writeFileSync(file, text);
      expect(readRegular(file, 16 * 1024 * 1024)).toEqual({ ok: true, text });
      expect(readRegular(file, Math.max(1, Buffer.byteLength(text)))).toEqual({ ok: true, text });
    }
  });

  it('refuses a file one byte over the cap, and names a missing file and a directory', () => {
    const dir = tempDir();
    const file = path.join(dir, 'f.txt');
    writeFileSync(file, 'a'.repeat(101));
    expect(readRegular(file, 100)).toEqual({ ok: false, why: 'too-large' });
    expect(readRegular(path.join(dir, 'none.txt'), 100)).toEqual({ ok: false, why: 'missing' });
    expect(readRegular(dir, 100)).toEqual({ ok: false, why: 'not-file' });
  });
});

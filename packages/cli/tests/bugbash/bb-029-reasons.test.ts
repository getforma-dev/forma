// BB-029, round 3 (review of #261 at 59edb63a): the containment check refuses
// a path for more than one reason, and its callers gave one sentence for all
// of them, "outside the app root". A path forma will not read is named with
// the TRUE reason, at every caller (info's manifest, build.ts, Cargo.lock,
// the lint and compiler entries, check --log):
//   - outside the root;
//   - a dangling link;
//   - a link loop, or too many links in a row (both are ELOOP);
//   - permission denied on the way (CLI-019 where the caller refuses);
//   - not a regular file;
//   - over the cap.
// It also holds the regression e943130a introduced: admin/dist as a link to
// an existing folder outside the root that holds no manifest.json dangles
// nowhere, and was called a dangling link.
//
// Round 4 (review of #261 at 066b5129, B1): a permission denied with NO link
// on the way is the same refusal as one through a link. A folder forma may
// not enter (mode 000) was read as "missing", so check --log let a raw EACCES
// out as "forma: internal error" (exit 1), info said "it could not be read",
// and the lint layer dropped the entry with no line. A log file of mode 000
// was a usage refusal (exit 2). Each is CLI-019 (exit 3) where the caller
// refuses, and "permission was denied on its path" where it gives a line.
//
// Round 5 (review of #261 at c6f85b20, S1): outside wins once it is known. A
// denial met when the path has already left the root (a folder beside the
// app that forma may not enter, /var/root, a link inside the root to such a
// folder) is "outside the app root" (CLI-002, exit 2), as before round 4.
// "Denied" (CLI-019, exit 3) is only a denial met while the path, as resolved
// so far, is still inside the root.
//
// Round 5, B1 (a regression of round 4): forma check went green (exit 0,
// ok: true) on a page whose entry sits in a folder forma may not enter. A
// denied entry is the page's own CHECK-001 at the entry, exit 2: the app's
// own build fails on it the same way (D43, D62b). Every other refusal of the
// containment check keeps the info line and the skip. N1: a mode-000 entry
// FILE gives the same sentence, not the raw EACCES text.

import { chmodSync, closeSync, ftruncateSync, mkdirSync, openSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { run } from '../../src/cli.js';
import { checkCommand } from '../../src/commands/check.js';
import { infoCommand, type InfoData } from '../../src/commands/info.js';
import { CliRefusal, UsageError } from '../../src/core/codes.js';
import { BUILD_FILE_CAP, readBuildConfig } from '../../src/core/entries.js';
import { lintLayer } from '../../src/core/lint.js';
import { readLog } from '../../src/core/log-input.js';
import { containedPath, findProject } from '../../src/core/project.js';
import { CARGO_LOCK_CAP, ownVersion } from '../../src/core/versions.js';
import { BUILD_TS, makeCheckApp } from '../check-fixtures.js';
import { makeStack, tempDir, write } from '../fixtures.js';
import { MINIMAL_MAIN_RS } from '../rust-fixtures.js';

const POSIX = process.platform !== 'win32';
const ROOT_USER = POSIX && process.getuid?.() === 0;
const CLI = ownVersion();
// The mode-000 cases are skipped where a mode stops nobody: win32 has no
// POSIX modes (chmod 000 leaves a folder open to its owner), and root enters
// and reads everything whatever the mode.
const NO_MODE_000 = !POSIX || ROOT_USER;

/** Runs `use` with `target` (a file or a folder) at mode 000, then gives its mode back so the temp folder can be removed. */
async function locked<T>(target: string, use: () => T | Promise<T>): Promise<T> {
  chmodSync(target, 0o000);
  try {
    return await use();
  } finally {
    chmodSync(target, 0o755);
  }
}

type Global = { __formaFakeCalls?: unknown[]; __formaFakeStops?: number };
beforeEach(() => {
  (globalThis as Global).__formaFakeCalls = [];
  (globalThis as Global).__formaFakeStops = 0;
});

/** The ways a link fails to resolve, and the reason each is named with. */
const LINKS = {
  dangling: 'goes through a dangling link',
  loop: 'goes through a link loop, or too many links in a row',
  chain: 'goes through a link loop, or too many links in a row',
  denied: 'permission was denied on its path',
} as const;
type LinkKind = keyof typeof LINKS;
const KINDS = Object.keys(LINKS) as LinkKind[];
// The same reasons as the end of an info line's sentence, and of an entry's.
const FILE_WHY = (kind: LinkKind) => (kind === 'denied' ? LINKS.denied : `its path ${LINKS[kind]}`);
const ENTRY_WHY = (kind: LinkKind) => (kind === 'denied' ? `was not resolved: ${LINKS.denied}` : LINKS[kind]);

/**
 * Puts a link of `kind` at `link`; its other files go in a scratch folder
 * inside the app root (so nothing here is "outside"). Returns the undo for
 * the mode it changes.
 */
function breakLink(kind: LinkKind, root: string, link: string): () => void {
  rmSync(link, { recursive: true, force: true });
  mkdirSync(path.dirname(link), { recursive: true });
  const scratch = path.join(root, 'scratch-links');
  mkdirSync(scratch, { recursive: true });
  if (kind === 'dangling') {
    symlinkSync(path.join(scratch, 'gone'), link);
  } else if (kind === 'loop') {
    symlinkSync(path.basename(link), link);
  } else if (kind === 'chain') {
    // 100 links in a row that end at a real file: no loop, and more than any
    // system follows (Linux 40, macOS 32).
    write(path.join(scratch, 'real'), '{}');
    for (let i = 0; i < 100; i++) symlinkSync(i === 99 ? 'real' : `l${i + 1}`, path.join(scratch, `l${i}`));
    symlinkSync(path.join(scratch, 'l0'), link);
  } else {
    const locked = path.join(scratch, 'locked');
    write(path.join(locked, 'file'), '{}');
    symlinkSync(path.join(locked, 'file'), link);
    chmodSync(locked, 0o000);
    return () => chmodSync(locked, 0o755);
  }
  return () => {};
}

const skipKind = (kind: LinkKind) => !POSIX || (kind === 'denied' && ROOT_USER);

// As bb-029.test.ts: info reads the manifest of an app that has a build.ts.
const BUILD = `import { build } from '@getforma/build';
await build({
  entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }],
  routes: { '/': { js: ['home'], css: ['app'] } },
  outputDir: 'dist',
  ssr: true,
  ssrEntryPoints: { home: 'src/home/app.tsx' },
});
`;

function stackApp(): string {
  const root = makeStack(tempDir());
  write(path.join(root, 'admin', 'build.ts'), BUILD);
  write(path.join(root, 'src', 'main.rs'), MINIMAL_MAIN_RS);
  return root;
}

function info(root: string): string[] {
  return (infoCommand.run({}, { cwd: root, cliVersion: CLI }) as { data: InfoData }).data.info ?? [];
}

async function check(root: string): Promise<string[]> {
  const result = await checkCommand.run({}, { cwd: root, cliVersion: CLI });
  return (result.data as { info?: string[] }).info ?? [];
}

function sparse(file: string, size: number): void {
  rmSync(file, { recursive: true, force: true });
  const fd = openSync(file, 'w');
  ftruncateSync(fd, size);
  closeSync(fd);
}

describe('BB-029: the containment check says which refusal it is', () => {
  const refusal = (run: () => unknown): CliRefusal & { why?: string } => {
    try {
      run();
    } catch (err) {
      if (err instanceof CliRefusal) return err;
      throw err;
    }
    throw new Error('not refused');
  };

  it('outside the root', () => {
    const root = stackApp();
    const r = refusal(() => containedPath(root, path.join(tempDir(), 'x.ts')));
    expect([r.code, r.why]).toEqual(['CLI-002', 'outside']);
    expect(r.message).toMatch(/^Path is outside the app root: /);
  });

  it.skipIf(skipKind('dangling'))('a dangling link', () => {
    const root = stackApp();
    breakLink('dangling', root, path.join(root, 'x.ts'));
    const r = refusal(() => containedPath(root, 'x.ts'));
    expect([r.code, r.why]).toEqual(['CLI-002', 'dangling-link']);
    expect(r.message).toBe('Path goes through a dangling link: x.ts');
  });

  it.skipIf(!POSIX).each(['loop', 'chain'] as const)('a link loop, or too many links in a row (%s)', (kind) => {
    const root = stackApp();
    breakLink(kind, root, path.join(root, 'x.ts'));
    const r = refusal(() => containedPath(root, 'x.ts'));
    expect([r.code, r.why]).toEqual(['CLI-002', 'link-loop']);
    expect(r.message).toBe('Path goes through a link loop, or too many links in a row: x.ts');
  });

  it.skipIf(skipKind('denied'))('permission denied on the way is CLI-019, not CLI-002', () => {
    const root = stackApp();
    const undo = breakLink('denied', root, path.join(root, 'x.ts'));
    try {
      const r = refusal(() => containedPath(root, 'x.ts'));
      expect([r.code, r.exit, r.why]).toEqual(['CLI-019', 3, 'denied']);
      expect(r.message).toBe('forma cannot follow the path x.ts: permission was denied on its path');
    } finally {
      undo();
    }
  });

  it.skipIf(NO_MODE_000)('a folder on the way that forma may not enter, with no link: CLI-019, not a missing path', async () => {
    const root = stackApp();
    write(path.join(root, 'locked', 'x.ts'), '');
    await locked(path.join(root, 'locked'), () => {
      const r = refusal(() => containedPath(root, 'locked/x.ts'));
      expect([r.code, r.exit, r.why]).toEqual(['CLI-019', 3, 'denied']);
      expect(r.message).toBe('forma cannot follow the path locked/x.ts: permission was denied on its path');
    });
  });

  it('a path below a missing folder is still a path inside the root (only ENOENT and ENOTDIR mean missing)', () => {
    const root = stackApp();
    write(path.join(root, 'file'), '');
    expect(containedPath(root, 'gone/deeper/x.ts')).toMatch(/gone[\\/]deeper[\\/]x\.ts$/);
    expect(containedPath(root, 'file/x.ts')).toMatch(/file[\\/]x\.ts$/);
  });

  // A name longer than the system takes (ENAMETOOLONG on POSIX): neither
  // missing nor a permission, so the check's "could not be resolved". Its
  // target is echoed as in every other containment message: exact, quoted
  // when it is not plain, and capped at 200 code points (PATH_ECHO_CAP), the
  // ellipsis included. The errno names the reason; the whole path is the
  // caller's own argument.
  it.skipIf(!POSIX)('any other errno: the path could not be resolved, and its echo is capped like the others', () => {
    const root = stackApp();
    const r = refusal(() => containedPath(root, `${'n'.repeat(300)}/x.ts`));
    expect([r.code, r.why]).toEqual(['CLI-002', 'unresolved']);
    expect(r.message).toBe(`Path could not be resolved (ENAMETOOLONG): "${'n'.repeat(199)}…"`);
  });
});

describe('BB-029: info names the true reason for admin/dist/manifest.json', () => {
  const OUTSIDE = 'admin/dist/manifest.json is outside the app root; built modes were not read';
  const LINE = (why: string) => `admin/dist/manifest.json was not read: ${why}; built modes were not read`;

  // The regression: right at 48b87bd4, "a dangling link" from e943130a on.
  // A junction on Windows, so the case runs there too.
  it('admin/dist is a link to an existing folder outside the root with no manifest.json: outside, nothing dangles', () => {
    const root = stackApp();
    const elsewhere = tempDir();
    symlinkSync(elsewhere, path.join(root, 'admin', 'dist'), 'junction');
    expect(info(root)).toEqual([OUTSIDE]);
  });

  it('the same folder with a manifest in it: outside', () => {
    const root = stackApp();
    const elsewhere = tempDir();
    write(path.join(elsewhere, 'manifest.json'), '{"routes":{}}');
    symlinkSync(elsewhere, path.join(root, 'admin', 'dist'), 'junction');
    expect(info(root)).toEqual([OUTSIDE]);
  });

  it.skipIf(!POSIX)('admin/dist is a link to an existing folder outside the root, and manifest.json in it is a dangling link: dangling', () => {
    const root = stackApp();
    const elsewhere = tempDir();
    symlinkSync(path.join(elsewhere, 'gone.json'), path.join(elsewhere, 'manifest.json'));
    symlinkSync(elsewhere, path.join(root, 'admin', 'dist'));
    expect(info(root)).toEqual([LINE('its path goes through a dangling link')]);
  });

  for (const kind of KINDS) {
    it.skipIf(skipKind(kind))(`a link at the manifest: ${kind}`, () => {
      const root = stackApp();
      const undo = breakLink(kind, root, path.join(root, 'admin', 'dist', 'manifest.json'));
      try {
        expect(info(root)).toEqual([LINE(FILE_WHY(kind))]);
      } finally {
        undo();
      }
    });
  }

  it.skipIf(NO_MODE_000)('admin/dist is a folder forma may not enter (mode 000, no link): permission was denied on its path', async () => {
    const root = stackApp();
    const dist = path.join(root, 'admin', 'dist');
    write(path.join(dist, 'manifest.json'), '{"routes":{}}');
    await locked(dist, () => {
      expect(info(root)).toEqual([LINE('permission was denied on its path')]);
    });
  });
});

describe('BB-029: admin/build.ts that is not read is named with the true reason', () => {
  const notRead = (root: string) => readBuildConfig(findProject(root))?.notRead;

  for (const kind of KINDS) {
    it.skipIf(skipKind(kind))(`a link: ${kind}`, () => {
      const root = stackApp();
      const undo = breakLink(kind, root, path.join(root, 'admin', 'build.ts'));
      try {
        expect(notRead(root)).toBe(`admin/build.ts was not read: ${FILE_WHY(kind)}`);
        // The same sentence reaches the user through info.
        expect(info(root).filter((l) => l.includes('build.ts')).join('\n')).toContain(FILE_WHY(kind));
        expect(info(root).join('\n')).not.toContain('outside the app root');
      } finally {
        undo();
      }
    });
  }

  it.skipIf(!POSIX)('a link to a file outside the root: outside', () => {
    const root = stackApp();
    const elsewhere = path.join(tempDir(), 'build.ts');
    write(elsewhere, BUILD_TS);
    rmSync(path.join(root, 'admin', 'build.ts'));
    symlinkSync(elsewhere, path.join(root, 'admin', 'build.ts'));
    expect(notRead(root)).toBe('admin/build.ts was not read: its real path is outside the app root');
  });

  it('a directory there: not a regular file', () => {
    const root = stackApp();
    rmSync(path.join(root, 'admin', 'build.ts'));
    mkdirSync(path.join(root, 'admin', 'build.ts'));
    expect(notRead(root)).toMatch(/^admin\/build\.ts was not read: it (is not a regular file|could not be read)$/);
  });

  it('over the cap', () => {
    const root = stackApp();
    sparse(path.join(root, 'admin', 'build.ts'), BUILD_FILE_CAP + 1);
    expect(notRead(root)).toBe('admin/build.ts was not read: it is larger than the CLI reads');
  });

  it.skipIf(!POSIX || ROOT_USER)('a file it may not open', () => {
    const root = stackApp();
    const file = path.join(root, 'admin', 'build.ts');
    write(file, BUILD_TS);
    chmodSync(file, 0o000);
    try {
      expect(notRead(root)).toBe('admin/build.ts was not read: it could not be read');
    } finally {
      chmodSync(file, 0o644);
    }
  });
});

describe('BB-029: Cargo.lock that is not read is named with the true reason', () => {
  const LINE = (why: string) => `Cargo.lock was not read: ${why}; the crate versions are unread`;

  for (const kind of KINDS) {
    it.skipIf(skipKind(kind))(`a link: ${kind}`, () => {
      const root = stackApp();
      const undo = breakLink(kind, root, path.join(root, 'Cargo.lock'));
      try {
        expect(info(root)).toContain(LINE(FILE_WHY(kind)));
      } finally {
        undo();
      }
    });
  }

  it.skipIf(!POSIX)('a link to a file outside the root: outside', () => {
    const root = stackApp();
    const elsewhere = path.join(tempDir(), 'Cargo.lock');
    write(elsewhere, '');
    rmSync(path.join(root, 'Cargo.lock'));
    symlinkSync(elsewhere, path.join(root, 'Cargo.lock'));
    expect(info(root)).toContain(LINE('its real path is outside the app root'));
  });

  it('over the cap', () => {
    const root = stackApp();
    sparse(path.join(root, 'Cargo.lock'), CARGO_LOCK_CAP + 1);
    expect(info(root)).toContain(LINE('it is larger than the CLI reads'));
  });

  it('a directory there: not a regular file', () => {
    const root = stackApp();
    rmSync(path.join(root, 'Cargo.lock'));
    mkdirSync(path.join(root, 'Cargo.lock'));
    expect(info(root).filter((l) => l.startsWith('Cargo.lock'))).toEqual([expect.stringMatching(/^Cargo\.lock was not read: it (is not a regular file|could not be read); the crate versions are unread$/)]);
  });
});

describe('BB-029: a page entry that is not read is named with the true reason (lint and compiler layers)', () => {
  const ENTRY = /"?admin\/src\/about\/app\.tsx"?/.source;
  const line = (why: string) => new RegExp(`^page about skipped: its entry ${ENTRY} ${why.replace(/[.,]/g, '\\$&')}$`);

  for (const kind of KINDS) {
    it.skipIf(skipKind(kind))(`a link at the entry: ${kind}`, async () => {
      const root = makeCheckApp(tempDir());
      const undo = breakLink(kind, root, path.join(root, 'admin', 'src', 'about', 'app.tsx'));
      try {
        // forma check: the compiler layer and the lint layer both look at the entry.
        const lines = await check(root);
        expect(lines.filter((l) => l.startsWith('page about'))).toEqual([expect.stringMatching(line(ENTRY_WHY(kind)))]);
        expect(lines.join('\n')).not.toContain('outside the app root');
        // The lint layer alone.
        const project = findProject(root);
        const lint = lintLayer(project, readBuildConfig(project), { root: project.root });
        expect(lint.info).toEqual([expect.stringMatching(line(ENTRY_WHY(kind)))]);
      } finally {
        undo();
      }
    });
  }

  it.skipIf(!POSIX)('the client entry of a page with its own SSR entry: the file that is refused is the one named', async () => {
    const buildTs = BUILD_TS.replace("  outputDir: 'dist',", "  outputDir: 'dist',\n  ssrEntryPoints: { about: 'src/about/ssr.tsx' },");
    const root = makeCheckApp(tempDir(), {}, buildTs);
    write(path.join(root, 'admin', 'src', 'about', 'ssr.tsx'), "import { mount } from '@getforma/core';\n");
    breakLink('dangling', root, path.join(root, 'admin', 'src', 'about', 'app.tsx'));
    const lines = (await check(root)).filter((l) => l.startsWith('page about'));
    expect(lines).toEqual([expect.stringMatching(line(ENTRY_WHY('dangling')))]);
  });

  // Review S1: the lint layer dropped this entry with no line at all.
  it.skipIf(NO_MODE_000)('an entry in a folder forma may not enter (mode 000, no link) is named, not dropped', async () => {
    const root = makeCheckApp(tempDir());
    await locked(path.join(root, 'admin', 'src', 'about'), async () => {
      const project = findProject(root);
      const lint = lintLayer(project, readBuildConfig(project), { root: project.root });
      expect(lint.info).toEqual([expect.stringMatching(line('was not resolved: permission was denied on its path'))]);
      // forma check: one line for the page, from whichever layer meets it first.
      expect((await check(root)).filter((l) => l.startsWith('page about'))).toEqual([
        expect.stringMatching(line('was not resolved: permission was denied on its path')),
      ]);
    });
  });

  it('a directory at the entry: not a regular file', async () => {
    const root = makeCheckApp(tempDir());
    const entry = path.join(root, 'admin', 'src', 'about', 'app.tsx');
    rmSync(entry);
    mkdirSync(entry);
    expect((await check(root)).filter((l) => l.startsWith('page about'))).toEqual([expect.stringMatching(line('is not a regular file'))]);
  });
});

describe('BB-029: forma check --log refuses a log it will not read with the true reason', () => {
  const refused = async (root: string): Promise<{ code: string | null; message: string }> => {
    try {
      await readLog({ log: 'server.log', cwd: root, root });
    } catch (err) {
      if (err instanceof CliRefusal) return { code: err.code, message: err.message };
      if (err instanceof UsageError) return { code: null, message: err.message };
      throw err;
    }
    throw new Error('not refused');
  };

  for (const kind of ['dangling', 'loop', 'chain'] as const) {
    it.skipIf(skipKind(kind))(`a link: ${kind} (CLI-002)`, async () => {
      const root = stackApp();
      breakLink(kind, root, path.join(root, 'server.log'));
      expect(await refused(root)).toEqual({ code: 'CLI-002', message: `the log file server.log ${LINKS[kind]}` });
    });
  }

  it.skipIf(skipKind('denied'))('a link through a folder forma may not enter: CLI-019', async () => {
    const root = stackApp();
    const undo = breakLink('denied', root, path.join(root, 'server.log'));
    try {
      expect(await refused(root)).toEqual({ code: 'CLI-019', message: 'forma cannot read the log file server.log: permission was denied on its path' });
    } finally {
      undo();
    }
  });

  it.skipIf(!POSIX)('a link to a file outside the root: outside (CLI-002)', async () => {
    const root = stackApp();
    const elsewhere = path.join(tempDir(), 'server.log');
    write(elsewhere, 'x\n');
    symlinkSync(elsewhere, path.join(root, 'server.log'));
    expect(await refused(root)).toEqual({ code: 'CLI-002', message: 'the log file server.log is outside the app root' });
  });

  it('a directory there: not a regular file', async () => {
    const root = stackApp();
    mkdirSync(path.join(root, 'server.log'));
    expect(await refused(root)).toEqual({ code: null, message: 'the log server.log is not a regular file' });
  });

  // B1: both were outside CLI-019. (a) was a raw EACCES from the stat, so
  // "forma: internal error" with exit 1; (b) was a usage refusal with exit 2.
  const denied = async (root: string, log: string): Promise<{ code: string | null; exit: number | null; message: string }> => {
    try {
      await readLog({ log, cwd: root, root });
    } catch (err) {
      if (err instanceof CliRefusal) return { code: err.code, exit: err.exit, message: err.message };
      if (err instanceof UsageError) return { code: null, exit: 2, message: err.message };
      return { code: null, exit: null, message: `not a refusal: ${err instanceof Error ? err.message : String(err)}` };
    }
    throw new Error('not refused');
  };

  it.skipIf(NO_MODE_000)('(a) a folder on the way that forma may not enter, with no link: CLI-019, exit 3', async () => {
    const root = stackApp();
    write(path.join(root, 'locked', 'server.log'), 'x\n');
    await locked(path.join(root, 'locked'), async () => {
      expect(await denied(root, 'locked/server.log')).toEqual({
        code: 'CLI-019',
        exit: 3,
        message: 'forma cannot read the log file locked/server.log: permission was denied on its path',
      });
    });
  });

  it.skipIf(NO_MODE_000)('(b) a log file forma may not open (mode 000): CLI-019, exit 3', async () => {
    const root = stackApp();
    const file = path.join(root, 'server.log');
    write(file, 'x\n');
    await locked(file, async () => {
      expect(await denied(root, 'server.log')).toEqual({
        code: 'CLI-019',
        exit: 3,
        message: 'forma cannot read the log file server.log: permission was denied on its path',
      });
    });
  });

  // The whole command, as a shell runs it: the refusal, never "forma: internal error".
  for (const [name, log, lock] of [
    ['(a) a locked folder on the way', 'locked/server.log', 'locked'],
    ['(b) a locked log file', 'server.log', 'server.log'],
  ] as const) {
    it.skipIf(NO_MODE_000)(`forma check --log, ${name}: exit 3 with CLI-019 and its next line`, async () => {
      const root = makeCheckApp(tempDir());
      write(path.join(root, log), 'x\n');
      let out = '';
      let err = '';
      const exit = await locked(path.join(root, lock), () =>
        run(['check', '--log', log, '--no-types', '--json'], {
          cwd: root,
          env: { ...process.env },
          reexec: false,
          stdout: { write: (s: string) => (out += s) },
          stderr: { write: (s: string) => (err += s) },
        }),
      );
      expect(`${out}${err}`).not.toContain('internal error');
      expect(exit).toBe(3);
      expect(JSON.parse(out)).toMatchObject({
        ok: false,
        code: 'CLI-019',
        message: `forma cannot read the log file ${log}: permission was denied on its path`,
        next: ["Fix the file's permissions, or pick a folder you can write to"],
      });
    });
  }
});

describe('BB-029: a denial met outside the root is "outside" (CLI-002), not "denied" (CLI-019)', () => {
  const refusal = (run: () => unknown): [string | null, string, string] => {
    try {
      run();
    } catch (err) {
      if (err instanceof CliRefusal) return [err.code, (err as CliRefusal & { why?: string }).why ?? '', err.message];
      throw err;
    }
    return [null, 'not refused', ''];
  };

  /**
   * An app, and beside it a folder that holds a log and a folder with a log.
   * Inside the app: `outlink`, a link to the folder beside it, and
   * `deeplink.log`, a link to the log two folders down.
   */
  function appBesideAFolder(): { root: string; beside: string } {
    const base = tempDir();
    const root = makeCheckApp(path.join(base, 'app'));
    const beside = path.join(base, 'outlocked');
    write(path.join(beside, 'x.log'), 'x\n');
    write(path.join(beside, 'sub', 'x.log'), 'x\n');
    symlinkSync(beside, path.join(root, 'outlink'));
    symlinkSync(path.join(beside, 'sub', 'x.log'), path.join(root, 'deeplink.log'));
    return { root, beside };
  }

  // The denial is met below `outlocked`, which is outside the root: as
  // written (the first two), or as resolved so far (the links; the last one
  // comes back inside as written, and what `sub` is could not be seen).
  for (const target of ['<absolute>', '../outlocked/x.log', 'outlink/x.log', 'deeplink.log', 'outlink/sub/../../app/Cargo.toml']) {
    it.skipIf(NO_MODE_000)(`the containment check, ${target}: outside`, async () => {
      const { root, beside } = appBesideAFolder();
      const given = target === '<absolute>' ? path.join(beside, 'x.log') : target;
      await locked(beside, () => {
        expect(refusal(() => containedPath(root, given))).toEqual(['CLI-002', 'outside', `Path is outside the app root: ${given}`]);
      });
    });
  }

  // The folder that denies is inside the root, and the path as written leaves
  // the root past it: outside.
  it.skipIf(NO_MODE_000)('the containment check, a path that leaves the root as written, past a folder inside it that forma may not enter: outside', async () => {
    const root = makeCheckApp(tempDir());
    write(path.join(root, 'locked', 'sub', 'x.ts'), '');
    await locked(path.join(root, 'locked'), () => {
      const given = 'locked/sub/../../../x.ts';
      expect(refusal(() => containedPath(root, given))).toEqual(['CLI-002', 'outside', `Path is outside the app root: ${given}`]);
    });
  });

  // Denied stays denied while the path is inside the root, as written and as resolved.
  it.skipIf(NO_MODE_000)('the containment check, a path that stays inside the root past a folder forma may not enter: denied', async () => {
    const root = makeCheckApp(tempDir());
    write(path.join(root, 'locked', 'sub', 'x.ts'), '');
    symlinkSync(path.join(root, 'locked', 'sub'), path.join(root, 'inlink'));
    await locked(path.join(root, 'locked'), () => {
      for (const given of ['locked/x.ts', 'locked/sub/../x.ts', 'inlink/x.ts']) {
        expect(refusal(() => containedPath(root, given))).toEqual([
          'CLI-019',
          'denied',
          `forma cannot follow the path ${given}: permission was denied on its path`,
        ]);
      }
    });
  });

  const checkLog = async (root: string, log: string): Promise<{ exit: number; answer: unknown }> => {
    let out = '';
    const exit = await run(['check', '--log', log, '--no-types', '--json'], {
      cwd: root,
      env: { ...process.env },
      reexec: false,
      stdout: { write: (s: string) => (out += s) },
      stderr: { write: () => true },
    });
    return { exit, answer: JSON.parse(out) };
  };

  // The review's inputs, as a shell runs them: each was CLI-002 on main.
  for (const [log, named] of [
    ['<absolute>', '"<outside-root>/x.log"'],
    ['../outlocked/x.log', '../outlocked/x.log'],
    ['outlink/x.log', 'outlink/x.log'],
    ['deeplink.log', 'deeplink.log'],
  ] as const) {
    it.skipIf(NO_MODE_000)(`forma check --log ${log}, below a folder outside the root that forma may not enter: CLI-002, exit 2`, async () => {
      const { root, beside } = appBesideAFolder();
      const { exit, answer } = await locked(beside, () => checkLog(root, log === '<absolute>' ? path.join(beside, 'x.log') : log));
      expect(exit).toBe(2);
      expect(answer).toMatchObject({ ok: false, code: 'CLI-002', message: `the log file ${named} is outside the app root` });
    });
  }

  // /var/root is root's home on macOS (mode 700). Where there is no such
  // folder the path is still outside the root.
  it.skipIf(NO_MODE_000)('forma check --log /var/root/x.log: CLI-002, exit 2', async () => {
    const { exit, answer } = await checkLog(makeCheckApp(tempDir()), '/var/root/x.log');
    expect(exit).toBe(2);
    expect(answer).toMatchObject({ ok: false, code: 'CLI-002', message: 'the log file "<outside-root>/x.log" is outside the app root' });
  });

  it.skipIf(NO_MODE_000)('forma check --log under a folder inside the root that forma may not enter stays CLI-019, exit 3', async () => {
    const root = makeCheckApp(tempDir());
    write(path.join(root, 'locked', 'server.log'), 'x\n');
    const { exit, answer } = await locked(path.join(root, 'locked'), () => checkLog(root, 'locked/server.log'));
    expect(exit).toBe(3);
    expect(answer).toMatchObject({ ok: false, code: 'CLI-019', message: 'forma cannot read the log file locked/server.log: permission was denied on its path' });
  });

  // info's manifest follows the same check: admin/dist as a link to a folder
  // outside the root that forma may not enter is outside.
  it.skipIf(NO_MODE_000)('forma info, admin/dist is a link to a folder outside the root that forma may not enter: outside', async () => {
    const root = stackApp();
    const elsewhere = tempDir();
    write(path.join(elsewhere, 'manifest.json'), '{}');
    symlinkSync(elsewhere, path.join(root, 'admin', 'dist'));
    await locked(elsewhere, () => {
      expect(info(root)).toEqual(['admin/dist/manifest.json is outside the app root; built modes were not read']);
    });
  });
});

describe('BB-029: forma check on a page whose entry a permission denies is CHECK-001 at the entry, exit 2', () => {
  const ENTRY = 'admin/src/about/app.tsx';
  const DENIED = { layer: 'compiler', code: 'CHECK-001', severity: 'error', page: 'about', file: ENTRY, line: 0, message: 'permission was denied on its path' };
  const LINT_LINE = `page about skipped: its entry ${ENTRY} was not resolved: permission was denied on its path`;

  interface Answer {
    ok: boolean;
    layers: Record<string, string>;
    info: string[];
    total: number;
    diagnostics: Array<Record<string, unknown>>;
  }

  /** forma check --no-types, as a shell runs it: the exit status, the JSON answer and what the fake compiler was given. */
  const forma = async (root: string, ...flags: string[]): Promise<{ exit: number; out: string; compiled: string[] }> => {
    (globalThis as Global).__formaFakeCalls = [];
    let out = '';
    const exit = await run(['check', '--no-types', ...flags], {
      cwd: root,
      env: { ...process.env },
      reexec: false,
      stdout: { write: (s: string) => (out += s) },
      stderr: { write: () => true },
    });
    return { exit, out, compiled: ((globalThis as Global).__formaFakeCalls as Array<{ page: string }>).map((c) => c.page) };
  };
  const check = async (root: string): Promise<{ exit: number; answer: Answer; compiled: string[] }> => {
    const { exit, out, compiled } = await forma(root, '--json');
    return { exit, answer: JSON.parse(out) as Answer, compiled };
  };
  const findings = (answer: Answer) => answer.diagnostics.map(({ layer, code, severity, page, file, line, message }) => ({ layer, code, severity, page, file, line, message }));
  const pageLines = (answer: Answer) => answer.info.filter((l) => l.startsWith('page '));

  /** An app whose page about is a link at admin/src/about to a folder `where` (inside the app, or beside it). Returns the app root and the folder. */
  function appWithLinkedPage(where: 'inside' | 'outside'): { root: string; folder: string } {
    const base = tempDir();
    const root = makeCheckApp(path.join(base, 'app'));
    const about = path.join(root, 'admin', 'src', 'about');
    const folder = where === 'inside' ? path.join(root, 'admin', 'pages-about') : path.join(base, 'pages-about');
    renameSync(about, folder);
    symlinkSync(folder, about);
    return { root, folder };
  }

  it.skipIf(NO_MODE_000)('(a) the entry folder is mode 000, inside the root: CHECK-001 at the entry, exit 2, ok false', async () => {
    const root = makeCheckApp(tempDir());
    await locked(path.join(root, 'admin', 'src', 'about'), async () => {
      const { exit, answer, compiled } = await check(root);
      expect(exit).toBe(2);
      expect(answer.ok).toBe(false);
      expect(answer.total).toBe(1);
      expect(findings(answer)).toEqual([DENIED]);
      expect(answer.diagnostics[0]).toMatchObject({ title: 'An SSR entry could not be compiled' });
      // The page is not skipped by the compiler layer; the lint layer, which reads the file itself, says it did not.
      expect(pageLines(answer)).toEqual([LINT_LINE]);
      // The other page is still compiled.
      expect(compiled).toEqual(['home']);
      expect(answer.layers).toMatchObject({ compiler: 'ran', lint: 'ran' });
    });
  });

  it.skipIf(NO_MODE_000)('(a) the same in text: the finding at the entry, and not "no findings"', async () => {
    const root = makeCheckApp(tempDir());
    await locked(path.join(root, 'admin', 'src', 'about'), async () => {
      const { exit, out } = await forma(root);
      expect(exit).toBe(2);
      expect(out).toContain('forma check (fast, static): 1 finding (layers run: compiler, lint)');
      expect(out).toContain(`${ENTRY} CHECK-001 An SSR entry could not be compiled\n  message: "permission was denied on its path"`);
    });
  });

  // N1: main and round 4 gave the errno's own text here, "EACCES: permission denied, open '...'".
  it.skipIf(NO_MODE_000)('(b) the entry file is mode 000: CHECK-001 at the entry with the same sentence, exit 2, ok false', async () => {
    const root = makeCheckApp(tempDir());
    await locked(path.join(root, ENTRY), async () => {
      const { exit, answer, compiled } = await check(root);
      expect(exit).toBe(2);
      expect(answer.ok).toBe(false);
      expect(findings(answer)).toEqual([DENIED]);
      expect(JSON.stringify(answer)).not.toContain('EACCES');
      expect(pageLines(answer)).toEqual([]);
      expect(compiled).toEqual(['home']);
    });
  });

  it.skipIf(NO_MODE_000)('(c) the entry folder is a link to a mode-000 folder inside the root: CHECK-001 at the entry, exit 2, ok false', async () => {
    const { root, folder } = appWithLinkedPage('inside');
    await locked(folder, async () => {
      const { exit, answer, compiled } = await check(root);
      expect(exit).toBe(2);
      expect(answer.ok).toBe(false);
      expect(findings(answer)).toEqual([DENIED]);
      expect(pageLines(answer)).toEqual([LINT_LINE]);
      expect(compiled).toEqual(['home']);
    });
  });

  // Outside wins once it is known: the page is skipped with an info line, as on main.
  it.skipIf(NO_MODE_000)('(d) the entry folder is a link to a mode-000 folder outside the root: skipped as outside, exit 0, ok true', async () => {
    const { root, folder } = appWithLinkedPage('outside');
    await locked(folder, async () => {
      const { exit, answer, compiled } = await check(root);
      expect(exit).toBe(0);
      expect(answer.ok).toBe(true);
      expect(findings(answer)).toEqual([]);
      expect(pageLines(answer)).toEqual([`page about skipped: its entry ${ENTRY} is outside the app root`]);
      expect(compiled).toEqual(['home']);
    });
  });

  it.skipIf(NO_MODE_000)('every entry denied: the findings stand, and the layer is not "n/a: every entry was skipped"', async () => {
    const root = makeCheckApp(tempDir());
    await locked(path.join(root, 'admin', 'src'), async () => {
      const { exit, answer, compiled } = await check(root);
      expect(exit).toBe(2);
      expect(answer.ok).toBe(false);
      // In the order build.ts declares the pages.
      expect(findings(answer)).toEqual([{ ...DENIED, page: 'home', file: 'admin/src/home/app.tsx' }, DENIED]);
      expect(answer.info.join('\n')).not.toContain('compiler layer n/a');
      expect(answer.layers).toMatchObject({ compiler: 'ran' });
      expect(compiled).toEqual([]);
    });
  });

  // The client entry of a page with its own SSR entry: the file that is denied is the one the finding is at.
  it.skipIf(NO_MODE_000)('a client entry forma may not open, beside its own SSR entry: CHECK-001 at the client entry', async () => {
    const buildTs = BUILD_TS.replace("  outputDir: 'dist',", "  outputDir: 'dist',\n  ssrEntryPoints: { about: 'src/about/ssr.tsx' },");
    const root = makeCheckApp(tempDir(), {}, buildTs);
    write(path.join(root, 'admin', 'src', 'about', 'ssr.tsx'), "import { mount } from '@getforma/core';\n");
    await locked(path.join(root, ENTRY), async () => {
      const { exit, answer } = await check(root);
      expect(exit).toBe(2);
      expect(findings(answer)).toEqual([DENIED]);
    });
  });

  for (const mode of ['ssr', 'browser'] as const) {
    const config = mode === 'browser' ? BUILD_TS.replace("outfile: 'about.js'", "outfile: 'about.js', ssr: false") : BUILD_TS;
    for (const kind of ['dangling', 'loop', 'chain'] as const) {
      it.skipIf(skipKind(kind))(`a ${mode} page with a ${kind} entry link fails at the entry`, async () => {
        const root = makeCheckApp(tempDir(), {}, config);
        breakLink(kind, root, path.join(root, ENTRY));
        const { exit, answer, compiled } = await check(root);
        expect(exit).toBe(2);
        expect(answer.ok).toBe(false);
        expect(answer.diagnostics).toEqual([expect.objectContaining({
          code: 'CHECK-001', severity: 'error', page: 'about', file: ENTRY, message: expect.stringContaining(ENTRY_WHY(kind)),
        })]);
        expect(compiled).toEqual(['home']);
      });
    }
    it(`a directory as a ${mode} entry fails without handing it to the compiler`, async () => {
      const root = makeCheckApp(tempDir(), {}, config);
      rmSync(path.join(root, ENTRY));
      mkdirSync(path.join(root, ENTRY));
      const { exit, answer, compiled } = await check(root);
      expect(exit).toBe(2);
      expect(answer.diagnostics).toEqual([expect.objectContaining({
        code: 'CHECK-001', severity: 'error', page: 'about', file: ENTRY, message: expect.stringContaining('directory'),
      })]);
      expect(compiled).toEqual(['home']);
    });
  }

  it.skipIf(!POSIX)('an entry that is a link to a file outside the root is still skipped with an info line: exit 0, ok true, no finding', async () => {
    const root = makeCheckApp(tempDir());
    const elsewhere = path.join(tempDir(), 'app.tsx');
    write(elsewhere, "import { mount } from '@getforma/core';\n");
    rmSync(path.join(root, ENTRY));
    symlinkSync(elsewhere, path.join(root, ENTRY));
    const { exit, answer, compiled } = await check(root);
    expect(exit).toBe(0);
    expect(answer.ok).toBe(true);
    expect(findings(answer)).toEqual([]);
    expect(pageLines(answer)).toEqual([`page about skipped: its entry ${ENTRY} is outside the app root`]);
    expect(compiled).toEqual(['home']);
  });

  it.skipIf(!POSIX)('an entry whose path could not be resolved (a name too long) is still skipped with an info line: exit 0, no finding', async () => {
    const long = `src/${'n'.repeat(300)}/app.tsx`;
    const root = makeCheckApp(tempDir(), {}, BUILD_TS.replace("{ entry: 'src/about/app.tsx', outfile: 'about.js' }", `{ entry: '${long}', outfile: 'about.js' }`));
    const { exit, answer } = await check(root);
    expect(exit).toBe(0);
    expect(answer.ok).toBe(true);
    expect(findings(answer)).toEqual([]);
    // The line is cut at the info cap before its reason; the skip is what is pinned.
    expect(pageLines(answer)).toEqual([expect.stringMatching(/^page about skipped: its entry "admin\/src\/n+…$/)]);
  });
});

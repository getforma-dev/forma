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

import { chmodSync, closeSync, ftruncateSync, mkdirSync, openSync, rmSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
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

  it.skipIf(!POSIX || ROOT_USER)('a file it may not open names the errno', async () => {
    const root = stackApp();
    const file = path.join(root, 'server.log');
    write(file, 'x\n');
    chmodSync(file, 0o000);
    try {
      expect(await refused(root)).toEqual({ code: null, message: 'cannot read the log file server.log (EACCES)' });
    } finally {
      chmodSync(file, 0o644);
    }
  });
});

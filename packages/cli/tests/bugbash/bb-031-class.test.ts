// BB-031, the members of its class (the fix commit's tests).
// A. Every child started in the launch folder: the app's own CLI (runReexec)
//    and create-app (forma new) answer a folder that went with CLI-003, not an
//    uncoded failure. esbuild's own children are in bb-031.test.ts.
// B. Every place the machine's state became a finding against the page: a
//    service that failed (bb-031.test.ts) and a bundle that ran out of file
//    handles (here). A missing or unreadable file of the page stays a finding.
// C. One esbuild service lives for a whole MCP session: a dead one is replaced.

import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { newCommand, newSeams } from '../../src/commands/new.js';
import { CliRefusal } from '../../src/core/codes.js';
import { BUNDLE_FAILURE, checkEntries, type LoadedCompiler, type LoadedEsbuild } from '../../src/core/compiler.js';
import type { SsrEntry } from '../../src/core/entries.js';
import { machinePageInfo } from '../../src/core/render.js';
import { ownVersion, runReexec } from '../../src/core/versions.js';
import { BUILD_TS, FAKE_COMPILER } from '../check-fixtures.js';
import { makeStack, tempDir, write } from '../fixtures.js';
import { call, connect, textOf } from '../mcp-client.js';

afterEach(() => vi.restoreAllMocks());

async function refusal(p: unknown): Promise<CliRefusal> {
  try {
    await p;
  } catch (err) {
    if (err instanceof CliRefusal) return err;
    throw err;
  }
  throw new Error('expected a refusal');
}

describe('A. a child that cannot start because the launch folder went (BB-031)', () => {
  it("runReexec: CLI-003 with a next line, not the spawn's own error", () => {
    const gone = path.join(tempDir(), 'gone');
    let thrown: unknown;
    try {
      runReexec({ bin: path.join(gone, 'forma.js'), version: '3.2.1' }, ['info'], {}, gone);
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(CliRefusal);
    expect(thrown).toMatchObject({ code: 'CLI-003', exit: 3 });
    expect((thrown as CliRefusal).message).toContain('could not be started (ENOENT)');
    expect((thrown as CliRefusal).message).not.toContain(gone);
    expect((thrown as CliRefusal).next).toEqual(['cd into the app folder, then re-run the command']);
  });

  it('forma new: the working folder removed after its checks, as create-app is started: CLI-003 in its own words', async () => {
    const cwd = path.join(tempDir(), 'here');
    write(path.join(cwd, '.keep'), '');
    vi.spyOn(newSeams, 'spawn').mockImplementation(((cmd: string, args: string[], options: object) => {
      rmSync(cwd, { recursive: true, force: true });
      return spawn(cmd, args, options);
    }) as typeof spawn);
    const err = await refusal(newCommand.run({ name: 'my-app', template: 'minimal' }, { cwd, cliVersion: ownVersion(), env: {} }));
    expect(err).toMatchObject({ code: 'CLI-003', exit: 3 });
    expect(err.message).toBe('forma new creates my-app/ in the working folder, and the working folder no longer exists');
    expect(err.next).toEqual(['cd into a folder that exists, then re-run forma new my-app --template minimal']);
  });
});

describe("B. the machine's state is not a finding against the page (BB-031)", () => {
  const COMPILER: LoadedCompiler = { version: '3.2.0', file: '', formaSsrPlugin: () => ({ name: 'none', setup() {} }), catalogue: () => null, reportsReactiveReads: false };
  const entry = (page: string) => ({ page, entry: `/app/admin/src/${page}/app.tsx`, client: `/app/admin/src/${page}/app.tsx`, navigationOwner: false }) as SsrEntry;
  const rejecting = (text: (page: string) => string | null): LoadedEsbuild => ({
    version: '0',
    file: '',
    build: async (options) => {
      const page = path.basename(path.dirname((options.entryPoints as string[])[0]));
      const message = text(page);
      if (message !== null) throw Object.assign(new Error('Build failed with 1 error'), { errors: [{ text: message, location: null }] });
      return {};
    },
  });

  for (const errno of ['EMFILE', 'ENFILE']) {
    it(`${errno} from esbuild: the page is skipped with an info line, the other page is checked, nothing is a finding`, async () => {
      const esbuild = rejecting((page) => (page === 'home' ? `${errno}: too many open files, open '/app/admin/src/home/app.tsx'` : null));
      const machine: Array<[string, string]> = [];
      const found = await checkEntries(COMPILER, esbuild, [entry('home'), entry('about')], '/app/admin', undefined, { onMachine: (page, e) => machine.push([page, e]) });
      expect(found).toEqual([]);
      expect(machine).toEqual([['home', errno]]);
      expect(machinePageInfo('home', errno)).toBe(`page home skipped: the machine had no file handle left for its bundle (${errno}); run forma check again`);
    });
  }

  it('ENAMETOOLONG from esbuild (a path longer than the machine allows): the page is skipped with its own info line, the other page is checked, nothing is a finding', async () => {
    const long = `/app/admin/src/home/${'a'.repeat(300)}.tsx`;
    const esbuild = rejecting((page) => (page === 'home' ? `ENAMETOOLONG: name too long, open '${long}'` : null));
    const machine: Array<[string, string]> = [];
    const found = await checkEntries(COMPILER, esbuild, [entry('home'), entry('about')], '/app/admin', undefined, { onMachine: (page, e) => machine.push([page, e]) });
    expect(found).toEqual([]);
    expect(machine).toEqual([['home', 'ENAMETOOLONG']]);
    expect(machinePageInfo('home', 'ENAMETOOLONG')).toBe('page home skipped: a path its bundle reads is longer than this machine allows (ENAMETOOLONG); shorten the path, then run forma check again');
  });

  // esbuild reads most files in its own (Go) process, and says so in Go's
  // words, not Node's (re-review of PR #262). The EMFILE texts and their
  // locations are esbuild 0.28.1's own, taken from a build of 200 imports with
  // `ulimit -n 9` (the JS API, its service started under that limit) and of
  // one entry with `ulimit -n 4` (the CLI); only the paths are changed. ENFILE
  // cannot be made on demand: its text is the same message with Go's string
  // for that errno ("too many open files in system").
  const failing = (errors: Array<{ text: string; location: object | null }>): LoadedEsbuild => ({
    version: '0',
    file: '',
    build: async (options) => {
      const page = path.basename(path.dirname((options.entryPoints as string[])[0]));
      if (page === 'home') throw Object.assign(new Error(`Build failed with ${errors.length} errors`), { errors: errors.map((e) => ({ id: '', notes: [], pluginName: '', ...e })) });
      return {};
    },
  });
  const at = (line: number, name: string) => ({ column: 17, file: 'src/home/app.tsx', length: name.length + 2, line, lineText: `import { ${name} } from "./${name}";`, namespace: '', suggestion: '' });

  for (const [errno, words] of [['EMFILE', 'too many open files'], ['ENFILE', 'too many open files in system']] as const) {
    it(`esbuild's own words for ${errno} ("Cannot read file ...: ${words}"): the page is skipped with the info line, never a CHECK-001`, async () => {
      const esbuild = failing([
        { text: `Cannot read file "src/home/list.ts": ${words}`, location: at(3, 'list') },
        { text: `Cannot read file "src/home/row.ts": ${words}`, location: at(4, 'row') },
      ]);
      const machine: Array<[string, string]> = [];
      const found = await checkEntries(COMPILER, esbuild, [entry('home'), entry('about')], '/app/admin', undefined, { onMachine: (page, e) => machine.push([page, e]) });
      expect(found).toEqual([]);
      expect(machine).toEqual([['home', errno]]);
    });

    it(`the same for a folder ("Cannot read directory ...: ${words}") and the "Could not resolve" that follows it`, async () => {
      const esbuild = failing([
        { text: `Cannot read directory "src/home": ${words}`, location: null },
        { text: 'Could not resolve "/app/admin/src/home/app.tsx"', location: null },
      ]);
      const machine: Array<[string, string]> = [];
      const found = await checkEntries(COMPILER, esbuild, [entry('home'), entry('about')], '/app/admin', undefined, { onMachine: (page, e) => machine.push([page, e]) });
      expect(found).toEqual([]);
      expect(machine).toEqual([['home', errno]]);
    });
  }

  it("control: a file esbuild cannot read for the page's own reason stays the page's CHECK-001, also when its name holds the words", async () => {
    const esbuild = failing([
      { text: 'Cannot read file "src/home/list.ts": permission denied', location: at(3, 'list') },
      { text: 'Could not resolve "./too many open files"', location: at(4, 'row') },
    ]);
    const machine: Array<[string, string]> = [];
    const found = await checkEntries(COMPILER, esbuild, [entry('home')], '/app/admin', undefined, { onMachine: (page, e) => machine.push([page, e]) });
    expect(found.map((d) => d.code)).toEqual([BUNDLE_FAILURE, BUNDLE_FAILURE]);
    expect(machine).toEqual([]);
  });

  // D66(f), a pin with no fix (FORMA-400 item 6): an import path too long for
  // the machine is the page's own CHECK-001. esbuild meets it in its Go
  // process and says so in Go's words for the errno, "file name too long";
  // only EMFILE and ENFILE are machine state in that wording. The texts and
  // the location are esbuild 0.28.1's own, from a build of an entry that
  // imports a module whose name has 300 characters (macOS, NAME_MAX 255).
  it("esbuild's own words for a path too long (\"Cannot read directory ...: file name too long\"): the page's own CHECK-001, never a skipped page", async () => {
    const long = 'a'.repeat(300);
    const esbuild = failing([
      { text: `Cannot read directory "${long}": file name too long`, location: null },
      { text: `Could not resolve "./${long}"`, location: { ...at(1, 'x'), column: 7, lineText: `import "./${long}";`, length: long.length + 4 } },
    ]);
    const machine: Array<[string, string]> = [];
    const found = await checkEntries(COMPILER, esbuild, [entry('home'), entry('about')], '/app/admin', undefined, { onMachine: (page, e) => machine.push([page, e]) });
    expect(machine).toEqual([]);
    expect(found.map((d) => [d.code, d.page])).toEqual([
      [BUNDLE_FAILURE, 'home'],
      [BUNDLE_FAILURE, 'home'],
    ]);
    expect(BUNDLE_FAILURE).toBe('CHECK-001');
    expect(found[0].message).toContain('file name too long');
    // path.resolve: on Windows the root /app/admin is on the current drive (D:\app\admin).
    expect(found[1]).toMatchObject({ file: path.resolve('/app/admin/src/home/app.tsx'), line: 1, column: 8 });
  });

  it('the same for a file ("Cannot read file ...: file name too long"), also when a too-many-open-files page is beside it', async () => {
    const esbuild: LoadedEsbuild = {
      version: '0',
      file: '',
      build: async (options) => {
        const page = path.basename(path.dirname((options.entryPoints as string[])[0]));
        const text = page === 'home' ? `Cannot read file "src/home/${'b'.repeat(300)}.ts": file name too long` : 'Cannot read file "src/about/list.ts": too many open files';
        throw Object.assign(new Error('Build failed with 1 error'), { errors: [{ id: '', notes: [], pluginName: '', text, location: null }] });
      },
    };
    const machine: Array<[string, string]> = [];
    const found = await checkEntries(COMPILER, esbuild, [entry('home'), entry('about')], '/app/admin', undefined, { onMachine: (page, e) => machine.push([page, e]) });
    expect(found.map((d) => [d.code, d.page])).toEqual([[BUNDLE_FAILURE, 'home']]);
    expect(machine).toEqual([['about', 'EMFILE']]);
  });

  // The real esbuild, so the pin holds its wording and not a copy of it. Not
  // on Windows, where the file system's own limit and message differ.
  it.skipIf(process.platform === 'win32')('the real esbuild, an entry that imports a module with a 300-character name: CHECK-001 on the page, with "file name too long"', async () => {
    const real = await import('esbuild');
    const admin = path.join(tempDir(), 'admin');
    const file = path.join(admin, 'src', 'home', 'app.tsx');
    write(file, `import "./${'a'.repeat(300)}";\nexport const x = 1;\n`);
    const esbuild: LoadedEsbuild = { version: real.version, file: '', build: (options) => real.build(options as never) as never };
    const machine: Array<[string, string]> = [];
    try {
      const found = await checkEntries(COMPILER, esbuild, [{ page: 'home', entry: file, client: file, navigationOwner: false } as SsrEntry], admin, undefined, {
        onMachine: (page, e) => machine.push([page, e]),
      });
      expect(machine).toEqual([]);
      expect(found.length).toBeGreaterThan(0);
      expect(found.every((d) => d.code === 'CHECK-001' && d.page === 'home')).toBe(true);
      expect(found.map((d) => d.message).join('\n')).toContain('file name too long');
    } finally {
      await real.stop();
    }
  }, 60_000);

  it("control: a file of the page that is missing (ENOENT) stays the page's CHECK-001 (BB-020)", async () => {
    const esbuild = rejecting(() => "ENOENT: no such file or directory, open '/app/admin/src/home/app.tsx'");
    const found = await checkEntries(COMPILER, esbuild, [entry('home')], '/app/admin');
    expect(found.map((d) => d.code)).toEqual([BUNDLE_FAILURE]);
  });
});

// A stand-in esbuild whose service is dead until it is stopped: build rejects
// as the real one does once its child has gone, and stop() is what lets the
// next build start a new service (lib/main.js: stopService clears it).
const DYING_ESBUILD = `
let dead = true;
exports.build = async (options) => {
  if (dead) throw new Error('The service is no longer running: write EPIPE');
  const api = { initialOptions: options, onStart() {}, onEnd() {}, onResolve() {}, onLoad() {} };
  for (const plugin of options.plugins || []) plugin.setup(api);
  return { errors: [], warnings: [], outputFiles: [] };
};
exports.stop = () => { dead = false; };
`;

describe('C. a dead esbuild service does not outlive the call that met it (BB-031)', () => {
  it('MCP: the first check refuses CLI-003; the second, in the same session, runs on a new service', async () => {
    const root = makeStack(tempDir(), { core: '3.2.0', build: '3.2.0', compiler: '3.2.0' });
    const admin = path.join(root, 'admin');
    const nm = path.join(admin, 'node_modules');
    write(path.join(nm, '@getforma', 'compiler', 'package.json'), JSON.stringify({ name: '@getforma/compiler', version: '3.2.0', type: 'module', exports: { '.': { import: './dist/index.js' } } }));
    write(path.join(nm, '@getforma', 'compiler', 'dist', 'index.js'), FAKE_COMPILER);
    write(path.join(nm, 'esbuild', 'package.json'), JSON.stringify({ name: 'esbuild', version: '0.28.2', main: 'lib/main.js' }));
    write(path.join(nm, 'esbuild', 'lib', 'main.js'), DYING_ESBUILD);
    write(path.join(admin, 'build.ts'), BUILD_TS);
    for (const page of ['home', 'about']) write(path.join(admin, 'src', page, 'app.tsx'), "import { mount } from '@getforma/core';\n");
    const client = await connect(root);
    const first = await call(client, 'check', { noTypes: true });
    expect(first.isError).toBe(true);
    expect(first.structuredContent).toMatchObject({ code: 'CLI-003' });
    expect(textOf(first)).toContain("esbuild's build service did not run (EPIPE), so no page was checked");
    expect(textOf(first)).not.toContain('CHECK-001');
    const second = await call(client, 'check', { noTypes: true });
    expect(second.isError).not.toBe(true);
    expect(second.structuredContent).toMatchObject({ layers: { compiler: 'ran' }, diagnostics: [] });
  });
});

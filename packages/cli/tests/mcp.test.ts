// The MCP door (step 5.1) over the SDK's in-memory transport: results lead with
// done and next (D40), a clean check is not done and names verify first, every
// refusal is isError with its code and next lines in the text, the root comes
// from the bin (D37, CLI-015), and the server refuses to start with a tool
// that may write or execute (plan §10 A1).

import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { run } from '../src/cli.js';
import { CODES } from '../src/core/codes.js';
import { COMMANDS, type AnyCommandSpec } from '../src/core/commands.js';
import { STACK_APP_LINE } from '../src/core/project.js';
import { CHECK_NEXT } from '../src/core/render.js';
import { createMcpServer, mcpRootFromBin, SERVER_NAME } from '../src/mcp.js';
import { makeCheckApp } from './check-fixtures.js';
import { install, makeStack, makeTsOnly, tempDir, write } from './fixtures.js';
import { call, connect, textOf } from './mcp-client.js';

const PKG = fileURLToPath(new URL('..', import.meta.url));

type Structured = { done: boolean; next: string[]; code?: string | null; [key: string]: unknown };
const sc = (r: { structuredContent?: unknown }) => r.structuredContent as Structured;

/** A refusal over MCP: isError, done and next first, the code and every next line in the text. */
function expectRefusal(result: Awaited<ReturnType<typeof call>>, code: string | null): Structured {
  expect(result.isError).toBe(true);
  const s = sc(result);
  expect(Object.keys(s).slice(0, 2)).toEqual(['done', 'next']);
  expect(s.done).toBe(false);
  expect(s.code).toBe(code);
  const text = textOf(result);
  if (code !== null) expect(text).toContain(code);
  for (const line of s.next) expect(text).toContain(`next: ${line}`);
  return s;
}

function fakeBin(prefix: string): string {
  const bin = path.join(prefix, 'node_modules', '@getforma', 'cli', 'bin', 'forma.js');
  write(bin, '// fake\n');
  return bin;
}

describe('mcp: the server', () => {
  it('is named forma-stack, with tools and instructions', async () => {
    const client = await connect(makeStack(tempDir()));
    expect(client.getServerVersion()?.name).toBe(SERVER_NAME);
    expect(client.getServerCapabilities()?.tools).toBeDefined();
    expect(client.getInstructions()).toBeTruthy();
  });

  it('is a command in the table that writes and executes nothing and serves no tool itself', () => {
    const mcp = COMMANDS.find((c) => c.name === 'mcp');
    expect(mcp?.caps).toEqual({ writes: false, execs: false });
    expect(mcp?.mcpTool).toBeUndefined();
    // Its one flag is --docs-only (step 5.2); never a root (D53).
    expect(Object.keys(mcp?.input.shape ?? {})).toEqual(['docsOnly']);
  });
});

describe('mcp: results (D40)', () => {
  it('a clean check returns done:false with the verify full line first, not isError', async () => {
    const root = makeCheckApp(tempDir());
    const result = await call(await connect(root), 'check');
    expect(result.isError).toBeFalsy();
    const s = sc(result);
    expect(Object.keys(s).slice(0, 2)).toEqual(['done', 'next']);
    expect(s).toMatchObject({ done: false, ok: true, total: 0, schema: 'forma-check/1' });
    expect(s.next[0]).toBe(CHECK_NEXT.verifyFull);
    expect(textOf(result)).toContain(`next: ${CHECK_NEXT.verifyFull}`);
  });

  it('a check with findings is an answer, not an error: done:false, fix first', async () => {
    const root = makeCheckApp(tempDir(), { home: '// report: BUILD-501 1 3 boom\n' });
    const result = await call(await connect(root), 'check');
    expect(result.isError).toBeFalsy();
    const s = sc(result);
    expect(s).toMatchObject({ done: false, ok: false, total: 1 });
    expect(s.next[0]).toBe(CHECK_NEXT.fixThenRecheck);
  });

  it('runs against the fixed root, wherever the client was started', async () => {
    const root = makeStack(tempDir());
    const s = sc(await call(await connect(root), 'info'));
    expect(Object.keys(s).slice(0, 2)).toEqual(['done', 'next']);
    expect(s).toMatchObject({ done: false, schema: 'forma-info/1', root, match: true });
  });

  it('docs answers the index, a page and a search with done and next first (#244 meets #245)', async () => {
    const client = await connect(makeStack(tempDir()));
    const index = await call(client, 'docs');
    expect(index.isError).toBeFalsy();
    expect(Object.keys(sc(index)).slice(0, 2)).toEqual(['done', 'next']);
    expect(sc(index)).toMatchObject({ done: false, schema: 'forma-docs/1', kind: 'index', forma_version: '3.2.0' });
    const page = await call(client, 'docs', { target: 'diagnostics' });
    expect(page.isError).toBeFalsy();
    const p = sc(page);
    expect(Object.keys(p).slice(0, 2)).toEqual(['done', 'next']);
    expect(p).toMatchObject({ done: false, schema: 'forma-docs/1', kind: 'document', ref: 'diagnostics' });
    expect(String(p.text).length).toBeGreaterThan(0);
    expect(textOf(page)).toContain(String(p.text).split('\n')[0]);
    const search = sc(await call(client, 'docs', { search: 'hydrate' }));
    expect(Object.keys(search).slice(0, 2)).toEqual(['done', 'next']);
    expect(search).toMatchObject({ done: false, schema: 'forma-docs/1', kind: 'search' });
  });

  it('explain answers with done and next first', async () => {
    const s = sc(await call(await connect(makeStack(tempDir())), 'explain', { code: 'BUILD-601' }));
    expect(Object.keys(s).slice(0, 2)).toEqual(['done', 'next']);
    expect(s).toMatchObject({ done: false, next: [], schema: 'forma-explain/1', code: 'BUILD-601' });
  });
});

describe('mcp: refusals carry their code and next line', () => {
  it('CLI-003: no app at the root', async () => {
    const root = tempDir();
    for (const tool of ['info', 'check']) {
      const s = expectRefusal(await call(await connect(root), tool), 'CLI-003');
      expect(s.next.length).toBeGreaterThan(0);
    }
  });

  it('CLI-003: a root that is not itself the app answers for no enclosing app', async () => {
    const outer = makeStack(tempDir());
    const inner = path.join(outer, 'nested');
    mkdirSync(path.join(inner, 'admin'), { recursive: true });
    const s = expectRefusal(await call(await connect(inner), 'info'), 'CLI-003');
    expect(s.message).toMatch(/not a Forma Stack app/);
  });

  describe('a TypeScript-only app in admin/ is outside what forma mcp serves (#317)', () => {
    const SHELL = 'npx --offline --no-install @getforma/cli';
    /** admin/ holds the app, with no Cargo.toml beside it; `under` may be a folder of another app. */
    function nested(under = tempDir()): string {
      makeTsOnly(path.join(under, 'admin'));
      return under;
    }

    it('info, check and catalog_diff say so, and give the shell line for admin/', async () => {
      const root = nested();
      const client = await connect(root);
      const lines: Array<[string, Record<string, unknown>, string]> = [
        ['info', {}, `${SHELL} info`],
        ['info', { cursor: 2 }, `${SHELL} info --cursor 2`],
        ['check', {}, `${SHELL} check`],
        ['check', { noTypes: true, cursor: 3 }, `${SHELL} check --no-types --cursor 3`],
        // A log's path is from the server's root, which is no app: the line leaves it out, and the message says so.
        ['check', { log: 'server.log' }, `${SHELL} check`],
        // This tool has another name in a shell: forma catalog diff.
        ['catalog_diff', { old: 'published/v1.json' }, `${SHELL} catalog --help`],
      ];
      for (const [tool, args, line] of lines) {
        const s = expectRefusal(await call(client, tool, args), 'CLI-003');
        expect(s.message).toContain('forma mcp serves only a Forma Stack app (Cargo.toml beside admin/package.json)');
        expect(s.message).toContain('admin/ here is a TypeScript-only one');
        expect(s.message).toContain('in your shell in admin/');
        expect(String(s.message).endsWith('; it leaves the log out: pass that on stdin there, with --log -')).toBe(args.log !== undefined);
        expect(s.next).toEqual([line]);
      }
      // The line is no dead end: the shell door answers there.
      const out: string[] = [];
      const io = { stdout: { write: (t: string) => out.push(t) }, stderr: { write: () => true } };
      expect(await run(['info'], { cwd: path.join(root, 'admin'), env: {}, reexec: false, ...io })).toBe(0);
      expect(out.join('')).toContain('Forma TypeScript-only app');
    });

    it('scaffold names what it needs, not a shell command that would refuse too', async () => {
      const s = expectRefusal(await call(await connect(nested()), 'scaffold', { kind: 'page', name: 'repairs', route: '/repairs' }), 'CLI-003');
      expect(s.message).toContain('needs a Forma Stack app: admin/ here is a TypeScript-only one');
      expect(s.next).toEqual([STACK_APP_LINE]);
    });

    it('explain and docs still answer', async () => {
      const client = await connect(nested());
      expect((await call(client, 'explain', { code: 'CHECK-101' })).isError).not.toBe(true);
      expect((await call(client, 'docs')).isError).not.toBe(true);
    });

    it('below another app too, where no tool answers for that app (D37)', async () => {
      const inner = nested(path.join(makeStack(tempDir()), 'packages', 'site'));
      const client = await connect(inner);
      expect(expectRefusal(await call(client, 'info'), 'CLI-003').next).toEqual([`${SHELL} info`]);
      expect(expectRefusal(await call(client, 'catalog_diff'), 'CLI-003').next).toEqual([`${SHELL} catalog --help`]);
    });

    it('below another TypeScript-only app too', async () => {
      const inner = nested(path.join(makeTsOnly(tempDir()), 'packages', 'site'));
      const client = await connect(inner);
      expect(expectRefusal(await call(client, 'info'), 'CLI-003').next).toEqual([`${SHELL} info`]);
      expect(expectRefusal(await call(client, 'check'), 'CLI-003').next).toEqual([`${SHELL} check`]);
      // An admin/ that holds only the CLI is no app.
      const cliOnly = path.join(makeTsOnly(tempDir()), 'packages', 'site');
      write(path.join(cliOnly, 'admin', 'package.json'), JSON.stringify({ devDependencies: { '@getforma/cli': '3.2.3' } }));
      expect(expectRefusal(await call(await connect(cliOnly), 'info'), 'CLI-003').message).toContain("this server's root is not a Forma Stack app");
    });

    it('a root that is a TypeScript-only app itself is still served, whatever its admin/ holds', async () => {
      // The launch path needs an admin/ with the CLI in it: a folder for that alone, or another app.
      const alone = makeTsOnly(tempDir());
      write(path.join(alone, 'admin', 'package.json'), JSON.stringify({ devDependencies: { '@getforma/cli': '3.2.3' } }));
      for (const root of [alone, nested(makeTsOnly(tempDir()))]) {
        const client = await connect(root);
        expect(sc(await call(client, 'info'))).toMatchObject({ schema: 'forma-info/1', root, mode: 'ts-only' });
        expect((await call(client, 'check')).isError).not.toBe(true);
        expect(expectRefusal(await call(client, 'scaffold', { kind: 'page', name: 'repairs', route: '/repairs' }), 'CLI-003').next).toEqual([STACK_APP_LINE]);
      }
    });

    it('--docs-only keeps its own refusal', async () => {
      const client = await connect(nested(), undefined, { docsOnly: true });
      expectRefusal(await call(client, 'check'), 'CLI-005');
    });
  });

  it('CLI-001: a version mismatch refuses check with the install line', async () => {
    const root = makeStack(tempDir(), { core: '3.1.0', build: '3.1.0', compiler: '3.1.0' });
    const s = expectRefusal(await call(await connect(root), 'check'), 'CLI-001');
    expect(s.next.join('\n')).toMatch(/npm i -D -E @getforma\/cli@/);
  });

  it('CLI-016: an unknown docs slug or anchor, with the index or the document as the next line', async () => {
    const client = await connect(makeStack(tempDir()));
    const slug = expectRefusal(await call(client, 'docs', { target: 'nope-xyz' }), 'CLI-016');
    expect(slug.next).toEqual(['forma docs']);
    const anchor = expectRefusal(await call(client, 'docs', { target: 'diagnostics#nope' }), 'CLI-016');
    expect(anchor.next).toEqual(['forma docs diagnostics']);
  });

  it('usage: an unknown code, a bad argument, an unknown argument and an unknown tool', async () => {
    const client = await connect(makeStack(tempDir()));
    const unknownCode = expectRefusal(await call(client, 'explain', { code: 'BUILD-999' }), null);
    expect(unknownCode.next.length).toBeGreaterThan(0);
    expect(expectRefusal(await call(client, 'check', { cursor: -1 }), null).message).toMatch(/cursor/);
    expect(expectRefusal(await call(client, 'check', { root: '/' }), null).next.length).toBe(1);
    expect(expectRefusal(await call(client, 'explain', {}), null).message).toMatch(/code/);
    expect(expectRefusal(await call(client, 'verify'), null).next).toEqual(['call one of: info, check, explain, docs, scaffold, catalog_diff']);
  });

  it('an unexpected failure is isError with its message, and the server keeps serving', async () => {
    const boom: AnyCommandSpec = {
      name: 'boom',
      summary: 'boom',
      mcpTool: 'boom',
      input: z.object({}).strict(),
      caps: { writes: false, execs: false },
      run: () => {
        throw new Error('kaput\u001b[31m');
      },
      text: () => '',
    };
    const client = await connect(makeStack(tempDir()), [...COMMANDS, boom]);
    const result = await call(client, 'boom');
    const s = expectRefusal(result, null);
    expect(s).toMatchObject({ kind: 'failure', message: 'kaput' });
    expect(sc(await call(client, 'info')).schema).toBe('forma-info/1');
  });
});

describe('mcp: the capability guard holds through the MCP path', () => {
  const spec = (caps: AnyCommandSpec['caps'], mcpTool = 'x'): AnyCommandSpec => ({
    name: mcpTool,
    summary: mcpTool,
    mcpTool,
    input: z.object({}).strict(),
    caps,
    run: () => ({ exit: 0, data: null }),
    text: () => '',
  });

  it('refuses to start with a tool that writes or executes', () => {
    expect(() => createMcpServer({ root: tempDir(), cliVersion: '3.2.1', specs: [spec({ writes: true, execs: false })] })).toThrow(
      /x: an MCP tool \(x\) may not write or execute/,
    );
    expect(() => createMcpServer({ root: tempDir(), cliVersion: '3.2.1', specs: [spec({ writes: false, execs: true })] })).toThrow(
      /may not write or execute/,
    );
  });

  it('refuses a prefixed or duplicate tool name', () => {
    const ok = { writes: false, execs: false };
    expect(() => createMcpServer({ root: tempDir(), cliVersion: '3.2.1', specs: [spec(ok, 'forma_check')] })).toThrow(/unprefixed/);
    expect(() => createMcpServer({ root: tempDir(), cliVersion: '3.2.1', specs: [spec(ok, 'a'), { ...spec(ok, 'a'), name: 'b' }] })).toThrow(
      /duplicate MCP tool a/,
    );
  });

  it('starts with the shipped table', () => {
    expect(() => createMcpServer({ root: tempDir(), cliVersion: '3.2.1' })).not.toThrow();
  });
});

describe('mcp: the root comes from the bin (D37)', () => {
  it('is the app root for a bin in <root>/admin/node_modules, through a linked path too', () => {
    const root = makeStack(tempDir());
    const bin = fakeBin(path.join(root, 'admin'));
    expect(mcpRootFromBin(bin)).toBe(root);
    const link = path.join(tempDir(), 'linked');
    symlinkSync(root, link, 'junction');
    expect(mcpRootFromBin(path.join(link, 'admin', 'node_modules', '@getforma', 'cli', 'bin', 'forma.js'))).toBe(root);
  });

  it('refuses an npx-cache bin with CLI-015 and the node launch line', () => {
    const cache = path.join(tempDir(), '.npm', '_npx', '0123abcd');
    const bin = fakeBin(cache);
    expect(() => mcpRootFromBin(bin)).toThrow(expect.objectContaining({ code: 'CLI-015', exit: 3, next: [CODES['CLI-015'].next, expect.stringContaining('TypeScript-only app')] }));
    expect(CODES['CLI-015']).toEqual({
      meaning: 'forma mcp started outside <root>/admin/node_modules',
      exit: 3,
      next: 'node admin/node_modules/@getforma/cli/bin/forma.js mcp',
    });
  });

  it('refuses a bin in no admin/ with what it serves, and a line for either kind of app (#317)', () => {
    // An npm workspace installs the CLI at its root, for a member of either kind.
    const workspace = tempDir();
    write(path.join(workspace, 'package.json'), JSON.stringify({ private: true, workspaces: ['web'] }));
    makeTsOnly(path.join(workspace, 'web'));
    for (const root of [makeTsOnly(tempDir()), makeStack(tempDir()), workspace]) {
      expect(() => mcpRootFromBin(fakeBin(root))).toThrow(expect.objectContaining({
        code: 'CLI-015',
        exit: 3,
        message: expect.stringMatching(/^forma mcp serves only a Forma Stack app \(Cargo\.toml beside admin\/package\.json\); install @getforma\/cli in the app's admin\/ and launch it from the app root \(the bin is at .*\)$/),
        next: [
          'node admin/node_modules/@getforma/cli/bin/forma.js mcp',
          'For a TypeScript-only app, run this in the folder that holds its package.json: npx --offline --no-install @getforma/cli check',
        ],
      }));
    }
  });

  it('refuses a global install, a repo checkout, a missing bin, and a link into an npx cache', () => {
    expect(() => mcpRootFromBin(fakeBin(path.join(tempDir(), 'lib')))).toThrow(expect.objectContaining({ code: 'CLI-015' }));
    expect(() => mcpRootFromBin(path.join(PKG, 'bin', 'forma.js'))).toThrow(expect.objectContaining({ code: 'CLI-015' }));
    expect(() => mcpRootFromBin(path.join(tempDir(), 'nope.js'))).toThrow(expect.objectContaining({ code: 'CLI-015' }));
    const cache = path.join(tempDir(), '_npx', 'ffff');
    fakeBin(cache);
    const app = makeStack(tempDir());
    mkdirSync(path.join(app, 'admin', 'node_modules', '@getforma'), { recursive: true });
    symlinkSync(path.join(cache, 'node_modules', '@getforma', 'cli'), path.join(app, 'admin', 'node_modules', '@getforma', 'cli'), 'junction');
    expect(() => mcpRootFromBin(path.join(app, 'admin', 'node_modules', '@getforma', 'cli', 'bin', 'forma.js'))).toThrow(
      expect.objectContaining({ code: 'CLI-015' }),
    );
  });

  it('forma mcp from this checkout refuses at startup: CLI-015 and its next line on stderr, nothing on stdout, exit 3', async () => {
    const out: string[] = [];
    const err: string[] = [];
    const app = makeStack(tempDir());
    const exit = await run(['mcp'], { cwd: app, stdout: { write: (s: string) => out.push(s) }, stderr: { write: (s: string) => err.push(s) } });
    expect(exit).toBe(3);
    expect(out.join('')).toBe('');
    expect(err.join('')).toContain('CLI-015');
    expect(err.join('')).toContain(`next: ${CODES['CLI-015'].next}`);
  });

  it('has no --root flag (D53): not in its help, and refused as a usage error', async () => {
    const out: string[] = [];
    const err: string[] = [];
    const io = { stdout: { write: (s: string) => out.push(s) }, stderr: { write: (s: string) => err.push(s) } };
    await run(['mcp', '--help'], { cwd: tempDir(), ...io });
    expect(out.join('') + err.join('')).toContain('mcp');
    expect(out.join('') + err.join('')).not.toContain('--root');
    out.length = 0;
    err.length = 0;
    expect(await run(['mcp', '--root', tempDir()], { cwd: tempDir(), ...io })).toBe(2);
    expect(out.join('')).toBe('');
    expect(err.join('')).not.toContain('CLI-015');
  });

  it('the built bin refuses the same way, without re-executing the app’s own CLI', () => {
    const app = makeStack(tempDir());
    install(path.join(app, 'admin'), {});
    const r = spawnSync(process.execPath, [path.join(PKG, 'bin', 'forma.js'), 'mcp'], { cwd: app, encoding: 'utf8', input: '' });
    expect(r.status).toBe(3);
    expect(r.stdout).toBe('');
    expect(r.stderr).toContain('CLI-015');
  });
});

describe('mcp: the SDK is bundled, not installed (D38)', () => {
  const pkg = JSON.parse(readFileSync(path.join(PKG, 'package.json'), 'utf8')) as Record<string, Record<string, string> | undefined>;
  const SDK = '@modelcontextprotocol/sdk';

  it('is an exact-pinned devDependency and no runtime dependency', () => {
    expect(pkg.devDependencies?.[SDK]).toMatch(/^\d+\.\d+\.\d+$/);
    for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) expect(pkg[field]?.[SDK], field).toBeUndefined();
  });

  it('lives only in the chunk that forma mcp imports; dist imports nothing from it', () => {
    const dist = path.join(PKG, 'dist');
    const files = readdirSync(dist).filter((f) => f.endsWith('.js'));
    const mcpChunks = files.filter((f) => /^mcp-[A-Za-z0-9]+\.js$/.test(f));
    expect(mcpChunks).toHaveLength(1);
    for (const file of files) {
      const text = readFileSync(path.join(dist, file), 'utf8');
      // Import statements start a line; a doc comment quoting one does not.
      expect(text, file).not.toMatch(/^(?:import|export)\b[^;]*?from\s*["']@modelcontextprotocol\//m);
      expect(text, file).not.toMatch(/\bimport\(\s*["']@modelcontextprotocol\//);
      expect(text.includes('StdioServerTransport'), file).toBe(file === mcpChunks[0]);
    }
  });

  it('writes the notices on a single build into an empty out dir', () => {
    const out = path.join(tempDir(), 'dist');
    const r = spawnSync(process.execPath, [path.join(PKG, 'node_modules', 'tsup', 'dist', 'cli-default.js'), '--out-dir', out], {
      cwd: PKG,
      encoding: 'utf8',
    });
    expect(r.status, r.stderr).toBe(0);
    expect(readdirSync(out)).toContain('THIRD-PARTY-NOTICES.txt');
    expect(readFileSync(path.join(out, 'THIRD-PARTY-NOTICES.txt'), 'utf8')).toContain(`${SDK}@${pkg.devDependencies?.[SDK]} (MIT)`);
  }, 60_000);

  it('ships the bundled packages’ licence notices in dist', () => {
    const notices = readFileSync(path.join(PKG, 'dist', 'THIRD-PARTY-NOTICES.txt'), 'utf8');
    expect(notices).toContain(`${SDK}@${pkg.devDependencies?.[SDK]} (MIT)`);
    expect(notices).not.toMatch(/^zod@/m);
  });
});

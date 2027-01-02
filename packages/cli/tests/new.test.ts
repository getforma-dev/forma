// `forma new` (step 3.3): the pinned create-app through process.execPath with
// an argv array and no shell, then the agent files for the named client;
// next[] in the order of loop (a) (plan §8), ending with verify full (D57);
// CLI-018 for an existing folder. MCP-writing cases run with the MCP door on;
// 'MCP door off' covers 3.2.1 (D56).

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { run } from '../src/cli.js';
import { createAppBin, newCommand, newNextLines, newSeams, VERIFY_FULL_LINE, type NewData } from '../src/commands/new.js';
import { renderBlock } from '../src/core/agents.js';
import { CliRefusal, UsageError } from '../src/core/codes.js';
import { ownVersion } from '../src/core/versions.js';
import { tempDir } from './fixtures.js';

const door = vi.hoisted(() => ({ on: true }));
vi.mock('../src/core/release.js', () => ({ MCP_DOOR: true, mcpDoor: () => door.on }));

const CLI = ownVersion();
/** The two npm files that take the place of the starter's (FORMA-680, FORMA-684). */
const NPM = (name: string) => [`${name}/admin/package.json`, `${name}/admin/package-lock.json`];
const GIT_ENV: Record<string, string> = {
  GIT_AUTHOR_NAME: 'forma-cli-test',
  GIT_AUTHOR_EMAIL: 'forma-cli-test@example.invalid',
  GIT_COMMITTER_NAME: 'forma-cli-test',
  GIT_COMMITTER_EMAIL: 'forma-cli-test@example.invalid',
};
const saved: Record<string, string | undefined> = {};
const realTimeout = newSeams.timeoutMs;

beforeEach(() => {
  for (const [k, v] of Object.entries(GIT_ENV)) {
    saved[k] = process.env[k];
    process.env[k] = v;
  }
});

afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  newSeams.timeoutMs = realTimeout;
  door.on = true;
  vi.restoreAllMocks();
});

async function refusal(p: unknown): Promise<CliRefusal | UsageError> {
  try {
    await p;
  } catch (err) {
    if (err instanceof CliRefusal || err instanceof UsageError) return err;
    throw err;
  }
  throw new Error('expected a refusal');
}

describe('forma new', () => {
  it('minimal --agents claude: the app, the block, @AGENTS.md, both .mcp.json files, next[] in loop (a) order', async () => {
    const cwd = tempDir();
    let out = '';
    const io = { stdout: { write: (s: string) => (out += s) }, stderr: { write: (s: string) => (out += s) } };
    const exit = await run(['new', 'shop', '--template', 'minimal', '--agents', 'claude', '--json'], { cwd, env: {}, reexec: false, ...io });
    expect(exit).toBe(0);
    const data = JSON.parse(out) as NewData;
    expect(data).toMatchObject({ schema: 'forma-new/1', ok: true, dir: 'shop', template: 'minimal', client: 'claude', entry: null });
    expect(data.files).toEqual(['shop/AGENTS.md', 'shop/CLAUDE.md', 'shop/.mcp.json', 'shop/admin/.mcp.json', ...NPM('shop')]);
    expect(data.steps.at(-1)).toMatch(/first verification compiles Rust.*10 minutes.*background/);
    expect(data.next).toEqual([
      'cd shop',
      'Read AGENTS.md now: the Forma rules for this app',
      'MCP tools arrive in the next session started in shop/ (approve forma-stack when asked)',
      `cd admin && npm ci && npm i -D -E @getforma/cli@${CLI}`,
      'npx --offline --no-install @getforma/cli verify full',
    ]);
    const root = path.join(cwd, 'shop');
    expect(existsSync(path.join(root, 'Cargo.toml'))).toBe(true);
    expect(readFileSync(path.join(root, 'AGENTS.md'), 'utf8')).toBe(`${renderBlock(CLI)}\n`);
    expect(readFileSync(path.join(root, 'CLAUDE.md'), 'utf8')).toBe('@AGENTS.md\n');
    expect(JSON.parse(readFileSync(path.join(root, '.mcp.json'), 'utf8')).mcpServers['forma-stack'].args).toEqual([
      'admin/node_modules/@getforma/cli/bin/forma.js',
      'mcp',
    ]);
    expect(JSON.parse(readFileSync(path.join(root, 'admin', '.mcp.json'), 'utf8')).mcpServers['forma-stack'].args).toEqual([
      'node_modules/@getforma/cli/bin/forma.js',
      'mcp',
    ]);
    for (const rel of ['.cursor', '.vscode', '.claude']) expect(existsSync(path.join(root, rel)), rel).toBe(false);
    // The agent files and the two npm files are left for the user's next commit.
    const git = spawnSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' });
    if (git.status === 0 && spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root }).status === 0) {
      expect(git.stdout.split('\n').filter(Boolean).sort()).toEqual([' M admin/package-lock.json', ' M admin/package.json', '?? .mcp.json', '?? AGENTS.md', '?? CLAUDE.md', '?? admin/.mcp.json']);
    }
  });

  it('runs create-app through process.execPath with an argv array, no shell and stdin closed', async () => {
    const cwd = tempDir();
    const spy = vi.spyOn(newSeams, 'spawn');
    const { data } = await newCommand.run({ name: 'plain', template: 'dashboard' }, { cwd, cliVersion: CLI });
    expect(spy).toHaveBeenCalledTimes(1);
    const [command, args, options] = spy.mock.calls[0] as unknown as [string, string[], Record<string, unknown>];
    expect(command).toBe(process.execPath);
    expect(args).toEqual([createAppBin(), 'plain', '--template', 'dashboard']);
    expect(args[0]).toMatch(/@getforma[\\/]create-app[\\/]dist[\\/]index\.js$/);
    expect(options.shell).toBe(false);
    expect(options.cwd).toBe(cwd);
    expect((options.stdio as string[])[0]).toBe('ignore');
    // Without --agents: no agent files, and no agent lines in next.
    expect(data.files).toEqual(NPM('plain'));
    expect(data.steps.at(-1)).toMatch(/first verification compiles Rust.*10 minutes.*background/);
    expect(data.next).toEqual(['cd plain', `cd admin && npm ci && npm i -D -E @getforma/cli@${CLI}`, VERIFY_FULL_LINE]);
    expect(existsSync(path.join(cwd, 'plain', 'AGENTS.md'))).toBe(false);
  });

  it('refuses an existing folder with CLI-018 (exit 2), runs nothing and leaves it as it was', async () => {
    const cwd = tempDir();
    mkdirSync(path.join(cwd, 'shop'));
    writeFileSync(path.join(cwd, 'shop', 'keep.txt'), 'mine\n');
    const spy = vi.spyOn(newSeams, 'spawn');
    const err = await refusal(newCommand.run({ name: 'shop', template: 'minimal', agents: 'claude' }, { cwd, cliVersion: CLI }));
    expect(err).toBeInstanceOf(CliRefusal);
    expect((err as CliRefusal).code).toBe('CLI-018');
    expect(err.exit).toBe(2);
    expect(err.next[0]).toMatch(/^Pick another name/);
    expect(spy).not.toHaveBeenCalled();
    expect(readdirSync(path.join(cwd, 'shop'))).toEqual(['keep.txt']);
    expect(readFileSync(path.join(cwd, 'shop', 'keep.txt'), 'utf8')).toBe('mine\n');
  });

  it('stops create-app after the timeout with CLI-006', async () => {
    const cwd = tempDir();
    newSeams.timeoutMs = 300;
    vi.spyOn(newSeams, 'spawn').mockImplementation(((cmd: string, _args: string[], options: object) =>
      spawn(cmd, ['-e', 'setTimeout(() => {}, 60000)'], options)) as unknown as typeof spawn);
    const err = await refusal(newCommand.run({ name: 'slow', template: 'minimal' }, { cwd, cliVersion: CLI }));
    expect((err as CliRefusal).code).toBe('CLI-006');
    expect(err.next[0]).toContain('slow/');
  });

  it('refuses a name that is not a plain folder name, and FORMA_CLI_NO_EXEC=1 with CLI-005', async () => {
    const cwd = tempDir();
    const spy = vi.spyOn(newSeams, 'spawn');
    for (const name of ['../x', 'a/b', 'Shop', '-x', 'a;rm']) {
      expect(await refusal(newCommand.run({ name, template: 'minimal' }, { cwd, cliVersion: CLI }))).toBeInstanceOf(UsageError);
    }
    process.env.FORMA_CLI_NO_EXEC = '1';
    try {
      expect(((await refusal(newCommand.run({ name: 'ok', template: 'minimal' }, { cwd, cliVersion: CLI }))) as CliRefusal).code).toBe('CLI-005');
    } finally {
      delete process.env.FORMA_CLI_NO_EXEC;
    }
    // The same switch as forma verify's: any value but empty, 0 or false, from the command's env.
    for (const value of ['true', 'yes']) {
      const env = { ...process.env, FORMA_CLI_NO_EXEC: value };
      expect(((await refusal(newCommand.run({ name: 'ok', template: 'minimal' }, { cwd, cliVersion: CLI, env }))) as CliRefusal).code).toBe('CLI-005');
    }
    expect(spy).not.toHaveBeenCalled();
    expect(readdirSync(cwd)).toEqual([]);
  });
});

describe('forma new: next[] (D57)', () => {
  it('ends with section 8 loop (a)\'s runnable verify full line for every client', () => {
    expect(VERIFY_FULL_LINE).toBe(
      'npx --offline --no-install @getforma/cli verify full',
    );
    for (const on of [true, false]) {
      door.on = on;
      for (const client of [null, 'claude', 'codex', 'claude-desktop'] as const) {
        const next = newNextLines('shop', client, CLI);
        expect(next.at(-1)).toBe(VERIFY_FULL_LINE);
        expect(next).not.toContain('npx --offline --no-install @getforma/cli check');
      }
    }
  });
});

describe('forma new: MCP door off (3.2.1, D56)', () => {
  beforeEach(() => {
    door.on = false;
  });

  it('next[] has no MCP lines for any client', () => {
    for (const client of ['claude', 'codex', 'claude-desktop'] as const) {
      expect(newNextLines('shop', client, CLI)).toEqual([
        'cd shop',
        'Read AGENTS.md now: the Forma rules for this app',
        `cd admin && npm ci && npm i -D -E @getforma/cli@${CLI}`,
        VERIFY_FULL_LINE,
      ]);
    }
  });

  it('minimal --agents claude: the block and @AGENTS.md, no .mcp.json, no MCP line', async () => {
    const cwd = tempDir();
    let out = '';
    const io = { stdout: { write: (s: string) => (out += s) }, stderr: { write: (s: string) => (out += s) } };
    const exit = await run(['new', 'shop', '--template', 'minimal', '--agents', 'claude', '--json'], { cwd, env: {}, reexec: false, ...io });
    expect(exit).toBe(0);
    const data = JSON.parse(out) as NewData;
    expect(data.files).toEqual(['shop/AGENTS.md', 'shop/CLAUDE.md', ...NPM('shop')]);
    expect(data.entry).toBeNull();
    expect(data.next.some((l) => /MCP/.test(l))).toBe(false);
    expect(data.steps.join('\n')).toMatch(/arrives in 3\.2\.2/);
    const root = path.join(cwd, 'shop');
    for (const rel of ['.mcp.json', 'admin/.mcp.json']) expect(existsSync(path.join(root, rel)), rel).toBe(false);
  });
});

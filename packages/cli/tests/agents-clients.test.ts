// `forma agents --client cursor|vscode` and `--skill` for every client (3.2.2):
// .cursor/mcp.json with ${workspaceFolder}, VS Code's root .mcp.json with a
// type, one entry of .mcp.json that both claude and vscode take for their own,
// and the skill where each client reads project skills. The merging rules are
// .mcp.json's own (tests/agents.test.ts, tests/bugbash/bb-050.test.ts).

import { existsSync, readdirSync, readFileSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { run } from '../src/cli.js';
import { agentsCommand, type AgentsData } from '../src/commands/agents.js';
import { newNextLines, VERIFY_FULL_LINE } from '../src/commands/new.js';
import { CLIENTS, mergeMcpJson, type Client } from '../src/core/agents.js';
import { CliRefusal } from '../src/core/codes.js';
import { ownPackageDir, ownVersion } from '../src/core/versions.js';
import { makeStack, tempDir, write } from './fixtures.js';

vi.mock('../src/core/release.js', () => ({ MCP_DOOR: true, mcpDoor: () => true }));

const CLI = ownVersion();
const ROOT_ARGS = ['admin/node_modules/@getforma/cli/bin/forma.js', 'mcp'];
const CURSOR_ENTRY = { type: 'stdio', command: 'node', args: ['${workspaceFolder}/admin/node_modules/@getforma/cli/bin/forma.js', 'mcp'] };
const VSCODE_ENTRY = { type: 'stdio', command: 'node', args: ROOT_ARGS };

const app = () => makeStack(tempDir());
const read = (root: string, rel: string) => readFileSync(path.join(root, rel), 'utf8');
const entryOf = (root: string, rel: string) => JSON.parse(read(root, rel)).mcpServers['forma-stack'];
const put = (root: string, rel: string, text: string) => write(path.join(root, rel), text);
const states = (data: AgentsData) => data.files.slice(2).map((f) => `${f.path}:${f.state}:${f.written ? 'w' : '-'}`);

function agents(root: string, args: { client?: Client; skill?: boolean; check?: boolean }): { exit: number; data: AgentsData } {
  return agentsCommand.run(args, { cwd: root, cliVersion: CLI }) as { exit: number; data: AgentsData };
}

function refusal(fn: () => unknown): CliRefusal {
  try {
    fn();
  } catch (err) {
    if (err instanceof CliRefusal) return err;
    throw err;
  }
  throw new Error('expected a refusal');
}

describe('forma agents --client cursor', () => {
  it('writes .cursor/mcp.json at the app root and no other config, and a second run writes nothing', () => {
    const root = app();
    const { exit, data } = agents(root, { client: 'cursor' });
    expect(exit).toBe(0);
    expect(data.files.map((f) => f.path)).toEqual(['AGENTS.md', 'CLAUDE.md', '.cursor/mcp.json']);
    expect(states(data)).toEqual(['.cursor/mcp.json:missing:w']);
    expect(JSON.parse(read(root, '.cursor/mcp.json'))).toEqual({ mcpServers: { 'forma-stack': CURSOR_ENTRY } });
    for (const rel of ['.mcp.json', 'admin/.mcp.json', 'admin/.cursor', '.vscode']) expect(existsSync(path.join(root, rel)), rel).toBe(false);
    expect(readdirSync(path.join(root, '.cursor'))).toEqual(['mcp.json']);
    expect(data.entry).toBeNull();
    expect(data.steps).toHaveLength(1);
    expect(data.steps[0]).toMatch(/^Cursor: /);
    for (const words of ['app root', 'forma-stack', 'Customize in the sidebar', 'turn it on or off']) expect(data.steps[0]).toContain(words);

    const before = read(root, '.cursor/mcp.json');
    expect(states(agents(root, { client: 'cursor' }).data)).toEqual(['.cursor/mcp.json:current:-']);
    expect(read(root, '.cursor/mcp.json')).toBe(before);
    expect(agents(root, { client: 'cursor', check: true }).exit).toBe(0);
  });

  it('merges only the forma-stack key, keeping the other servers, keys, indent and line ends', () => {
    const root = app();
    put(root, '.cursor/mcp.json', '{\r\n    "extra": 1,\r\n    "mcpServers": {\r\n        "other": { "url": "https://x.example" }\r\n    }\r\n}\r\n');
    agents(root, { client: 'cursor' });
    const text = read(root, '.cursor/mcp.json');
    expect(JSON.parse(text)).toEqual({ extra: 1, mcpServers: { other: { url: 'https://x.example' }, 'forma-stack': CURSOR_ENTRY } });
    expect(text).toContain('\r\n    "extra": 1');
    expect(text.replace(/\r\n/g, '')).not.toContain('\n');
  });

  it('refuses a differing entry, or a file that is not JSON, with CLI-009, and writes nothing', () => {
    for (const theirs of [
      JSON.stringify({ mcpServers: { 'forma-stack': { ...CURSOR_ENTRY, args: ROOT_ARGS } } }),
      JSON.stringify({ mcpServers: { 'forma-stack': { ...CURSOR_ENTRY, type: 'http' } } }),
      '{ not json',
    ]) {
      const root = app();
      put(root, '.cursor/mcp.json', theirs);
      const err = refusal(() => agents(root, { client: 'cursor' }));
      expect(err.code).toBe('CLI-009');
      expect(err.message).toContain('.cursor/mcp.json');
      expect(err.next[0]).toBe(`Merge by hand: set mcpServers.forma-stack in .cursor/mcp.json to ${JSON.stringify(CURSOR_ENTRY)}`);
      expect(read(root, '.cursor/mcp.json')).toBe(theirs);
      expect(existsSync(path.join(root, 'AGENTS.md'))).toBe(false);
    }
  });

  it('refuses a file over the read cap with CLI-021 and a .cursor that is a link with CLI-017', () => {
    const root = app();
    put(root, '.cursor/mcp.json', ' '.repeat(4 * 1024 * 1024 + 1));
    for (const check of [true, false]) expect(refusal(() => agents(root, { client: 'cursor', check })).code).toBe('CLI-021');
    const linked = app();
    const elsewhere = tempDir();
    try {
      symlinkSync(elsewhere, path.join(linked, '.cursor'), process.platform === 'win32' ? 'junction' : 'dir');
    } catch {
      return;
    }
    expect(refusal(() => agents(linked, { client: 'cursor' })).code).toBe('CLI-017');
    expect(readdirSync(elsewhere)).toEqual([]);
  });

  it('--check writes nothing: exit 2 with the line that writes it', () => {
    const root = app();
    agents(root, {});
    const { exit, data } = agents(root, { client: 'cursor', check: true });
    expect(exit).toBe(2);
    expect(states(data)).toEqual(['.cursor/mcp.json:missing:-']);
    expect(data.next[0]).toBe('cd admin && npx --offline --no-install @getforma/cli agents --client cursor');
    expect(existsSync(path.join(root, '.cursor'))).toBe(false);
  });
});

describe('forma agents --client vscode', () => {
  it('writes the root .mcp.json with a type, and nothing in admin/ or .vscode/', () => {
    const root = app();
    const { exit, data } = agents(root, { client: 'vscode' });
    expect(exit).toBe(0);
    expect(states(data)).toEqual(['.mcp.json:missing:w']);
    expect(JSON.parse(read(root, '.mcp.json'))).toEqual({ mcpServers: { 'forma-stack': VSCODE_ENTRY } });
    for (const rel of ['admin/.mcp.json', '.vscode', '.cursor']) expect(existsSync(path.join(root, rel)), rel).toBe(false);
    expect(data.entry).toBeNull();
    expect(data.steps).toHaveLength(1);
    expect(data.steps[0]).toMatch(/^VS Code: /);
    for (const words of ['app root', 'chat.mcp.workspaceRootConfig.enabled', 'trust the server forma-stack']) expect(data.steps[0]).toContain(words);
    expect(states(agents(root, { client: 'vscode' }).data)).toEqual(['.mcp.json:current:-']);
    expect(agents(root, { client: 'vscode', check: true }).exit).toBe(0);
  });

  it('adds the type to the entry claude wrote and changes nothing else; both clients then take it for theirs', () => {
    const root = app();
    agents(root, { client: 'claude' });
    const before = JSON.parse(read(root, '.mcp.json'));
    const check = agents(root, { client: 'vscode', check: true });
    expect(check.exit).toBe(2);
    expect(check.data.files[2]).toMatchObject({ path: '.mcp.json', state: 'stale', written: false });
    expect(check.data.files[2].detail).toMatch(/has no "type"/);
    expect(JSON.parse(read(root, '.mcp.json'))).toEqual(before);

    expect(states(agents(root, { client: 'vscode' }).data)).toEqual(['.mcp.json:stale:w']);
    before.mcpServers['forma-stack'] = { type: 'stdio', ...before.mcpServers['forma-stack'] };
    expect(JSON.parse(read(root, '.mcp.json'))).toEqual(before);
    const text = read(root, '.mcp.json');
    expect(states(agents(root, { client: 'claude' }).data)).toEqual(['.mcp.json:current:-', 'admin/.mcp.json:current:-']);
    expect(agents(root, { client: 'claude', check: true }).exit).toBe(0);
    expect(agents(root, { client: 'vscode', check: true }).exit).toBe(0);
    expect(read(root, '.mcp.json')).toBe(text);
  });

  it('keeps the other servers, keys and the entry\'s empty env when it adds the type', () => {
    const root = app();
    put(root, '.mcp.json', `${JSON.stringify({ a: [1], mcpServers: { 'forma-stack': { command: 'node', args: ROOT_ARGS, env: {} }, z: { command: 'x' } } }, null, 4)}\n`);
    agents(root, { client: 'vscode' });
    const text = read(root, '.mcp.json');
    expect(JSON.parse(text)).toEqual({ a: [1], mcpServers: { 'forma-stack': { type: 'stdio', command: 'node', args: ROOT_ARGS, env: {} }, z: { command: 'x' } } });
    expect(Object.keys(JSON.parse(text).mcpServers)).toEqual(['forma-stack', 'z']);
    expect(text).toContain('\n    "a": [');
  });

  it('adds the type alone: every other byte of the file stays, for vscode and for cursor', () => {
    for (const [client, rel, args] of [
      ['vscode', '.mcp.json', VSCODE_ENTRY.args],
      ['cursor', '.cursor/mcp.json', CURSOR_ENTRY.args],
    ] as const) {
      const argv = JSON.stringify(args);
      const other = '"z" : {"command":"x", "args":[ "a",\n"b" ] ,"n":12345678901234567890, "f": 1.0}';
      for (const [before, after] of [
        // One line, with and without spaces.
        [`{"mcpServers":{"forma-stack":{"command":"node","args":${argv}}}}`, `{"mcpServers":{"forma-stack":{"type":"stdio","command":"node","args":${argv}}}}`],
        [`{ "mcpServers": { "forma-stack": { "args": ${argv}, "command": "node" } } }`, `{ "mcpServers": { "forma-stack": { "type": "stdio", "args": ${argv}, "command": "node" } } }`],
        // Another server laid out by hand, a number past 2^53, a byte order mark, no line feed at the end.
        [
          `\uFEFF{\n  "mcpServers": {\n    ${other},\n    "forma-stack": {\n      "command": "node",\n      "args": ${argv}\n    }\n  },\n  "big": 9007199254740993, "é": "\\u00e9" }`,
          `\uFEFF{\n  "mcpServers": {\n    ${other},\n    "forma-stack": {\n      "type": "stdio",\n      "command": "node",\n      "args": ${argv}\n    }\n  },\n  "big": 9007199254740993, "é": "\\u00e9" }`,
        ],
        // Tabs, CRLF line ends, the key with an escape in it, and the same words in other places.
        [
          `{\r\n\t"forma-stack": {"command": "no"},\r\n\t"mcpServers": {\r\n\t\t"forma\\u002dstack":\r\n\t\t{\r\n\t\t\t"env": {},\r\n\t\t\t"command": "node", "args": ${argv}\r\n\t\t}\r\n\t}\r\n}\r\n`,
          `{\r\n\t"forma-stack": {"command": "no"},\r\n\t"mcpServers": {\r\n\t\t"forma\\u002dstack":\r\n\t\t{\r\n\t\t\t"type": "stdio",\r\n\t\t\t"env": {},\r\n\t\t\t"command": "node", "args": ${argv}\r\n\t\t}\r\n\t}\r\n}\r\n`,
        ],
      ] as const) {
        const root = app();
        put(root, rel, before);
        expect(states(agents(root, { client }).data)).toEqual([`${rel}:stale:w`]);
        expect(read(root, rel)).toBe(after);
        expect(states(agents(root, { client }).data)).toEqual([`${rel}:current:-`]);
        expect(read(root, rel)).toBe(after);
      }
    }
  });

  it('refuses with CLI-009, and writes nothing, where a key on the way to the entry is there twice', () => {
    const entry = JSON.stringify({ command: 'node', args: ROOT_ARGS });
    for (const theirs of [
      `{"mcpServers":{"forma-stack":${entry},"forma-stack":${entry}}}`,
      `{"mcpServers":{"other":{"command":"x"}},"mcpServers":{"forma-stack":${entry}}}`,
    ]) {
      for (const check of [true, false]) {
        const root = app();
        put(root, '.mcp.json', theirs);
        const err = refusal(() => agents(root, { client: 'vscode', check }));
        expect(err.code).toBe('CLI-009');
        expect(err.message).toContain('.mcp.json has a forma-stack entry that forma cannot find for certain');
        expect(err.next[0]).toBe(`Merge by hand: set mcpServers.forma-stack in .mcp.json to ${JSON.stringify(VSCODE_ENTRY)}`);
        expect(read(root, '.mcp.json')).toBe(theirs);
        expect(existsSync(path.join(root, 'AGENTS.md'))).toBe(false);
      }
    }
  });

  it('takes the entry with --docs-only after mcp, as the README gives it, for its own', () => {
    const root = app();
    const theirs = JSON.stringify({ mcpServers: { 'forma-stack': { type: 'stdio', command: 'node', args: [...ROOT_ARGS, '--docs-only'] } } });
    put(root, '.mcp.json', theirs);
    for (const client of ['claude', 'vscode'] as const) expect(agents(root, { client }).exit).toBe(0);
    expect(read(root, '.mcp.json')).toBe(theirs);
    expect(existsSync(path.join(root, 'AGENTS.md'))).toBe(true);
  });

  it('refuses any other difference with CLI-009, as claude does, and writes nothing', () => {
    for (const entry of [
      { command: 'npx', args: ROOT_ARGS },
      { command: 'node', args: [...ROOT_ARGS, '--read-only'] },
      { type: 'sse', command: 'node', args: ROOT_ARGS },
      { command: 'node', args: ROOT_ARGS, env: { A: 'b' } },
    ]) {
      for (const client of ['claude', 'vscode'] as const) {
        const root = app();
        const theirs = JSON.stringify({ mcpServers: { 'forma-stack': entry } });
        put(root, '.mcp.json', theirs);
        expect(refusal(() => agents(root, { client })).code).toBe('CLI-009');
        expect(read(root, '.mcp.json')).toBe(theirs);
        expect(existsSync(path.join(root, 'AGENTS.md'))).toBe(false);
      }
    }
  });
});

describe('forma agents: the README says what a file rewritten with the entry keeps', () => {
  const README = readFileSync(path.join(ownPackageDir(), 'README.md'), 'utf8').replace(/\s+/g, ' ');
  const SENTENCE =
    'A file that is there without a `forma-stack` entry is written again with the entry in it: its other servers and keys stay, laid out anew, and a byte order mark goes. Keys that look like integers come first, and a number may be written another way: -0 becomes 0, and one JavaScript cannot hold exactly changes (one past its range becomes null). Of a key written twice only the last stays.';
  const added = (text: string) => mergeMcpJson(text, '.mcp.json', { command: 'node', args: ['x'] });

  it('holds the sentence, and each of its claims is what the merge does', () => {
    const kept = added('\uFEFF{"a":{"b":[1,"c"]},"mcpServers":{"other":{"command":"y"}}}');
    expect(kept.state).toBe('missing');
    expect(kept.text.startsWith('{\n')).toBe(true);
    expect(JSON.parse(kept.text)).toEqual({ a: { b: [1, 'c'] }, mcpServers: { other: { command: 'y' }, 'forma-stack': { command: 'node', args: ['x'] } } });
    expect(added('{"n": 12345678901234567890}').text).toContain('"n": 12345678901234567000');
    expect(added('{"a": 1e400}').text).toContain('"a": null');
    expect(Object.keys(JSON.parse(added('{"mcpServers":{"b":{"command":"y"},"2":{"command":"z"}}}').text).mcpServers)).toEqual(['2', 'b', 'forma-stack']);
    expect(added('{"z": -0, "w": 1.50}').text).toMatch(/"z": 0,\n\s*"w": 1\.5,/);
    const escaped = added('{"label":"\\u0041"}').text;
    expect(JSON.parse(escaped).label).toBe('A');
    expect(escaped).toContain('"label": "A"');
    const twice = added('{"k":1,"k":2}').text;
    expect(twice).toContain('"k": 2');
    expect(twice).not.toContain('"k": 1');
    expect(README.includes(SENTENCE), 'the README holds the sentence').toBe(true);
  });
});

describe('forma agents: no approval, trust or autostart setting', () => {
  it('each written config holds one server entry and nothing more', () => {
    for (const client of ['claude', 'cursor', 'vscode'] as const) {
      const root = app();
      const { data } = agents(root, { client });
      for (const { path: rel } of data.files.filter((f) => f.path.endsWith('.json'))) {
        const json = JSON.parse(read(root, rel));
        expect(Object.keys(json), rel).toEqual(['mcpServers']);
        expect(Object.keys(json.mcpServers), rel).toEqual(['forma-stack']);
        expect(['type', 'command', 'args']).toEqual(expect.arrayContaining(Object.keys(json.mcpServers['forma-stack'])));
      }
      expect(data.steps[0]).toContain('forma writes no approval, trust or autostart setting');
    }
  });
});

describe('forma agents --skill', () => {
  const WHERE: Record<Exclude<Client, 'claude-desktop'>, string> = {
    claude: '.claude/skills/forma-stack',
    codex: '.agents/skills/forma-stack',
    cursor: '.agents/skills/forma-stack',
    vscode: '.github/skills/forma-stack',
  };
  const shipped = readFileSync(path.join(ownPackageDir(), 'skills', 'forma-stack', 'SKILL.md'), 'utf8');

  for (const [client, dir] of Object.entries(WHERE) as Array<[Client, string]>) {
    it(`${client}: copies it to ${dir}/, once, and refuses a differing copy`, () => {
      const root = app();
      const { data } = agents(root, { client, skill: true });
      expect(read(root, `${dir}/SKILL.md`)).toBe(shipped);
      expect(data.files.map((f) => f.path)).toContain(`${dir}/SKILL.md`);
      expect(data.steps.join('\n')).not.toMatch(/no skill was copied/);
      for (const other of new Set(Object.values(WHERE))) if (other !== dir) expect(existsSync(path.join(root, other)), other).toBe(false);
      expect(agents(root, { client, skill: true, check: true }).exit).toBe(0);
      put(root, `${dir}/SKILL.md`, 'mine\n');
      const err = refusal(() => agents(root, { client, skill: true }));
      expect(err.code).toBe('CLI-009');
      expect(err.message).toContain(`${dir}/SKILL.md differs`);
      expect(read(root, `${dir}/SKILL.md`)).toBe('mine\n');
    });
  }

  it('claude-desktop: has none, and the step says so of it alone', () => {
    const root = app();
    const { exit, data } = agents(root, { client: 'claude-desktop', skill: true });
    expect(exit).toBe(0);
    expect(data.files.map((f) => f.path)).toEqual(['AGENTS.md', 'CLAUDE.md']);
    expect(data.steps.at(-1)).toBe('--skill: Claude Desktop has no project skill folder, so no skill was copied.');
  });
});

describe('the clients at the doors', () => {
  function io() {
    const out = { text: '' };
    const sink = { write: (s: string) => (out.text += s) };
    return { out, stdout: sink, stderr: sink };
  }

  it('--help names both clients and what they get', async () => {
    const { out, ...streams } = io();
    expect(await run(['agents', '--help'], { cwd: tempDir(), env: {}, reexec: false, ...streams })).toBe(0);
    for (const words of ['cursor', 'vscode', '.cursor/mcp.json', '.mcp.json']) expect(out.text).toContain(words);
    expect(CLIENTS).toEqual(['claude', 'codex', 'claude-desktop', 'cursor', 'vscode']);
  });

  it('the text form prints ${workspaceFolder} nowhere on a clean run, and the CLI-009 line shows it whole', async () => {
    const clean = io();
    const fresh = app();
    expect(await run(['agents', '--client', 'cursor'], { cwd: fresh, env: {}, reexec: false, stdout: clean.stdout, stderr: clean.stderr })).toBe(0);
    expect(clean.out.text).toMatch(/written +\.cursor\/mcp\.json\n/);
    expect(clean.out.text).not.toContain('workspaceFolder');
    expect(entryOf(fresh, '.cursor/mcp.json')).toEqual(CURSOR_ENTRY);

    const root = app();
    const { out, ...streams } = io();
    put(root, '.cursor/mcp.json', '{"mcpServers":{"forma-stack":{}}}');
    expect(await run(['agents', '--client', 'cursor'], { cwd: root, env: {}, reexec: false, ...streams })).toBe(2);
    expect(out.text).toContain('CLI-009');
    expect(out.text).toContain('"${workspaceFolder}/admin/node_modules/@getforma/cli/bin/forma.js"');
    expect(entryOf(root, '.cursor/mcp.json')).toEqual({});
  });

  it('forma new --agents: the next lines say when the tools arrive, in each client\'s own words', () => {
    const line = (client: Client) => newNextLines('shop', client, CLI).find((l) => l.includes('MCP tools'));
    expect(line('cursor')).toBe('MCP tools arrive when you open shop/ as the project in Cursor (forma-stack is listed under Customize in the sidebar)');
    expect(line('vscode')).toBe('MCP tools arrive when you open shop/ in VS Code with the setting chat.mcp.workspaceRootConfig.enabled on (trust forma-stack when asked)');
    for (const client of CLIENTS) expect(newNextLines('shop', client, CLI).at(-1)).toBe(VERIFY_FULL_LINE);
  });
});

// `forma agents` (step 3.2) on the three 3.2.0 templates, scaffolded by the
// pinned @getforma/create-app this package depends on (no network): the block
// between its markers and nothing else, @AGENTS.md once, .mcp.json for a named
// client only, CLI-009 on a differing entry, CLI-017 on links, --check.
// Every MCP-writing case runs with the MCP door on (3.2.2 and later); the
// 'MCP door off' cases cover 3.2.1 (D56).

import { spawnSync } from 'node:child_process';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { run } from '../src/cli.js';
import { agentsCommand, type AgentsData } from '../src/commands/agents.js';
import { createAppBin, TEMPLATES } from '../src/commands/new.js';
import { absoluteBin, BLOCK_END, mergeBlock, renderBlock } from '../src/core/agents.js';
import { CliRefusal } from '../src/core/codes.js';
import { ownPackageDir, ownVersion } from '../src/core/versions.js';
import { LIMITS, checkBlock } from '../scripts/check-block.mjs';

const door = vi.hoisted(() => ({ on: true }));
vi.mock('../src/core/release.js', () => ({ MCP_DOOR: true, mcpDoor: () => door.on }));

const CLI = ownVersion();
const BLOCK = renderBlock(CLI);
const work = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'forma-cli-agents-')));
afterAll(() => rmSync(work, { recursive: true, force: true }));

const GIT_ENV = {
  GIT_AUTHOR_NAME: 'forma-cli-test',
  GIT_AUTHOR_EMAIL: 'forma-cli-test@example.invalid',
  GIT_COMMITTER_NAME: 'forma-cli-test',
  GIT_COMMITTER_EMAIL: 'forma-cli-test@example.invalid',
};

let count = 0;
/** A fresh app from the pinned create-app, in its own folder. */
function scaffold(template: (typeof TEMPLATES)[number] = 'minimal'): string {
  const parent = path.join(work, String(count++));
  mkdirSync(parent);
  const r = spawnSync(process.execPath, [createAppBin(), 'app', '--template', template], {
    cwd: parent,
    env: { ...process.env, ...GIT_ENV },
    encoding: 'utf8',
    timeout: 60_000,
  });
  if (r.status !== 0) throw new Error(`create-app failed: ${r.stderr}`);
  return path.join(parent, 'app');
}

type Args = { client?: 'claude' | 'codex' | 'claude-desktop'; skill?: boolean; check?: boolean };
function agents(root: string, args: Args = {}): { exit: number; data: AgentsData } {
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

const read = (root: string, rel: string) => readFileSync(path.join(root, rel), 'utf8');
const states = (data: AgentsData) => data.files.map((f) => `${f.path}:${f.state}:${f.written ? 'w' : '-'}`);

const ROOT_ENTRY = { command: 'node', args: ['admin/node_modules/@getforma/cli/bin/forma.js', 'mcp'] };
const ADMIN_ENTRY = { command: 'node', args: ['node_modules/@getforma/cli/bin/forma.js', 'mcp'] };

describe('forma agents on the three templates', () => {
  it('BB-207: agents and info give a usable install line before a first install without a lockfile', async () => {
    const root = scaffold();
    const admin = path.join(root, 'admin');
    rmSync(path.join(admin, 'package-lock.json'));
    const manifest = JSON.parse(read(root, 'admin/package.json'));
    manifest.devDependencies['@getforma/cli'] = CLI;
    writeFileSync(path.join(admin, 'package.json'), JSON.stringify(manifest));

    let output = '';
    const stdout = { write: (s: string) => (output += s) };
    expect(await run(['info', '--json'], { cwd: admin, reexec: false, stdout })).toBe(3);
    expect.soft(JSON.parse(output)).toMatchObject({ code: 'CLI-003', next: ['npm install'] });
    expect(agents(root).data.next).toContain('npm --prefix admin install');
  });

  for (const template of TEMPLATES) {
    it(`${template}: writes the block and @AGENTS.md, a second run is a no-op, unnamed clients get nothing`, () => {
      const root = scaffold(template);
      const first = agents(root);
      expect(first.exit).toBe(0);
      expect(states(first.data)).toEqual(['AGENTS.md:missing:w', 'CLAUDE.md:missing:w']);
      expect(read(root, 'AGENTS.md')).toBe(`${BLOCK}\n`);
      expect(read(root, 'CLAUDE.md')).toBe('@AGENTS.md\n');
      for (const rel of ['.mcp.json', 'admin/.mcp.json', '.claude', '.cursor', '.vscode', '.codex']) expect(existsSync(path.join(root, rel)), rel).toBe(false);

      const before = [read(root, 'AGENTS.md'), read(root, 'CLAUDE.md')];
      const second = agents(root);
      expect(second.exit).toBe(0);
      expect(states(second.data)).toEqual(['AGENTS.md:current:-', 'CLAUDE.md:current:-']);
      expect([read(root, 'AGENTS.md'), read(root, 'CLAUDE.md')]).toEqual(before);
    });

    it(`${template}: --client claude writes .mcp.json at the root and in admin/, and is idempotent`, () => {
      const root = scaffold(template);
      const { exit, data } = agents(root, { client: 'claude' });
      expect(exit).toBe(0);
      expect(states(data)).toEqual(['AGENTS.md:missing:w', 'CLAUDE.md:missing:w', '.mcp.json:missing:w', 'admin/.mcp.json:missing:w']);
      expect(JSON.parse(read(root, '.mcp.json'))).toEqual({ mcpServers: { 'forma-stack': ROOT_ENTRY } });
      expect(JSON.parse(read(root, 'admin/.mcp.json'))).toEqual({ mcpServers: { 'forma-stack': ADMIN_ENTRY } });
      expect(data.steps[0]).toMatch(/approve it/);
      expect(data.entry).toBeNull();
      const again = agents(root, { client: 'claude' });
      expect(again.data.files.every((f) => f.state === 'current' && !f.written)).toBe(true);
      expect(agents(root, { client: 'claude', check: true }).exit).toBe(0);
    });
  }
});

describe('forma agents: the block', () => {
  it('keeps every byte outside the markers when it adds, refreshes or leaves the block', () => {
    const root = scaffold();
    const head = '# My app\n\nHouse rules stay here.\n';
    writeFileSync(path.join(root, 'AGENTS.md'), head);
    expect(agents(root).data.files[0].state).toBe('missing');
    expect(read(root, 'AGENTS.md')).toBe(`${head}\n${BLOCK}\n`);

    // An older stamp, edited text inside the block and a tail after it.
    const tail = '\n## After the block\nmine\n';
    const stale = `${head}\n${BLOCK.replace(` cli=${CLI} -->`, ' cli=3.2.0 -->').replace('## 3. Loop', '## 3. Loop (edited)')}${tail}`;
    writeFileSync(path.join(root, 'AGENTS.md'), stale);
    const check = agents(root, { check: true });
    expect(check.exit).toBe(2);
    expect(check.data.ok).toBe(false);
    expect(check.data.files[0]).toMatchObject({ path: 'AGENTS.md', state: 'stale', written: false });
    expect(check.data.files[0].detail).toBe(`stamped 3.2.0 cli=3.2.0, this CLI writes 3.2.0 cli=${CLI}`);
    expect(check.data.next).toEqual([`npx -y @getforma/cli@${CLI} agents`]);
    expect(read(root, 'AGENTS.md')).toBe(stale);

    const { data } = agents(root);
    expect(data.files[0]).toMatchObject({ state: 'stale', written: true });
    expect(read(root, 'AGENTS.md')).toBe(`${head}\n${BLOCK}${tail}`);
    expect(agents(root, { check: true }).exit).toBe(0);

    // Same stamp, different text.
    writeFileSync(path.join(root, 'AGENTS.md'), `${head}\n${BLOCK.replace('## 4. Done rule', '## 4. Done')}${tail}`);
    expect(agents(root, { check: true }).data.files[0].detail).toBe('text differs');
  });

  it('keeps CRLF line endings outside and inside the block', () => {
    const existing = 'A\r\nB\r\n';
    const merged = mergeBlock(existing, BLOCK);
    expect(merged.text).toBe(`A\r\nB\r\n\r\n${BLOCK.replace(/\n/g, '\r\n')}\r\n`);
    expect(mergeBlock(merged.text, BLOCK)).toEqual({ text: merged.text, state: 'current' });
  });

  it('refuses two BEGIN markers, or an END before BEGIN, with CLI-004 and writes nothing', () => {
    const root = scaffold();
    const twice = `${BLOCK}\n\n${BLOCK}\n`;
    writeFileSync(path.join(root, 'AGENTS.md'), twice);
    const err = refusal(() => agents(root));
    expect(err.code).toBe('CLI-004');
    expect(read(root, 'AGENTS.md')).toBe(twice);
    expect(existsSync(path.join(root, 'CLAUDE.md'))).toBe(false);
    expect(() => mergeBlock('<!-- END:forma-agent-rules -->\n<!-- BEGIN:forma-agent-rules 3.2.0 cli=3.2.1 -->\n', BLOCK)).toThrow(CliRefusal);
  });

  it('writes a block that passes check-block.mjs, within 4,800 characters', () => {
    const root = scaffold();
    agents(root);
    const slugs = JSON.parse(readFileSync(path.join(ownPackageDir(), 'templates', 'docs-slugs.json'), 'utf8')).bundle;
    const result = checkBlock(read(root, 'AGENTS.md'), { v0: false, slugs, cliVersion: CLI });
    expect(result.problems).toEqual([]);
    expect(result.stats.chars).toBeLessThanOrEqual(LIMITS.block);
  });
});

describe('forma agents: CLAUDE.md', () => {
  it('gains @AGENTS.md once, after the existing text, and nothing else', () => {
    const root = scaffold();
    writeFileSync(path.join(root, 'CLAUDE.md'), 'Project notes');
    agents(root);
    expect(read(root, 'CLAUDE.md')).toBe('Project notes\n@AGENTS.md\n');
    agents(root);
    expect(read(root, 'CLAUDE.md')).toBe('Project notes\n@AGENTS.md\n');

    writeFileSync(path.join(root, 'CLAUDE.md'), '# Notes\n@AGENTS.md\nmore\n');
    expect(agents(root).data.files[1]).toMatchObject({ path: 'CLAUDE.md', state: 'current', written: false });
    expect(read(root, 'CLAUDE.md')).toBe('# Notes\n@AGENTS.md\nmore\n');
  });
});

describe('forma agents: client configs', () => {
  it('merges only the forma-stack key into an existing .mcp.json, keeping the other servers and keys', () => {
    const root = scaffold();
    const existing = { extra: 1, mcpServers: { other: { command: 'x', args: ['y'] } } };
    writeFileSync(path.join(root, '.mcp.json'), `${JSON.stringify(existing, null, 4)}\n`);
    agents(root, { client: 'claude' });
    const text = read(root, '.mcp.json');
    expect(JSON.parse(text)).toEqual({ extra: 1, mcpServers: { other: { command: 'x', args: ['y'] }, 'forma-stack': ROOT_ENTRY } });
    expect(text).toContain('\n    "extra": 1');
    // An entry claude mcp add would write for the same launch is ours.
    writeFileSync(
      path.join(root, 'admin', '.mcp.json'),
      JSON.stringify({ mcpServers: { 'forma-stack': { type: 'stdio', ...ADMIN_ENTRY, env: {} } } }),
    );
    expect(agents(root, { client: 'claude', check: true }).exit).toBe(0);
  });

  it('refuses a differing forma-stack entry with CLI-009 (exit 2) and writes nothing', () => {
    const root = scaffold();
    const theirs = JSON.stringify({ mcpServers: { 'forma-stack': { command: 'npx', args: ['forma', 'mcp'] } } });
    writeFileSync(path.join(root, 'admin', '.mcp.json'), theirs);
    const err = refusal(() => agents(root, { client: 'claude' }));
    expect(err.code).toBe('CLI-009');
    expect(err.exit).toBe(2);
    expect(err.next[0]).toContain('Merge by hand');
    expect(read(root, 'admin/.mcp.json')).toBe(theirs);
    for (const rel of ['AGENTS.md', 'CLAUDE.md', '.mcp.json']) expect(existsSync(path.join(root, rel)), rel).toBe(false);
    writeFileSync(path.join(root, 'admin', '.mcp.json'), '{ not json');
    expect(refusal(() => agents(root, { client: 'claude' })).code).toBe('CLI-009');
  });

  it('codex and claude-desktop: no config written, an opt-in entry with the absolute bin path', () => {
    const root = scaffold();
    const bin = absoluteBin(realpathSync.native(root));
    expect(path.isAbsolute(bin)).toBe(true);
    for (const client of ['codex', 'claude-desktop'] as const) {
      const { exit, data } = agents(root, { client });
      expect(exit).toBe(0);
      expect(data.files.map((f) => f.path)).toEqual(['AGENTS.md', 'CLAUDE.md']);
      expect(data.entry?.client).toBe(client);
      expect(data.entry?.text).toContain(JSON.stringify(bin));
      expect(data.steps[0]).toMatch(/user-level, so forma writes none/);
    }
    expect(agents(root, { client: 'codex' }).data.entry?.text).toBe(
      `[mcp_servers.forma-stack]\ncommand = "node"\nargs = [${JSON.stringify(bin)}, "mcp"]`,
    );
    for (const rel of ['.mcp.json', 'admin/.mcp.json', '.codex']) expect(existsSync(path.join(root, rel)), rel).toBe(false);
  });

  it('--skill copies the bundled skill for claude once, and refuses to overwrite a differing copy', () => {
    const root = scaffold();
    agents(root, { client: 'claude', skill: true });
    const shipped = readFileSync(path.join(ownPackageDir(), 'skills', 'forma-stack', 'SKILL.md'), 'utf8');
    expect(read(root, '.claude/skills/forma-stack/SKILL.md')).toBe(shipped);
    expect(agents(root, { client: 'claude', skill: true, check: true }).exit).toBe(0);
    writeFileSync(path.join(root, '.claude/skills/forma-stack/SKILL.md'), 'mine\n');
    const err = refusal(() => agents(root, { client: 'claude', skill: true }));
    expect(err.code).toBe('CLI-009');
    expect(err.message).toMatch(/differs from the forma-stack skill/);
    expect(read(root, '.claude/skills/forma-stack/SKILL.md')).toBe('mine\n');
  });
});

describe('forma agents: unsafe targets', () => {
  const linkOk = (() => {
    try {
      const d = mkdtempSync(path.join(tmpdir(), 'forma-cli-link-'));
      symlinkSync(path.join(d, 'x'), path.join(d, 'y'));
      rmSync(d, { recursive: true, force: true });
      return true;
    } catch {
      return false;
    }
  })();

  it.skipIf(!linkOk)('refuses a symlinked AGENTS.md, .mcp.json or skill folder with CLI-017, writing nothing through it', () => {
    const root = scaffold();
    const outside = path.join(work, `outside-${count++}.md`);
    writeFileSync(outside, 'outside\n');
    symlinkSync(outside, path.join(root, 'AGENTS.md'));
    const err = refusal(() => agents(root));
    expect(err.code).toBe('CLI-017');
    expect(err.exit).toBe(2);
    expect(err.next[0]).toContain('AGENTS.md');
    expect(readFileSync(outside, 'utf8')).toBe('outside\n');
    expect(existsSync(path.join(root, 'CLAUDE.md'))).toBe(false);

    const root2 = scaffold();
    symlinkSync(outside, path.join(root2, '.mcp.json'));
    expect(refusal(() => agents(root2, { client: 'claude' })).code).toBe('CLI-017');
    expect(readFileSync(outside, 'utf8')).toBe('outside\n');

    const root3 = scaffold();
    const elsewhere = path.join(work, `elsewhere-${count++}`);
    mkdirSync(elsewhere);
    symlinkSync(elsewhere, path.join(root3, '.claude'), 'dir');
    expect(refusal(() => agents(root3, { client: 'claude', skill: true })).code).toBe('CLI-017');
    expect(existsSync(path.join(elsewhere, 'skills'))).toBe(false);
  });

  it('refuses a hard-linked CLAUDE.md (nlink 2) with CLI-017', () => {
    const root = scaffold();
    const other = path.join(work, `hard-${count++}.md`);
    writeFileSync(other, 'shared\n');
    linkSync(other, path.join(root, 'CLAUDE.md'));
    expect(refusal(() => agents(root)).code).toBe('CLI-017');
    expect(readFileSync(other, 'utf8')).toBe('shared\n');
    expect(existsSync(path.join(root, 'AGENTS.md'))).toBe(false);
  });
});

describe('forma agents: --check and the door', () => {
  it('--check writes nothing: exit 2 when missing, 0 when current, 2 when a named client is missing', () => {
    const root = scaffold();
    const missing = agents(root, { check: true });
    expect(missing.exit).toBe(2);
    expect(states(missing.data)).toEqual(['AGENTS.md:missing:-', 'CLAUDE.md:missing:-']);
    expect(existsSync(path.join(root, 'AGENTS.md'))).toBe(false);
    agents(root);
    expect(agents(root, { check: true }).exit).toBe(0);
    // The app has the CLI: the line runs that one (BB-314).
    mkdirSync(path.join(root, 'admin', 'node_modules', '@getforma', 'cli', 'bin'), { recursive: true });
    writeFileSync(path.join(root, 'admin', 'node_modules', '@getforma', 'cli', 'bin', 'forma.js'), '');
    const noClient = agents(root, { client: 'claude', check: true });
    expect(noClient.exit).toBe(2);
    expect(noClient.data.next[0]).toBe('cd admin && npx --offline --no-install @getforma/cli agents --client claude');
    expect(agents(path.join(root, 'admin'), { client: 'claude', check: true }).data.next[0]).toBe('npx --offline --no-install @getforma/cli agents --client claude');
    expect(existsSync(path.join(root, '.mcp.json'))).toBe(false);
  });

  it('prints root-relative paths, exits 2 on --check when stale, and refuses --skill without --client', async () => {
    const root = scaffold();
    let out = '';
    let err = '';
    const io = { stdout: { write: (s: string) => (out += s) }, stderr: { write: (s: string) => (err += s) } };
    expect(await run(['agents', '--client', 'claude'], { cwd: path.join(root, 'admin'), env: {}, reexec: false, ...io })).toBe(0);
    expect(out).toContain('  written   AGENTS.md\n');
    expect(out).toContain('  written   admin/.mcp.json\n');
    expect(out).not.toContain(root);
    out = '';
    writeFileSync(path.join(root, 'AGENTS.md'), read(root, 'AGENTS.md').replace(`cli=${CLI}`, 'cli=3.2.0'));
    expect(await run(['agents', '--check', '--json'], { cwd: root, env: {}, reexec: false, ...io })).toBe(2);
    expect(JSON.parse(out)).toMatchObject({ schema: 'forma-agents/1', ok: false, check: true });
    expect(await run(['agents', '--skill'], { cwd: root, env: {}, reexec: false, ...io })).toBe(2);
    expect(err).toContain('--client');
  });

  it('refuses an app that pins another Forma minor with CLI-001', () => {
    const root = scaffold();
    const pkgFile = path.join(root, 'admin', 'package.json');
    writeFileSync(pkgFile, readFileSync(pkgFile, 'utf8').replace(/"@getforma\/core": "[^"]+"/, '"@getforma/core": "3.3.0"'));
    expect(refusal(() => agents(root)).code).toBe('CLI-001');
    expect(existsSync(path.join(root, 'AGENTS.md'))).toBe(false);
  });
});

describe('forma agents: a v0 region (Appendix A)', () => {
  it('reports a v0 block as stale, then replaces it in place with the 3.2.1 block, keeping the bytes outside', () => {
    const v0 = readFileSync(path.join(ownPackageDir(), 'templates', 'agents-block.v0.md'), 'utf8').replace(/\r\n/g, '\n').trimEnd();
    expect(v0.split('\n')[0]).toBe('<!-- BEGIN:forma-agent-rules 3.2.0 v0 -->');
    expect(v0.endsWith(BLOCK_END)).toBe(true);
    const root = scaffold();
    const head = '# Shop\n\nOur own notes come first.\n\n';
    const tail = '\n\n## Team rules\nKeep PRs small.\n';
    writeFileSync(path.join(root, 'AGENTS.md'), `${head}${v0}${tail}`);

    const check = agents(root, { check: true });
    expect(check.exit).toBe(2);
    expect(check.data.files[0]).toMatchObject({ path: 'AGENTS.md', state: 'stale', written: false });
    expect(check.data.files[0].detail).toBe(`stamped 3.2.0 v0, this CLI writes 3.2.0 cli=${CLI}`);
    expect(read(root, 'AGENTS.md')).toBe(`${head}${v0}${tail}`);

    const { exit, data } = agents(root);
    expect(exit).toBe(0);
    expect(data.files[0]).toMatchObject({ path: 'AGENTS.md', state: 'stale', written: true });
    const after = read(root, 'AGENTS.md');
    expect(after).toBe(`${head}${BLOCK}${tail}`);
    expect(after.startsWith(head)).toBe(true);
    expect(after.endsWith(tail)).toBe(true);
    expect(after).not.toContain(' v0 -->');
    expect(agents(root, { check: true }).exit).toBe(0);
  });
});

describe('forma agents: MCP door off (3.2.1, D56)', () => {
  beforeEach(() => {
    door.on = false;
  });
  afterEach(() => {
    door.on = true;
  });

  it('ships with MCP_DOOR true (3.2.2)', async () => {
    const actual = await vi.importActual<typeof import('../src/core/release.js')>('../src/core/release.js');
    expect(actual.MCP_DOOR).toBe(true);
    expect(actual.mcpDoor()).toBe(true);
  });

  it('--client claude --skill writes the block, the import and the skill, and no .mcp.json', () => {
    const root = scaffold();
    const { exit, data } = agents(root, { client: 'claude', skill: true });
    expect(exit).toBe(0);
    const paths = data.files.map((f) => f.path);
    expect(paths.slice(0, 2)).toEqual(['AGENTS.md', 'CLAUDE.md']);
    expect(paths.slice(2).every((p) => p.startsWith('.claude/skills/forma-stack/'))).toBe(true);
    expect(paths).toContain('.claude/skills/forma-stack/SKILL.md');
    expect(data.files.every((f) => f.written)).toBe(true);
    expect(read(root, 'AGENTS.md')).toBe(`${BLOCK}\n`);
    expect(read(root, 'CLAUDE.md')).toBe('@AGENTS.md\n');
    for (const rel of ['.mcp.json', 'admin/.mcp.json']) expect(existsSync(path.join(root, rel)), rel).toBe(false);
    expect(data.entry).toBeNull();
    expect(data.steps).toHaveLength(1);
    expect(data.steps[0]).toMatch(/MCP server arrives in 3\.2\.2/);
    expect(data.steps[0]).not.toMatch(/approve|\.mcp\.json/);
  });

  it('--check with --client claude does not require .mcp.json', () => {
    const root = scaffold();
    agents(root, { client: 'claude' });
    const check = agents(root, { client: 'claude', check: true });
    expect(check.exit).toBe(0);
    expect(states(check.data)).toEqual(['AGENTS.md:current:-', 'CLAUDE.md:current:-']);
    expect(check.data.next.some((l) => l.includes('@getforma/cli agents'))).toBe(false);
    expect(existsSync(path.join(root, '.mcp.json'))).toBe(false);
  });

  it('codex and claude-desktop: no opt-in entry, and a step saying MCP arrives in 3.2.2', async () => {
    const root = scaffold();
    for (const client of ['codex', 'claude-desktop'] as const) {
      const { exit, data } = agents(root, { client });
      expect(exit).toBe(0);
      expect(data.files.map((f) => f.path)).toEqual(['AGENTS.md', 'CLAUDE.md']);
      expect(data.entry).toBeNull();
      expect(data.steps).toHaveLength(1);
      expect(data.steps[0]).toMatch(/MCP server arrives in 3\.2\.2/);
      expect(data.steps[0]).not.toMatch(/opt-in|mcp_servers|mcpServers/);
    }
    let out = '';
    const io = { stdout: { write: (s: string) => (out += s) }, stderr: { write: (s: string) => (out += s) } };
    expect(await run(['agents', '--client', 'codex'], { cwd: root, env: {}, reexec: false, ...io })).toBe(0);
    expect(out).toContain('3.2.2');
    expect(out).not.toMatch(/mcp_servers|forma\.js", "mcp"|opt-in/);
    for (const rel of ['.mcp.json', 'admin/.mcp.json', '.codex']) expect(existsSync(path.join(root, rel)), rel).toBe(false);
  });
});

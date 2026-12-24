// BB-244 (3.2.4 bug hunt, round 1, C.2): after a CLI upgrade, forma agents
// --client X and its --check said "current" and nothing of the forma-stack skill
// copy that the older release had written, which tells the agent to install that
// older CLI. The copy is now looked at whenever its client is named. One that
// names another CLI version is stale: --check says so and exits 2, and the
// writing form names it and gives CLI-009's step. forma overwrites none of them.

import { mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { agentsCommand, type AgentsData } from '../../src/commands/agents.js';
import type { Client } from '../../src/core/agents.js';
import { makeStack, tempDir, write } from '../fixtures.js';
import { forma } from '../scaffold-app.js';
import { CLI } from './r3-verify-app.js';

const WHERE = { claude: '.claude/skills/forma-stack', codex: '.agents/skills/forma-stack', cursor: '.agents/skills/forma-stack', vscode: '.github/skills/forma-stack' };
const COPY = `${WHERE.claude}/SKILL.md`;

type Args = { client?: Client; skill?: boolean; check?: boolean };
const agents = (root: string, args: Args) => agentsCommand.run(args, { cwd: root, cliVersion: CLI }) as { exit: number; data: AgentsData };
const read = (root: string, rel: string) => readFileSync(path.join(root, rel), 'utf8');

/** An app set up for `client` with its skill, the copy then as `edit` leaves it. */
function app(client: keyof typeof WHERE, edit: (text: string) => string): { root: string; rel: string } {
  const root = makeStack(tempDir());
  write(path.join(root, 'admin', 'package.json'), JSON.stringify({ dependencies: { '@getforma/core': '=3.2.0' }, devDependencies: { '@getforma/cli': CLI } }));
  write(path.join(root, 'admin', 'node_modules', '@getforma', 'cli', 'bin', 'forma.js'), '');
  agents(root, { client, skill: true });
  const rel = `${WHERE[client]}/SKILL.md`;
  write(path.join(root, rel), edit(read(root, rel)));
  return { root, rel };
}
/** The copy as another release wrote it. */
const older = (text: string) => text.replaceAll(CLI, '3.2.0');
const edited = (text: string) => `${text}\nOur own notes.\n`;

describe('BB-244: a skill copy of another CLI release', () => {
  it.each(Object.keys(WHERE) as Array<keyof typeof WHERE>)('%s: --check calls it stale and exits 2, with --skill or without', (client) => {
    const { root, rel } = app(client, older);
    for (const skill of [false, true]) {
      const { exit, data } = agents(root, { client, skill, check: true });
      expect(exit).toBe(2);
      expect(data.ok).toBe(false);
      expect(data.files.filter((f) => f.state !== 'current')).toEqual([{ path: rel, state: 'stale', detail: expect.stringContaining('3.2.0'), written: false }]);
      // Not the line that writes the other files: it would change nothing.
      expect(data.next).toEqual([expect.stringContaining(`Merge ${rel} by hand`)]);
    }
  });

  it('the writing form keeps exit 0 and the copy, and names both the file and the step', () => {
    const { root } = app('claude', older);
    const before = read(root, COPY);
    const { exit, data } = agents(root, { client: 'claude' });
    expect(exit).toBe(0);
    expect(data.info).toEqual([expect.stringContaining(COPY)]);
    expect(data.next).toEqual([expect.stringContaining(`delete ${WHERE.claude}/ and re-run with --skill`)]);
    expect(read(root, COPY)).toBe(before);
  });

  it('with --skill, the writing form still refuses it with CLI-009, whose step ends it', () => {
    const { root } = app('claude', older);
    expect(() => agents(root, { client: 'claude', skill: true })).toThrow(expect.objectContaining({ code: 'CLI-009', next: [expect.stringContaining(`delete ${WHERE.claude}/ and re-run with --skill`)] }));
    rmSync(path.join(root, WHERE.claude), { recursive: true });
    agents(root, { client: 'claude', skill: true });
    expect(agents(root, { client: 'claude', check: true })).toMatchObject({ exit: 0, data: { ok: true, info: [], next: [] } });
  });

  it('the text form says it on the line of the file, or in an info line', async () => {
    const { root } = app('claude', older);
    const check = await forma(root, ['agents', '--client', 'claude', '--check']);
    expect(check.exit).toBe(2);
    expect(check.out).toMatch(new RegExp(`^  stale     ${COPY.replaceAll('.', '\\.')} \\(`, 'm'));
    const wrote = await forma(root, ['agents', '--client', 'claude']);
    expect(wrote.exit).toBe(0);
    expect(wrote.out).toMatch(new RegExp(`^info: ${COPY.replaceAll('.', '\\.')} `, 'm'));
  });
});

describe('BB-244: any other copy', () => {
  it('one that is current and whose own note names an older CLI is not that CLI\'s', () => {
    const { root } = app('claude', (text) => `${text}\nWe moved from @getforma/cli 3.2.3 in December.\n`);
    for (const check of [true, false]) {
      expect(agents(root, { client: 'claude', check })).toMatchObject({ exit: 0, data: { ok: true, info: [expect.not.stringContaining('3.2.3')], next: [] } });
    }
  });

  it('one that somebody edited is an info line, and --check exits 0', () => {
    const { root } = app('claude', edited);
    for (const check of [true, false]) {
      const { exit, data } = agents(root, { client: 'claude', check });
      expect(exit).toBe(0);
      expect(data).toMatchObject({ ok: true, info: [expect.stringContaining(COPY)], next: [] });
    }
  });

  it('the shipped text, with either line end, another client\'s copy, or none: nothing is said', () => {
    const shipped = app('claude', (text) => text).root;
    const crlf = app('claude', (text) => text.replace(/\r?\n/g, '\r\n')).root;
    const none = app('claude', older).root;
    rmSync(path.join(none, WHERE.claude), { recursive: true });
    const theirs = app('codex', older).root;
    agents(theirs, { client: 'claude' });
    for (const root of [shipped, crlf, none, theirs]) {
      for (const check of [true, false]) {
        const { exit, data } = agents(root, { client: 'claude', check });
        expect(exit).toBe(0);
        expect(data).toMatchObject({ info: [], next: [] });
        expect(data.files.some((f) => f.path.includes('skills'))).toBe(false);
      }
    }
    // No client named: no skill is looked for.
    expect(agents(app('claude', older).root, { check: true })).toMatchObject({ exit: 0, data: { info: [] } });
  });

  it('one that forma does not read is said to be so, and refuses nothing', () => {
    const { root } = app('claude', older);
    const folder = path.join(root, WHERE.claude);
    rmSync(folder, { recursive: true });
    const elsewhere = tempDir();
    write(path.join(elsewhere, 'SKILL.md'), older(read(app('claude', (text) => text).root, COPY)));
    symlinkSync(elsewhere, folder, 'junction');
    for (const check of [true, false]) {
      expect(agents(root, { client: 'claude', check })).toMatchObject({ exit: 0, data: { info: [expect.stringContaining(`${COPY} was not read`)], next: [] } });
    }
    rmSync(folder);
    mkdirSync(path.join(folder, 'SKILL.md'), { recursive: true });
    expect(agents(root, { client: 'claude', check: true })).toMatchObject({ exit: 0, data: { info: [expect.stringContaining(`${COPY} was not read`)] } });
  });
});

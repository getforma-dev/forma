// BB-318 (3.2.8 bug hunt, round 1, C.2): after an update of the CLI, in an app
// with the skill of the older release, forma agents --client claude --skill
// --check gave the same command without --check first. That one refuses with
// CLI-009, since forma overwrites no skill copy, and writes nothing: the block in
// AGENTS.md stayed old. The first line now writes the other files, and the
// copy's own line stands after it, as it did.

import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderBlock } from '../../src/core/agents.js';
import { makeStack, tempDir, write } from '../fixtures.js';
import { forma } from '../scaffold-app.js';
import { CLI } from './r3-verify-app.js';

const OLDER = '3.2.7';
const SKILL = { claude: '.claude/skills/forma-stack', cursor: '.agents/skills/forma-stack' };
const RUN = 'cd admin && npx --offline --no-install @getforma/cli ';

const agents = async (cwd: string, ...flags: string[]) => {
  const { exit, out, err } = await forma(cwd, ['agents', ...flags, '--json']);
  return { exit, ...(JSON.parse(out || err) as { code?: string; next: string[]; files: Array<{ path: string; state: string }> }) };
};

/** An app that the older CLI set up for `client`, with its skill, and that has this CLI now. */
async function updated(client: keyof typeof SKILL): Promise<string> {
  const root = makeStack(tempDir());
  write(path.join(root, 'admin', 'package.json'), JSON.stringify({ dependencies: { '@getforma/core': '=3.2.0' }, devDependencies: { '@getforma/cli': CLI } }));
  write(path.join(root, 'admin', 'node_modules', '@getforma', 'cli', 'bin', 'forma.js'), '');
  await agents(root, '--client', client, '--skill');
  const copy = path.join(root, SKILL[client], 'SKILL.md');
  write(copy, readFileSync(copy, 'utf8').replaceAll(CLI, OLDER));
  write(path.join(root, 'AGENTS.md'), `${renderBlock(OLDER)}\n`);
  return root;
}

describe('BB-318: forma agents --skill --check after an update of the CLI', () => {
  it.each(Object.keys(SKILL) as Array<keyof typeof SKILL>)('%s: each line works where it stands, and after them all is current', async (client) => {
    const root = await updated(client);
    const check = await agents(root, '--client', client, '--skill', '--check');
    expect(check.exit).toBe(2);
    expect(check.files.filter((f) => f.state === 'stale').map((f) => f.path)).toEqual(['AGENTS.md', `${SKILL[client]}/SKILL.md`]);
    expect(check.next).toEqual([`${RUN}agents --client ${client}`, expect.stringMatching(new RegExp(`^Merge ${SKILL[client]}/SKILL\\.md by hand .*, or delete ${SKILL[client]}/ and re-run with --skill$`))]);

    const first = check.next[0].slice(RUN.length).split(' ').slice(1);
    expect((await agents(path.join(root, 'admin'), ...first)).exit).toBe(0);
    expect(readFileSync(path.join(root, 'AGENTS.md'), 'utf8')).toContain(`cli=${CLI} -->`);
    expect((await agents(root, '--client', client, '--skill', '--check')).next).toEqual(check.next.slice(1));

    rmSync(path.join(root, SKILL[client]), { recursive: true });
    expect((await agents(root, '--client', client, '--skill')).exit).toBe(0);
    expect(await agents(root, '--client', client, '--skill', '--check')).toMatchObject({ exit: 0, next: [] });
  });

  it('control: without a copy of another release the line has --skill, and works', async () => {
    const root = await updated('claude');
    rmSync(path.join(root, SKILL.claude), { recursive: true });
    expect((await agents(root, '--client', 'claude', '--skill', '--check')).next).toEqual([`${RUN}agents --client claude --skill`]);
    expect((await agents(root, '--client', 'claude', '--skill')).exit).toBe(0);
    expect(existsSync(path.join(root, SKILL.claude, 'SKILL.md'))).toBe(true);
  });

  it('control: the same command without --check refuses as before, with its one step', async () => {
    const root = await updated('claude');
    expect(await agents(root, '--client', 'claude', '--skill')).toMatchObject({ exit: 2, code: 'CLI-009', next: [expect.stringMatching(/^Merge .* re-run with --skill$/)] });
  });
});

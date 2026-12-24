// BB-255 (3.2.5 bug hunt, round 1, C.3): a team's note in the forma-stack skill
// copy, such as "moved from @getforma/cli@3.2.4 to 3.2.5", made forma agents
// call the copy the skill of 3.2.4, and --check exit 2, though both of its
// install commands pin this CLI. Only install commands count now: a pinned CLI
// behind npm, npx, pnpm, yarn or bunx in the same command. One old command still
// makes the copy stale.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeStack, tempDir, write } from '../fixtures.js';
import { forma } from '../scaffold-app.js';
import { CLI } from './r3-verify-app.js';

const COPY = '.claude/skills/forma-stack/SKILL.md';
const OLD = '3.2.4';

/** An app set up for Claude Code with the skill that this CLI ships, and `more` under it. */
async function withCopy(more: string): Promise<string> {
  const root = makeStack(tempDir());
  write(path.join(root, 'admin', 'package.json'), JSON.stringify({ dependencies: { '@getforma/core': '=3.2.0' }, devDependencies: { '@getforma/cli': CLI } }));
  write(path.join(root, 'admin', 'node_modules', '@getforma', 'cli', 'bin', 'forma.js'), '');
  expect((await forma(root, ['agents', '--client', 'claude', '--skill'])).exit).toBe(0);
  write(path.join(root, COPY), `${readFileSync(path.join(root, COPY), 'utf8')}\n${more}\n`);
  return root;
}
const agents = async (root: string, ...flags: string[]) => {
  const { exit, out } = await forma(root, ['agents', '--client', 'claude', ...flags, '--json']);
  return { exit, answer: JSON.parse(out) };
};

describe('BB-255: a note that mentions an older CLI', () => {
  it.each([
    [`2026-12-24: moved from @getforma/cli@${OLD} to ${CLI}.`],
    [`The other app (billing) is still on @getforma/cli@${OLD}.`],
    [`We use npm; that app is on @getforma/cli@${OLD}.`],
    [`Done with npm on Monday, from @getforma/cli@${OLD}.`],
    [`Run \`npm ci\` after the move from \`@getforma/cli@${OLD}\`.`],
    [`| npm | @getforma/cli@${OLD} |`],
    [`npm view @getforma/cli@${OLD} version`],
    [`npm i -D -E @getforma/cli@${CLI} # it was @getforma/cli@${OLD}`],
  ])('%s: the copy is this CLI\'s, edited', async (note) => {
    const root = await withCopy(note);
    for (const flags of [['--check'], []]) {
      const { exit, answer } = await agents(root, ...flags);
      expect(exit).toBe(0);
      expect(answer).toMatchObject({ ok: true, next: [], info: [`${COPY} differs from the forma-stack skill this CLI ships; forma left it as it is`] });
    }
  });
});

describe('BB-255: one old install command', () => {
  it.each([
    [`npm i -D -E @getforma/cli@${OLD}`],
    [`Then: \`cd admin && npm --prefix . install --save-dev "@getforma/cli@${OLD}"\``],
    [`| Update | \`npm ci && npx -y @getforma/cli@${OLD} agents\` |`],
    [`npx --yes --package=@getforma/cli@${OLD} forma check`],
    [`npm exec --yes -- @getforma/cli@${OLD} check`],
    [`npx @getforma/cli@${OLD} info`],
    [`pnpm --filter admin add -D typescript @getforma/cli@${OLD}`],
    [`pnpm dlx @getforma/cli@${OLD} info`],
    [`yarn workspace admin add -D @getforma/cli@${OLD}`],
    [`bunx @getforma/cli@${OLD}-rc.1 info`],
  ])('%s: the copy is stale', async (command) => {
    const root = await withCopy(command);
    const { exit, answer } = await agents(root, '--check');
    expect(exit).toBe(2);
    expect(answer.files.filter((f: { state: string }) => f.state !== 'current')).toEqual([{ path: COPY, state: 'stale', detail: expect.stringContaining(OLD), written: false }]);
    expect((await agents(root)).answer.info).toEqual([expect.stringContaining(`${COPY} is the skill of @getforma/cli ${OLD}`)]);
  });
});

// BB-270 (3.2.6 bug hunt, C.5): after the README's own step, --docs-only after
// mcp in the client's entry, forma agents --client claude refused that entry
// (CLI-009), left the rules stale, and its one next line took the flag away.
// Such an entry is forma's own: it is current, no byte of its file changes, and
// the rest is refreshed. Every other difference stays CLI-009.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { agentsCommand, type AgentsData } from '../../src/commands/agents.js';
import { clientConfigs, renderBlock } from '../../src/core/agents.js';
import { makeStack, tempDir, write } from '../fixtures.js';
import { CLI } from './r3-verify-app.js';

const agents = (cwd: string, check = false) => agentsCommand.run({ client: 'claude', check }, { cwd, cliVersion: CLI }) as { exit: number; data: AgentsData };
const states = (data: AgentsData) => Object.fromEntries(data.files.map((file) => [file.path, file.state]));

/** An app with rules of an older CLI, whose entries for claude have the arguments that `args` makes of forma's own. */
function app(args: (own: string[]) => string[]): { root: string; texts: Array<[string, string]> } {
  const root = makeStack(tempDir());
  write(path.join(root, 'AGENTS.md'), `${renderBlock('3.2.4')}\n`);
  const texts = clientConfigs('claude').map(({ rel, entry }): [string, string] => [
    rel,
    // Laid out by hand, so that a file written again would differ.
    `{ "mcpServers": {"forma-stack":{"command": "node",  "args": ${JSON.stringify(args([...entry.args]))}} } }`,
  ]);
  for (const [rel, text] of texts) write(path.join(root, rel), text);
  return { root, texts };
}

describe('BB-270: a forma-stack entry with --docs-only', () => {
  it('is unchanged, and the rules are refreshed', () => {
    const { root, texts } = app((own) => [...own, '--docs-only']);
    const check = agents(root, true);
    expect(check.exit).toBe(2);
    expect(states(check.data)).toMatchObject({ 'AGENTS.md': 'stale', '.mcp.json': 'current', 'admin/.mcp.json': 'current' });
    expect(agents(root).exit).toBe(0);
    expect(readFileSync(path.join(root, 'AGENTS.md'), 'utf8')).toContain(`cli=${CLI}`);
    for (const [rel, text] of texts) expect(readFileSync(path.join(root, rel), 'utf8')).toBe(text);
    expect(agents(root, true).exit).toBe(0);
  });

  it.each<[string, (own: string[]) => string[]]>([
    ['the flag before mcp', ([bin, mcp]) => [bin, '--docs-only', mcp]],
    ['the flag twice', (own) => [...own, '--docs-only', '--docs-only']],
    ['another flag', (own) => [...own, '--app-root=/x']],
    ['another CLI with the flag', ([, mcp]) => ['other/forma.js', mcp, '--docs-only']],
  ])('%s: CLI-009, and nothing is written', (_name, args) => {
    const { root } = app(args);
    expect(() => agents(root)).toThrow(expect.objectContaining({ code: 'CLI-009' }));
    expect(readFileSync(path.join(root, 'AGENTS.md'), 'utf8')).toContain('cli=3.2.4');
  });
});

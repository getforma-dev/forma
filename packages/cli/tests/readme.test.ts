// The README ships in the tarball, so its opening is for a user of this
// version (BB-087): what the CLI is, the install line, the commands this
// version ships, the done command and the exit statuses. It is checked against
// the command table and package.json, so it cannot fall behind them again.
// Maintainer notes (plan steps, decision numbers, source paths, the release
// state) live under "## Development".

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { COMMANDS } from '../src/cli.js';
import { MCP_DOOR } from '../src/core/release.js';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), 'utf8');
const README = read('README.md');
const PKG = JSON.parse(read('package.json')) as { version: string; private?: boolean; engines: { node: string } };

/** The text of the `## <title>` section, up to the next `## ` heading. */
function section(title: string): string {
  const parts = README.split(/^## /m);
  const found = parts.find((p) => p.startsWith(`${title}\n`));
  expect(found, `a "## ${title}" section`).toBeDefined();
  return found!;
}

/** Everything a user reads first: the README up to "## Development". */
function opening(): string {
  const at = README.indexOf('\n## Development\n');
  expect(at, 'a "## Development" section').toBeGreaterThan(0);
  return README.slice(0, at);
}

/** The lines of the first fenced block of a section. */
function firstBlock(text: string): string[] {
  const m = /```sh\n([\s\S]*?)\n```/.exec(text);
  expect(m, 'a ```sh block').not.toBeNull();
  return m![1].split('\n');
}

describe('README: the opening is for a user of this version (BB-087)', () => {
  it('names every command of the command table in its Commands block', () => {
    const lines = firstBlock(section('Commands'));
    for (const { name } of COMMANDS) {
      const line = lines.find((l) => new RegExp(`^forma ${name}( |$)`).test(l));
      expect(line, `a line that starts with "forma ${name}"`).toBeDefined();
      // 3.2.1 ships the CLI door only (D56): the MCP line says which version turns it on.
      if (name === 'mcp' && !MCP_DOOR) expect(line).toContain('from 3.2.2');
    }
    // And no command the table does not hold.
    const known = new Set(COMMANDS.map((c) => c.name));
    for (const l of lines) {
      const named = /^forma ([a-z]+)/.exec(l)?.[1];
      if (named !== undefined) expect(known.has(named), l).toBe(true);
    }
  });

  it('describes no command as coming later', () => {
    expect(README).not.toContain('in later steps');
    expect(opening()).not.toMatch(/\b(not yet|coming soon|follow-up change)\b/i);
  });

  it('says "Unreleased" only while package.json is private, and never in the opening', () => {
    if (/unreleased/i.test(README)) expect(PKG.private, 'README says Unreleased').toBe(true);
    expect(opening()).not.toMatch(/unreleased|marked `?private/i);
    expect(opening()).not.toContain('on npm yet');
  });

  it('gives the install line for admin/, with this version, and the two ways to run the tool', () => {
    const install = section('Install');
    expect(install).toContain('`admin/`');
    expect(firstBlock(install)).toContain(`npm i -D -E @getforma/cli@${PKG.version}`);
    expect(install).toContain('npx --offline --no-install @getforma/cli <command>');
    expect(install).toContain('node admin/node_modules/@getforma/cli/bin/forma.js <command>');
    expect(install).toContain(`npx -y @getforma/cli@${PKG.version} new`);
    expect(install).toContain(`Node.js ${/\d+/.exec(PKG.engines.node)![0]}`);
  });

  it('gives the done command and the exit statuses', () => {
    const text = opening();
    expect(text).toMatch(/npx --offline --no-install @getforma\/cli verify full` exits 0/);
    expect(text).toContain('A clean `forma check` is not done');
    const exits = section('Exit statuses');
    for (const part of ['| 0 |', '| 1 |', '| 2 |', '| 3 |', 'refusal', 'environment']) expect(exits, part).toContain(part);
  });

  it('documents the help command offered for scaffold in docs-only mode', () => {
    const guide = section('Adding a page or an island');
    expect(guide).toContain('--docs-only');
    expect(guide).toContain('add --help');
  });

  it('keeps maintainer notes under Development: no plan step, decision number or source path before it', () => {
    const text = opening();
    expect(text).not.toMatch(/\(steps? \d/);
    expect(text).not.toMatch(/\bplan step\b/);
    expect(text).not.toMatch(/\bD\d{2}[a-z]?\b/);
    expect(text).not.toMatch(/src\/(core|commands)\//);
    const dev = README.slice(README.indexOf('\n## Development\n'));
    expect(dev).toContain('npm run test:slow');
  });
});

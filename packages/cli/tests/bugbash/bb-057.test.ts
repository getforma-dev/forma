// BB-057 (bug bash stage 1 round 2, T2.15): `forma agents` in a TS-only
// package refused, rightly, with CLI-003 "forma agents needs a Forma Stack
// app", and then offered the catalogue's default next line, `npm ci`, which
// belongs to the "no install" half of the code and cannot clear this refusal.
// Every CLI-003 site names its own next line, so the default never stands in
// for one that does not fit.

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.js';
import { agentsCommand } from '../../src/commands/agents.js';
import { CliRefusal, CODES } from '../../src/core/codes.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeTsOnly, tempDir } from '../fixtures.js';

const SRC = fileURLToPath(new URL('../../src', import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sourceFiles(path.join(dir, e.name)) : e.name.endsWith('.ts') ? [path.join(dir, e.name)] : []));
}

/** The arguments of a call that opens at `open` (the index after its `(`), split at top-level commas. */
function callArguments(source: string, open: number): string[] {
  const args: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = open;
  for (let i = open; i < source.length; i++) {
    const c = source[i];
    if (quote !== null) {
      if (c === '\\') i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') quote = c;
    else if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') {
      if (depth === 0) {
        const last = source.slice(start, i).trim();
        if (last !== '') args.push(last);
        return args;
      }
      depth--;
    } else if (c === ',' && depth === 0) {
      args.push(source.slice(start, i).trim());
      start = i + 1;
    }
  }
  throw new Error('unclosed call');
}

describe('BB-057: forma agents outside a Forma Stack app', () => {
  it('in a TS-only package: CLI-003, exit 3, and one next line that is not `npm ci`', async () => {
    const cwd = makeTsOnly(tempDir());
    let out = '';
    const exit = await run(['--json', 'agents', '--check'], { cwd, env: {}, reexec: false, stdout: { write: (s: string) => (out += s) }, stderr: { write: () => true } });
    expect(exit).toBe(3);
    const body = JSON.parse(out) as { code: string; message: string; next: string[] };
    expect(body.code).toBe('CLI-003');
    expect(body.message).toContain('forma agents needs a Forma Stack app');
    expect(body.next).toHaveLength(1);
    expect(body.next[0]).not.toBe('npm ci');
    expect(body.next[0]).toContain('Forma Stack app');
  });

  it('the write refuses the same way as --check', () => {
    const cwd = makeTsOnly(tempDir());
    let err: unknown;
    try {
      agentsCommand.run({}, { cwd, cliVersion: ownVersion() });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(CliRefusal);
    expect((err as CliRefusal).next).toHaveLength(1);
    expect((err as CliRefusal).next[0]).not.toBe(CODES['CLI-003'].next);
  });
});

describe('BB-057 class: every CLI-003 refusal names its own next line', () => {
  const sites: Array<{ where: string; args: string[] }> = [];
  for (const file of sourceFiles(SRC)) {
    const source = readFileSync(file, 'utf8');
    for (const m of source.matchAll(/new CliRefusal\(\s*'CLI-003'/g)) {
      const open = m.index + 'new CliRefusal('.length;
      const line = source.slice(0, m.index).split('\n').length;
      sites.push({ where: `${path.relative(SRC, file).split(path.sep).join('/')}:${line}`, args: callArguments(source, open) });
    }
  }

  it('finds the sites (a guard against a scan that matches nothing)', () => {
    expect(sites.length).toBeGreaterThanOrEqual(10);
    expect(sites.map((s) => s.where.split(':')[0])).toEqual(expect.arrayContaining(['commands/agents.ts', 'mcp.ts', 'commands/verify.ts', 'core/project.ts', 'core/versions.ts', 'core/compiler.ts']));
  });

  it('each passes a next argument, and none passes an empty list', () => {
    const implicit = sites.filter((s) => s.args.length < 3).map((s) => s.where);
    expect(implicit).toEqual([]);
    const empty = sites.filter((s) => s.args[2]?.replace(/\s/g, '') === '[]').map((s) => s.where);
    expect(empty).toEqual([]);
  });
});

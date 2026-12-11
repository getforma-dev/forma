// The CLI door: argv parsing with flags from zod, unknown flags refused with
// exit 2, --json everywhere, and bin/forma.js end to end on temp fixtures.
// Named project-door so `npm test -- project versions` selects it.

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { flagsFor, parseCommandFlags, run } from '../src/cli.js';
import { UsageError } from '../src/core/codes.js';
import { ownVersion } from '../src/core/versions.js';
import type { AnyCommandSpec } from '../src/core/commands.js';
import { makeStack, makeTsOnly, tempDir } from './fixtures.js';

const CLI = ownVersion();
const BIN = fileURLToPath(new URL('../bin/forma.js', import.meta.url));

function capture() {
  let out = '';
  let err = '';
  return {
    stdout: { write: (s: string) => (out += s) },
    stderr: { write: (s: string) => (err += s) },
    get out() {
      return out;
    },
    get err() {
      return err;
    },
  };
}

async function runIn(cwd: string, argv: string[]) {
  const io = capture();
  const exit = await run(argv, { cwd, env: {}, reexec: false, stdout: io.stdout, stderr: io.stderr });
  return { exit, out: io.out, err: io.err };
}

function bin(cwd: string, argv: string[]) {
  const env = { ...process.env };
  delete env.FORMA_CLI_REEXEC;
  const result = spawnSync(process.execPath, [BIN, ...argv], { cwd, env, encoding: 'utf8', timeout: 20_000 });
  return { exit: result.status, out: result.stdout, err: result.stderr };
}

const sample: AnyCommandSpec = {
  name: 'sample',
  summary: 'A command for parser tests',
  input: z
    .object({
      dryRun: z.boolean().optional().describe('Print, do not write'),
      template: z.enum(['minimal', 'dashboard']).default('minimal'),
      timeout: z.number().int().positive().optional(),
      name: z.string().optional(),
    })
    .strict(),
  caps: { writes: false, execs: false },
  run: () => ({ exit: 0, data: null }),
  text: () => '',
};

describe('CLI door', () => {
  it('generates kebab-case flags from the zod input, with kinds and enum values', () => {
    expect(flagsFor(sample)).toEqual([
      { key: 'dryRun', flag: '--dry-run', kind: 'boolean', description: 'Print, do not write' },
      { key: 'template', flag: '--template', kind: 'enum', values: ['minimal', 'dashboard'] },
      { key: 'timeout', flag: '--timeout', kind: 'number' },
      { key: 'name', flag: '--name', kind: 'string' },
    ]);
    expect(parseCommandFlags(sample, ['--dry-run', '--template=dashboard', '--timeout', '30', '--json']).raw).toEqual({
      dryRun: true,
      template: 'dashboard',
      timeout: 30,
    });
  });

  it('refuses unknown, repeated and valueless flags and stray arguments as usage errors (exit 2)', () => {
    for (const argv of [['--bogus'], ['--name', 'a', '--name', 'b'], ['--name'], ['--dry-run=yes'], ['stray']]) {
      let caught: unknown;
      try {
        parseCommandFlags(sample, argv);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(UsageError);
      expect((caught as UsageError).exit).toBe(2);
    }
  });

  it('exits 2 on an unknown flag, global or per command, and says so in JSON with --json', async () => {
    const root = makeStack(tempDir());
    const perCommand = await runIn(root, ['info', '--bogus', '--json']);
    expect(perCommand.exit).toBe(2);
    expect(JSON.parse(perCommand.out)).toMatchObject({ schema: 'forma-refusal/1', ok: false, kind: 'usage' });
    const global = await runIn(root, ['--bogus', 'info']);
    expect(global.exit).toBe(2);
    expect(global.err).toContain('unknown flag --bogus');
    const command = await runIn(root, ['frobnicate']);
    expect(command.exit).toBe(2);
    expect(command.err).toContain('unknown command frobnicate');
    // --version is global only.
    expect((await runIn(root, ['info', '--version'])).exit).toBe(2);
  });

  it('prints its version and help with exit 0', async () => {
    const dir = tempDir();
    expect(await runIn(dir, ['--version'])).toMatchObject({ exit: 0, out: `${CLI}\n` });
    expect(JSON.parse((await runIn(dir, ['--version', '--json'])).out)).toEqual({ schema: 'forma-version/1', cli: CLI });
    const help = await runIn(dir, ['--help']);
    expect(help.exit).toBe(0);
    expect(help.out).toContain('info');
    expect((await runIn(dir, ['info', '--help'])).exit).toBe(0);
    expect((await runIn(dir, [])).exit).toBe(2);
  });

  it('node bin/forma.js info --json reports a 3.2.0 stack fixture with exit 0', () => {
    const root = makeStack(tempDir(), { core: '3.2.0', build: '3.2.0', compiler: '3.2.0', router: '3.2.0' });
    const result = bin(path.join(root, 'admin'), ['info', '--json']);
    expect(result.err).toBe('');
    expect(result.exit).toBe(0);
    expect(JSON.parse(result.out)).toEqual({
      schema: 'forma-info/1',
      root,
      mode: 'stack',
      versions: {
        cli: CLI,
        core: '3.2.0',
        build: '3.2.0',
        compiler: '3.2.0',
        router: '3.2.0',
        forma_server: '3.2.0',
        forma_ir: '3.2.0',
      },
      match: true,
      next: [],
    });
    const text = bin(root, ['info']);
    expect(text.exit).toBe(0);
    expect(text.out).toContain('match: yes');
  });

  it('node bin/forma.js info exits 3 with CLI-001 and the upgrade guide first on a 3.1 TS-only fixture', () => {
    const root = makeTsOnly(tempDir(), { core: '3.1.2', build: '3.1.2' });
    const result = bin(root, ['info', '--json']);
    expect(result.exit).toBe(3);
    const data = JSON.parse(result.out);
    expect(data).toMatchObject({ schema: 'forma-info/1', mode: 'ts-only', match: false, code: 'CLI-001' });
    expect(data.next[0]).toContain('docs/UPGRADING-3.2.md');
    expect(data.next[1]).toBe('npm i -D -E @getforma/cli@3.2.3');
  });

  it('node bin/forma.js info refuses a folder with no app: CLI-003, exit 3, the create-app line', () => {
    const result = bin(tempDir(), ['info', '--json']);
    expect(result.exit).toBe(3);
    expect(JSON.parse(result.out)).toMatchObject({
      schema: 'forma-refusal/1',
      code: 'CLI-003',
      next: ['npx -y @getforma/create-app@3.2.0 <name> --template minimal'],
    });
    const text = bin(tempDir(), ['info']);
    expect(text.exit).toBe(3);
    expect(text.err).toContain('CLI-003');
  });
});

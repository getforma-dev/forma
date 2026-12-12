// BB-083 (bug bash stage 1 round 3, RS.1): `forma info --json=true` answered
// "unknown flag --json for forma info", in text, with a next line whose help
// lists `[--json]`. The message was false: --json is a known flag that takes
// no value. The global flags (--json, --help, -h, --version) were matched by
// whole-string equality before a flag is split at '='. They are now one table
// both parsers read after the split, so a value on one of them is the refusal
// every boolean flag gives ("flag --json takes no value", exit 2), and an
// argument that names --json asks for JSON: the refusal is forma-refusal/1 on
// stdout (BB-012). BB-049's pins hold: `--json` followed by an invisible
// character and no '=' is still an unknown flag.

import { describe, expect, it } from 'vitest';
import { parseArgv, run } from '../../src/cli.js';
import { UsageError } from '../../src/core/codes.js';
import { tempDir } from '../fixtures.js';

async function forma(...argv: string[]) {
  let out = '';
  let err = '';
  const exit = await run(argv, { cwd: tempDir(), env: {}, reexec: false, stdout: { write: (s: string) => (out += s) }, stderr: { write: (s: string) => (err += s) } });
  return { exit, out, err };
}

interface Refusal {
  schema: string;
  ok: boolean;
  message: string;
  next: string[];
}

describe('BB-083: a value on --json is "takes no value", as JSON on stdout', () => {
  const cases: Array<[string[], string]> = [
    [['info', '--json=true'], 'forma info --help'],
    [['check', '--json=1'], 'forma check --help'],
    [['explain', 'BUILD-610', '--json=1'], 'forma explain --help'],
    [['docs', '--json='], 'forma docs --help'],
    [['--json=true', 'info'], 'forma --help'],
    [['--json=true'], 'forma --help'],
    [['--json', 'info', '--json=true'], 'forma info --help'],
  ];
  for (const [argv, next] of cases) {
    it(`forma ${argv.join(' ')}`, async () => {
      const r = await forma(...argv);
      expect(r.exit).toBe(2);
      expect(r.err).toBe('');
      const body = JSON.parse(r.out) as Refusal;
      expect(body).toMatchObject({ schema: 'forma-refusal/1', ok: false, message: 'flag --json takes no value', next: [next] });
      expect(r.out).not.toContain('unknown flag');
    });
  }
});

describe('BB-083: every global flag is in the one table', () => {
  const cases: Array<[string[], string, string]> = [
    [['info', '--help=1'], 'flag --help takes no value', 'forma info --help'],
    [['info', '-h=1'], 'flag -h takes no value', 'forma info --help'],
    [['--help=1'], 'flag --help takes no value', 'forma --help'],
    [['-h=1', 'info'], 'flag -h takes no value', 'forma --help'],
    [['--version=1'], 'flag --version takes no value', 'forma --help'],
    [['--version='], 'flag --version takes no value', 'forma --help'],
  ];
  for (const [argv, message, next] of cases) {
    it(`forma ${argv.join(' ')}: ${message} (text, exit 2)`, async () => {
      const r = await forma(...argv);
      expect(r.exit).toBe(2);
      expect(r.out).toBe('');
      expect(r.err).toContain(message);
      expect(r.err).toContain(next);
      expect(r.err).not.toContain('unknown flag');
    });
    it(`forma --json ${argv.join(' ')}: the same refusal as JSON`, async () => {
      const r = await forma('--json', ...argv);
      expect(r.exit).toBe(2);
      expect(JSON.parse(r.out) as Refusal).toMatchObject({ schema: 'forma-refusal/1', message, next: [next] });
    });
  }

  it('parseArgv throws the usage refusal itself', () => {
    expect(() => parseArgv(['info', '--json=true'])).toThrow(UsageError);
    expect(() => parseArgv(['info', '--json=true'])).toThrow('flag --json takes no value');
    expect(() => parseArgv(['--json=true', 'info'])).toThrow('flag --json takes no value');
  });
});

describe('BB-083: what the global flags did, they do', () => {
  it('--json and --help before and after the command, given once or twice', () => {
    expect(parseArgv(['--json', 'info'])).toMatchObject({ json: true, help: false, version: false, command: 'info' });
    expect(parseArgv(['info', '--json'])).toMatchObject({ json: true, command: 'info' });
    expect(parseArgv(['--json', 'info', '--json'])).toMatchObject({ json: true, command: 'info' });
    expect(parseArgv(['-h'])).toMatchObject({ help: true });
    expect(parseArgv(['info', '-h', '--help'])).toMatchObject({ help: true, command: 'info' });
    expect(parseArgv(['--version'])).toMatchObject({ version: true });
    expect(parseArgv(['--json', '--version'])).toMatchObject({ json: true, version: true });
  });

  it('--version belongs before the command only: after it, it is that command\'s unknown flag, with or without a value', async () => {
    for (const arg of ['--version', '--version=1']) {
      const r = await forma('info', arg);
      expect(r.exit).toBe(2);
      expect(r.err).toContain('unknown flag --version for forma info');
    }
  });

  it('an unknown flag is still unknown, and --json beside it still picks the JSON door', async () => {
    const text = await forma('info', '--jsonx=1');
    expect(text.exit).toBe(2);
    expect(text.err).toContain('unknown flag --jsonx for forma info');
    const top = await forma('--jsonx=1', 'info');
    expect(top.err).toContain('unknown flag "--jsonx=1"');
    const json = await forma('info', '--nope', '--json');
    expect(JSON.parse(json.out) as Refusal).toMatchObject({ schema: 'forma-refusal/1', message: 'unknown flag --nope for forma info' });
  });

  it('a --json= that is a flag\'s value or the operand is not the global flag', async () => {
    // The value of --log, not a flag: the refusal is about the log, in text.
    const value = await forma('check', '--log=--json=1');
    expect(value.out).toBe('');
    expect(value.err).not.toContain('takes no value');
    expect(parseArgv(['check', '--log', 'json=1']).raw).toEqual({ log: 'json=1' });
    expect(parseArgv(['docs', 'json=1']).raw).toMatchObject({ target: 'json=1' });
  });
});

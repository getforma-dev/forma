// BB-053 (bug bash stage 1 round 2, T2.8): `forma new fn --template minimal`
// printed "forma: internal error: create-app exited with status 1: Project
// name "fn": cargo refuses a Rust keyword as a package name." with exit 1, a
// null code and next []. The name passes forma new's own pattern and is
// refused by create-app's (Rust keywords, cargo's build directories, test,
// Windows device names). The request was refused for its input, so it is a
// usage refusal (exit 2, one next) that names the rule, before create-app runs.

import { EventEmitter } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { run } from '../../src/cli.js';
import { createAppBin, newCommand, newSeams, refusedAppName, REFUSED_APP_NAMES } from '../../src/commands/new.js';
import { UsageError } from '../../src/core/codes.js';
import { ownVersion } from '../../src/core/versions.js';
import { tempDir } from '../fixtures.js';
import path from 'node:path';

afterEach(() => vi.restoreAllMocks());

interface Refusal {
  ok: boolean;
  kind?: string;
  code: string | null;
  message: string;
  next: string[];
}

async function door(cwd: string, argv: string[]): Promise<{ exit: number; out: string; err: string }> {
  let out = '';
  let err = '';
  const exit = await run(argv, { cwd, env: {}, reexec: false, stdout: { write: (s: string) => (out += s) }, stderr: { write: (s: string) => (err += s) } });
  return { exit, out, err };
}

const CASES: ReadonlyArray<[string, RegExp]> = [
  ['fn', /Rust keyword/],
  ['self', /Rust keyword/],
  ['test', /"test"/],
  ['build', /build directory/],
  ['con', /Windows/],
];

describe('BB-053: forma new refuses a name create-app refuses, as a usage refusal', () => {
  for (const [name, rule] of CASES) {
    it(`${name}: exit 2, kind usage, one next, the rule named, create-app never run, no folder`, async () => {
      const spawned = vi.spyOn(newSeams, 'spawn');
      const cwd = tempDir();
      const json = await door(cwd, ['new', name, '--template', 'minimal', '--json']);
      expect(json.exit).toBe(2);
      const body = JSON.parse(json.out) as Refusal;
      expect(body).toMatchObject({ ok: false, kind: 'usage', code: null });
      expect(body.message).toMatch(rule);
      expect(body.next).toEqual(['forma new my-app --template minimal']);
      const text = await door(cwd, ['new', name, '--template', 'minimal']);
      expect(text.exit).toBe(2);
      expect(text.err).not.toContain('internal error');
      expect(text.err).toMatch(rule);
      expect(spawned).not.toHaveBeenCalled();
      expect(existsSync(path.join(cwd, name))).toBe(false);
    });
  }

  it('drift: every name in the pinned create-app\'s refusal lists that passes the name pattern is refused here', () => {
    const source = readFileSync(createAppBin(), 'utf8');
    const list = (name: string): string[] => {
      const m = new RegExp(`var ${name} = (?:/\\* @__PURE__ \\*/ new Set\\()?\\[([^\\]]*)\\]`).exec(source);
      if (!m) throw new Error(`create-app no longer declares ${name}`);
      return [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
    };
    const theirs = { keywords: list('RUST_KEYWORDS'), buildDirs: list('CARGO_BUILD_DIRS'), windows: list('WINDOWS_RESERVED') };
    expect(theirs.keywords.length).toBeGreaterThan(40);
    expect(theirs.buildDirs).toEqual(['build', 'deps', 'examples', 'incremental']);
    expect(theirs.windows.length).toBe(22);
    // The same lists, so a create-app bump that changes one fails here.
    expect([...REFUSED_APP_NAMES.rustKeywords].sort()).toEqual(theirs.keywords.filter((k) => /^[a-z]/.test(k)).sort());
    expect([...REFUSED_APP_NAMES.cargoBuildDirs].sort()).toEqual([...theirs.buildDirs].sort());
    expect([...REFUSED_APP_NAMES.windowsReserved].sort()).toEqual([...theirs.windows].sort());
    expect(source).toContain('if (name === "test")');
    for (const name of [...theirs.keywords, ...theirs.buildDirs, ...theirs.windows, 'test']) {
      if (!/^[a-z][a-z0-9_-]{0,63}$/.test(name)) continue;
      expect(refusedAppName(name), name).not.toBeNull();
    }
    for (const name of ['shop', 'my-app', 'tests', 'builder', 'fn2', 'console']) expect(refusedAppName(name), name).toBeNull();
  });

  it('a name create-app itself still refuses (a rule this CLI does not know yet) is the same usage refusal, not an internal error', async () => {
    vi.spyOn(newSeams, 'spawn').mockImplementation((() => {
      const child = new EventEmitter() as EventEmitter & { stdout: EventEmitter; stderr: EventEmitter; pid: undefined; kill: () => boolean };
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.pid = undefined;
      child.kill = () => true;
      setImmediate(() => {
        child.stderr.emit('data', Buffer.from('Project name "shop": a rule of a later create-app.\n'));
        child.emit('close', 1, null);
      });
      return child;
    }) as unknown as typeof newSeams.spawn);
    const cwd = tempDir();
    const err = await Promise.resolve(newCommand.run({ name: 'shop', template: 'minimal' }, { cwd, cliVersion: ownVersion(), env: {} })).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(UsageError);
    expect((err as UsageError).exit).toBe(2);
    expect((err as UsageError).message).toContain('a rule of a later create-app');
    expect((err as UsageError).next).toEqual(['forma new my-app --template minimal']);
  });

  it('a create-app crash stays a failure (exit 1): it is not a refused request', async () => {
    vi.spyOn(newSeams, 'spawn').mockImplementation((() => {
      const child = new EventEmitter() as EventEmitter & { stdout: EventEmitter; stderr: EventEmitter; pid: undefined; kill: () => boolean };
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.pid = undefined;
      child.kill = () => true;
      setImmediate(() => {
        child.stderr.emit('data', Buffer.from('TypeError: boom\n'));
        child.emit('close', 1, null);
      });
      return child;
    }) as unknown as typeof newSeams.spawn);
    const r = await door(tempDir(), ['new', 'shop', '--template', 'minimal', '--json']);
    expect(r.exit).toBe(1);
  });
});

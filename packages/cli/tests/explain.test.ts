// `forma explain` (plan step 1.6): every code of the bundled v3.2.0 diagnostics
// resolves within 1,500 characters, unknown codes refuse with a next line, and
// the bundle follows the app's installed core version.

import { cpSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { flagsFor, parseCommandFlags, run } from '../src/cli.js';
import { CliRefusal, UsageError } from '../src/core/codes.js';
import { commandTableProblems } from '../src/core/commands.js';
import { bundledVersions, knowledgeRoot, knowledgeVersionFor, loadBundle, pickBundle } from '../src/core/knowledge.js';
import { ownPackageDir } from '../src/core/versions.js';
import { EXPLAIN_MAX_CHARS, excerptLines, explainCode, explainCommand, explainText, nearestCode } from '../src/commands/explain.js';
import { infoCommand } from '../src/commands/info.js';
import { makeStack, makeTsOnly, tempDir } from './fixtures.js';

const bundle = loadBundle('3.2.0');
const ctx = (cwd: string) => ({ cwd, cliVersion: '3.2.1' });

describe('forma explain', () => {
  it('resolves every code of the v3.2.0 diagnostics within the cap, with its pair when it has one', () => {
    expect(bundle.version).toBe('3.2.0');
    expect(bundle.diagnostics.codes).toHaveLength(180); // 144 before FORMA-388 (D49): + 36 runtime codes
    const withoutPair: string[] = [];
    for (const row of bundle.diagnostics.codes) {
      const data = explainCode(bundle, row.code);
      expect(JSON.stringify(data).length, row.code).toBeLessThanOrEqual(EXPLAIN_MAX_CHARS);
      expect(explainText(data).length, row.code).toBeLessThanOrEqual(EXPLAIN_MAX_CHARS);
      expect([data.code, data.family, data.title, data.why, data.fix]).toEqual([row.code, row.family, row.title, row.why, row.fix]);
      // Step 3.1: every code points at at most 60 bundled lines (docs-bundle.test.ts checks the targets).
      expect(data.doc, row.code).not.toBeNull();
      expect(data.doc!.lines[1] - data.doc!.lines[0] + 1, row.code).toBeLessThanOrEqual(60);
      expect(explainText(data)).toContain(`doc: ${data.doc!.see} (${data.doc!.path}:${data.doc!.lines[0]}-${data.doc!.lines[1]})`);
      expect(data.related).not.toContain(row.code);
      const hasPair = existsSync(path.join(bundle.dir, 'pairs', row.code));
      if (!hasPair) {
        withoutPair.push(row.code);
        expect(data.examples, row.code).toBeNull();
        // A documented example (the FORMA_E_* codes, FORMA-388) stands in for the pair.
        if (row.example) expect(explainText(data)).toContain('example:\n  | ');
        else expect(explainText(data)).toContain('example: none yet');
        expect(data.example !== null, row.code).toBe(row.family === 'FORMA_E');
        continue;
      }
      expect(data.examples, row.code).not.toBeNull();
      expect(data.example, row.code).toBeNull();
      for (const side of ['fail', 'pass'] as const) {
        const ex = data.examples![side];
        expect(existsSync(path.join(ownPackageDir(), ...ex.path.split('/'))), ex.path).toBe(true);
        expect(ex.path.startsWith(`knowledge/3.2.0/pairs/${row.code}/${side}/`)).toBe(true);
        expect(ex.files.length).toBeGreaterThan(0);
        expect(ex.excerpt.length, `${row.code} ${side} excerpt`).toBeGreaterThan(0);
      }
    }
    expect(withoutPair).toHaveLength(180 - 52);
    expect(withoutPair.filter((c) => c.startsWith('BUILD-'))).toEqual([
      'BUILD-606', 'BUILD-801', 'BUILD-805', 'BUILD-806', 'BUILD-807', 'BUILD-808', 'BUILD-809', 'BUILD-810',
      'BUILD-811', 'BUILD-812', 'BUILD-813', 'BUILD-814', 'BUILD-815', 'BUILD-816', 'BUILD-817', 'BUILD-818',
      'BUILD-819', 'BUILD-820', 'BUILD-821', 'BUILD-822', 'BUILD-823', 'BUILD-824', 'BUILD-827',
    ]);
  });

  it('shows the fault and the fix as the lines that differ', () => {
    const data = explainCode(bundle, 'build-601');
    expect(data.code).toBe('BUILD-601');
    expect(data.examples!.fail.excerpt).toContain('// expect: BUILD-601');
    expect(data.examples!.pass.excerpt).toContain('mount(');
    expect(data.examples!.fail.path).toBe('knowledge/3.2.0/pairs/BUILD-601/fail/app.tsx');
    expect(data.knowledge).toBe('knowledge/3.2.0');
    expect(explainText(data)).not.toContain(bundle.dir);
    expect(explainText(data)).toMatch(/^BUILD-601 \(BUILD\): /);
  });

  it('gives the same answer, to the character, wherever the CLI is installed', () => {
    let deep = tempDir();
    while (deep.length < 400) deep = path.join(deep, 'node_modules', '.pnpm', '@getforma+cli@3.2.1', 'node_modules', '@getforma', 'cli');
    const root = path.join(deep, 'knowledge');
    mkdirSync(root, { recursive: true });
    cpSync(knowledgeRoot(), root, { recursive: true });
    const moved = loadBundle('3.2.0', root);
    expect(moved.dir.length).toBeGreaterThan(400);
    for (const row of bundle.diagnostics.codes) {
      const here = explainCode(bundle, row.code);
      const there = explainCode(moved, row.code);
      expect(JSON.stringify(there).length, row.code).toBe(JSON.stringify(here).length);
      expect(explainText(there).length, row.code).toBe(explainText(here).length);
      expect(there, row.code).toEqual(here);
    }
  });

  it('dedents the indented lines of an excerpt that also has a top-level line', () => {
    expect(excerptLines('const a = 1;\n    <ul>\n      <li/>\n    </ul>\n', '')).toEqual(['const a = 1;', '<ul>', '  <li/>', '</ul>']);
    expect(excerptLines('  x\n    y\n', '')).toEqual(['x', '  y']);
    const fail = explainCode(bundle, 'BUILD-701').examples!.fail.excerpt.split('\n');
    expect(fail[0]).toBe("const items = ['a', 'b'];");
    expect(fail[1]).toMatch(/^<ul>/);
  });

  it('answers through the door: --json exits 0, an unknown code exits 2 with a next line, no code is a plain refusal', async () => {
    const cwd = tempDir();
    const door = async (argv: string[]) => {
      let out = '';
      let err = '';
      const exit = await run(argv, {
        cwd,
        env: {},
        reexec: false,
        stdout: { write: (s: string) => (out += s) },
        stderr: { write: (s: string) => (err += s) },
      });
      return { exit, out, err };
    };
    const ok = await door(['explain', 'BUILD-601', '--json']);
    expect(ok.exit).toBe(0);
    const data = JSON.parse(ok.out);
    expect([data.schema, data.code, data.knowledge]).toEqual(['forma-explain/1', 'BUILD-601', 'knowledge/3.2.0']);

    const nope = await door(['explain', 'NOPE']);
    expect(nope.exit).toBe(2);
    expect(nope.err).toContain('unknown code "NOPE"');
    expect(nope.err).toMatch(/next: forma explain [A-Z]/);

    const none = await door(['explain']);
    expect(none.exit).toBe(2);
    expect(none.err).toContain('forma explain needs a CODE argument');
    expect(none.err).not.toMatch(/expected string|Invalid input/);
  });

  it('answers Rust and runtime codes, and BIND-101 mentions casing and rename', () => {
    const bind = explainCode(bundle, 'BIND-101');
    expect(bind.examples).toBeNull();
    expect(bind.fix).toMatch(/casing/);
    expect(bind.fix).toMatch(/rename/);
    expect(explainCode(bundle, 'FORMA_E_HYDRATE_KEY').family).toBe('FORMA_E');
  });

  it('refuses an unknown code with the nearest known code as the next line', () => {
    let refusal: unknown;
    try {
      explainCode(bundle, 'BUILD-699');
    } catch (err) {
      refusal = err;
    }
    expect(refusal).toBeInstanceOf(UsageError);
    const usage = refusal as UsageError;
    expect(usage.exit).toBe(2);
    expect(usage.message).toBe('unknown code "BUILD-699" in the Forma 3.2.0 diagnostics');
    expect(usage.next).toEqual(['forma explain BUILD-624']);
    expect(nearestCode('BIND-150', bundle.diagnostics.codes.map((c) => c.code))).toBe('BIND-112');
    expect(nearestCode('FORMA_E_HYDRATE_KEYS', bundle.diagnostics.codes.map((c) => c.code))).toBe('FORMA_E_HYDRATE_KEY');
    expect(() => explainCode(bundle, 'x'.repeat(500))).toThrow(/^unknown code "x{39}…"/);
  });

  it('takes the code as its one positional argument, read-only and served by MCP', () => {
    expect(flagsFor(explainCommand)).toEqual([]);
    expect(parseCommandFlags(explainCommand, ['BUILD-601', '--json'])).toEqual({ raw: { code: 'BUILD-601' }, json: true, help: false });
    expect(() => parseCommandFlags(explainCommand, ['BUILD-601', 'BUILD-602'])).toThrow(UsageError);
    expect(() => parseCommandFlags(infoCommand, ['BUILD-601'])).toThrow('forma info takes no argument BUILD-601');
    expect(explainCommand.mcpTool).toBe('explain');
    expect(explainCommand.caps).toEqual({ writes: false, execs: false });
    expect(commandTableProblems([infoCommand, explainCommand])).toEqual([]);
    expect(explainCommand.input.safeParse({}).success).toBe(false);
  });

  it('reads the bundle of the installed core version, or this CLI minor outside an app', async () => {
    expect(bundledVersions()).toEqual(['3.2.0']);
    expect(pickBundle('3.2.0', ['3.2.0'])).toBe('3.2.0');
    expect(pickBundle('3.2.4', ['3.3.0', '3.2.1', '3.2.0'])).toBe('3.2.1');
    expect(pickBundle('3.4.0', ['3.3.0', '3.2.0'])).toBeNull();

    const outside = tempDir();
    expect(knowledgeVersionFor(outside, '3.2.1')).toBe('3.2.0');
    const result = await explainCommand.run({ code: 'BUILD-401' }, ctx(outside));
    expect(result.exit).toBe(0);
    expect(result.data.forma_version).toBe('3.2.0');

    const stack = tempDir();
    makeStack(stack);
    expect(knowledgeVersionFor(stack, '3.2.1')).toBe('3.2.0');
    const ts = tempDir();
    makeTsOnly(ts, { core: '3.2.0', build: '3.2.0' });
    expect((await explainCommand.run({ code: 'BIND-101' }, ctx(ts))).data.code).toBe('BIND-101');

    const old = tempDir();
    makeStack(old, { core: '3.1.0', build: '3.1.0' });
    expect(() => knowledgeVersionFor(old, '3.2.1')).toThrow(CliRefusal);
    try {
      knowledgeVersionFor(old, '3.2.1');
    } catch (err) {
      expect((err as CliRefusal).code).toBe('CLI-001');
    }
  });
});

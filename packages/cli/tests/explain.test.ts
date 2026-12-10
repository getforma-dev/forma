// `forma explain` (plan step 1.6): every code of the bundled v3.2.0 diagnostics
// resolves within 1,500 characters, unknown codes refuse with a next line, and
// the bundle follows the app's installed core version.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { flagsFor, parseCommandFlags } from '../src/cli.js';
import { CliRefusal, UsageError } from '../src/core/codes.js';
import { commandTableProblems } from '../src/core/commands.js';
import { bundledVersions, knowledgeVersionFor, loadBundle, pickBundle } from '../src/core/knowledge.js';
import { EXPLAIN_MAX_CHARS, explainCode, explainCommand, explainText, nearestCode } from '../src/commands/explain.js';
import { infoCommand } from '../src/commands/info.js';
import { makeStack, makeTsOnly, tempDir } from './fixtures.js';

const bundle = loadBundle('3.2.0');
const ctx = (cwd: string) => ({ cwd, cliVersion: '3.2.1' });

describe('forma explain', () => {
  it('resolves every code of the v3.2.0 diagnostics within the cap, with its pair when it has one', () => {
    expect(bundle.version).toBe('3.2.0');
    expect(bundle.diagnostics.codes).toHaveLength(144);
    const withoutPair: string[] = [];
    for (const row of bundle.diagnostics.codes) {
      const data = explainCode(bundle, row.code);
      expect(JSON.stringify(data).length, row.code).toBeLessThanOrEqual(EXPLAIN_MAX_CHARS);
      expect(explainText(data).length, row.code).toBeLessThanOrEqual(EXPLAIN_MAX_CHARS);
      expect([data.code, data.family, data.title, data.why, data.fix]).toEqual([row.code, row.family, row.title, row.why, row.fix]);
      expect(data.doc).toBeNull();
      expect(data.related).not.toContain(row.code);
      const hasPair = existsSync(path.join(bundle.dir, 'pairs', row.code));
      if (!hasPair) {
        withoutPair.push(row.code);
        expect(data.examples, row.code).toBeNull();
        expect(explainText(data)).toContain('example: none yet');
        continue;
      }
      expect(data.examples, row.code).not.toBeNull();
      for (const side of ['fail', 'pass'] as const) {
        const ex = data.examples![side];
        expect(existsSync(path.join(data.knowledge, ex.path)), ex.path).toBe(true);
        expect(ex.path.startsWith(`pairs/${row.code}/${side}/`)).toBe(true);
        expect(ex.files.length).toBeGreaterThan(0);
        expect(ex.excerpt.length, `${row.code} ${side} excerpt`).toBeGreaterThan(0);
      }
    }
    expect(withoutPair).toHaveLength(144 - 52);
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
    expect(data.examples!.fail.path).toBe('pairs/BUILD-601/fail/app.tsx');
    expect(data.knowledge).toBe(bundle.dir);
    expect(explainText(data)).toMatch(/^BUILD-601 \(BUILD\): /);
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

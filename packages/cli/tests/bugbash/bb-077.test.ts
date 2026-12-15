// BB-077 (bug bash round 3, T2.8): `forma check --log link/../file` reads the
// file the system reads for that path, or refuses it. The --log door folded
// `..` as text (path.resolve) before the containment check, so the check never
// saw the link: with `logs` a link to a folder outside the root,
// `logs/../server.log` names the outside file to `cat`, and forma read the
// root's own server.log (or said "no log file" for a file that exists).

import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.js';
import { CliRefusal } from '../../src/core/codes.js';
import { readLog } from '../../src/core/log-input.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir } from '../fixtures.js';
import { call, connect } from '../mcp-client.js';

/** Whether this system lets the test make a link to a folder (Windows without the right does not). */
const LINKS = (() => {
  const dir = tempDir();
  try {
    mkdirSync(path.join(dir, 'to'));
    symlinkSync(path.join(dir, 'to'), path.join(dir, 'link'), 'dir');
    return true;
  } catch {
    return false;
  }
})();

const INSIDE = 'route /about: IR file about.ir: LOAD-101 the inside file\n';
const OUTSIDE = 'route /about: IR file about.ir: LOAD-103 the outside file\n';
const NAMED = 'route /about: IR file about.ir: LOAD-102 the file the path names\n';

interface Body {
  ok: boolean;
  code: string | null;
  message?: string;
  total?: number;
  diagnostics?: Array<{ code: string }>;
}

async function checkJson(cwd: string, log: string): Promise<{ exit: number; body: Body; out: string }> {
  let out = '';
  const exit = await run(['check', '--no-types', '--log', log, '--json'], {
    cwd,
    env: {},
    reexec: false,
    stdout: { write: (s: string) => (out += s) },
    stderr: { write: () => true },
  });
  return { exit, body: JSON.parse(out) as Body, out };
}

/** An app whose `logs` is a link to a folder outside the root; `<outside>/server.log` and the root's own server.log both exist. */
function linkedOut(): { root: string; outside: string } {
  const root = makeCheckApp(tempDir());
  const outside = tempDir();
  mkdirSync(path.join(outside, 'logs'));
  symlinkSync(path.join(outside, 'logs'), path.join(root, 'logs'), 'dir');
  writeFileSync(path.join(outside, 'server.log'), OUTSIDE);
  writeFileSync(path.join(root, 'server.log'), INSIDE);
  return { root, outside };
}

/** An app whose `sub/deep` is a link to `real/a/b`, inside the root; `real/a/run.log` exists and `sub/run.log` does not. */
function linkedIn(): string {
  const root = makeCheckApp(tempDir());
  mkdirSync(path.join(root, 'real', 'a', 'b'), { recursive: true });
  mkdirSync(path.join(root, 'sub'));
  symlinkSync(path.join(root, 'real', 'a', 'b'), path.join(root, 'sub', 'deep'), 'dir');
  writeFileSync(path.join(root, 'real', 'a', 'run.log'), NAMED);
  return root;
}

describe.skipIf(!LINKS)('check --log: `..` after a link is the parent of the link\'s target (BB-077)', () => {
  it('a link out of the root, then `..`: the path names a file outside, CLI-002, and the root\'s own file is not read', async () => {
    const { root } = linkedOut();
    const err = await readLog({ log: 'logs/../server.log', cwd: root, root }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CliRefusal);
    expect((err as CliRefusal).code).toBe('CLI-002');
    expect((err as CliRefusal).message).toBe('the log file logs/../server.log is outside the app root');
  });

  it('the same path with no file of that name in the root is CLI-002 too, not "no log file"', async () => {
    const { root } = linkedOut();
    rmSync(path.join(root, 'server.log'));
    const err = await readLog({ log: 'logs/../server.log', cwd: root, root }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CliRefusal);
    expect((err as CliRefusal).message).toBe('the log file logs/../server.log is outside the app root');
  });

  it('a link that stays inside the root, then `..`: the file the path names is read', async () => {
    const root = linkedIn();
    expect((await readLog({ log: 'sub/deep/../run.log', cwd: root, root })).text).toBe(NAMED);
    expect((await readLog({ log: './sub/deep/./../run.log', cwd: root, root })).text).toBe(NAMED);
  });
});

// The class (the triage's audit): the one caller that folded a typed path
// before the containment check serves the shell's --log and the MCP check
// tool's log, relative and absolute, from the root and from a folder below it.
describe.skipIf(!LINKS)('check --log: no door folds the path before the check (BB-077)', () => {
  it('forma check --log, from the root and from a folder below it', async () => {
    const { root, outside } = linkedOut();
    const refused = await checkJson(root, 'logs/../server.log');
    expect([refused.exit, refused.body.ok, refused.body.code]).toEqual([2, false, 'CLI-002']);
    expect(refused.body.message).toBe('the log file logs/../server.log is outside the app root');
    expect(refused.out).not.toContain('LOAD-101');
    expect(refused.out).not.toContain(outside);
    const below = await checkJson(path.join(root, 'admin'), '../logs/../server.log');
    expect([below.body.code, below.body.message]).toEqual(['CLI-002', 'the log file ../logs/../server.log is outside the app root']);
    // Through the link and back by the root's own name is inside again: the path the system reads.
    const back = await checkJson(root, `logs/../../${path.basename(outside)}/logs/../server.log`);
    expect(back.body.code).toBe('CLI-002');

    const inside = linkedIn();
    const read = await checkJson(inside, 'sub/deep/../run.log');
    expect([read.exit, read.body.total, read.body.diagnostics?.[0]?.code]).toEqual([2, 1, 'LOAD-102']);
    const fromBelow = await checkJson(path.join(inside, 'admin'), '../sub/deep/../run.log');
    expect(fromBelow.body.diagnostics?.[0]?.code).toBe('LOAD-102');
  });

  it('an absolute path is not folded either', async () => {
    const { root } = linkedOut();
    const err = await readLog({ log: path.join(root, 'logs') + '/../server.log', cwd: root, root }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CliRefusal);
    expect((err as CliRefusal).code).toBe('CLI-002');
    const inside = linkedIn();
    expect((await readLog({ log: path.join(inside, 'sub', 'deep') + '/../run.log', cwd: '/', root: inside })).text).toBe(NAMED);
  });

  it('the MCP check tool reads the same file, and refuses the same path', async () => {
    const { root } = linkedOut();
    const client = await connect(root);
    const refused = await call(client, 'check', { log: 'logs/../server.log', noTypes: true });
    expect(refused.isError).toBe(true);
    expect(refused.structuredContent as unknown).toMatchObject({ ok: false, code: 'CLI-002', message: 'the log file logs/../server.log is outside the app root' });
    const inside = linkedIn();
    const read = await call(await connect(inside), 'check', { log: 'sub/deep/../run.log', noTypes: true });
    expect((read.structuredContent as unknown as Body).diagnostics?.[0]?.code).toBe('LOAD-102');
  });

  it('a path with no link reads the file it read before: `..` through real folders, and a plain file', async () => {
    const root = makeCheckApp(tempDir());
    mkdirSync(path.join(root, 'logs', 'old'), { recursive: true });
    writeFileSync(path.join(root, 'server.log'), INSIDE);
    // The last one goes through a folder that does not exist: nothing there can be a link, and the containment check joins it as written (project.ts), as before.
    for (const log of ['server.log', './server.log', 'logs/../server.log', 'logs/old/../../server.log', 'missing/../server.log']) {
      expect((await readLog({ log, cwd: root, root })).text, log).toBe(INSIDE);
    }
    expect((await readLog({ log: '../server.log', cwd: path.join(root, 'admin'), root })).text).toBe(INSIDE);
    const out = await readLog({ log: '../outside.log', cwd: root, root }).catch((e: unknown) => e);
    expect((out as CliRefusal).code).toBe('CLI-002');
  });
});

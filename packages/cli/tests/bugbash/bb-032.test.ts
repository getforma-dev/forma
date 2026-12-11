// BB-032 (bug bash stage 1 round 2, T1.5): `forma agents --check` (a read-only
// command, D64b) and `forma agents` read AGENTS.md, CLAUDE.md and each skill
// file whole, with no cap. Over about 512 MB Node cannot make the string, and
// the command failed with an uncoded 'internal error', exit 1; below that it
// read the whole file into memory (910 MB peak for a 400 MB file). The same
// uncoded exit for an agent folder that cannot be searched (.claude at mode
// 000), with an absolute path in the text. D62(c): reads of agents are in the
// coded surface; §19: a refusal has a code and one next.
//
// The answer: --check lists a file over the cap as stale ('larger than forma
// reads'), exit 2; the write door refuses with a code before the first write:
// CLI-021 (D65b), "Cannot edit this file safely (not UTF-8 text, or larger
// than forma reads)", exit 2.

import { chmodSync, closeSync, existsSync, ftruncateSync, openSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../../src/cli.js';
import { explainOwnCode } from '../../src/commands/explain.js';
import { syncAgents } from '../../src/core/agents.js';
import { loadBundle } from '../../src/core/knowledge.js';
import { SOURCE_FILE_CAP } from '../../src/core/source-guard.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeStack, tempDir } from '../fixtures.js';

const POSIX = process.platform !== 'win32';
const ROOT_USER = typeof process.getuid === 'function' && process.getuid() === 0;
const CLI = ownVersion();
/** A size no agent file reaches, and that Node cannot read into one string. */
const HUGE = 600 * 1024 * 1024;

function capture() {
  let out = '';
  let err = '';
  return { stdout: { write: (s: string) => (out += s) }, stderr: { write: (s: string) => (err += s) }, text: () => ({ out, err }) };
}

async function forma(root: string, argv: string[]) {
  const io = capture();
  const exit = await run(argv, { cwd: root, env: {}, reexec: false, stdout: io.stdout, stderr: io.stderr });
  return { exit, ...io.text() };
}

/** Grows `file` to `size` bytes without writing them (a sparse file: no disk, no time). */
function growTo(file: string, size: number): void {
  const fd = openSync(file, 'r+');
  try {
    ftruncateSync(fd, size);
  } finally {
    closeSync(fd);
  }
}

interface AgentsAnswer {
  ok: boolean;
  code?: string | null;
  kind?: string;
  message?: string;
  next: string[];
  files?: Array<{ path: string; state: string; detail?: string; written: boolean }>;
}

describe('agents reads its files with a cap (BB-032)', () => {
  it('--check, AGENTS.md one byte over the cap: stale, "larger than forma reads", and the other file still answered', () => {
    const root = makeStack(tempDir());
    syncAgents(root, { skill: false, check: false, cliVersion: CLI });
    growTo(path.join(root, 'AGENTS.md'), SOURCE_FILE_CAP + 1);
    const outcome = syncAgents(root, { skill: false, check: true, cliVersion: CLI });
    expect(outcome.files).toEqual([
      { path: 'AGENTS.md', state: 'stale', detail: 'larger than forma reads', written: false },
      { path: 'CLAUDE.md', state: 'current', written: false },
    ]);
  });

  it('--check --json, a 600 MB AGENTS.md: exit 2 with a files[] answer, never an internal error', async () => {
    const root = makeStack(tempDir());
    await forma(root, ['agents']);
    growTo(path.join(root, 'AGENTS.md'), HUGE);
    const r = await forma(root, ['agents', '--check', '--json']);
    expect(r.exit).toBe(2);
    const body = JSON.parse(r.out) as AgentsAnswer;
    expect(body.kind).toBeUndefined();
    expect(body.ok).toBe(false);
    expect(body.files!.find((f) => f.path === 'AGENTS.md')).toMatchObject({ state: 'stale', detail: 'larger than forma reads' });
    expect(body.next.length).toBeGreaterThan(0);
  });

  it('--check, a 600 MB CLAUDE.md: the same answer for that file', async () => {
    const root = makeStack(tempDir());
    await forma(root, ['agents']);
    growTo(path.join(root, 'CLAUDE.md'), HUGE);
    const r = await forma(root, ['agents', '--check', '--json']);
    expect(r.exit).toBe(2);
    expect((JSON.parse(r.out) as AgentsAnswer).files!.find((f) => f.path === 'CLAUDE.md')).toMatchObject({ state: 'stale', detail: 'larger than forma reads' });
  });

  it('the write door, a 600 MB AGENTS.md: a coded refusal naming the file, and nothing is written', async () => {
    const root = makeStack(tempDir());
    writeFileSync(path.join(root, 'AGENTS.md'), '# mine\n');
    growTo(path.join(root, 'AGENTS.md'), HUGE);
    const r = await forma(root, ['agents', '--json']);
    const body = JSON.parse(r.out) as AgentsAnswer;
    expect(body.kind).not.toBe('failure');
    // D65(b): the code for a file forma cannot edit safely, not CLI-004 ("Anchor not unique").
    expect(body.code).toBe('CLI-021');
    expect(r.exit).toBe(2);
    expect(body.message).toContain('AGENTS.md');
    expect(body.message).toContain('larger than forma reads');
    expect(body.message).not.toContain(root);
    expect(body.next.length).toBe(1);
    // Nothing was written: AGENTS.md keeps its size and CLAUDE.md was not created.
    expect(statSync(path.join(root, 'AGENTS.md')).size).toBe(HUGE);
    expect(existsSync(path.join(root, 'CLAUDE.md'))).toBe(false);
  });

  it('the write door at the unit: one byte over the cap is CLI-021 (D65b), exit 2, for AGENTS.md and for CLAUDE.md', () => {
    for (const rel of ['AGENTS.md', 'CLAUDE.md']) {
      const root = makeStack(tempDir());
      writeFileSync(path.join(root, rel), '# mine\n');
      growTo(path.join(root, rel), SOURCE_FILE_CAP + 1);
      let caught: unknown;
      try {
        syncAgents(root, { skill: false, check: false, cliVersion: CLI });
      } catch (err) {
        caught = err;
      }
      expect(caught, rel).toMatchObject({ code: 'CLI-021', exit: 2 });
      expect((caught as Error).message, rel).toContain(`${rel} is larger than forma reads (4 MiB)`);
      expect(statSync(path.join(root, rel)).size).toBe(SOURCE_FILE_CAP + 1);
    }
  });

  it('forma explain CLI-021 names the file over the read cap as one of its sources', () => {
    const data = explainOwnCode(loadBundle('3.2.0'), 'CLI-021')!;
    expect(data.why).toContain('larger than forma reads (4 MiB)');
    expect(data.why).toContain('over the read cap');
  });

  it.skipIf(!POSIX || ROOT_USER)('--check --client claude --skill with .claude/ at mode 000: CLI-019 naming the folder, no absolute path', async () => {
    const root = makeStack(tempDir());
    await forma(root, ['agents', '--client', 'claude', '--skill']);
    chmodSync(path.join(root, '.claude'), 0o000);
    try {
      const r = await forma(root, ['agents', '--check', '--client', 'claude', '--skill', '--json']);
      const body = JSON.parse(r.out) as AgentsAnswer;
      expect(body.code).toBe('CLI-019');
      expect(r.exit).toBe(3);
      expect(body.message).toContain('.claude');
      expect(body.message).not.toContain(root);
    } finally {
      chmodSync(path.join(root, '.claude'), 0o755);
    }
  });

  it('control: a file under the cap is read as before, byte for byte', async () => {
    const root = makeStack(tempDir());
    writeFileSync(path.join(root, 'AGENTS.md'), `# mine\n${'x'.repeat(100_000)}\n`);
    const r = await forma(root, ['agents', '--json']);
    expect(r.exit).toBe(0);
    expect(readFileSync(path.join(root, 'AGENTS.md'), 'utf8').startsWith(`# mine\n${'x'.repeat(100_000)}\n`)).toBe(true);
    expect((await forma(root, ['agents', '--check'])).exit).toBe(0);
  });
});

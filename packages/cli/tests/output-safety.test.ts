// Bug bash stage 1 round 1 (FORMA-400): output safety on both doors. Every
// string a door echoes from argv, a tool call or a project file goes through
// the one renderer (plan §10 "Untrusted output"): stripped, capped and quoted.

import { describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { makeStack, tempDir } from './fixtures.js';
import { call, connect, textOf } from './mcp-client.js';

/** ESC, BEL, the C1 CSI, bidi overrides and isolates, zero-width and tag characters. */
const RAW = /[\x1b\x07\x9b​-‏‪-‮⁦-⁩\u{e0000}-\u{e007f}]/u;
/** A terminal escape, an OSC title with BEL, a bidi override and a zero-width space. */
const HOSTILE = 'x\u001b[2J\u001b]0;pwn\u0007‮evil​';

async function runIn(cwd: string, argv: string[]) {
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
}

describe('BB-008: usage refusals render the echoed argument', () => {
  it('strips an unknown command, an unknown flag and a stray argument in the text form', async () => {
    const root = makeStack(tempDir());
    for (const argv of [[HOSTILE], [`--${HOSTILE}`], ['info', HOSTILE], ['info', `--${HOSTILE}=1`], ['explain', 'A', HOSTILE]]) {
      const r = await runIn(root, argv);
      expect(r.exit, JSON.stringify(argv)).toBe(2);
      expect(r.err, JSON.stringify(argv)).not.toMatch(RAW);
      expect(r.err.split('\n').filter((l) => l.startsWith('next:')).every((l) => /^next: forma( [a-z]+)? --help$|^next: forma explain [A-Z]/.test(l)), r.err).toBe(true);
    }
  });

  it('strips the argument in the JSON form, explain included', async () => {
    const root = makeStack(tempDir());
    for (const argv of [[HOSTILE, '--json'], ['info', HOSTILE, '--json'], ['explain', 'X‮​\u{e0041}', '--json']]) {
      const r = await runIn(root, argv);
      expect(r.exit, JSON.stringify(argv)).toBe(2);
      const data = JSON.parse(r.out);
      expect(data).toMatchObject({ schema: 'forma-refusal/1', code: null, kind: 'usage' });
      expect(data.message, JSON.stringify(argv)).not.toMatch(RAW);
    }
  });

  it('caps a 100 KB argument at the message cap on both doors', async () => {
    const root = makeStack(tempDir());
    const big = 'A'.repeat(100_000);
    const json = await runIn(root, ['info', big, '--json']);
    expect(json.exit).toBe(2);
    expect(JSON.parse(json.out).message.length).toBeLessThanOrEqual(300);
    for (const argv of [[big], ['info', big], [`--${big}`]]) {
      const text = await runIn(root, argv);
      expect(text.exit).toBe(2);
      expect(text.err.length).toBeLessThan(1_000);
    }
  });

  it('MCP explain strips the code it echoes, in the text and the structured content', async () => {
    const client = await connect(makeStack(tempDir()));
    const result = await call(client, 'explain', { code: `X${HOSTILE}\u{e0041}` });
    expect(result.isError).toBe(true);
    expect(textOf(result)).not.toMatch(RAW);
    expect((result.structuredContent as { message: string }).message).not.toMatch(RAW);
  });
});

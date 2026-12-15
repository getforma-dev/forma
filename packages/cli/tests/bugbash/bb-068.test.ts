// BB-068 (bug bash stage 1 round 3, T1.7): `forma check` never answered when
// the installed compiler blocked the thread it ran on. The triage's state is
// few file handles left: the compiler's esbuild.transformSync waits in
// Atomics.wait, with no timeout, for a service that cannot start. BB-030's
// deadline was a timer on the same thread, so it never fired.
//
// The class is every synchronous stall of the compiler layer's third-party
// code, so the stand-in is the plainest one: a compiler whose plugin waits on
// a SharedArrayBuffer for good, as esbuild's sync service does. The compiler
// layer now runs in a worker thread the CLI owns, and the deadline, on the
// main thread, terminates it. Each case runs the built bin (the one-shot door,
// then `forma mcp` over stdio); before the fix each was killed at its limit.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir, write } from '../fixtures.js';
import { checkBin, installCli, mcpChild } from './r3-fixtures.js';

/** A compiler whose plugin blocks its thread for good on the pages named, as esbuild's sync service does when it cannot start. */
function blockingCompiler(pages: string[]): string {
  return `
const BLOCKED = ${JSON.stringify(pages)};
export function formaSsrPlugin(options) {
  return {
    name: 'blocks-its-thread',
    setup(build) {
      build.onStart(() => {
        if (BLOCKED.includes(options.page)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
      });
    },
  };
}
`;
}

function app(blocked: string[]): string {
  const root = makeCheckApp(tempDir());
  write(path.join(root, 'admin', 'node_modules', '@getforma', 'compiler', 'dist', 'index.js'), blockingCompiler(blocked));
  return root;
}

const STALLED_6 = 'skipped: its bundle did not finish in 6 s; a file its build reads may not be a regular file';
const STALLED_2 = 'skipped: its bundle did not finish in 2 s; a file its build reads may not be a regular file';

describe('BB-068: a compiler that blocks its thread does not stop check from answering', () => {
  it('one page blocks: it is skipped with the deadline line, and the other page is checked', () => {
    const r = checkBin(app(['home']));
    expect(r.signal).toBeNull();
    expect(r.exit).toBe(0);
    expect(r.body!.info).toContain(`page home ${STALLED_6}`);
    expect(r.body!.layers.compiler).toBe('ran');
    expect(r.body!.diagnostics).toEqual([]);
    expect(r.stderr).toBe('');
  }, 60_000);

  it('every page blocks: each is skipped (6 s, then 2 s), the layer is n/a, and check still answers', () => {
    const r = checkBin(app(['home', 'about']));
    expect(r.signal).toBeNull();
    expect(r.exit).toBe(0);
    expect(r.body!.info).toContain(`page home ${STALLED_6}`);
    expect(r.body!.info).toContain(`page about ${STALLED_2}`);
    expect(r.body!.info).toContain('compiler layer n/a: every server-rendered entry was skipped');
    expect(r.body!.layers.compiler).toBe('n/a');
  }, 60_000);

  it('MCP over stdio: the call is answered, and the session lives on with a new worker', async () => {
    const root = app(['home']);
    installCli(root);
    const session = await mcpChild(root);
    try {
      const first = await session.call('check', { noTypes: true });
      expect(first.isError).not.toBe(true);
      expect((first.structuredContent as { info: string[] }).info).toContain(`page home ${STALLED_6}`);
      expect(first.structuredContent).toMatchObject({ layers: { compiler: 'ran' } });
      // The same session, after its worker was terminated: it answers again.
      const second = await session.call('check', { noTypes: true });
      expect((second.structuredContent as { info: string[] }).info).toContain(`page home ${STALLED_6}`);
      expect(second.structuredContent).toMatchObject({ layers: { compiler: 'ran' } });
      // And it ends as a session does when the client closes stdin.
      expect(await session.close()).toBe(0);
    } finally {
      await session.close();
    }
  }, 90_000);
});

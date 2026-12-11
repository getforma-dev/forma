// BB-060, the half its byte search cannot see (the round 3 fix review's last
// should-fix): an app folder renamed or moved after a build, then built again
// with a plain `cargo build`. cargo calls the binary fresh and rewrites its
// dep-info, so nothing under target/ names the old folder any more; the binary
// still reads the old folder's admin/dist, which is gone, and its path cannot
// be told from a string that only looks like one. verify full then ended with
// VERIFY-003 "Frontend not built yet" beside `build ok, dist ok`, and a next
// line that sends the reader to the frontend: the build passes, and the run
// ends the same way again.
//
// The server's own words say it: it found no frontend, and the manifest that
// this run's build wrote is there. An info line says what that means and the
// one next line clears it.

import { describe, expect, it } from 'vitest';
import { serveOutcome, type RunState } from '../../src/commands/verify.js';
import type { ResolveContext } from '../../src/core/bind-parse.js';
import type { Manifest } from '../../src/core/build-report.js';
import type { ServeResult } from '../../src/core/serve-probe.js';
import { tempDir } from '../fixtures.js';

/** What each template's server prints when its Assets hold no manifest.json, word for word. */
const TEMPLATES = {
  'minimal and dashboard': '\n  Error: Frontend not built yet.\n\n  Run these commands first:\n    cd admin\n    npm ci\n    npm run build\n\n',
  'native-router': 'Frontend not built: cd admin && npm ci && npm run build\n',
};

const exited = (stderr: string): ServeResult => ({ url: null, loopback: false, exitedEarly: true, exitCode: 1, stdout: '', stderr, findings: [], pages: 0 });
const MANIFEST = { routes: { '/': { mode: 'ssr' } }, aliases: {} } as unknown as Manifest;

function outcome(stderr: string, manifest: Manifest | null = MANIFEST, manifestFile?: string): RunState {
  const ctx: ResolveContext & { manifestFile?: string } = { manifest, config: null, root: tempDir(), ...(manifestFile ? { manifestFile } : {}) };
  const st: RunState = { diagnostics: [], info: [], steps: { build: 'ok', dist: 'ok', cargo: 'ok' }, next: [] };
  serveOutcome(exited(stderr), ctx, () => null, st);
  return st;
}

const NEXT = 'Run cargo clean in the app root, then forma verify full again';

describe('BB-060: the server finds no frontend, and the one this run built is there', () => {
  for (const [template, stderr] of Object.entries(TEMPLATES)) {
    it(`${template}: VERIFY-003, why, and cargo clean as the one next line`, () => {
      const st = outcome(stderr);
      expect(st.diagnostics.map((d) => d.code)).toEqual(['VERIFY-003']);
      expect(st.info).toEqual([
        'the server found no frontend, though admin/dist/manifest.json is there: its binary was built in another folder (an app folder renamed or moved since), or before the frontend was',
      ]);
      expect(st.next).toEqual([NEXT]);
    });
  }

  it("names the configured outputDir's manifest", () => {
    const st = outcome(TEMPLATES['native-router'], MANIFEST, 'admin/public/out/manifest.json');
    expect(st.info[0]).toContain('though admin/public/out/manifest.json is there');
  });

  it('no manifest: the server is right, and nothing is added', () => {
    const st = outcome(TEMPLATES['native-router'], null);
    expect(st.diagnostics.map((d) => d.code)).toEqual(['VERIFY-003']);
    expect([st.info, st.next]).toEqual([[], []]);
  });

  it('any other early exit: nothing is added', () => {
    const st = outcome("thread 'main' panicked at src/main.rs:9:5:\nno frontend\n");
    expect(st.diagnostics.map((d) => d.code)).toEqual(['VERIFY-003']);
    expect([st.info, st.next]).toEqual([[], []]);
  });
});

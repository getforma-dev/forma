// BB-190 (bug bash round 7, E.1): an app's own line that holds a word shaped
// like a server code that Forma does not define (`LOAD-301 has no driver
// yet`) failed bind in verify full and exited 2 in check --log. A code read in
// no fixed form that this Forma version's catalogue lacks is a warning at most;
// it is still listed. The fixed forms keep their severity.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { serveOutcome, type RunState } from '../../src/commands/verify.js';
import { bundleCodes } from '../../src/core/knowledge.js';
import type { ServeResult } from '../../src/core/serve-probe.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir, write } from '../fixtures.js';

const ERROR_LINE = (message: string) => `2026-12-11T00:43:52.835947Z ERROR app: ${message}\n`;

async function checkLog(log: string) {
  const root = makeCheckApp(tempDir());
  write(path.join(root, 'server.log'), log);
  const { exit, data } = await checkCommand.run({ noTypes: true, log: 'server.log' }, { cwd: root, cliVersion: ownVersion() });
  return { exit, found: data.diagnostics.map((d) => [d.code, d.severity]) };
}

describe('BB-190: a code that Forma does not define, in no fixed form, is no error', () => {
  it.each([
    ['a bare line', 'LOAD-301 has no driver yet\n'],
    ['after other text', 'seeded loads: LOAD-301, LOAD-302\n'],
    ['a tracing ERROR line', ERROR_LINE('LOAD-301 has no driver yet')],
    ['a tracing ERROR line, the code in a field', ERROR_LINE('no driver code=LOAD-301')],
  ])('check --log, %s: listed, exit 0', async (_what, log) => {
    const r = await checkLog(log);
    expect(r.found.map(([code]) => code)).toContain('LOAD-301');
    expect(r.found.some(([, severity]) => severity === 'error')).toBe(false);
    expect(r.exit).toBe(0);
  });

  it('control: a code Forma defines, in the same form, is still an error', async () => {
    const r = await checkLog('LOAD-102 has no driver yet\n');
    expect(r.found).toEqual([['LOAD-102', 'error']]);
    expect(r.exit).toBe(2);
  });

  it('verify full: the server that printed it on stderr and listened does not fail bind', () => {
    const root = makeCheckApp(tempDir());
    const r: ServeResult = { url: 'http://127.0.0.1:1/', loopback: true, exitedEarly: false, exitCode: null, stdout: '', stderr: 'LOAD-301 has no driver yet\n', findings: [], pages: 2 };
    const st: RunState = { diagnostics: [], info: [], steps: {}, next: [] };
    serveOutcome(r, { manifest: null, config: null, root, codes: bundleCodes('3.2.0') }, () => null, st);
    expect(st.diagnostics.map((d) => [d.code, d.severity])).toEqual([['LOAD-301', 'warning']]);
    expect(st.steps.bind).toBe('ok');
  });
});

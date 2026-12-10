// BB-041 (bug bash round 2, T1.10): a relative path that climbs out of the
// app root is shown as <outside-root>/<basename> (plan §10 A1), as an
// absolute path outside the root is. A log's TypeScript location was kept as
// written (`../../../../../etc/passwd`), and a 30-digit line number printed
// as 1.2345678901234568e+29.

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { displayPath, toJson } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir } from '../fixtures.js';

async function check(log: string) {
  const root = makeCheckApp(tempDir());
  writeFileSync(path.join(root, 'server.log'), log);
  const result = await checkCommand.run({ log: 'server.log', noTypes: true }, { cwd: root, cliVersion: ownVersion() });
  return { data: result.data, json: toJson(result.data), text: checkCommand.text(result.data) };
}

describe('paths that climb out of the root, and line numbers past 2^53 (BB-041)', () => {
  const ctx = { root: path.resolve('/srv/app') };

  it('displayPath shows a relative path that leaves the root as <outside-root>/<basename>', () => {
    expect(displayPath('../../etc/passwd', ctx)).toBe('<outside-root>/passwd');
    expect(displayPath('sub/../../x.tsx', ctx)).toBe('<outside-root>/x.tsx');
    expect(displayPath('sub/../a.tsx', ctx)).toBe('a.tsx');
  });

  it('a log\'s TypeScript path that climbs out is <outside-root>/<basename> in file and ts.file, as its Rust path is', async () => {
    const r = await check('BIND-101 route / props label: msg; TypeScript ../../../../../etc/passwd:4:39; Rust ../../../../../etc/shadow:20:8\n');
    const [d] = r.data.diagnostics;
    expect(d.file).toBe('<outside-root>/passwd');
    expect(d.ts).toEqual({ file: '<outside-root>/passwd', line: 4, col: 39 });
    expect(d.rust).toEqual({ file: '<outside-root>/shadow', line: 20, col: 8 });
    for (const s of [r.json, r.text]) expect(s).not.toContain('../');
  });

  it('a 30-digit line number is no number forma prints', async () => {
    const r = await check(`BIND-101 route / props label: msg; TypeScript app.tsx:${'1234567890'.repeat(3)}:39\n`);
    const [d] = r.data.diagnostics;
    expect(Number.isSafeInteger(d.line)).toBe(true);
    expect(Number.isSafeInteger(d.ts?.line)).toBe(true);
    for (const s of [r.json, r.text]) expect(s).not.toMatch(/e\+\d/);
  });
});

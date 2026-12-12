// BB-219 (bug bash round 13, E.1): a path that names a location is the exact
// root-relative path, never cut. displayPath capped it at 300 code points with
// an ellipsis, so a finding's file, its file:line in the text and info's
// pages[].entry could name a file that does not exist.

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { displayPath } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir } from '../fixtures.js';

const LONG = `src/${'deep-feature-folder/'.repeat(20)}invoice-total-calculation-helpers.ts`;

describe('BB-219: a path is never cut', () => {
  it('displayPath keeps a path past 300 characters whole, relative or absolute', () => {
    const root = path.resolve('/srv/app');
    expect(LONG.length).toBeGreaterThan(400);
    expect(displayPath(LONG, { root })).toBe(LONG);
    expect(displayPath(path.join(root, ...LONG.split('/')), { root })).toBe(LONG);
  });

  it("a finding's file and its file:line in the text are the whole path", async () => {
    const root = makeCheckApp(tempDir());
    writeFileSync(path.join(root, 'server.log'), `BIND-101 route / props label: msg; TypeScript ${LONG}:4:39\n`);
    const result = await checkCommand.run({ log: 'server.log', noTypes: true }, { cwd: root, cliVersion: ownVersion() });
    const [d] = result.data.diagnostics;
    expect(d.file).toBe(LONG);
    expect(checkCommand.text(result.data)).toContain(`${LONG}:4:39`);
  });
});

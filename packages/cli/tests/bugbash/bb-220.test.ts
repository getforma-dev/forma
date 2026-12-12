// BB-220 (bug bash round 14, C.1): BB-219's rule, a path that names a location
// is never cut, missed two places. The root line of info's text and a refusal's
// `dir` (CLI-003, in the CLI's JSON and MCP's structuredContent) were still cut
// at 300 characters with an ellipsis, so each named a folder that does not exist.

import { describe, expect, it } from 'vitest';
import { infoCommand, infoText, type InfoData } from '../../src/commands/info.js';
import { CliRefusal } from '../../src/core/codes.js';
import { refusalJson } from '../../src/core/refusal.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir } from '../fixtures.js';

const ROOT = `/srv/${'team-monorepo-services-and-frontends/'.repeat(10)}app`;

describe('BB-220: a root or a dir is never cut', () => {
  it("a refusal's dir is the whole path", () => {
    expect(ROOT.length).toBeGreaterThan(300);
    const dir = `${ROOT}/admin`;
    const data = refusalJson(new CliRefusal('CLI-003', 'm', ['npm ci'], { dir, untrusted_fields: ['dir'] }));
    expect(data.dir).toBe(dir);
  });

  it("info's text names the whole root", () => {
    const r = infoCommand.run({}, { cwd: makeCheckApp(tempDir()), cliVersion: ownVersion() }) as { data: InfoData };
    expect(infoText({ ...r.data, root: ROOT })).toContain(ROOT);
  });
});

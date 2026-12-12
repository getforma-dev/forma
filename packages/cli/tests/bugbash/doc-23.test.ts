// DOC-23 (bug bash round 8, H1.2): a timer set with onMount before an
// island's return is BUILD-610 "unsupported pre-return expression or
// mutation", and check's fix line gave only the catalogue's remedy (typed
// props, browserOnly). For that message the fix line first says what
// recipes/add-island says: code that runs in the browser on load goes in an
// element's ref. BUILD-610's other messages keep the catalogue line.

import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import type { CheckData } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir } from '../fixtures.js';

describe('DOC-23: BUILD-610 for code before return names the ref rule', () => {
  it('that message: the ref rule and the recipe, then the catalogue fix; any other: the catalogue fix', async () => {
    const home = [
      '// report: BUILD-610 7 3 unsupported pre-return expression or mutation; the island body may hold signals and handlers',
      '// report: BUILD-610 9 11 props cannot be represented',
    ].join('\n');
    const root = makeCheckApp(tempDir(), { home });
    const r = (await checkCommand.run({}, { cwd: root, cliVersion: ownVersion() })) as { data: CheckData };
    const [pre, other] = r.data.diagnostics.filter((d) => d.code === 'BUILD-610');
    expect([pre.line, other.line]).toEqual([7, 9]);
    expect(pre.fix).toContain('`ref`');
    expect(pre.fix).toContain('forma docs recipes/add-island');
    expect(pre.fix.endsWith('fix-610')).toBe(true);
    expect(other.fix).toBe('fix-610');
  });
});

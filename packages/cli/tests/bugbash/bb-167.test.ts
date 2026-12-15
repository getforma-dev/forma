// BB-167 (bug bash round 6, B.5): check's lint layer does not read a module
// outside the app root that a page imports (tests/lint.test.ts), and did not
// say so: a read-once there was "no findings", with lint among the layers that
// ran. It is named in one info line, as the types layer names it (D58(2)); a
// file that both meet is named once.

import { cpSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { ownVersion } from '../../src/core/versions.js';
import { BUILD_TS, makeCheckApp } from '../check-fixtures.js';
import { tempDir, write } from '../fixtures.js';

const OWN_TS = path.dirname(createRequire(import.meta.url).resolve('typescript/package.json'));
const READ_ONCE = "import { createSignal } from '@getforma/core';\nconst [n, setN] = createSignal(0);\nexport const Counter = () => <p onClick={() => setN(n() + 1)}>{n()}</p>;\n";
const LINT_LINE = 'lint layer skipped "<outside-root>/Counter.tsx": its real path is outside the app root';
const TYPES_LINE = 'types layer skipped "<outside-root>/Counter.tsx": its real path is outside the app root';

/** <temp>/apps/shop, whose two pages hold these; <temp>/packages/ui/Counter.tsx reads a signal once. */
function shop(home: string, about = '', buildTs = BUILD_TS): string {
  const mono = tempDir();
  write(path.join(mono, 'packages', 'ui', 'Counter.tsx'), READ_ONCE);
  write(path.join(mono, 'packages', 'ui', 'node_modules', 'dep', 'index.ts'), 'export const dep = 1;\n');
  return makeCheckApp(path.join(mono, 'apps', 'shop'), { home, about }, buildTs);
}
const UI = '../../../../../packages/ui';
const COUNTER = `import { Counter } from '${UI}/Counter';\nexport const view = Counter;\n`;

async function check(root: string, noTypes = true) {
  const { exit, data } = await checkCommand.run({ noTypes }, { cwd: root, cliVersion: ownVersion() });
  return { exit, data, skipped: data.info.filter((l) => / layer skipped ".*outside-root/.test(l)) };
}

describe('BB-167: a module outside the app root that lint does not read is named', () => {
  it('once, however many pages import it, and it stays unread', async () => {
    const r = await check(shop(COUNTER, COUNTER));
    expect(r.skipped).toEqual([LINT_LINE]);
    expect(r.data.diagnostics).toEqual([]);
    expect(r.exit).toBe(0);
  });

  it("a browser page's too", async () => {
    const r = await check(shop(COUNTER, '', BUILD_TS.replace('ssr: true', 'ssr: false')));
    expect(r.skipped).toEqual([LINT_LINE]);
  });

  it('a file that the types layer names is named once', async () => {
    const root = shop(COUNTER);
    cpSync(OWN_TS, path.join(root, 'admin', 'node_modules', 'typescript'), { recursive: true });
    write(path.join(root, 'admin', 'tsconfig.json'), JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'ESNext', moduleResolution: 'bundler', jsx: 'preserve', lib: ['ES2022'], types: [] }, include: ['src'] }));
    expect((await check(root, false)).skipped).toEqual([TYPES_LINE]);
  }, 60_000);

  it('control: a package under node_modules, and a file that is not there, get no line', async () => {
    const r = await check(shop(`import { dep } from '${UI}/node_modules/dep/index';\nimport { gone } from '${UI}/gone';\nexport const view = [dep, gone];\n`));
    expect(r.skipped).toEqual([]);
  });
});

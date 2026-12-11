// BB-110 (bug bash round 4, C.2): a declaration file that tsconfig's include
// names outside the app root (a monorepo's shared globals.d.ts) was dropped
// from the program, and the app's own healthy files then had false TS2304
// errors. D58(2): such a file is not checked and gets no findings; what it
// declares is known.

import { cpSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeTsOnly, tempDir, write } from '../fixtures.js';

const OWN_TS = path.dirname(createRequire(import.meta.url).resolve('typescript/package.json'));

describe("BB-110: files outside the app root that tsconfig's files and include name", () => {
  it('what they declare is known, they get no findings of their own, and the info line names those that are not .d.ts files', async () => {
    const mono = tempDir();
    const app = makeTsOnly(path.join(mono, 'apps', 'shop'));
    cpSync(OWN_TS, path.join(app, 'node_modules', 'typescript'), { recursive: true });
    write(path.join(mono, 'types', 'globals.d.ts'), 'declare const __BUILD_ID__: string;\n');
    write(path.join(mono, 'types', 'shared.ts'), "interface Shared { id: number }\nconst wrong: number = 'x';\n");
    write(path.join(mono, 'more', 'extra.d.ts'), 'declare const __EXTRA__: number;\n');
    write(
      path.join(app, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: { target: 'ES2022', module: 'ESNext', moduleResolution: 'bundler', strict: true, lib: ['ES5'], types: [], moduleDetection: 'legacy' },
        include: ['src', '../../types'],
        files: ['../../more/extra.d.ts'],
      }),
    );
    write(path.join(app, 'src', 'id.ts'), 'export const id: string = __BUILD_ID__;\nexport const extra: number = __EXTRA__;\nexport const shared: Shared = { id: 1 };\nexport const bad: number = __BUILD_ID__;\n');
    const r = await checkCommand.run({}, { cwd: app, cliVersion: ownVersion() });
    expect(r.data.layers.types).toBe('ran');
    expect(r.data.diagnostics.map((d) => `${d.code} ${d.file}:${d.line}`)).toEqual(['TS2322 src/id.ts:4']);
    expect(r.data.info.filter((l) => l.startsWith('types layer'))).toEqual(['types layer skipped "<outside-root>/shared.ts": its real path is outside the app root']);
    expect(JSON.stringify(r.data)).not.toContain(path.join(mono, 'types'));
  }, 60_000);
});

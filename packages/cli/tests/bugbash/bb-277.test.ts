// BB-277 (3.2.6 bug hunt, B.1): a file outside the app root that esbuild
// refuses. Its text is withheld (BB-177), and the message said that TypeScript
// shows it, which accepts such JSON. The command named is one that runs the tool
// whose words are withheld.

import { cpSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DOORS, lintApp, tsconfig } from '../lint-app.js';
import { installRealEsbuild } from './r2-fixtures.js';

const OWN_TS = path.dirname(createRequire(import.meta.url).resolve('typescript/package.json'));

describe.each(DOORS)('BB-277, %s: a message that withholds a tool\'s words names a command that runs that tool', (_door, door) => {
  it.each([
    ['JSON with a comment', "import a from '../../../../../data/a.json';\nconsole.log(a);\n", '../../../data/a.json', '{\n  // secret-word\n  "a": 1\n}\n'],
    ['JSX in a .js file', "import '../../../../../data/a.js';\n", '../../../data/a.js', 'export const a = <p>secret-word</p>;\n'],
    ['a package.json with a comment', "import '../../../../../data/a';\n", '../../../data/package.json', '{} // secret-word\n'],
  ])('esbuild, %s: forma verify build', async (_what, home, file, text) => {
    const root = lintApp(home, { ssr: true, files: { '../../../data/a.ts': 'export {};\n', [file]: text } });
    installRealEsbuild(path.join(root, 'admin'));
    const data = await door(root);
    expect(data.diagnostics.map((d) => [d.code, d.layer])).toEqual([['CHECK-001', 'compiler']]);
    expect(data.diagnostics[0].message).toContain('forma verify build');
    expect(data.diagnostics[0].message).not.toContain('tsc');
    expect(JSON.stringify(data)).not.toContain('secret-word');
  }, 60_000);

  it('TypeScript: npx tsc', async () => {
    const root = lintApp('export {};\n', { files: { 'tsconfig.json': tsconfig({}, { extends: '../../../base.json' }), '../../../base.json': '{ "compilerOptions": { "strict": tru } }\n' } });
    cpSync(OWN_TS, path.join(root, 'admin/node_modules/typescript'), { recursive: true });
    const own = (await door(root, { noTypes: false })).diagnostics.filter((d) => d.layer === 'types' && d.message.includes('its text is not shown'));
    expect(own.length).toBeGreaterThan(0);
    for (const d of own) expect(d.message).toContain('npx tsc --noEmit -p . in admin/');
  }, 60_000);
});

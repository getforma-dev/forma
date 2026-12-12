// BB-205 (bug bash round 10, H1.1): a name the app declares on the base
// HTMLAttributes in its own jsx.d.ts (max, value) with a type that an element
// interface of @getforma/core's dist/jsx.d.ts does not fit makes TS2430 there,
// in node_modules. Its fix line said to fix it at its file:line, in a vendored
// file npm ci restores. It now names the app's own src/jsx.d.ts and the type
// every element's own fits (Forma's MaybeReactive).

import { cpSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { resetTypesSessions, typesCatalogue } from '../../src/core/types.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeTsOnly, tempDir, write } from '../fixtures.js';

const OWN_TS = path.dirname(createRequire(import.meta.url).resolve('typescript/package.json'));

// The shape of Forma 3.2's own file: a base interface and an element's own type for max.
const FORMA_JSX = `type MaybeReactive<T> = T | (() => T);
declare global {
  namespace JSX {
    interface HTMLAttributes<T extends EventTarget = HTMLElement> { id?: MaybeReactive<string> }
    interface InputHTMLAttributes extends HTMLAttributes<HTMLInputElement> { max?: MaybeReactive<string | number> }
  }
}
export {};
`;

const APP_JSX = `declare global {
  namespace JSX {
    interface HTMLAttributes<T extends EventTarget = HTMLElement> { max?: string }
  }
}
export {};
`;

describe('BB-205: no fix line points into node_modules', () => {
  it("a TS2430 in @getforma/core/dist/jsx.d.ts is fixed in the app's own src/jsx.d.ts", async () => {
    resetTypesSessions();
    const app = makeTsOnly(tempDir());
    cpSync(OWN_TS, path.join(app, 'node_modules', 'typescript'), { recursive: true });
    write(path.join(app, 'node_modules', '@getforma', 'core', 'dist', 'jsx.d.ts'), FORMA_JSX);
    write(path.join(app, 'src', 'jsx.d.ts'), APP_JSX);
    write(
      path.join(app, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: { target: 'ES2022', module: 'ESNext', moduleResolution: 'bundler', strict: true, lib: ['ES2022', 'DOM'], types: [] },
        files: ['node_modules/@getforma/core/dist/jsx.d.ts'],
        include: ['src'],
      }),
    );
    const { exit, data } = await checkCommand.run({}, { cwd: app, cliVersion: ownVersion() });
    const found = data.diagnostics.find((d) => d.code === 'TS2430');
    expect(found?.file).toContain('node_modules');
    expect(found?.fix).toContain('src/jsx.d.ts');
    expect(found?.fix).not.toContain('node_modules');
    expect(found?.fix).not.toContain('admin/');
    expect(found?.fix).toContain('() => string | number');
    // Its only error is in node_modules: the next line sends no one to its file:line.
    expect(data.next.join('\n')).not.toContain('file:line');
    expect(exit).toBe(2);
  }, 60_000);

  it.each(['TS2430', 'TS2717'])('%s there names admin/src/jsx.d.ts in a stack app', (code) => {
    const file = path.join(tempDir(), 'admin', 'node_modules', '@getforma', 'core', 'dist', 'jsx.d.ts');
    const fix = typesCatalogue(code, "Interface 'InputHTMLAttributes' incorrectly extends interface 'HTMLAttributes<HTMLInputElement>'.", 'stack', file).fix;
    expect(fix).toContain('admin/src/jsx.d.ts');
    expect(fix).not.toContain('file:line');
  });

  it("control: a TS2430 in the app's own file keeps the plain fix", () => {
    const file = path.join(tempDir(), 'admin', 'src', 'jsx.d.ts');
    expect(typesCatalogue('TS2430', 'incorrectly extends', 'stack', file).fix).toContain('file:line');
  });
});

describe("BB-205: recipes/form-post's jsx.d.ts paragraph", () => {
  it('gives the rule for a name another element already declares, not for open alone', () => {
    const recipe = readFileSync(path.join(import.meta.dirname, '..', '..', 'knowledge', '3.2.0', 'recipes', 'form-post.md'), 'utf8');
    const paragraph = recipe.split('\n').find((l) => l.includes('TS2430')) ?? '';
    expect(paragraph).toContain('`value`');
    expect(paragraph).toContain('() => string | number');
  });
});

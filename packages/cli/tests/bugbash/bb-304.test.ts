// BB-304 (3.2.7 bug hunt, round 3, A.3): for a name that is neither installed
// nor in package.json, check printed an install command with whatever the code
// said: `npm i forma`, which is not Forma; `npm i react`; `npm i src` for
// 'src/util/b'. A name that somebody made up can be anybody's package, so no
// answer of check holds such a command.

import { describe, expect, it } from 'vitest';
import { check, DOORS, lintApp } from '../lint-app.js';

const HOME = 'admin/src/home/app.tsx';
const NONE = (pkg: string) => `${pkg} is not installed, and admin/package.json does not name it`;
/** The finding of an app whose home page imports this name: its message after esbuild's words, and its fix line. */
async function said(name: string, files = {}, door = DOORS[0][1]): Promise<[string, string]> {
  const { found, data } = await check(lintApp(`import '${name}';\n`, { files }), door);
  expect(found.map(([code, file, line]) => [code, file, line])).toEqual([['CHECK-001', HOME, 1]]);
  expect(JSON.stringify(data)).not.toMatch(/\b(?:npm|pnpm|yarn)\b[^"]* (?:i|add|install)\b/);
  const words = `Could not resolve "${name}": `;
  expect(data.diagnostics[0].message.slice(0, words.length)).toBe(words);
  return [data.diagnostics[0].message.slice(words.length), data.diagnostics[0].fix];
}

describe('BB-304: no command that installs a name from the code', () => {
  it.each(DOORS)('%s: correct the name, or install the package that the reader knows', async (_door, door) => {
    expect(await said('leaflet/dist/leaflet.css', {}, door)).toEqual([NONE('leaflet'), 'Correct the name. If it is a package that you know and want, install it.']);
    expect((await said('@acme/made-up', {}, door))[0]).toBe(NONE('@acme/made-up'));
  });

  it('a name whose first part is a folder of the app: a path needs ./ or an alias', async () => {
    const files = { 'src/util/b.ts': 'export {};\n', '../shared/c.ts': 'export {};\n' };
    for (const [name, pkg, folder] of [['src/util/b', 'src', 'admin/src'], ['util/b', 'util', 'admin/src/util'], ['shared/c', 'shared', 'shared'], ['home/app', 'home', 'admin/src/home']]) {
      // Both, since a folder may have the name of the package that is meant.
      expect(await said(name, files)).toEqual([`${NONE(pkg)}; ${folder} is a folder of the app, and a path needs ./ or an alias`, 'Correct the name. If it is a package that you know and want, install it.']);
    }
  });

  it.each(['react', 'react-dom/client', '@headlessui/react', 'vue', '@vue/shared', 'vue-router'])("React and Vue, %s: their libraries do not work", async (name) => {
    expect((await said(name))[1]).toBe('Forma is not React: React or Vue component libraries do not work.');
  });

  it('control: a name that only begins so', async () => {
    for (const name of ['@lit/reactive-element', 'some-reactivity', 'preact']) expect((await said(name))[1]).toMatch(/^Correct the name\./);
  });

  it.each(['forma', 'formajs', 'formajs/server'])("Forma's own name without its scope, %s: the package that is Forma's", async (name) => {
    expect((await said(name))[1]).toBe("Forma's package is @getforma/core.");
  });
});

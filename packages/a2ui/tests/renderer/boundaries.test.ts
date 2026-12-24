import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';

const SOURCE = resolve(import.meta.dirname, '../../src');
/** Signals and their owners, and the one thing the kernel builds with: the keyed list. What draws an element is the catalog's. */
const FROM_CORE = new Set(['createComputed', 'createEffect', 'createList', 'createRoot', 'createSignal', 'createUnownedRoot', 'on', 'runWithOwner', 'untrack']);

/** The imports of a file in `renderer/` that break the direction `generated <- engine <- renderer <- basic`. */
function wrongImports(code: string): string[] {
  const allowed = /^\.\/[\w-]+\.js$|^\.\.\/engine\/[\w-]+\.js$|^\.\.\/generated\/(?!basic-)[\w-]+\.js$|^\.\.\/\.\.\/\.\.\/shared\/check\.js$/;
  const specifiers = ts.preProcessFile(code, true, true).importedFiles.map(({ fileName }) => fileName);
  const core = [...code.matchAll(/(?:import|export)\s+([^;]*?)\s+from\s+'@getforma\/core'/g)].flatMap(([, clause = '']) => {
    const names = /^(?:type\s+)?\{([^}]*)\}$/.exec(clause)?.[1];
    return names === undefined ? ['*'] : names.split(',').map(name => name.trim().split(' as ')[0]!).filter(name => name !== '' && !FROM_CORE.has(name));
  });
  const counted = [...code.matchAll(/from\s+'@getforma\/core'/g)].length;
  return [...specifiers.filter(name => name !== '@getforma/core' && !allowed.test(name)), ...core, ...(specifiers.filter(name => name === '@getforma/core').length > counted ? ['@getforma/core'] : [])];
}

it('renderer/ imports itself, the engine, the tables and signals, and nothing of a catalog', () => {
  const files = readdirSync(join(SOURCE, 'renderer'));
  expect(files.length).toBeGreaterThan(8);
  for (const file of files) expect(wrongImports(readFileSync(join(SOURCE, 'renderer', file), 'utf8')), file).toEqual([]);
});

it('nothing under renderer/ or engine/ is a component, and nothing under engine/ knows the renderer', () => {
  const read = (folder: string): string[] => readdirSync(join(SOURCE, folder)).map(file => readFileSync(join(SOURCE, folder, file), 'utf8'));
  expect([...readdirSync(join(SOURCE, 'renderer')), ...readdirSync(join(SOURCE, 'engine'))].filter(file => !file.endsWith('.ts'))).toEqual([]);
  expect(read('engine').filter(code => code.includes('/renderer/'))).toEqual([]);
});

it('the import rule goes red', () => {
  const wrong = {
    "import { h } from '@getforma/core';": 'h', "import { createSignal, mount as put } from '@getforma/core';": 'mount', "import * as core from '@getforma/core';": '*', "const core = await import('@getforma/core');": '@getforma/core',
    "import { Text } from '../basic/Text.js';": '../basic/Text.js', "import type { TextComponent } from '../generated/basic-types.js';": '../generated/basic-types.js',
    "export { catalogFromDocument } from '../testing/catalog.js';": '../testing/catalog.js', "const late = import('@getforma/ag-ui');": '@getforma/ag-ui',
  };
  for (const [code, name] of Object.entries(wrong)) expect(wrongImports(code), code).toEqual([name]);
});

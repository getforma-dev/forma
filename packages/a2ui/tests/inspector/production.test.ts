// @vitest-environment node
// The inspector is only in a build for development: SECURITY.md, AS-16. It reads the source, bundled as an application's
// build does it: `packages/a2ui/tsup.config.ts` says which file the entry is under which condition.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build, type Metafile } from 'esbuild';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import * as production from '../../src/inspector-production.js';
import { STYLE } from '../../src/inspector/style.js';
import { assertBuilt } from '../../e2e/support/page.js';

const PACKAGE = resolve(__dirname, '../..');
const PAGE = `
import { MessageProcessor, renderSurfaces } from '@getforma/a2ui';
import { basicCatalog } from '@getforma/a2ui/basic';
const processor = new MessageProcessor({ catalogs: [basicCatalog] });
const views = renderSurfaces(processor, document.body);
`;
const INSPECTED = `${PAGE}
import { inspect } from '@getforma/a2ui/inspector';
inspect({ processor, views });
`;

/** An application's page, bundled with these conditions from the published files. */
async function bundle(contents: string, conditions: string[]): Promise<{ code: string; inputs: string[]; metafile: Metafile }> {
  const { outputFiles, metafile } = await build({ stdin: { contents, resolveDir: PACKAGE }, absWorkingDir: PACKAGE, bundle: true, write: false, metafile: true, minify: true, format: 'esm', target: 'es2022', conditions, logLevel: 'silent' });
  const [output] = Object.values(metafile.outputs);
  return { code: outputFiles[0]!.text, inputs: Object.entries(output!.inputs).filter(([, { bytesInOutput }]) => bytesInOutput > 0).map(([file]) => file), metafile };
}

describe('the inspector', () => {
  it('a production build of an app that imports the inspector holds none of it', async () => {
    assertBuilt();
    const plain = await bundle(PAGE, ['production']);
    // As esbuild, Rollup and webpack resolve it in production, and as anything does that asks for no condition.
    for (const conditions of [['production'], ['module'], []]) {
      const { code, inputs } = await bundle(INSPECTED, conditions);
      expect(inputs.filter(file => file.includes('dev/'))).toEqual([]);
      // By this file the Forma build knows that a page names the inspector, and says that it is not there.
      expect(inputs.some(file => file.endsWith('dist/inspector.js'))).toBe(true);
      // A sentence of the panel, a line of its look, the name of its element and the format of its file.
      expect(code).not.toMatch(/Agent inspector|forma-a2ui-inspector|a2ui-recording|left alone|aria-posinset/);
      expect(code.length - plain.code.length).toBeLessThan(100);
    }
    // A page that does not name it has the same bytes in development too.
    const without = await bundle(PAGE, ['development', 'module']);
    expect(without.code).not.toMatch(/Agent inspector|forma-a2ui-inspector/);
    // And the words are the right ones: a build for development has them.
    const { code, inputs } = await bundle(INSPECTED, ['development', 'module']);
    expect(inputs.some(file => file.includes('dist/dev/inspector.js'))).toBe(true);
    for (const word of ['Agent inspector', 'forma-a2ui-inspector', 'a2ui-recording', 'left alone', 'aria-posinset']) expect(code).toContain(word);
  });

  it('has the same names in both builds, and does nothing in production', async () => {
    const source = readFileSync(join(PACKAGE, 'src/inspector.ts'), 'utf8');
    const values = [...source.matchAll(/export \{ ([^}]*) \}/g)].flatMap(([, names = '']) => names.split(', ')).filter(name => !name.startsWith('type '));
    expect(Object.keys(production).sort()).toEqual(values.sort());
    const target = new Proxy({}, { get: (_, name) => { throw new Error(`it read ${String(name)}`); } }) as never;
    expect(production.inspect(target)()).toBeUndefined();
    expect(() => production.readRecording('{}')).toThrow('only in a build for development');
    expect(() => production.replay(target, target, target)).toThrow('Resolve packages with the condition "development"');
  });

  it('imports the engine, the renderer and signals, and no catalog, no bridge and no client', () => {
    const allowed = /^\.\/[\w-]+\.js$|^\.\.\/(engine|renderer)\/[\w-]+\.js$|^\.\.\/generated\/types\.js$|^\.\.\/\.\.\/\.\.\/shared\/check\.js$|^@getforma\/core$/;
    const importsOf = (code: string): string[] => ts.preProcessFile(code, true, true).importedFiles.map(({ fileName }) => fileName).filter(name => !allowed.test(name));
    const files = readdirSync(join(PACKAGE, 'src/inspector'));
    expect(files.length).toBeGreaterThan(12);
    for (const file of files) {
      const code = readFileSync(join(PACKAGE, 'src/inspector', file), 'utf8');
      expect(importsOf(code), file).toEqual([]);
      // Of core only what keeps a read from being followed.
      expect([...code.matchAll(/import \{([^}]*)\} from '@getforma\/core'/g)].map(([, names = '']) => names.trim()), file).toEqual(code.includes('@getforma/core\'') ? ['untrack'] : []);
    }
    expect(importsOf("import { h } from '../basic/index.js'; import type { AgUiClient } from '@getforma/ag-ui';")).toEqual(['../basic/index.js', '@getforma/ag-ui']);
    // And nothing of the package but its two entries names it.
    const sources = (readdirSync(join(PACKAGE, 'src'), { recursive: true }) as string[]).filter(file => /\.tsx?$/.test(file) && !/^inspector/.test(file));
    expect(sources.length).toBeGreaterThan(60);
    expect(sources.filter(file => /from '[^']*inspector/.test(readFileSync(join(PACKAGE, 'src', file), 'utf8')))).toEqual([]);
  });

  it('takes nothing from anywhere for its look', () => {
    expect(STYLE).not.toMatch(/url\(|@import/);
    expect(STYLE).toContain('light-dark(');
  });
});

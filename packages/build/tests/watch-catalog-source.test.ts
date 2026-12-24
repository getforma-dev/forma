/**
 * Watch mode reads a `catalog.ts`, and then esbuild reads it again to know what to compare later saves with. A save
 * between the two must not be lost (FORMA-500). Only that moment is controlled here; the watcher is esbuild's own.
 */
import { afterEach, expect, it, vi } from 'vitest';
import type { BuildContext, BuildOptions, Plugin } from 'esbuild';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const control = vi.hoisted(() => ({ contexts: [] as BuildContext[], afterRead: undefined as (() => void) | undefined }));
vi.mock('esbuild', async original => {
  const actual = await original<typeof import('esbuild')>();
  /** The plugin with a pause after each file it loads, before esbuild hears of it. */
  const late = (plugin: Plugin): Plugin => ({
    name: plugin.name,
    setup: builder => plugin.setup({
      ...builder,
      onLoad: (options, load) => builder.onLoad(options, async args => {
        const loaded = await load(args);
        const run = loaded ? control.afterRead : undefined;
        if (run) { control.afterRead = undefined; run(); }
        return loaded;
      }),
    }),
  });
  return {
    ...actual,
    context: async (options: BuildOptions) => {
      const context = await actual.context({ ...options, plugins: (options.plugins ?? []).map(late) });
      control.contexts.push(context);
      return context;
    },
  };
});
import { writeCatalogs } from '../src/catalogs';

let root = '';
afterEach(async () => {
  await Promise.all(control.contexts.splice(0).map(context => context.dispose()));
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

it('a save between the two reads of catalog.ts is written too', async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'forma-catalog-watch-')));
  const generator = join(root, 'node_modules/@getforma/a2ui'), catalog = join(root, 'notes/catalog.ts'), written = join(root, 'notes/generated/catalog.json');
  mkdirSync(generator, { recursive: true });
  writeFileSync(join(generator, 'package.json'), '{"name":"@getforma/a2ui","version":"0.0.0","type":"module","exports":{"./build":"./build.js"}}');
  writeFileSync(join(generator, 'build.js'), `import { writeFileSync } from 'node:fs';
export const writeCatalog = ({ document }, folder) => { writeFileSync(folder + '/generated/catalog.json', JSON.stringify(document)); return []; };`);
  // The folder is there already: a new one beside catalog.ts would start another build by itself, and hide the loss.
  mkdirSync(join(root, 'notes/generated'), { recursive: true });
  const save = (title: string): void => writeFileSync(catalog, `export default { document: { catalogId: 'https://example.com/catalogs/notes/v1/catalog.json', title: '${title}' } };`);
  save('first');

  control.afterRead = () => save('second');
  await writeCatalogs([catalog], true);
  await vi.waitFor(() => expect(readFileSync(written, 'utf8')).toContain('second'), { timeout: 10_000, interval: 20 });

  // The watcher goes on as before.
  save('third');
  await vi.waitFor(() => expect(readFileSync(written, 'utf8')).toContain('third'), { timeout: 10_000, interval: 20 });
}, 30_000);

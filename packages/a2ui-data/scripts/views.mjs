// What a server draws the catalog with, for `./views.json`: the compiled views, the notes and the document. They come
// out of a build with `ssr`, as an application's do, so nothing here knows how a view is compiled.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from '@getforma/build';

const here = resolve(import.meta.dirname, '..');
const dist = join(here, 'dist');
const { catalogId } = JSON.parse(readFileSync(join(here, 'src/generated/catalog.json'), 'utf8'));
const output = mkdtempSync(join(tmpdir(), 'forma-a2ui-data-'));
try {
  const { manifest } = await build({ app: 'a2ui-data', outputDir: output, ssr: true, catalogs: [join(here, 'src/catalog.ts')], entryPoints: [], routes: {} });
  const { views, server } = manifest.catalogs[catalogId];
  mkdirSync(join(dist, 'views'), { recursive: true });
  for (const [name, file] of Object.entries(views)) cpSync(join(output, file), join(dist, 'views', `${name}.ir`));
  cpSync(join(here, 'src/generated/catalog.json'), join(dist, 'catalog.json'));
  const listed = Object.fromEntries(Object.keys(views).map(name => [name, `views/${name}.ir`]));
  writeFileSync(join(dist, 'views.json'), `${JSON.stringify({ id: catalogId, server, views: listed, document: 'catalog.json' }, null, 2)}\n`);
} finally {
  rmSync(output, { recursive: true, force: true });
}

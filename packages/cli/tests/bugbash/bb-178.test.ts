// BB-178 (bug bash round 7, A.1): with `'/about': { js: [] }` in build.ts, the
// build wrote /about as a browser shell with no script (a blank page), and
// verify said done: CLI-007 looked for the server-rendered page only in that
// route's js list, which was empty.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { write } from '../fixtures.js';
import { tsOnlyApp, verify } from './r3-verify-app.js';

const buildTs = (routes: string) => `import { build } from '@getforma/build';

await build({
  app: 'fake',
  ssr: true,
  entryPoints: [
    { entry: 'src/home/app.tsx', outfile: 'home.js' },
    { entry: 'src/about/app.tsx', outfile: 'about.js' },
  ],
  routes: { ${routes} },
  outputDir: 'dist',
  ssrEntryPoints: { home: 'src/home/app.tsx', about: 'src/about/app.tsx' },
});
`;

const HOME = { mode: 'ssr', ir: 'home.1.ir', js: ['home.1.js'], css: [] };
const ALIASES = { 'home.ir': 'home.1.ir', 'about.ir': 'about.1.ir', 'home.js': 'home.1.js' };

/** A TypeScript-only app (verify full stops at the dist step) whose build.ts has `routes` and whose build writes `manifest`. */
function app(routes: string, manifest: object): string {
  const writes = `const fs = require('fs');\nfs.mkdirSync('dist', { recursive: true });\nfs.writeFileSync('dist/manifest.json', ${JSON.stringify(JSON.stringify(manifest))});\n`;
  const root = tsOnlyApp(writes);
  write(path.join(root, 'build.ts'), buildTs(routes));
  write(path.join(root, 'src', 'about', 'app.tsx'), "import { mount } from '@getforma/core';\n");
  return root;
}

describe('BB-178: a blank page is not done', () => {
  it('a browser route with no js and a server-rendered page no route carries: CLI-007 naming both, next at routes in build.ts', async () => {
    const r = await verify(app("'/': { js: ['home'], css: [] }, '/about': { js: [], css: [] }", { routes: { '/': HOME, '/about': { mode: 'browser', js: [], css: [] } }, aliases: ALIASES }), 'full');
    const found = r.data.diagnostics.filter((d) => d.code === 'CLI-007');
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ layer: 'build', route: '/about', page: 'about' });
    expect(found[0].message).toContain('js');
    // The catalogue's fix gives the same direction as the next line, beside the rebuild of the older case.
    expect(found[0].fix).toContain('routes');
    expect(r.data.next.some((line) => line.includes('routes') && line.includes('build.ts'))).toBe(true);
    expect(r.data.done).toBe(false);
    expect(r.exit).toBe(2);
  }, 60_000);

  it('control: a page that has no route yet, and no blank route, is no finding', async () => {
    const r = await verify(app("'/': { js: ['home'], css: [] }", { routes: { '/': HOME }, aliases: ALIASES }), 'full');
    expect(r.data.diagnostics.map((d) => d.code)).not.toContain('CLI-007');
    expect(r.exit).toBe(0);
  }, 60_000);
});

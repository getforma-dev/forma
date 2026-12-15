// entries.ts (step 1.2): build.ts read statically with @babel/parser, never
// run. The three sources below are the 3.2.0 templates' admin/build.ts as
// create-app@3.2.0 writes them (comments trimmed); the slow suite reads the
// scaffolded files themselves.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseBuildConfig, readBuildConfig, ssrEntries } from '../src/core/entries.js';
import { findProject } from '../src/core/project.js';
import { makeStack, tempDir, write } from './fixtures.js';

const MINIMAL = `import { build } from '@getforma/build';

const isSsr = process.argv.includes('--ssr');

await build({
  app: 'app-minimal',
  entryPoints: [
    { entry: 'src/home/app.tsx', outfile: 'home.js' },
    { entry: 'src/about/app.tsx', outfile: 'about.js' },
  ],
  cssEntries: [
    { input: 'src/styles/app.css', outfile: 'app.css' },
  ],
  routes: {
    '/': { js: ['home'], css: ['app'] },
    '/about': { js: ['about'], css: ['app'] },
  },
  outputDir: 'dist',
  ssr: isSsr,
  ...(isSsr ? { ssrEntryPoints: {
    home: 'src/home/app.tsx',
    about: 'src/about/app.tsx',
  } } : {}),
  ...(process.argv.includes('--strict') ? { strict: true } : {}),
  ...(process.argv.includes('--watch') ? { watch: true } : {}),
});
`;

const NATIVE_ROUTER = `import { build } from '@getforma/build';

await build({
  app: 'app-native-router',
  ssr: true,
  entryPoints: [
    { entry: 'src/shell/app.tsx', outfile: 'shell.js' },
    { entry: 'src/home/app.tsx', outfile: 'home.js' },
    { entry: 'src/about/app.tsx', outfile: 'about.js' },
  ],
  ssrEntryPoints: {
    shell: 'src/shell/app.tsx',
    home: 'src/home/app.tsx',
    about: 'src/about/app.tsx',
  },
  navigationGroups: [{ id: 'main', owners: ['shell', 'home', 'about'], client: 'src/navigation.ts' }],
  cssEntries: [{ input: 'src/styles/app.css', outfile: 'app.css' }],
  routes: {
    '/_layout': { js: ['shell'], css: ['app'] },
    '/': { js: ['home'], css: ['app'] },
    '/about': { js: ['about'], css: ['app'] },
  },
  outputDir: 'dist',
  ...(process.argv.includes('--strict') ? { strict: true } : {}),
});
`;

const DASHBOARD = `import { build } from '@getforma/build';

await build({
  app: 'app-dashboard',
  entryPoints: [
    { entry: 'src/app.tsx', outfile: 'dashboard.js', ssr: false },
  ],
  routes: {
    '/': { js: ['dashboard'], css: ['dashboard'] },
  },
  cssEntries: [
    { input: 'src/styles/dashboard.css', outfile: 'dashboard.css', tailwind: true },
  ],
  outputDir: 'dist',
  ...(process.argv.includes('--strict') ? { strict: true } : {}),
  ...(process.argv.includes('--watch') ? { watch: true } : {}),
});
`;

const FILE = path.resolve('/app/admin/build.ts');
const at = (rel: string) => path.resolve('/app/admin', rel);

describe('entries: the 3.2.0 templates', () => {
  it('minimal: the conditional ssr and the conditional ssrEntryPoints spread read as the SSR build', () => {
    const config = parseBuildConfig(MINIMAL, FILE);
    expect(config.ssrMode).toBe('conditional');
    expect(config.unread).toEqual([]);
    expect(config.entryPoints.map((e) => [e.page, e.entry, e.ssr])).toEqual([
      ['home', 'src/home/app.tsx', true],
      ['about', 'src/about/app.tsx', true],
    ]);
    expect(config.ssrEntryPoints).toEqual({ home: 'src/home/app.tsx', about: 'src/about/app.tsx' });
    expect(config.routes).toEqual({ '/': ['home'], '/about': ['about'] });
    expect(ssrEntries(config)).toEqual([
      { page: 'home', entry: at('src/home/app.tsx'), client: at('src/home/app.tsx'), navigationOwner: false },
      { page: 'about', entry: at('src/about/app.tsx'), client: at('src/about/app.tsx'), navigationOwner: false },
    ]);
  });

  it('native-router: ssr on, every page a navigation owner', () => {
    const config = parseBuildConfig(NATIVE_ROUTER, FILE);
    expect(config.ssrMode).toBe('on');
    expect(config.navigationGroups).toEqual([{ id: 'main', owners: ['shell', 'home', 'about'] }]);
    expect(config.routes['/_layout']).toEqual(['shell']);
    expect(ssrEntries(config).map((e) => [e.page, e.navigationOwner])).toEqual([
      ['shell', true],
      ['home', true],
      ['about', true],
    ]);
  });

  it('dashboard: ssr:false entry and no ssr key, so no SSR entry', () => {
    const config = parseBuildConfig(DASHBOARD, FILE);
    expect(config.ssrMode).toBe('off');
    expect(config.entryPoints).toEqual([{ entry: 'src/app.tsx', outfile: 'dashboard.js', page: 'dashboard', ssr: false }]);
    expect(ssrEntries(config)).toEqual([]);
  });
});

describe('entries: other shapes', () => {
  it('resolves top-level const bindings, as-const, spreads and an aliased or namespace import', () => {
    const src = `import { build as forma } from '@getforma/build';
const pages = [{ entry: 'src/a.tsx', outfile: 'a.js' }] as const;
const more = { entry: \`src/b.tsx\`, outfile: 'b.js', ssr: false };
export const ssrEntryPoints = { a: 'src/a.server.tsx' } satisfies Record<string, string>;
await forma({ ssr: true, entryPoints: [...pages, more], ssrEntryPoints });
`;
    const config = parseBuildConfig(src, FILE);
    expect(ssrEntries(config)).toEqual([{ page: 'a', entry: at('src/a.server.tsx'), client: at('src/a.tsx'), navigationOwner: false }]);
    const ns = parseBuildConfig(`import * as b from '@getforma/build';\nb.build({ ssr: true, entryPoints: [{ entry: 'x.tsx', outfile: 'x.js' }] });\n`, FILE);
    expect(ssrEntries(ns).map((e) => e.page)).toEqual(['x']);
  });

  it('names what it cannot read statically instead of guessing', () => {
    const src = `import { build } from '@getforma/build';
import { pages } from './pages';
await build({ ssr: true, entryPoints: pages, ssrEntryPoints: makeMap(), navigationGroups: groups() });
`;
    const config = parseBuildConfig(src, FILE);
    expect(config.unread).toEqual(['entryPoints', 'ssrEntryPoints', 'navigationGroups']);
    expect(ssrEntries(config)).toEqual([]);
    expect(parseBuildConfig('export {}', FILE).unread).toEqual(['build call']);
    expect(parseBuildConfig('this is not { typescript', FILE).unread.length).toBe(1);
  });

  it('never runs build.ts: a top-level side effect does not happen', () => {
    const root = makeStack(tempDir());
    const marker = path.join(root, 'ran.txt');
    write(
      path.join(root, 'admin', 'build.ts'),
      `import { writeFileSync } from 'node:fs';\nimport { build } from '@getforma/build';\nwriteFileSync(${JSON.stringify(marker)}, 'ran');\nawait build({ ssr: true, entryPoints: [{ entry: 'src/a.tsx', outfile: 'a.js' }] });\n`,
    );
    const config = readBuildConfig(findProject(root));
    expect(config?.entryPoints.map((e) => e.page)).toEqual(['a']);
    expect(existsSync(marker)).toBe(false);
  });

  it('returns null when the app has no build.ts', () => {
    expect(readBuildConfig(findProject(makeStack(tempDir())))).toBeNull();
  });
});

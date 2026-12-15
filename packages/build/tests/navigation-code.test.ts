/**
 * BUILD-827 by its code (FORMA-388). navigation-groups.test.ts covers the
 * refusals by message; this pins the code and the exact message that
 * packages/compiler/docs/subset.md shows in BUILD-827's example, and is the
 * test packages/compiler/tests/fixtures/conformance-coverage.json names for it.
 */
import { expect, it } from 'vitest';
import { validateNavigation } from '../src/navigation';
import type { BuildConfig } from '../src/index';

const config = (extra: Partial<BuildConfig>): BuildConfig => ({
  app: 'navigation-code',
  ssr: true,
  entryPoints: [{ entry: 'shell.ts', outfile: 'shell.js' }],
  routes: { '/': { js: ['shell'], css: [] } },
  outputDir: 'dist',
  navigationGroups: [{ id: 'app', owners: ['shell'], client: 'client.ts' }],
  ...extra,
});

it.each(['watch', 'codeSplitting'] as const)('refuses a navigation group with %s as BUILD-827', (option) => {
  expect(() => validateNavigation(config({ [option]: true }))).toThrow(
    'BUILD-827 navigationGroups: requires production SSR without watch or codeSplitting',
  );
});

it('refuses a navigation group without SSR as BUILD-827', () => {
  expect(() => validateNavigation(config({ ssr: false }))).toThrow('BUILD-827 navigationGroups: requires production SSR');
});

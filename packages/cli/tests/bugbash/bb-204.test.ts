// BB-204 (bug bash round 9, H2.1): `forma check` said "no findings" of a
// native-router app whose navigation owner holds a browserOnly island, which
// the build refuses: "BUILD-827 owner shell requires native island
// declarations" (@getforma/build's validateNavigationProduct). The compiler's
// plugin records each owner's product, with every island's mode, on check's
// own write:false result (getSsrEntryProducts); check now reads it. An island
// whose mode is not 'ssr' in a navigation owner is BUILD-827, an error, at the
// island's declaration. DOC-25 (b): its fix line first says what to do.
//
// The stand-in esbuild and a stand-in compiler that records a product as the
// real one does: `// island: <name> <mode> [<file> <offset>]` in the entry.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { ownVersion } from '../../src/core/versions.js';
import { BUILD_TS, makeCheckApp } from '../check-fixtures.js';
import { tempDir, write } from '../fixtures.js';

const RECORDS_PRODUCTS = `
import { readFileSync } from 'node:fs';
import path from 'node:path';
const products = new WeakMap();
export const DIAGNOSTIC_CATALOGUE = Object.freeze([
  { code: 'BUILD-827', title: 'Navigation group is not a closed native product', why: 'why-827', fix: 'fix-827', strict: true },
]);
export function getSsrEntryProducts(result) {
  if (result.errors.length) throw new Error('Cannot consume SSR products from a failed esbuild result');
  return products.get(result) ?? [];
}
export function formaSsrPlugin(options) {
  return {
    name: 'records-products',
    setup(build) {
      build.onEnd((result) => {
        if (result.errors.length) return;
        const src = readFileSync(options.entryPoint, 'utf8');
        const islands = [...src.matchAll(/\\/\\/ island: (\\S+) (\\S+)(?: (\\S+) (\\d+))?/g)].map(([, name, mode, file, offset]) => ({
          name,
          mode,
          ...(options.navigationOwner ? { declaration: (file ? path.resolve(path.dirname(options.entryPoint), file) : options.entryPoint) + '\\0' + (mode === 'ssr' ? '' : 'browser:') + (offset ?? '0'), contract: '{}' } : {}),
        }));
        products.set(result, [{ page: options.page, mode: 'ssr', islands, ...(options.navigationOwner ? { navigationOutlet: 'main' } : {}) }]);
      });
    },
  };
}
`;

/** An app whose home page is a navigation owner and whose about page is not, holding these lines. */
function app(home: string, about = ''): string {
  const buildTs = BUILD_TS.replace("outputDir: 'dist',", "navigationGroups: [{ id: 'main', owners: ['home'], client: 'src/navigation.ts' }],\n  outputDir: 'dist',");
  const root = makeCheckApp(tempDir(), { home, about }, buildTs);
  write(path.join(root, 'admin', 'node_modules', '@getforma', 'compiler', 'dist', 'index.js'), RECORDS_PRODUCTS);
  write(path.join(root, 'admin', 'src', 'navigation.ts'), "import '@getforma/router';\n");
  write(path.join(root, 'admin', 'src', 'home', 'recent.tsx'), 'import { browserOnly } from "@getforma/core";\nexport const RecentPages = browserOnly(Impl);\n');
  return root;
}

async function check(root: string) {
  const { exit, data } = await checkCommand.run({ noTypes: true }, { cwd: root, cliVersion: ownVersion() });
  return { exit, data, found: data.diagnostics.map((d) => [d.code, d.severity, d.file, d.line]) };
}

describe('BB-204: a browserOnly island in a navigation owner is BUILD-827', () => {
  it("is an error at the island's declaration, in the build's words, exit 2", async () => {
    // Offset 72 is the second line of recent.tsx.
    const r = await check(app('// island: LayoutCounter ssr\n// island: RecentPages browserOnly ./recent.tsx 72\n'));
    expect(r.found).toEqual([['BUILD-827', 'error', 'admin/src/home/recent.tsx', 2]]);
    expect(r.data.diagnostics[0].message).toContain('owner home requires native island declarations');
    expect(r.exit).toBe(2);
  });

  it("DOC-25: its fix line first says to keep only native islands in a navigation owner", async () => {
    const r = await check(app('// island: RecentPages browserOnly ./recent.tsx 72\n'));
    const fix = r.data.diagnostics[0].fix ?? '';
    expect(fix.indexOf('browserOnly')).toBeGreaterThanOrEqual(0);
    expect(fix.indexOf('browserOnly')).toBeLessThan(fix.indexOf('fix-827'));
    expect(fix).toContain('outside the group');
  });

  it('a navigation owner with native islands only, and a browserOnly island on a page outside the group, are clean', async () => {
    const r = await check(app('// island: LayoutCounter ssr\n', '// island: RecentPages browserOnly ./recent.tsx 72\n'));
    expect(r.found).toEqual([]);
    expect(r.exit).toBe(0);
  });
});

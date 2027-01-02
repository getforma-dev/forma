// BB-311 (3.2.7 bug hunt, round 4, B.2): for a picture that a page imports, the
// advice named src/main.rs and a route of axum, also in an app without a Rust
// server. There the app's own server, whatever it is, gives the file.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { installRealEsbuild } from '../check-fixtures.js';
import { makeTsOnly, tempDir, write } from '../fixtures.js';
import { check, lintApp } from '../lint-app.js';

/** A TypeScript-only app (no admin/, no Cargo.toml) whose page imports a picture. */
function tsOnly(): string {
  const root = makeTsOnly(tempDir());
  installRealEsbuild(root);
  write(path.join(root, 'build.ts'), "import { build } from '@getforma/build';\nawait build({ app: 'web', entryPoints: [{ entry: 'src/main.tsx', outfile: 'app.js', ssr: false }], routes: { '/': { js: ['app'], css: [] } }, outputDir: 'dist' });\n");
  write(path.join(root, 'src/main.tsx'), "import picture from './carrot.png';\nconsole.log(picture);\n");
  write(path.join(root, 'src/carrot.png'), 'x');
  return root;
}

describe('BB-311: a picture that a page imports, in an app without a Rust server', () => {
  // In the shell: forma mcp does not serve such an app.
  it("the fix line speaks of the app's own server", async () => {
    const r = await check(tsOnly());
    expect(r.found).toEqual([['CHECK-001', 'src/main.tsx', 1, 21, 'No loader is configured for ".png" files: src/carrot.png']]);
    const { fix } = r.data.diagnostics[0];
    expect(fix).toContain("app's own server gives a picture");
    expect(fix).toContain('<img src="/pictures/<file>">');
    expect(fix).not.toMatch(/main\.rs|Embed|\.route\(|admin\//);
  });

  it('control: an app with a Rust server has the line that it had', async () => {
    const r = await check(lintApp("import picture from './carrot.png';\nconsole.log(picture);\n", { files: { 'src/home/carrot.png': 'x' } }));
    expect(r.data.diagnostics[0].fix).toContain('in src/main.rs, add #[derive(Embed)]');
  });
});

// BB-130 (bug bash round 5): CLI-007 told an app that has no build:ssr script
// (the dashboard) to run npm run build:ssr.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { write } from '../fixtures.js';
import { MANIFEST, stackApp, verify, WRITES_MANIFEST } from './r3-verify-app.js';

const OWN = 'npm run build in admin/, then forma verify full';

/** A stack app whose one build script is `build`. */
function buildOnly(buildJs: string, outputDir?: string): string {
  const root = stackApp(buildJs, outputDir);
  write(path.join(root, 'admin', 'package.json'), JSON.stringify({ name: 'admin', private: true, scripts: { build: 'node build-fake.cjs' }, dependencies: { '@getforma/core': '=3.2.0' } }));
  return root;
}

/** The build.ts writes admin/out; the server embeds admin/dist. */
function twoFolders(root: string): string {
  write(path.join(root, 'src', 'main.rs'), 'use rust_embed::RustEmbed;\n\n#[derive(RustEmbed)]\n#[folder = "admin/dist/"]\nstruct Assets;\n\nfn main() {}\n');
  return root;
}

async function staleDist(root: string): Promise<string[]> {
  const r = await verify(root, 'full');
  expect(r.data.diagnostics.map((d) => d.code)).toEqual(['CLI-007']);
  expect(r.data.diagnostics[0].fix).not.toContain('npm run build:ssr');
  expect(r.exit).toBe(2);
  return r.data.next;
}

describe('BB-130: CLI-007 names the app’s own build script', () => {
  it('the build writes another folder than the server embeds', async () => {
    const [next, ...rest] = await staleDist(twoFolders(buildOnly(WRITES_MANIFEST('out'), 'out')));
    expect(rest).toEqual([]);
    expect(next).toContain('name the same folder; then ');
    expect(next.endsWith(`; then ${OWN}`)).toBe(true);
    const [ssr] = await staleDist(twoFolders(stackApp(WRITES_MANIFEST('out'), 'out')));
    expect(ssr.endsWith('; then npm run build:ssr in admin/, then forma verify full')).toBe(true);
  }, 60_000);

  it('the build leaves a browser shell for a page that build.ts server-renders', async () => {
    const shell = WRITES_MANIFEST().replace(JSON.stringify(MANIFEST), JSON.stringify(MANIFEST.replace('ssr', 'browser')));
    // Not the command verify has just run: it would leave the same shell.
    expect(await staleDist(buildOnly(shell))).toEqual(["Make npm run build in admin/ build with ssr on (the templates' build.ts turns it on with --ssr), then run forma verify full"]);
  }, 60_000);
});

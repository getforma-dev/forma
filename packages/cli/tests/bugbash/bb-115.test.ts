// BB-115 (bug bash round 4, C.8): admin/ in a pnpm workspace. pnpm links the
// app's packages into the workspace root's node_modules/.pnpm, the containment
// guard refuses to load them (CLI-002, unchanged), and the refusal named no
// cause and no next step. It says pnpm keeps the package there, that
// forma verify build works, and the pnpm setting that clears it.

import { mkdirSync, renameSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CliRefusal } from '../../src/core/codes.js';
import { loadCompiler } from '../../src/core/compiler.js';
import { loadTypeScript } from '../../src/core/types.js';
import { makeCheckApp } from '../check-fixtures.js';
import { makeStack, makeTsOnly, tempDir, write } from '../fixtures.js';

/** Moves `<npmDir>/node_modules/<name>` into `<store>` and links it back, as pnpm does. */
function linkOut(npmDir: string, name: string, store: string): void {
  const at = path.join(npmDir, 'node_modules', ...name.split('/'));
  const to = path.join(store, ...name.split('/'));
  mkdirSync(path.dirname(to), { recursive: true });
  renameSync(at, to);
  symlinkSync(to, at, 'junction');
}

const pnpmStore = (base: string, name: string) => path.join(base, 'node_modules', '.pnpm', `${name.replace('/', '+')}@1.0.0`, 'node_modules');

async function refusal(fn: () => unknown): Promise<CliRefusal> {
  try {
    await fn();
  } catch (err) {
    if (err instanceof CliRefusal) return err;
    throw err;
  }
  throw new Error('expected a CliRefusal');
}

const SETTING =
  'Or, for forma check: set virtualStoreDir: admin/node_modules/.pnpm in pnpm-workspace.yaml (the path from that file), then run pnpm install --config.confirmModulesPurge=false';

describe('BB-115: a package pnpm keeps outside admin/node_modules', () => {
  it('the compiler: CLI-002 says pnpm, and the next lines work', async () => {
    const root = makeCheckApp(tempDir());
    const admin = path.join(root, 'admin');
    linkOut(admin, '@getforma/compiler', pnpmStore(root, '@getforma/compiler'));
    const err = await refusal(() => loadCompiler(admin));
    expect([err.code, err.exit]).toEqual(['CLI-002', 2]);
    expect(err.message).toBe('pnpm keeps @getforma/compiler outside admin/node_modules; forma does not load it from there');
    expect(err.next).toEqual(['forma verify build', SETTING]);
  });

  it('typescript: the same', async () => {
    const root = makeStack(tempDir());
    const admin = path.join(root, 'admin');
    write(path.join(admin, 'node_modules', 'typescript', 'package.json'), JSON.stringify({ name: 'typescript', version: '5.9.3', main: './ts.js' }));
    write(path.join(admin, 'node_modules', 'typescript', 'ts.js'), '');
    linkOut(admin, 'typescript', pnpmStore(root, 'typescript'));
    const err = await refusal(() => loadTypeScript(admin));
    expect(err.message).toBe('pnpm keeps typescript outside admin/node_modules; forma does not load it from there');
    expect(err.next).toEqual(['forma verify build', SETTING]);
  });

  // admin/ is a stack app's npm folder by the Cargo.toml beside it, not by its name.
  it.each(['web', 'admin'])('a TypeScript-only app in packages/%s: its own folder', async (folder) => {
    const base = tempDir();
    const web = makeTsOnly(path.join(base, 'packages', folder));
    write(path.join(web, 'node_modules', 'typescript', 'package.json'), JSON.stringify({ name: 'typescript', version: '5.9.3', main: './ts.js' }));
    write(path.join(web, 'node_modules', 'typescript', 'ts.js'), '');
    linkOut(web, 'typescript', pnpmStore(base, 'typescript'));
    const err = await refusal(() => loadTypeScript(web));
    expect(err.message).toBe("pnpm keeps typescript outside the app's node_modules; forma does not load it from there");
    expect(err.next).toEqual([
      'forma verify build',
      "Or, for forma check: set virtualStoreDir to the app's node_modules/.pnpm in pnpm-workspace.yaml (the path from that file), then run pnpm install --config.confirmModulesPurge=false",
    ]);
  });

  it('control: a link out that is not pnpm\'s keeps the refusal it had', async () => {
    const root = makeCheckApp(tempDir());
    const admin = path.join(root, 'admin');
    linkOut(admin, '@getforma/compiler', path.join(root, 'elsewhere'));
    const err = await refusal(() => loadCompiler(admin));
    expect(err.message).toBe("@getforma/compiler resolves outside the app's node_modules; it is not loaded");
    expect(err.next).toEqual([]);
  });
});

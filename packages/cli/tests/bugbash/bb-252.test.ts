// BB-252 (3.2.5 bug hunt, round 1, B.1): in a shared package or a monorepo root
// that has @getforma/core and never declared @getforma/build, CLI-003 said
// npm ci (or npm install --no-workspaces, where a workspace hoists Forma). That
// succeeded, installed nothing new, and the same refusal came back without end.
// It now says that package.json does not declare the package and where forma
// runs, and its next line adds it.

import { mkdirSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CliRefusal } from '../../src/core/codes.js';
import { findProject } from '../../src/core/project.js';
import { refusalText } from '../../src/core/refusal.js';
import { readVersions } from '../../src/core/versions.js';
import { install, makeStack, makeTsOnly, tempDir, write } from '../fixtures.js';
import { call, connect } from '../mcp-client.js';
import { forma } from '../scaffold-app.js';

afterEach(() => {
  vi.unstubAllEnvs();
});

/** npm's record of an install that has ended. */
const RECORD = ['node_modules', '.package-lock.json'];
const pkg = (dir: string, json: object) => write(path.join(dir, 'package.json'), JSON.stringify(json));

/** A shared package that npm installed: core as a peer dependency, and no build. */
function shared(core = '3.2.0', dir = tempDir()): string {
  pkg(dir, { name: '@acme/ui', peerDependencies: { '@getforma/core': '*' } });
  install(dir, { core });
  write(path.join(dir, ...RECORD), '{}');
  return dir;
}

function refusal(cwd: string): CliRefusal {
  try {
    readVersions(findProject(cwd), undefined, cwd);
  } catch (err) {
    if (err instanceof CliRefusal) return err;
    throw err;
  }
  throw new Error('expected a refusal');
}

describe('BB-252: a Forma package that package.json does not declare', () => {
  it('the message says so and where forma runs, and the next line adds it: the shell, docs too, and forma mcp', async () => {
    const root = shared();
    const want = { code: 'CLI-003', next: ['npm i -D @getforma/build@3.2'], message: expect.stringMatching(/missing @getforma\/build, and package\.json does not declare it; a shared package or a monorepo root is no app of its own: run forma in the app's folder/) };
    for (const argv of [['check'], ['docs', 'recipes']]) expect(JSON.parse((await forma(root, [...argv, '--json'])).out)).toMatchObject(want);
    expect((await call(await connect(root), 'info')).structuredContent).toMatchObject(want);
  });

  it('the line is for the folder where forma ran', () => {
    const root = makeStack(tempDir(), { core: '3.2.0' });
    write(path.join(root, 'admin', ...RECORD), '{}');
    expect(refusal(root)).toMatchObject({ next: ['cd admin && npm i -D @getforma/build@3.2'], message: expect.stringContaining('admin/package.json does not declare') });
    expect(refusal(path.join(root, 'admin')).next).toEqual(['npm i -D @getforma/build@3.2']);
  });

  it("with the flags of what npm leaves out, and the whole message within a door's cap", () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('npm_config_omit', 'optional');
    const err = refusal(shared());
    expect(err.next).toEqual(['npm i -D @getforma/build@3.2 --include=dev --include=optional']);
    expect(refusalText(err)).toContain('(npm can leave out dev and optional dependencies)');
    const bare = makeTsOnly(tempDir(), {});
    write(path.join(bare, ...RECORD), '{}');
    expect(refusalText(refusal(bare))).toContain('missing @getforma/core, @getforma/build');
    expect(refusalText(refusal(bare))).toContain('(npm can leave out dev and optional dependencies)');
  });

  it.each([
    ['3.1.4', '3.1'],
    ['3.3.0', '3.3'],
    // A minor alone takes no prerelease.
    ['3.3.0-dev.2', '3.3.0-dev.2'],
    ['v3', '3.2'],
  ])('with @getforma/core %s installed, build at %s', (core, build) => {
    expect(refusal(shared(core)).next).toEqual([`npm i -D @getforma/build@${build}`]);
  });

  it("nothing of Forma installed: the packages at this CLI's minor", () => {
    const root = makeStack(tempDir(), {});
    write(path.join(root, 'admin', ...RECORD), '{}');
    expect(refusal(root).next).toEqual(['cd admin && npm i -D @getforma/build@3.2']);
    pkg(path.join(root, 'admin'), { dependencies: { '@getforma/router': '3.2.0' } });
    expect(refusal(root).next).toEqual(['cd admin && npm i -D @getforma/core@3.2 @getforma/build@3.2']);
  });

  it('in a workspace that hoists Forma, the line installs in the package itself', () => {
    const base = tempDir();
    install(base, { core: '3.2.0', build: '3.2.0' });
    write(path.join(base, ...RECORD), '{}');
    const ui = path.join(base, 'packages', 'ui');
    pkg(ui, { name: '@acme/ui', peerDependencies: { '@getforma/core': '^3.2.0' } });
    expect(refusal(ui)).toMatchObject({ next: ['npm i -D @getforma/build@3.2 --no-workspaces'], message: expect.stringContaining('package.json does not declare @getforma/build') });
    // And where it needs another package of the workspace no line can, as before (BB-195).
    pkg(ui, { name: '@acme/ui', dependencies: { '@getforma/core': '^3.2.0', '@acme/icons': '*' } });
    write(path.join(base, 'packages', 'icons', 'package.json'), '{"name":"@acme/icons"}');
    mkdirSync(path.join(base, 'node_modules', '@acme'), { recursive: true });
    symlinkSync(path.join(base, 'packages', 'icons'), path.join(base, 'node_modules', '@acme', 'icons'), 'junction');
    expect(refusal(ui)).toMatchObject({ next: [], message: expect.stringContaining('@acme/icons') });
  });
});

describe('BB-252: where pnpm or yarn installed it, their own line', () => {
  it('pnpm, by its lockfile or by its store behind @getforma/core', () => {
    const root = shared();
    write(path.join(root, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\n");
    expect(refusal(root).next).toEqual(['pnpm add -D @getforma/build@3.2']);
    const base = tempDir();
    const ui = path.join(base, 'packages', 'ui');
    pkg(ui, { name: '@acme/ui', dependencies: { '@getforma/core': '3.2.0' } });
    const store = path.join(base, 'node_modules', '.pnpm', '@getforma+core@3.2.0');
    install(store, { core: '3.2.0' });
    mkdirSync(path.join(ui, 'node_modules', '@getforma'), { recursive: true });
    symlinkSync(path.join(store, 'node_modules', '@getforma', 'core'), path.join(ui, 'node_modules', '@getforma', 'core'), 'junction');
    expect(refusal(ui).next).toEqual(['pnpm add -D @getforma/build@3.2']);
    // Also where the root of the workspace has its own, and another package of the workspace.
    install(base, { build: '3.2.0' });
    expect(refusal(ui).next).toEqual(['pnpm add -D @getforma/build@3.2']);
    pkg(ui, { name: '@acme/ui', dependencies: { '@getforma/core': '3.2.0', icons: 'workspace:*' } });
    mkdirSync(path.join(base, 'packages', 'icons'));
    symlinkSync(path.join(base, 'packages', 'icons'), path.join(base, 'node_modules', 'icons'), 'junction');
    expect(refusal(ui).next).toEqual(['pnpm add -D @getforma/build@3.2']);
  });

  it('yarn, by its lockfile, from the app root too', () => {
    const root = makeStack(tempDir(), { core: '3.2.0' });
    write(path.join(root, 'admin', 'yarn.lock'), '# yarn lockfile v1\n');
    expect(refusal(root).next).toEqual(['cd admin && yarn add -D @getforma/build@3.2']);
  });

  it('at the root of a workspace, with the flag that pnpm and yarn 1 ask for there', () => {
    const root = shared();
    write(path.join(root, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\n");
    write(path.join(root, 'pnpm-workspace.yaml'), 'packages: [apps/*, packages/*]\n');
    expect(refusal(root).next).toEqual(['pnpm add -D -w @getforma/build@3.2']);
    for (const [lock, line] of [['# yarn lockfile v1\n', 'yarn add -D -W @getforma/build@3.2'], ['__metadata:\n  version: 8\n', 'yarn add -D @getforma/build@3.2']]) {
      const yarn = shared();
      pkg(yarn, { private: true, workspaces: ['packages/*'], dependencies: { '@getforma/core': '3.2.0' } });
      write(path.join(yarn, 'yarn.lock'), lock);
      expect(refusal(yarn).next).toEqual([line]);
    }
  });
});

describe('BB-252: everywhere else the line is as it was', () => {
  it.each(['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'])('build declared under %s, and not installed', (field) => {
    const root = shared();
    pkg(root, { dependencies: { '@getforma/core': '3.2.0' }, [field]: { '@getforma/core': '3.2.0', '@getforma/build': '3.2.0' } });
    expect(refusal(root)).toMatchObject({ next: ['npm install'], message: 'Forma is not installed in the app root: missing @getforma/build; run npm install in the app root' });
  });

  it('where nothing was ever installed, the install comes first', () => {
    const fresh = makeTsOnly(tempDir(), {});
    expect(refusal(fresh).next).toEqual(['npm install']);
    // A lockfile that npm wrote for this package.json is a trace of an install.
    write(path.join(fresh, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { '': {}, 'node_modules/@getforma/core': { version: '3.2.0' } } }));
    expect(refusal(fresh).next).toEqual(['npm i -D @getforma/build@3.2']);
  });

  it('a package.json that forma cannot read says nothing of what it declares', () => {
    const root = makeStack(tempDir(), { core: '3.2.0' });
    write(path.join(root, 'admin', ...RECORD), '{}');
    write(path.join(root, 'admin', 'package.json'), '{ "dependencies": ');
    expect(refusal(root).next).toEqual(['cd admin && npm install']);
  });
});

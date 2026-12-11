// BB-156 (bug bash round 6, A.1 and C.1): in an app whose npm folder is not
// called admin/, or whose crate is in server/, verify full called the frontend
// a TypeScript-only app and said "done: yes" over a crate that does not build.

import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { infoCommand } from '../../src/commands/info.js';
import { findProject } from '../../src/core/project.js';
import { readVersions } from '../../src/core/versions.js';
import { makeStack, makeTsOnly, tempDir, write } from '../fixtures.js';
import { buildTs, CLI, verify, WRITES_MANIFEST } from './r3-verify-app.js';

const CRATE = '[package]\nname = "app"\nversion = "0.1.0"\n\n[dependencies]\nforma-ir = "^3.2.0"\nforma-server = { version = "^3.2.0" }\n';
const WORKSPACE = (members: string) => `[workspace]\nmembers = ["${members}"]\nresolver = "2"\n\n[workspace.dependencies]\nforma-server = "3.2"\n`;
const MEMBER = '[package]\nname = "server"\nversion = "0.1.0"\n\n[dependencies]\nforma-server.workspace = true\n';
const NEXT = 'Put the frontend in admin/ beside that Cargo.toml, then run forma verify full';
const says = (file: string, crate = 'forma-server') =>
  `${file} uses ${crate}, but forma builds a server only where Cargo.toml stands beside admin/package.json, so that server was not built or requested`;

/** A folder of the test's own that no other test's app stands beside. */
const repo = () => path.join(tempDir(), 'repo');

/** A frontend in `dir` whose build passes. */
function frontend(dir: string): string {
  makeTsOnly(dir);
  write(path.join(dir, 'package.json'), JSON.stringify({ name: 'web', private: true, scripts: { build: 'node build-fake.cjs' }, dependencies: { '@getforma/core': '3.2.0' } }));
  write(path.join(dir, 'build-fake.cjs'), WRITES_MANIFEST());
  write(path.join(dir, 'build.ts'), buildTs());
  write(path.join(dir, 'src', 'home', 'app.tsx'), "import { mount } from '@getforma/core';\n");
  return dir;
}

/** What the answers of a TypeScript-only app at `dir` say of a server near it. */
const near = (dir: string): string[] => (readVersions(findProject(dir), CLI).info ?? []).filter((line) => line.includes('was not built or requested'));

describe('BB-156: a Forma server that forma does not build', () => {
  it('verify full: one error, CLI-003, exit 3, and the server steps skipped', async () => {
    const root = repo();
    write(path.join(root, 'Cargo.toml'), CRATE);
    const r = await verify(frontend(path.join(root, 'web')), 'full');
    expect(r.exit).toBe(3);
    expect(r.data.done).toBe(false);
    expect(r.data.diagnostics.map((d) => [d.code, d.severity, d.message])).toEqual([['CLI-003', 'error', says('../Cargo.toml')]]);
    expect(r.data.steps).toMatchObject({ build: 'ok', cargo: 'skipped', bind: 'skipped', pages: 'skipped' });
    expect(r.data.next).toEqual([NEXT]);
    expect(r.data.info.join('\n')).not.toMatch(/not applicable|was not built or requested/);
  }, 60_000);

  it('info, check and verify build say it in one info line and go on', async () => {
    const root = repo();
    write(path.join(root, 'server', 'Cargo.toml'), CRATE);
    const app = frontend(path.join(root, 'admin'));
    const line = says('../server/Cargo.toml');
    const built = await verify(app, 'build');
    expect(built.exit).toBe(0);
    expect(built.data.info.filter((l) => l === line)).toHaveLength(1);
    const info = await infoCommand.run({}, { cwd: app, cliVersion: CLI });
    expect(info.exit).toBe(0);
    expect(info.data.info?.filter((l) => l === line)).toHaveLength(1);
    const check = await checkCommand.run({ noTypes: true }, { cwd: app, cliVersion: CLI });
    expect(check.data.info.filter((l) => l === line)).toHaveLength(1);
  }, 60_000);

  it('verify full whose build fails: the build is the error, and the line stays an info line', async () => {
    const root = repo();
    write(path.join(root, 'server', 'Cargo.toml'), CRATE);
    const app = frontend(path.join(root, 'web'));
    write(path.join(app, 'build-fake.cjs'), 'process.exit(1);');
    const r = await verify(app, 'full');
    expect(r.exit).toBe(2);
    expect(r.data.diagnostics.map((d) => d.code)).toEqual(['VERIFY-001']);
    expect(r.data.info.filter((l) => l === says('../server/Cargo.toml'))).toHaveLength(1);
  }, 60_000);

  it('where it looks: above, beside, below and in the folder itself', () => {
    for (const [at, shown] of [['..', '../Cargo.toml'], ['../../../..', '../../../../Cargo.toml'], ['../server', '../server/Cargo.toml'], ['server', 'server/Cargo.toml'], ['.', 'Cargo.toml']]) {
      const dir = frontend(path.join(repo(), 'a', 'b', 'c', 'web'));
      write(path.join(dir, at, 'Cargo.toml'), CRATE);
      expect(near(dir), at).toEqual([says(shown)]);
    }
    const dir = frontend(path.join(repo(), 'web'));
    write(path.join(dir, '..', 'Cargo.toml'), '[package]\nname = "app"\n\n[target."cfg(unix)".dependencies.ir]\npackage = "forma-ir"\n');
    expect(near(dir)).toEqual([says('../Cargo.toml', 'forma-ir')]);
  });

  it('a workspace root with no [package] counts too', async () => {
    const root = repo();
    write(path.join(root, 'Cargo.toml'), WORKSPACE('crates/*'));
    write(path.join(root, 'crates', 'server', 'Cargo.toml'), MEMBER);
    const r = await verify(frontend(path.join(root, 'web')), 'full');
    expect(r.exit).toBe(3);
    expect(r.data.done).toBe(false);
    expect(r.data.diagnostics.map((d) => [d.code, d.message])).toEqual([['CLI-003', says('../Cargo.toml')]]);
    expect(r.data.diagnostics[0].fix).toContain('the next line');
    expect(r.data.steps).toMatchObject({ cargo: 'skipped', bind: 'skipped', pages: 'skipped' });
    expect(r.data.next).toEqual([NEXT]);
  }, 60_000);

  it('a workspace root that may mean its Forma Stack apps only is an info line, in verify full too', async () => {
    // A Stack app among its members, and a members pattern that forma does not read.
    for (const members of ['apps/shop', 'apps/*', 'apps/sh*']) {
      const root = repo();
      write(path.join(root, 'Cargo.toml'), WORKSPACE(members));
      makeStack(path.join(root, 'apps', 'shop'));
      write(path.join(root, 'apps', 'shop', 'Cargo.toml'), MEMBER);
      const r = await verify(frontend(path.join(root, 'web')), 'full');
      expect(r.data.diagnostics, members).toEqual([]);
      expect(r.data.done, members).toBe(true);
      expect(r.data.info.filter((l) => l === says('../Cargo.toml')), members).toHaveLength(1);
      expect(r.data.info.join('\n'), members).not.toContain('not applicable');
      // A server of its own beside it is the error still.
      write(path.join(root, 'server', 'Cargo.toml'), MEMBER);
      expect(near(path.join(root, 'web')), members).toEqual([says('../server/Cargo.toml')]);
    }
  }, 120_000);

  it('guard: a healthy TypeScript-only app is done, as before', async () => {
    const root = repo();
    // Another Forma Stack app beside it, a crate that is not Forma's, a file that is not TOML.
    makeStack(path.join(root, 'shop'));
    write(path.join(root, 'shop', 'Cargo.toml'), CRATE);
    write(path.join(root, 'tool', 'Cargo.toml'), '# forma-server\n[package]\nname = "tool"\n\n[dependencies]\naxum = "0.8"\n');
    write(path.join(root, 'broken', 'Cargo.toml'), `${CRATE}[[[\n`);
    const r = await verify(frontend(path.join(root, 'web')), 'full');
    expect(r.data.diagnostics).toEqual([]);
    expect(r.data.steps).toMatchObject({ cargo: 'n/a', bind: 'n/a', pages: 'n/a' });
    expect(r.data.done).toBe(true);
    expect(r.exit).toBe(0);
  }, 60_000);

  it('guard: nothing outside the repository or five folders up is looked at', () => {
    const root = repo();
    const dir = frontend(path.join(root, 'web'));
    mkdirSync(path.join(dir, '.git'));
    write(path.join(root, 'Cargo.toml'), CRATE);
    write(path.join(root, 'server', 'Cargo.toml'), CRATE);
    expect(near(dir)).toEqual([]);
    const deep = repo();
    write(path.join(deep, 'Cargo.toml'), CRATE);
    expect(near(frontend(path.join(deep, 'a', 'b', 'c', 'd', 'web')))).toEqual([]);
  });

  it('guard: at most 64 folders are looked at', () => {
    const root = repo();
    for (let i = 0; i < 70; i++) mkdirSync(path.join(root, 'web', `d${100 + i}`), { recursive: true });
    const dir = frontend(path.join(root, 'web'));
    write(path.join(dir, 'd169', 'Cargo.toml'), CRATE);
    expect(near(dir)).toEqual([]);
    write(path.join(dir, 'd110', 'Cargo.toml'), CRATE);
    expect(near(dir)).toEqual([says('d110/Cargo.toml')]);
  });
});

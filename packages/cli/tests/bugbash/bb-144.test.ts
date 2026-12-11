// BB-144 (bug bash round 5, E.1 and E.2): the scan read the root crate alone.
// With a part of the server in a path crate inside the app it said what it
// had not read: a CLI-007 that blocks a working app (the dist embedded by the
// path crate, another folder by the root's), info "rust none" and "route not
// in main.rs", verify full "no #[folder] names admin/dist"; and no CLI-007
// for an app that serves an earlier build.

import { rmSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { infoCommand, type InfoData } from '../../src/commands/info.js';
import * as verify from '../../src/commands/verify.js';
import { distLink, type DistLink } from '../../src/core/build-report.js';
import { readBuildConfig } from '../../src/core/entries.js';
import { findProject } from '../../src/core/project.js';
import { pageStruct, routeRegistered, RUST_FILES_CAP, scanRust } from '../../src/core/rust-scan.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeStack, tempDir, write } from '../fixtures.js';

const PACKAGE = (name: string) => `[package]\nname = "${name}"\nversion = "0.1.0"\n`;
const ROOT = `${PACKAGE('app')}\n[dependencies]\nweb = { path = "crates/web" }\n`;
const embed = (folder: string) => `#[derive(Embed)]\n#[folder = "${folder}"]\npub struct Assets;\n`;
const PAGE = '#[derive(PageProps)]\nstruct HomeProps {\n    count: u32,\n}\npub fn run() { pages.bind::<HomeProps>("home"); Router::new().route("/", get(home)); }\n';
const MAIN = 'fn main() { web::run(); }\n';
const NO_FOLDER = 'no #[folder';

/** A stack app with these files; build.ts writes admin/<outputDir>. */
function app(files: Record<string, string>, outputDir = 'dist', dir = tempDir()): string {
  const root = makeStack(dir);
  write(
    path.join(root, 'admin', 'build.ts'),
    `import { build } from '@getforma/build';
await build({ ssr: true, entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }], routes: { '/': { js: ['home'], css: [] } }, outputDir: '${outputDir}' });
`,
  );
  for (const [rel, text] of Object.entries({ 'Cargo.toml': ROOT, 'src/main.rs': MAIN, ...files })) write(path.join(root, ...rel.split('/')), text);
  return root;
}

/** What verify full's dist step makes of the app. */
function dist(root: string): { link: DistLink; codes: string[]; info: string } {
  const project = findProject(root);
  const config = readBuildConfig(project);
  const st: verify.RunState = { diagnostics: [], info: [], steps: {}, next: [] };
  verify.embedLevel(project, config, st);
  return { link: distLink(project, config), codes: st.diagnostics.map((d) => d.code), info: st.info.join('\n') };
}

function homePage(root: string) {
  const { data } = infoCommand.run({}, { cwd: root, cliVersion: ownVersion() }) as { data: InfoData };
  return data.pages?.[0];
}

const WEB = { 'crates/web/Cargo.toml': PACKAGE('web'), 'crates/web/src/lib.rs': embed('../../admin/dist/') + PAGE };

describe('a crate inside the app that Cargo.toml names by path is read (BB-144)', () => {
  const NAMED: Array<[string, Record<string, string>]> = [
    ['a dependency', { 'Cargo.toml': ROOT }],
    ['a dependency table', { 'Cargo.toml': `${PACKAGE('app')}[dependencies.web]\npath = "crates/web"\n` }],
    ['a workspace member', { 'Cargo.toml': `${PACKAGE('app')}[workspace]\nmembers = ["crates/web"]\n` }],
    ['a pattern of workspace members', { 'Cargo.toml': `[workspace]\nmembers = ["crates/*"]\n${PACKAGE('app')}` }],
    ['a member of a workspace with no package of its own', { 'Cargo.toml': '[workspace]\nmembers = ["crates/web"]\n' }],
    ['a dependency of such a crate', { 'Cargo.toml': ROOT.replace(/web/g, 'mid'), 'crates/mid/Cargo.toml': `${PACKAGE('mid')}[dependencies]\nweb = { path = "../web" }\n`, 'crates/mid/src/lib.rs': '' }],
  ];
  it.each(NAMED)('%s: its struct, its route and its embed', (name, files) => {
    const root = app({ ...WEB, ...files });
    // A workspace's own folder is no crate, and has no src.
    if (name.startsWith('a member')) rmSync(path.join(root, 'src'), { recursive: true });
    const scan = scanRust(root);
    expect(scan.unknown).toEqual([]);
    expect(scan).toMatchObject({ read: true, whole: true, bindsComplete: true, routesComplete: true });
    expect(homePage(root)).toMatchObject({ rust_struct: { name: 'HomeProps', file: 'crates/web/src/lib.rs' }, rust_route: true });
    expect(dist(root)).toEqual({ link: { state: 'same' }, codes: [], info: '' });
    expect(pageStruct(scan, 'other')).toBeNull();
    expect(routeRegistered(scan, '/other')).toBe(false);
  });

  it('the dist embedded by the path crate and another folder by the root: no CLI-007', () => {
    const files = { ...WEB, 'src/main.rs': embed('admin/static/') + MAIN };
    expect(dist(app(files))).toEqual({ link: { state: 'same' }, codes: [], info: '' });
  });

  it('the path crate embeds an earlier output folder: CLI-007 there', () => {
    const root = app(WEB, 'out');
    expect(dist(root)).toMatchObject({ link: { state: 'differs', embedded: path.join(root, 'admin', 'dist'), file: path.join(root, 'crates', 'web', 'src', 'lib.rs'), line: 2 }, codes: ['CLI-007'] });
  });

  it("a #[folder] is from its own crate's folder, not from the app's", () => {
    const root = app({ ...WEB, 'crates/web/src/lib.rs': embed('admin/dist/') });
    expect(dist(root).link).toEqual({ state: 'unknown' });
  });

  it("its modules are followed, and all crates count to the one budget of files", () => {
    const files: Record<string, string> = { ...WEB, 'crates/web/src/lib.rs': 'mod pages;\n', 'crates/web/src/pages.rs': PAGE };
    expect(pageStruct(scanRust(app(files)), 'home')).toMatchObject({ name: 'HomeProps' });
    for (let i = 0; i < RUST_FILES_CAP; i++) {
      files['crates/web/src/lib.rs'] += `mod m${i};\n`;
      files[`crates/web/src/m${i}.rs`] = '';
    }
    const scan = scanRust(app(files));
    expect(scan.files).toHaveLength(RUST_FILES_CAP);
    expect(scan.whole).toBe(false);
  });

  it('a crate that the workspace excludes from its members is not read', () => {
    const excluded = (more: string) => app({ ...WEB, 'Cargo.toml': `${PACKAGE('app')}${more}[workspace]\nmembers = ["crates/*"]\nexclude = ["crates/web"]\n`, 'src/main.rs': embed('admin/static/') + MAIN });
    expect(dist(excluded(''))).toMatchObject({ link: { state: 'differs' }, codes: ['CLI-007'] });
    // A dependency is the app's all the same.
    expect(dist(excluded('[dependencies]\nweb = { path = "crates/web" }\n'))).toEqual({ link: { state: 'same' }, codes: [], info: '' });
  });

  it('a folder that a target or a crate outside the app names is no crate of the app', () => {
    const root = app({ 'Cargo.toml': `${PACKAGE('app')}[[bin]]\nname = "app"\npath = "src/main.rs"\n[dependencies]\nother = { path = "../other" }\n` });
    expect(scanRust(root)).toMatchObject({ whole: true, unknown: [] });
  });
});

describe('a crate inside the app that could not be read: nothing is claimed (BB-144)', () => {
  // The root embeds another folder of the frontend, and binds nothing.
  const main = { 'src/main.rs': embed('admin/static/') + MAIN };
  const UNREAD: Array<[string, Record<string, string>]> = [
    ['no src/lib.rs or src/main.rs', { 'crates/web/Cargo.toml': `${PACKAGE('web')}[[bin]]\nname = "web"\npath = "web.rs"\n`, 'crates/web/web.rs': PAGE }],
    ['a Cargo.toml that is not TOML', { ...WEB, 'crates/web/Cargo.toml': '[package\n' }],
    ['a Cargo.toml that is no file', { 'crates/web/Cargo.toml/x': '', 'crates/web/src/lib.rs': PAGE }],
    ['the app\'s own Cargo.toml is not TOML', { ...WEB, 'Cargo.toml': `${ROOT}[package\n` }],
    ['a members pattern that is not listed', { ...WEB, 'Cargo.toml': `${PACKAGE('app')}[workspace]\nmembers = ["crates/w?b"]\n` }],
    ['a library that is not there', { 'crates/web/Cargo.toml': `${PACKAGE('web')}[lib]\npath = "web.rs"\n`, 'crates/web/src/main.rs': '' }],
    ['a library outside its folder', { 'crates/web/Cargo.toml': `${PACKAGE('web')}[lib]\npath = "../web.rs"\n`, 'crates/web.rs': PAGE }],
    ['a module of it that was not found', { ...WEB, 'crates/web/src/lib.rs': 'mod assets;\n' }],
  ];
  it.each(UNREAD)('%s', (_name, files) => {
    const root = app({ ...main, ...files });
    const scan = scanRust(root);
    expect(scan.whole).toBe(false);
    expect(scan.unknown.length).toBeGreaterThan(0);
    const r = dist(root);
    expect(r.link).toEqual({ state: 'unknown' });
    expect(r.codes).toEqual([]);
    expect(r.info).not.toContain(NO_FOLDER);
    expect(pageStruct(scan, 'home')).toBe('unknown');
    expect(routeRegistered(scan, '/')).toBe('unknown');
  });

  it('crates outside the app, as in a monorepo: said once (D74(d))', () => {
    const top = tempDir();
    for (const name of ['web', 'models']) {
      write(path.join(top, name, 'Cargo.toml'), PACKAGE(name));
      write(path.join(top, name, 'src', 'lib.rs'), PAGE);
    }
    const root = app({ ...main, 'Cargo.toml': `${PACKAGE('app')}[dependencies]\nweb = { path = "../web" }\nmodels = { path = "../models" }\n` }, 'dist', path.join(top, 'app'));
    const scan = scanRust(root);
    expect(scan).toMatchObject({ read: true, whole: false, unknown: ['a crate outside the app was not read'] });
    expect(scan.files.filter((f) => !f.startsWith(root))).toEqual([]);
    const r = dist(root);
    expect(r).toMatchObject({ link: { state: 'unknown' }, codes: [] });
    expect(r.info).not.toContain(NO_FOLDER);
    expect(homePage(root)).toMatchObject({ rust_struct: 'unknown', rust_route: 'unknown' });
  });

  it.skipIf(process.platform === 'win32')('a crate folder in the app that leads outside it is not read', () => {
    const outside = tempDir();
    write(path.join(outside, 'Cargo.toml'), PACKAGE('web'));
    write(path.join(outside, 'src', 'lib.rs'), PAGE);
    const root = app({ ...main, 'crates/x': '' });
    symlinkSync(outside, path.join(root, 'crates', 'web'));
    const scan = scanRust(root);
    expect(scan).toMatchObject({ whole: false, unknown: ['crates/web could not be read'] });
    expect(scan.files.filter((f) => !f.startsWith(root))).toEqual([]);
    expect(dist(root)).toMatchObject({ link: { state: 'unknown' }, codes: [] });
    expect(pageStruct(scan, 'home')).toBe('unknown');
  });

  it.skipIf(process.platform === 'win32')('a Cargo.toml or a source that leads outside the app is not read', () => {
    const outside = tempDir();
    write(path.join(outside, 'Cargo.toml'), PACKAGE('web'));
    write(path.join(outside, 'lib.rs'), PAGE);
    for (const [link, target] of [[['Cargo.toml'], 'Cargo.toml'], [['src', 'lib.rs'], 'lib.rs']] as const) {
      const root = app({ ...main, ...WEB });
      const file = path.join(root, 'crates', 'web', ...link);
      rmSync(file);
      symlinkSync(path.join(outside, target), file);
      const scan = scanRust(root);
      expect(scan.whole).toBe(false);
      expect(scan.files.filter((f) => !f.startsWith(root))).toEqual([]);
      expect(pageStruct(scan, 'home')).toBe('unknown');
    }
  });
});

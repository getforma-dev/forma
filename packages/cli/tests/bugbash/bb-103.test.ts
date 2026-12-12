// BB-103 (bug bash stage 1 round 4, A.6 and C.6): the Rust scan followed
// src/main.rs alone, so in a crate split into src/main.rs and src/lib.rs it
// said what it had not read: info "rust none" and "route not in main.rs" for
// a page lib.rs binds and routes; verify full "no #[folder] names admin/dist"
// where lib.rs names it, a CLI-007 that blocks a working app (a second embed
// in main.rs), and no CLI-007 for an app that serves an earlier build. A
// sentence that claims absence is printed only when the whole was read.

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

const buildTs = (outputDir: string) => `import { build } from '@getforma/build';
await build({
  ssr: true,
  entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }],
  routes: { '/': { js: ['home'], css: [] } },
  outputDir: '${outputDir}',
});
`;
const embed = (folder: string) => `#[derive(Embed)]\n#[folder = ${folder}]\npub struct Assets;\n`;
const PAGE = '#[derive(PageProps)]\nstruct HomeProps {\n    count: u32,\n}\npub fn run() { pages.bind::<HomeProps>("home"); Router::new().route("/", get(home)); }\n';
const MAIN = 'fn main() { app::run(); }\n';

/** A stack app with these files; build.ts writes admin/<outputDir>. */
function app(files: Record<string, string>, outputDir = 'dist'): string {
  const root = makeStack(tempDir());
  write(path.join(root, 'admin', 'build.ts'), buildTs(outputDir));
  for (const [rel, text] of Object.entries(files)) write(path.join(root, ...rel.split('/')), text);
  return root;
}

/** What verify full's dist step makes of the app: the link, its findings and its info lines. */
function dist(root: string): { link: DistLink; codes: string[]; info: string[]; next: string[] } {
  const project = findProject(root);
  const config = readBuildConfig(project);
  const st: verify.RunState = { diagnostics: [], info: [], steps: {}, next: [] };
  verify.embedLevel(project, config, st);
  return { link: distLink(project, config), codes: st.diagnostics.map((d) => d.code), info: st.info, next: st.next };
}

const NO_FOLDER = 'no #[folder';

describe('BB-103: the scan starts from src/main.rs and src/lib.rs', () => {
  const SPLIT = { 'src/main.rs': MAIN, 'src/lib.rs': embed('"admin/dist/"') + PAGE };

  it('a page that lib.rs binds and routes has its struct and its route', () => {
    const root = app(SPLIT);
    const scan = scanRust(root);
    expect(pageStruct(scan, 'home')).toMatchObject({ name: 'HomeProps', file: path.join(root, 'src', 'lib.rs'), fields: [{ name: 'count', type: 'u32' }] });
    expect(routeRegistered(scan, '/')).toBe(true);
    const { data } = infoCommand.run({}, { cwd: root, cliVersion: ownVersion() }) as { data: InfoData };
    expect(data.pages?.[0]).toMatchObject({ rust_struct: { name: 'HomeProps', file: 'src/lib.rs' }, rust_route: true });
  });

  it("each one's mod lines are followed, and a module both declare is read once", () => {
    const root = app({ 'src/main.rs': `mod shared;\n${MAIN}`, 'src/lib.rs': 'mod shared;\nmod web;\n', 'src/shared.rs': PAGE, 'src/web.rs': 'fn f() { r.route("/web", get(h)); }\n' });
    const scan = scanRust(root);
    expect(scan.files.map((f) => path.basename(f)).sort()).toEqual(['lib.rs', 'main.rs', 'shared.rs', 'web.rs']);
    expect(pageStruct(scan, 'home')).toMatchObject({ name: 'HomeProps' });
    expect(routeRegistered(scan, '/web')).toBe(true);
    expect(routeRegistered(scan, '/other')).toBe(false);
  });

  it('both count to the one budget of files', () => {
    const files: Record<string, string> = { 'src/main.rs': MAIN, 'src/lib.rs': '' };
    for (let i = 0; i < RUST_FILES_CAP; i++) {
      files['src/lib.rs'] += `mod m${i};\n`;
      files[`src/m${i}.rs`] = '';
    }
    const scan = scanRust(app(files));
    expect(scan.files).toHaveLength(RUST_FILES_CAP);
    expect(scan.bindsComplete).toBe(false);
  });

  it('a lib.rs that is there and not read leaves every absence unknown', () => {
    // A folder at its name: no regular file.
    const root = app({ 'src/main.rs': MAIN, 'src/lib.rs/a.rs': PAGE });
    const scan = scanRust(root);
    expect(scan.read).toBe(true);
    expect(pageStruct(scan, 'home')).toBe('unknown');
    expect(dist(root).info.join('\n')).not.toContain(NO_FOLDER);
  });

  it('no main.rs: what lib.rs names is read, and what it does not name is unknown', () => {
    const scan = scanRust(app({ 'src/lib.rs': PAGE }));
    expect(pageStruct(scan, 'home')).toMatchObject({ name: 'HomeProps' });
    expect(pageStruct(scan, 'about')).toBe('unknown');
    expect(routeRegistered(scan, '/about')).toBe('unknown');
  });
});

describe('BB-103: the dist link claims no more than was read', () => {
  it('the build folder embedded in lib.rs is the same, also with another embed in main.rs', () => {
    expect(dist(app({ 'src/main.rs': MAIN, 'src/lib.rs': embed('"admin/dist/"') }))).toEqual({ link: { state: 'same' }, codes: [], info: [], next: [] });
    expect(dist(app({ 'src/main.rs': embed('"admin/public/"') + MAIN, 'src/lib.rs': embed('"admin/dist/"') }))).toEqual({ link: { state: 'same' }, codes: [], info: [], next: [] });
  });

  it('lib.rs embeds an earlier output folder: CLI-007 at lib.rs', () => {
    const root = app({ 'src/main.rs': MAIN, 'src/lib.rs': embed('"admin/dist/"') }, 'build');
    const r = dist(root);
    expect(r.link).toMatchObject({ state: 'differs', file: path.join(root, 'src', 'lib.rs'), line: 2 });
    expect(r.codes).toEqual(['CLI-007']);
    // The line to act on names the finding's file, not src/main.rs.
    expect(r.next.join('\n')).not.toContain('src/main.rs');
  });

  // Each has an embed of another folder of the frontend, and something the scan did not read.
  const UNREAD: Array<[string, Record<string, string>]> = [
    ['a #[folder] that holds $', { 'src/main.rs': embed('"$CARGO_MANIFEST_DIR/admin/dist/"') + embed('"admin/public/"') + MAIN }],
    ['a #[folder] that is no literal', { 'src/main.rs': embed('FOLDER') + embed('"admin/public/"') + MAIN }],
    ['a module that was not found', { 'src/main.rs': `mod assets;\n${embed('"admin/public/"')}${MAIN}` }],
    ['an include!', { 'src/main.rs': `include!("assets.rs");\n${embed('"admin/public/"')}${MAIN}` }],
    ['no main.rs', { 'src/lib.rs': embed('"admin/public/"') }],
  ];
  for (const [name, files] of UNREAD) {
    it(`${name}: unknown, no CLI-007 and no "${NO_FOLDER}" line`, () => {
      const r = dist(app(files));
      expect(r.link).toEqual({ state: 'unknown' });
      expect(r.codes).toEqual([]);
      expect(r.info.join('\n')).not.toContain(NO_FOLDER);
    });
  }

  it(`neither main.rs nor lib.rs (the server is a workspace member): unknown, and no "${NO_FOLDER}" line`, () => {
    const r = dist(app({ 'server/src/main.rs': embed('"admin/dist/"') + MAIN }));
    expect(r.link).toEqual({ state: 'unknown' });
    expect(r.info.join('\n')).not.toContain(NO_FOLDER);
  });

  it('control: everything read and no #[folder] in it: the line as before', () => {
    expect(dist(app({ 'src/main.rs': MAIN })).info.join('\n')).toContain('no #[folder = "..."] in the Rust sources names admin/dist');
  });

  it('control: everything read, and the only embed is another folder of the frontend: CLI-007', () => {
    expect(dist(app({ 'src/main.rs': embed('"admin/public/"') + MAIN })).codes).toEqual(['CLI-007']);
  });
});

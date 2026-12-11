// BB-141 (bug bash round 5, D.7): the scan kept the last segment of a bind's
// type, so `bind::<models::AboutProps>` was given the fields and the place of
// a struct of that name in src/main.rs, where `models` is another crate.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { pageStruct, RUST_FILES_CAP, scanRust, type PageStruct } from '../../src/core/rust-scan.js';
import { makeStack, tempDir, write } from '../fixtures.js';

const STRUCT = '#[derive(PageProps)]\nstruct AboutProps {\n    old_one: u32,\n}\n';

/** What info has of a page that main.rs binds with this type. */
function bound(type: string, main = STRUCT, files: Record<string, string> = {}): PageStruct {
  const root = makeStack(tempDir());
  write(path.join(root, 'src', 'main.rs'), `${main}fn main() { pages.bind::<${type}>("about"); }\n`);
  for (const [rel, text] of Object.entries(files)) write(path.join(root, ...rel.split('/')), text);
  return pageStruct(scanRust(root), 'about');
}

const NAME_ALONE = { name: 'AboutProps', file: null, line: null, fields: 'unknown' };
const FOUND = { name: 'AboutProps', line: 2, fields: [{ name: 'old_one', type: 'u32' }] };

describe("a bind's type names a scanned struct only when its path can be one (BB-141)", () => {
  it.each(['models::AboutProps', 'models::pages::AboutProps', 'r2::AboutProps'])('%s, from a crate that was not read: the name alone', (type) => {
    expect(bound(type)).toEqual(NAME_ALONE);
  });

  it.each(['AboutProps', 'crate::AboutProps', 'self::AboutProps', 'super::AboutProps', 'crate :: AboutProps'])('%s: the struct', (type) => {
    expect(bound(type)).toMatchObject(FOUND);
  });

  it('a path from a module that was read: the struct', () => {
    expect(bound('pages::AboutProps', 'mod pages;\n', { 'src/pages.rs': STRUCT })).toMatchObject(FOUND);
    expect(bound('about::AboutProps', 'mod pages;\n', { 'src/pages.rs': 'pub mod about;\n', 'src/pages/about.rs': STRUCT })).toMatchObject(FOUND);
    expect(bound('pages::AboutProps', `pub mod pages {\n${STRUCT}}\n`)).toMatchObject({ ...FOUND, line: 3 });
    expect(bound('app::AboutProps', '', { 'src/lib.rs': STRUCT })).toMatchObject(FOUND);
  });

  it('a path from a crate of the app that was read: its struct; the name alone when main.rs has one of that name too', () => {
    const files = {
      'Cargo.toml': '[package]\nname = "app"\nversion = "0.1.0"\n[dependencies]\nmy-models = { path = "crates/models" }\n',
      'crates/models/Cargo.toml': '[package]\nname = "my-models"\nversion = "0.1.0"\n',
      'crates/models/src/lib.rs': STRUCT,
    };
    expect(bound('my_models::AboutProps', '', files)).toMatchObject(FOUND);
    expect(bound('my_models::AboutProps', STRUCT, files)).toEqual(NAME_ALONE);
  });

  const MODELS = (toml: string, dependency = 'my-models = { path = "crates/models" }') => ({
    'Cargo.toml': `[package]\nname = "app"\nversion = "0.1.0"\n[dependencies]\n${dependency}\n`,
    'crates/models/Cargo.toml': `[package]\nname = "my-models"\nversion = "0.1.0"\n${toml}`,
  });
  const LIB = '[lib]\npath = "src/models.rs"\n';

  it("a crate whose library was not read: the name alone, whatever struct of that name main.rs has", () => {
    const unread: Array<[string, Record<string, string>]> = [
      ['a library that is not there', MODELS(LIB)],
      ['a library outside the crate', { ...MODELS('[lib]\npath = "../../src/models.rs"\n'), 'src/models.rs': 'struct Other;\n' }],
      ['a library too large to read', { ...MODELS(''), 'crates/models/src/lib.rs': ' '.repeat(1_048_577) }],
      ['a binary alone', { ...MODELS(''), 'crates/models/src/main.rs': 'fn main() {}\n' }],
    ];
    for (const [name, files] of unread) expect(bound('my_models::AboutProps', STRUCT, files), name).toEqual(NAME_ALONE);
    const many: Record<string, string> = { ...MODELS(''), 'crates/models/src/lib.rs': '' };
    let mods = '';
    for (let i = 0; i < RUST_FILES_CAP; i++) {
      mods += `mod m${i};\n`;
      many[`src/m${i}.rs`] = '';
    }
    expect(bound('my_models::AboutProps', STRUCT + mods, many)).toEqual(NAME_ALONE);
  });

  it("a crate whose library is at another path of it is read, and the modules beside that file", () => {
    const files = { ...MODELS(LIB), 'crates/models/src/models.rs': 'pub mod about;\n', 'crates/models/src/about.rs': STRUCT };
    expect(bound('my_models::AboutProps', '', files)).toMatchObject(FOUND);
    expect(bound('my_models::AboutProps', STRUCT, files)).toEqual(NAME_ALONE);
    const root = makeStack(tempDir());
    for (const [rel, text] of Object.entries({ ...files, 'src/main.rs': 'fn main() {}\n' })) write(path.join(root, ...rel.split('/')), text);
    expect(scanRust(root)).toMatchObject({ whole: true, unknown: [] });
  });

  it.each([
    ['a dependency', 'models = { path = "crates/models", package = "my-models" }'],
    ['a dependency table', '[dependencies.models]\npath = "crates/models"\npackage = "my-models"'],
    ['a dependency of one target', "[target.'cfg(unix)'.dependencies]\nmodels = { path = \"crates/models\", package = \"my-models\" }"],
    ["the workspace's dependency", 'models.workspace = true\n[workspace.dependencies]\nmodels = { path = "crates/models", package = "my-models" }'],
  ])('%s that Cargo.toml renames: its struct', (_name, dependency) => {
    expect(bound('models::AboutProps', '', { ...MODELS('', dependency), 'crates/models/src/lib.rs': STRUCT })).toMatchObject(FOUND);
    expect(bound('models::AboutProps', STRUCT, MODELS('', dependency))).toEqual(NAME_ALONE);
  });

  it('a module that could not be read: the name alone', () => {
    expect(bound('pages::AboutProps', `mod pages;\n${STRUCT}`, { 'src/pages.rs': ' '.repeat(1_048_577) })).toEqual(NAME_ALONE);
  });

  it('a path from a module that was not read: the name alone', () => {
    expect(bound('pages::AboutProps', `mod pages;\n${STRUCT}`)).toEqual(NAME_ALONE);
    expect(bound('pages::AboutProps', `// mod pages { }\n${STRUCT}`)).toEqual(NAME_ALONE);
  });
});

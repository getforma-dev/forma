// Every npm and Cargo workspace member belongs to exactly one line: the coordinated
// release or the experimental agent UI line. A new member fails here until it joins one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { COORDINATED_CARGO_SELECTION, EXPERIMENTAL_CRATES, EXPERIMENTAL_NPM_PACKAGES } from './experimental-line.mjs';
import { CRATE_PACKAGES, NPM_PACKAGES } from './release-package-inventory.mjs';
import { ROOT, compatibilityPeer, setVersions, versionFiles } from './release-set.mjs';
import { collectResourceInputs } from './check-scheduler-admission.mjs';

const json = path => JSON.parse(readFileSync(resolve(ROOT, path), 'utf8'));
const crates = () => JSON.parse(execFileSync('cargo', ['metadata', '--no-deps', '--locked', '--offline', '--format-version', '1'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })).packages;
/** Members in neither line, and members in both. */
const misplaced = (members, coordinated, experimental) => members.filter(name => coordinated.includes(name) === experimental.includes(name));

test('every workspace member is in the coordinated release or on the experimental line, never both or neither', () => {
  const npm = json('package.json').workspaces.map(path => path.replace(/^packages\//, '')), cargo = crates().map(each => each.name);
  assert.deepEqual(misplaced(npm, NPM_PACKAGES, EXPERIMENTAL_NPM_PACKAGES), []);
  assert.deepEqual(misplaced(cargo, CRATE_PACKAGES, EXPERIMENTAL_CRATES), []);
  for (const name of EXPERIMENTAL_NPM_PACKAGES) assert(npm.includes(name), `${name} left the npm workspace`);
  for (const name of EXPERIMENTAL_CRATES) assert(cargo.includes(name), `${name} left the Cargo workspace`);
  assert.deepEqual([...EXPERIMENTAL_NPM_PACKAGES, ...EXPERIMENTAL_CRATES], ['ag-ui', 'a2ui', 'a2ui-data', 'forma-ag-ui', 'forma-a2ui']);
  assert.deepEqual(misplaced([...npm, 'stray'], NPM_PACKAGES, EXPERIMENTAL_NPM_PACKAGES), ['stray']);
  assert.deepEqual(misplaced(npm, [...NPM_PACKAGES, 'a2ui'], EXPERIMENTAL_NPM_PACKAGES), ['a2ui']);
});

test('the experimental line cannot be published, has its own version, and no coordinated package depends on it', () => {
  const experimental = [...EXPERIMENTAL_CRATES, ...EXPERIMENTAL_NPM_PACKAGES.map(name => `@getforma/${name}`)];
  for (const name of EXPERIMENTAL_NPM_PACKAGES) {
    const manifest = json(`packages/${name}/package.json`);
    assert.equal(manifest.private, true, name); assert.match(manifest.version, /^0\./, name);
  }
  for (const each of crates()) {
    if (EXPERIMENTAL_CRATES.includes(each.name)) { assert.deepEqual(each.publish, [], each.name); assert.match(each.version, /^0\./, each.name); }
    else assert.deepEqual(each.dependencies.map(dependency => dependency.name).filter(name => experimental.includes(name)), [], each.name);
  }
  for (const name of NPM_PACKAGES) {
    const { dependencies, peerDependencies, optionalDependencies } = json(`packages/${name}/package.json`);
    assert.deepEqual(Object.keys({ ...dependencies, ...peerDependencies, ...optionalDependencies }).filter(each => experimental.includes(each)), [], name);
  }
});

test('the coordinated release packs its eight packages and leaves the experimental versions alone', () => {
  assert.deepEqual(setVersions().map(each => each.name), [...CRATE_PACKAGES, ...NPM_PACKAGES.map(name => `@getforma/${name}`)]);
  assert.deepEqual(COORDINATED_CARGO_SELECTION, ['--workspace', '--exclude', 'forma-ag-ui', '--exclude', 'forma-a2ui']);
  for (const version of ['3.3.0-rc.1', '3.3.0']) {
    const files = versionFiles(ROOT, version), lock = JSON.parse(files.get('package-lock.json')).packages;
    for (const name of EXPERIMENTAL_NPM_PACKAGES) {
      const path = `packages/${name}`, before = json(`${path}/package.json`), after = JSON.parse(files.get(`${path}/package.json`));
      // The one change is the core peer, without which `npm ci` refuses the prepared workspace.
      assert.deepEqual(after, { ...before, peerDependencies: { ...before.peerDependencies, '@getforma/core': compatibilityPeer(version) } });
      assert.equal(lock[path].version, before.version);
      assert.deepEqual(lock[path].peerDependencies, after.peerDependencies);
    }
    for (const name of EXPERIMENTAL_CRATES) {
      const path = `crates/${name}/Cargo.toml`, before = readFileSync(resolve(ROOT, path), 'utf8'), after = files.get(path) ?? before;
      // The one change is what it asks of the coordinated crates, without which Cargo refuses the prepared workspace.
      const asks = text => [...text.matchAll(/^(forma-(?:ir|ir-derive|server)) = \{[^\n]*version = "([^"]+)"/gm)].map(([, crate, wanted]) => [crate, wanted]);
      assert.deepEqual(asks(after), asks(before).map(([crate]) => [crate, `=${version}`]), name);
      const rest = text => text.replace(/^(forma-(?:ir|ir-derive|server) = \{[^\n]*version = ")[^"]+/gm, '$1');
      assert.equal(rest(after), rest(before));
      const block = text => text.split('[[package]]').find(each => each.includes(`name = "${name}"\n`));
      assert.equal(block(files.get('Cargo.lock')), block(readFileSync(resolve(ROOT, 'Cargo.lock'), 'utf8')));
    }
    // The examples' own lock, or `cargo run --locked` of one would stop at the next release.
    assert(files.get('examples/agent-ui/Cargo.lock').includes(`name = "forma-server"\nversion = "${version}"`));
    // And the starter's own two manifests, or its test would build with the last release beside this one. What it asks
    // of the experimental line, and all the rest, stays.
    const starter = 'packages/create-app/unreleased/agent-surface', source = path => readFileSync(resolve(ROOT, starter, path), 'utf8');
    const pins = text => Object.fromEntries([...text.matchAll(/^ *"?((?:@getforma\/|forma-)[\w-]+)"?(?: = |: )(?:\{ version = )?"([^"]+)"/gm)].map(([, name, wanted]) => [name, wanted]));
    for (const [path, moved, kept] of [['Cargo.toml', ['forma-ir', 'forma-server'], ['forma-a2ui', 'forma-ag-ui']], ['admin/package.json', ['@getforma/core', '@getforma/build', '@getforma/compiler'], ['@getforma/a2ui', '@getforma/ag-ui']]]) {
      const before = pins(source(path)), after = files.get(`${starter}/${path}`);
      assert.deepEqual(Object.keys(before).sort(), [...moved, ...kept].sort(), path);
      assert.deepEqual(pins(after), { ...before, ...Object.fromEntries(moved.map(name => [name, `=${version}`])) }, path);
      const rest = text => moved.reduce((text, name) => text.replace(new RegExp(`(${name}"?(?: = |: )")[^"]+`), '$1'), text);
      assert.equal(rest(after), rest(source(path)), path);
    }
    assert.match(files.get('crates/forma-a2ui/Cargo.toml'), new RegExp(`^forma-server = .*"=${version.replaceAll('.', '\\.')}"`, 'm'));
  }
});

test('the check scheduler sees every file of the line and of the vendored specs, except prose', () => {
  const manifest = json('scripts/check-scheduler-inputs.json');
  const seen = new Set(collectResourceInputs(ROOT, manifest).map(row => row.path));
  const folders = [...EXPERIMENTAL_NPM_PACKAGES.map(name => `packages/${name}`), ...EXPERIMENTAL_CRATES.map(name => `crates/${name}`), 'spec'];
  const tracked = execFileSync('git', ['ls-files', '-z', '--', ...folders], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter(Boolean);
  for (const folder of folders) assert(tracked.some(path => path.startsWith(`${folder}/`)), folder);
  assert.deepEqual(tracked.filter(path => !seen.has(path) && !/^(packages|crates)\/[^/]+\/(README\.md|CHANGELOG\.md|LICENSE)$/.test(path)), []);
  assert(![...seen].some(path => /^packages\/(ag-ui|a2ui|a2ui-data)\/dist\//.test(path)), 'built files are products, not inputs');
});

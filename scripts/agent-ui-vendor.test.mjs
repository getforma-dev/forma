import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ROOT } from './agent-ui-size.mjs';
import { EXPERIMENTAL_CRATES, EXPERIMENTAL_NPM_PACKAGES } from './experimental-line.mjs';
import { isInside, isVendored, movePin, readManifest, readProvenance, SOURCES, VENDOR_ROOT, verifySource, writeFiles, writeSource } from './agent-ui-vendor.mjs';

// A private copy, so a planted fault never touches the vendored files.
function copyOf(t, name) {
  const root = mkdtempSync(join(tmpdir(), 'agent-ui-vendor-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(join(VENDOR_ROOT, name), join(root, name), { recursive: true });
  return root;
}

for (const name of SOURCES) {
  test(`${name}: every vendored file is the pinned upstream file`, () => {
    assert.deepEqual(verifySource(name), []);
    assert.ok(readManifest(name).size > 100, 'the manifest lists the whole source, not a stub');
  });
}

test('one changed byte in a vendored file is reported', t => {
  const root = copyOf(t, 'ag-ui');
  const file = join(root, 'ag-ui/upstream/spec/1.0/schema.json');
  const bytes = readFileSync(file);
  bytes[bytes.length - 2] ^= 1;
  writeFileSync(file, bytes);
  assert.deepEqual(verifySource('ag-ui', root), ['ag-ui/upstream/spec/1.0/schema.json differs from MANIFEST.sha256']);
});

test('a deleted file and an unlisted file are both reported', t => {
  const root = copyOf(t, 'ag-ui');
  rmSync(join(root, 'ag-ui/upstream/LICENSE'));
  writeFileSync(join(root, 'ag-ui/upstream/spec/1.0/extra.json'), '{}');
  assert.deepEqual(verifySource('ag-ui', root).sort(), [
    'ag-ui/upstream/LICENSE is missing',
    'ag-ui/upstream/spec/1.0/extra.json is not in MANIFEST.sha256',
    'ag-ui: the license upstream/LICENSE is missing',
  ].sort());
});

test('a link is reported, beside the listed files and in the place of one', t => {
  const root = copyOf(t, 'ag-ui');
  // A junction is the one link that Windows makes without a right of its own.
  symlinkSync(join(VENDOR_ROOT, 'ag-ui'), join(root, 'ag-ui/upstream/spec/1.0/linked'), 'junction');
  const wanted = ['ag-ui/upstream/spec/1.0/linked is a link or another entry that is no file'];
  if (process.platform !== 'win32') {
    rmSync(join(root, 'ag-ui/upstream/LICENSE'));
    symlinkSync(join(VENDOR_ROOT, 'ag-ui/upstream/LICENSE'), join(root, 'ag-ui/upstream/LICENSE'));
    wanted.push('ag-ui/upstream/LICENSE is a link or another entry that is no file');
  }
  assert.deepEqual(verifySource('ag-ui', root).sort(), wanted.sort());
});

test('a file outside the included paths is reported even when the manifest lists it', t => {
  const root = copyOf(t, 'ag-ui');
  writeFileSync(join(root, 'ag-ui/upstream/package.json'), '{}');
  appendFileSync(join(root, 'ag-ui/MANIFEST.sha256'), '44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a  upstream/package.json\n');
  assert.deepEqual(verifySource('ag-ui', root), ['ag-ui/upstream/package.json is outside the paths PROVENANCE.json includes']);
});

test('no package manifest is vendored, so nothing can be installed from the folder', () => {
  for (const name of SOURCES) {
    const names = [...readManifest(name).keys()].map(path => path.split('/').at(-1));
    assert.deepEqual(names.filter(file => ['package.json', 'package-lock.json', 'pyproject.toml', 'Cargo.toml', '.gitignore'].includes(file)), []);
  }
});

test('an included path is matched as a folder or as an exact file', () => {
  const provenance = { include: ['LICENSE', 'spec/1.0/'], exclude: ['package.json'] };
  assert.equal(isVendored('LICENSE', provenance), true);
  assert.equal(isVendored('LICENSE.txt', provenance), false);
  assert.equal(isVendored('spec/1.0/schema.json', provenance), true);
  assert.equal(isVendored('spec/1.0/package.json', provenance), false);
  assert.equal(isVendored('spec/draft/schema.json', provenance), false);
  assert.match(readProvenance('a2ui').commit, /^[0-9a-f]{40}$/);
});

// Git on Windows writes CRLF into every text file that no rule keeps on LF, and the tests of agent UI read their own
// files, the design record and the corpus.
test('every file that a test of agent UI may read keeps its line ends on Windows', () => {
  const folders = [...EXPERIMENTAL_NPM_PACKAGES.map(name => `packages/${name}`), ...EXPERIMENTAL_CRATES.map(name => `crates/${name}`), 'docs/design/agent-ui', 'spec/agent-ui'];
  for (const folder of folders) {
    const files = execFileSync('git', ['ls-files', '-z', '--', folder], { cwd: ROOT });
    const [listed, rules] = [files.toString(), execFileSync('git', ['check-attr', '-z', '--stdin', 'eol'], { cwd: ROOT, input: files, maxBuffer: 1 << 26 }).toString()].map(text => text.split('\0').slice(0, -1));
    assert.ok(listed.length > 0, `${folder} has files`);
    assert.deepEqual(rules.filter((_, index) => index % 3 === 0 && rules[index + 2] !== 'lf'), [], folder);
    assert.equal(rules.length, 3 * listed.length);
  }
});

test('the pin moves to a commit of a clone: its files are copied and what is gone is taken away', t => {
  const root = copyOf(t, 'ag-ui');
  const clone = mkdtempSync(join(tmpdir(), 'agent-ui-clone-'));
  t.after(() => rmSync(clone, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-C', clone, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  git('init', '--quiet');
  mkdirSync(join(clone, 'spec/1.0'), { recursive: true });
  for (const [path, text] of [['LICENSE', 'MIT'], ['spec/1.0/schema.json', '{}'], ['outside.txt', 'x']]) writeFileSync(join(clone, path), text);
  git('add', '--all');
  git('commit', '--quiet', '--message=x');
  const before = readProvenance('ag-ui', root);
  movePin('ag-ui', { commit: git('rev-parse', 'HEAD'), committed: '2027-01-02T00:00:00Z', retrieved: '2027-01-03' }, root);
  assert.equal(writeSource('ag-ui', clone, root), 2);
  assert.deepEqual(readProvenance('ag-ui', root), { ...before, commit: git('rev-parse', 'HEAD'), committed: '2027-01-02T00:00:00Z', retrieved: '2027-01-03' });
  assert.deepEqual([...readManifest('ag-ui', root).keys()], ['upstream/LICENSE', 'upstream/spec/1.0/schema.json']);
  assert.deepEqual(verifySource('ag-ui', root), []);
});

test('a path that leaves the folder is refused before anything is written', t => {
  for (const path of ['spec/1.0/../../../../x', '../x', '/x', 'spec//x', 'spec/./x', 'spec/.GIT/config', 'spec\\x', '']) assert.equal(isInside(path), false, path);
  for (const path of ['LICENSE', 'spec/1.0/..x', 'spec/1.0/a b.json']) assert.equal(isInside(path), true, path);
  const root = copyOf(t, 'ag-ui');
  assert.throws(() => writeFiles('ag-ui', new Map([['LICENSE', Buffer.from('x')], ['spec/1.0/../../../../planted', Buffer.from('x')]]), root), /is not a path inside the folder/);
  assert.equal(existsSync(join(root, 'planted')), false);
  assert.deepEqual(verifySource('ag-ui', root), [], 'the copy that was there is still whole');
});

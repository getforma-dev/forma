// FORMA-372 (K.2, F7): the one diagnostics JSON and its Rust text.
//
// The equality check lives here, not in a crate test: a crate test that read
// docs/ would break crate packaging.
//
// Matching rule for "the code strings the Rust error types return": a string
// literal in crates/<crate>/src/**.rs, outside comments and doc comments, that
// is exactly FAMILY-NNN or begins with "FAMILY-NNN ". The exact literals are
// what code() methods return: RenderError::code()'s arms, IrError::code()'s
// LOAD_1xx constants (fmir_constants.rs), and the `code` field PropsError,
// PropsWarning, HeadLinkError and FrameError are built with and return. The
// prefixed literals are coded reasons: IrLoadError::code() reads its code back
// from the start of `reason` (LOAD-101, LOAD-109), and the MANIFEST-* refusals
// are coded messages from manifest validation and ServiceWorker, which have no
// code() method of their own but reach the operator verbatim at startup.
// Comment and doc mentions never count.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import test from 'node:test';
import {
  CATALOGUE_PATH,
  ROOT,
  buildDiagnostics,
  familyCounts,
  openSource,
  parseBuildCatalogue,
  parseRuntimeDoc,
  readRustJson,
  rustCodes,
  rustStringLiterals,
  validateDiagnostics,
} from './diagnostics-json.mjs';

const SCRIPT = join(ROOT, 'scripts/diagnostics-json.mjs');
const TAG = 'v3.2.0';

function hasRef(ref) {
  try {
    execFileSync('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { cwd: ROOT, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

// CI's shallow checkout has no tags. The tagged cases skip there, unless
// FORMA_DIAGNOSTICS_REQUIRE_TAG=1 says the tag must be present.
const tagged = hasRef(TAG) || process.env.FORMA_DIAGNOSTICS_REQUIRE_TAG === '1'
  ? {}
  : { skip: `tag ${TAG} is not fetched (git fetch origin tag ${TAG})` };

test('docs/diagnostics-rust.json equals the code strings the Rust crates emit', () => {
  const rust = readRustJson();
  const emitted = rustCodes(openSource());
  const authored = rust.codes.map((row) => row.code);
  assert.equal(new Set(authored).size, authored.length, 'a Rust code is authored twice');
  assert.deepEqual([...authored].sort(), [...emitted.keys()].sort(),
    'docs/diagnostics-rust.json must list exactly the codes crates/*/src emits; add, change or retire its row with the code');
  for (const row of rust.codes) {
    assert.deepEqual(Object.keys(row), ['code', 'family', 'title', 'why', 'fix', 'source'], `${row.code}: keys`);
    assert.equal(row.family, row.code.split('-')[0], `${row.code}: family`);
    for (const key of ['title', 'why', 'fix']) assert.ok(row[key].trim(), `${row.code}: empty ${key}`);
    assert.ok(emitted.get(row.code).has(row.source), `${row.code}: source ${row.source} carries no literal of it (found in ${[...emitted.get(row.code)].join(', ')})`);
  }
});

test('the families include every family the Rust code() methods return', () => {
  const families = new Set([...rustCodes(openSource()).keys()].map((code) => code.split('-')[0]));
  assert.deepEqual([...families].sort(), ['BIND', 'FRAME', 'HEAD', 'LOAD', 'MANIFEST', 'RENDER']);
});

test('the working tree gives every catalogue code, valid, with unique anchors', () => {
  const { doc, unknownRust } = buildDiagnostics();
  assert.deepEqual(validateDiagnostics(doc), []);
  assert.deepEqual(unknownRust, []);
  const raw = readFileSync(join(ROOT, CATALOGUE_PATH), 'utf8').match(/^\s*entry\('BUILD-\d{3}'/gm).length;
  assert.equal(familyCounts(doc).BUILD, raw, 'every entry( row of the catalogue is parsed');
  assert.equal(familyCounts(doc).FORMA_E, (readFileSync(join(ROOT, 'docs/DIAGNOSTICS.md'), 'utf8').match(/^(?:\| `FORMA_E_|#{2,4} FORMA_E_)/gm)).length);
  assert.equal(new Set(doc.codes.map((row) => row.anchor)).size, doc.codes.length);
  const entry = doc.codes.find((row) => row.code === 'BUILD-610');
  assert.equal(entry.anchor, 'build-610');
  assert.equal(entry.docs_url, `https://getforma.dev/docs/${doc.forma_version.split('.').slice(0, 2).join('.')}/diagnostics/#build-610`);
});

test(`--ref ${TAG} gives the tag's 75 BUILD codes and every Rust and runtime code`, tagged, () => {
  const { doc, unknownRust } = buildDiagnostics({ ref: TAG });
  assert.deepEqual(validateDiagnostics(doc), []);
  assert.deepEqual(unknownRust, []);
  assert.equal(doc.source_ref, TAG);
  assert.equal(doc.forma_version, '3.2.0');
  assert.deepEqual(familyCounts(doc), { BUILD: 75, BIND: 13, LOAD: 9, MANIFEST: 4, RENDER: 21, HEAD: 4, FRAME: 6, FORMA_E: 48 });
  assert.ok(!doc.codes.some((row) => row.code === 'BUILD-826'), 'BUILD-826 is newer than the tag');
  assert.equal(doc.codes.find((row) => row.code === 'BUILD-813').strict, false);
});

test(`the CLI --check passes on the working tree and at ${TAG}, and refuses an unknown ref`, () => {
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: ROOT, encoding: 'utf8' });
  const here = run('--check');
  assert.equal(here.status, 0, here.stderr);
  assert.match(here.stdout, /codes valid at working-tree/);
  if (hasRef(TAG)) {
    const tag = run('--ref', TAG, '--check');
    assert.equal(tag.status, 0, tag.stderr);
    assert.match(tag.stdout, /BUILD 75,/);
  }
  const bad = run('--ref', 'refs/forma/no-such-ref', '--check');
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /unknown git ref/);
  assert.equal(run('--bogus').status, 1);
});

test('validation names duplicate codes and anchors, empty text and wrong URLs', () => {
  const { doc } = buildDiagnostics();
  const broken = structuredClone(doc);
  broken.codes.push({ ...broken.codes[0] });
  broken.codes[1].fix = ' ';
  broken.codes[2].docs_url = 'https://github.com/getforma-dev/forma/blob/main/x';
  broken.codes[3].anchor = 'BUILD-104';
  const errors = validateDiagnostics(broken).join('\n');
  assert.match(errors, /BUILD-101: duplicate code/);
  assert.match(errors, /BUILD-101: duplicate anchor/);
  assert.match(errors, /BUILD-102: fix must be non-empty/);
  assert.match(errors, /BUILD-103: docs_url must be/);
  assert.match(errors, /BUILD-104: anchor must be the code lowercased/);
  assert.match(validateDiagnostics({ ...doc, schema: 'other' }).join('\n'), /schema must be forma-diagnostics\/1/);
});

test('the Rust scanner skips comments and reads strings, raw strings and char literals', () => {
  const text = [
    '/// RENDER-901 in a doc comment',
    '// "RENDER-902" in a line comment',
    '/* "RENDER-903" /* nested */ still comment */',
    "let quote = '\"'; let tick = '\\''; fn f<'a>(x: &'a str) {}",
    'let a = "RENDER-904"; let b = r#"MANIFEST-905 raw "quoted""#;',
    'let c = "x\\"RENDER-906\\""; let d = format!("LOAD-907 {x}");',
    'let e = "SHA-384 is no code prefix"; let f = "RENDER-9080";',
  ].join('\n');
  assert.deepEqual(rustStringLiterals(text).filter((s) => /\d{3}/.test(s)),
    ['RENDER-904', 'MANIFEST-905 raw "quoted"', 'x"RENDER-906"', 'LOAD-907 {x}', 'SHA-384 is no code prefix', 'RENDER-9080']);
  const source = { rustFiles: () => ['crates/x/src/lib.rs'], read: () => text };
  assert.deepEqual([...rustCodes(source).keys()], ['RENDER-904', 'MANIFEST-905', 'LOAD-907', 'SHA-384']);
});

test('the catalogue parser reads constants, templates, concatenation and strict, and fails closed', () => {
  const text = [
    "const WAY = 'the way';",
    'export const DIAGNOSTIC_CATALOGUE: readonly DiagnosticEntry[] = Object.freeze([',
    "  // entry('BUILD-999', 'commented out', 'x', 'y'),",
    "  entry('BUILD-101', \"Title\", 'Why ' + 'joined.', `Fix ${WAY}.`),",
    "  entry('BUILD-102', 'T', 'W', 'F',",
    '    false),',
    ']);',
  ].join('\n');
  assert.deepEqual(parseBuildCatalogue(text), [
    { code: 'BUILD-101', title: 'Title', why: 'Why joined.', fix: 'Fix the way.', strict: true },
    { code: 'BUILD-102', title: 'T', why: 'W', fix: 'F', strict: false },
  ]);
  assert.throws(() => parseBuildCatalogue(text.replace('`Fix ${WAY}.`', 'fixText()')), /BUILD-101.*expected a string/);
  assert.throws(() => parseBuildCatalogue(text.replace('false)', 'maybe)')), /strict must be true or false/);
  assert.throws(() => parseBuildCatalogue('const x = 1;'), /DIAGNOSTIC_CATALOGUE not found/);
});

test('runtime codes come from FORMA_E_* headings and table rows, split into why and fix', () => {
  const rows = parseRuntimeDoc([
    '## Island adoption diagnostics (FORMA-104)',
    '| Code | Boundary | Meaning and corrective action |',
    '| --- | --- | --- |',
    '| `FORMA_E_HYDRATE_NODE` | node matching; retained code | The node differs. Keep the [structure](x.md) consistent. |',
    '### FORMA_E_MOUNT_SSR Whole-page SSR mount is retired',
    '',
    'The target carries a marker.',
    'Use islands instead.',
    '',
  ].join('\n'));
  assert.deepEqual(rows, [
    { code: 'FORMA_E_HYDRATE_NODE', title: 'Island adoption: node matching', why: 'The node differs.', fix: 'Keep the structure consistent.' },
    { code: 'FORMA_E_MOUNT_SSR', title: 'Whole-page SSR mount is retired', why: 'The target carries a marker.', fix: 'Use islands instead.' },
  ]);
});

test('a retired Rust diagnostic keeps its explanation only at refs which still emitted it', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'forma-retired-diagnostic-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', [
    '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    '-c', 'commit.gpgSign=false', '-c', 'tag.gpgSign=false', ...args,
  ], { cwd: root, stdio: 'pipe' });
  const write = (path, text) => writeFileSync(join(root, path), text);
  for (const dir of ['docs', 'crates/server/src', 'packages/compiler/src']) {
    mkdirSync(join(root, dir), { recursive: true });
  }
  const source = 'crates/server/src/lib.rs';
  const original = {
    code: 'RENDER-901', family: 'RENDER', title: 'Missing input',
    why: 'The input is absent.', fix: 'Provide the input.', source,
  };
  const writeCatalogue = (codes, retired) => write('docs/diagnostics-rust.json',
    JSON.stringify({ schema: 'forma-diagnostics-rust/1', codes, retired }));
  git('init', '--quiet');
  write('packages/compiler/package.json', '{"version":"3.2.0"}');
  write('packages/compiler/src/diagnostics.ts', 'export const DIAGNOSTIC_CATALOGUE = Object.freeze([\n]);');
  write('docs/DIAGNOSTICS.md', '');
  write(source, 'pub const REASON: &str = "RENDER-901";');
  git('add', '.');
  git('commit', '-qm', 'Release before the Rust text catalogue existed');
  git('tag', 'v3.2.0');

  write(source, '');
  writeCatalogue([], [original]);
  git('add', '.');
  git('commit', '-qm', 'Retire the diagnostic');
  const earlier = buildDiagnostics({ root, ref: 'v3.2.0' });
  assert.deepEqual(earlier.unknownRust, []);
  const kept = earlier.doc.codes.find((row) => row.code === original.code);
  assert.equal(kept.title, original.title);
  assert.equal(kept.why, original.why);
  assert.equal(kept.fix, original.fix);
  assert.equal(kept.anchor, 'render-901');
  for (const ref of [undefined, 'HEAD']) {
    assert.ok(!buildDiagnostics({ root, ref }).doc.codes.some((row) => row.code === original.code));
  }

  write(source, 'pub const REUSED: &str = "RENDER-901";');
  git('commit', '-qam', 'Attempt to reuse a reserved identifier');
  for (const ref of [undefined, 'HEAD']) {
    assert.throws(() => buildDiagnostics({ root, ref }), /retired.*RENDER-901|RENDER-901.*retired/i);
  }
  writeCatalogue([original], [original]);
  assert.throws(() => buildDiagnostics({ root }), /duplicate.*RENDER-901|RENDER-901.*duplicate/i);
});

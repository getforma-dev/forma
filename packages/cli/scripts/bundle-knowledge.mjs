#!/usr/bin/env node
// The version-matched knowledge bundle (plan §6, step 1.6, decision D41).
//
//   node scripts/bundle-knowledge.mjs --tag v3.2.0            writes knowledge/3.2.0/
//   node scripts/bundle-knowledge.mjs --tag v3.2.0 --check    regenerates into a temp
//                                                             folder; exit 1 on any
//                                                             byte difference
//   node scripts/bundle-knowledge.mjs --tag v3.2.0 --dir <d>  another bundle folder
//   node scripts/bundle-knowledge.mjs --tag v3.2.0 --vendor-site <site checkout> --commit <sha>
//                                                             re-vendors the getforma-site
//                                                             guides from that commit, then
//                                                             writes the bundle (D48)
//
// Everything comes from the tag, never from the working tree:
//
//   diagnostics.json   scripts/diagnostics-json.mjs --ref <tag> (validated with
//                      its own --check);
//   pairs/<CODE>/{fail,pass}/
//                      every BUILD-* pair directory of
//                      packages/compiler/tests/fixtures/conformance at the tag,
//                      copied whole, blob by blob, with `git cat-file`;
//   docs/              the bundled docs (scripts/docs-bundle.mjs, step 3.1, D48):
//                      the mono docs from the tag, and the site guides as last
//                      vendored, each verified against its sha256 in
//                      docs/SOURCES.json (offline; only --vendor-site changes them);
//   recipes/           the hand-written recipes (step 3.4), carried from the
//                      bundle folder like the vendored guides, with their
//                      index (scripts/docs-bundle.mjs buildRecipes);
//   manifest.json      {forma_version, source_ref, source_sha, files[{path, sha256}]}.
//
// The exceptions are diagnostics-json.mjs's text inputs, read from the working
// tree: docs/diagnostics-rust.json, which did not exist at v3.2.0 (it keeps
// only the codes whose literal exists in crates/*/src at the tag), and the
// FORMA_E_* entries of docs/DIAGNOSTICS.md (decision D49: it keeps only the
// codes packages/*/src names at the tag). Decision D42, extended to
// docs/DIAGNOSTICS.md: a change to either must regenerate knowledge/3.2.0 (run
// this script with --tag v3.2.0) in the same PR, or CI's --check fails.
//
// The generated folder is committed (D41); CI fetches the tag and runs --check.
// Exit 0 clean, 1 on a difference or a failure, 2 on bad arguments.
//
// Verified by: tests/knowledge-bundle.test.ts

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDocs, buildRecipes, readRecipes, readSiteGuides, readVendored } from './docs-bundle.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** The @getforma/cli package directory. */
export const PACKAGE_DIR = path.resolve(HERE, '..');
/** The monorepo root. */
export const REPO_ROOT = path.resolve(PACKAGE_DIR, '..', '..');
export const CONFORMANCE = 'packages/compiler/tests/fixtures/conformance';
export const FETCH_LINE = (tag) => `git fetch --no-tags --depth=1 origin +refs/tags/${tag}:refs/tags/${tag}`;

const PAIR_FILE = new RegExp(`^${CONFORMANCE}/(BUILD-\\d{3})/(fail|pass)/(.+)$`);

function git(root, args, encoding = 'utf8') {
  return execFileSync('git', args, { cwd: root, encoding, maxBuffer: 256 << 20, stdio: ['ignore', 'pipe', 'pipe'] });
}

/**
 * The bytes of each blob `oids` names, in order, from one `git cat-file
 * --batch`. One git process a blob made tests/knowledge-bundle.test.ts start
 * over two hundred of them, more than its 30 s on a busy Windows runner.
 */
function blobs(root, oids) {
  if (oids.length === 0) return [];
  const out = execFileSync('git', ['cat-file', '--batch'], { cwd: root, input: `${oids.join('\n')}\n`, maxBuffer: 256 << 20, stdio: ['pipe', 'pipe', 'pipe'] });
  const found = [];
  let at = 0;
  for (const oid of oids) {
    // `<oid> blob <size>\n<bytes>\n`, or `<oid> missing\n`.
    const eol = out.indexOf(0x0a, at);
    const head = out.toString('utf8', at, eol === -1 ? out.length : eol);
    const [name, type, size] = head.split(' ');
    const end = eol + 1 + Number(size);
    if (name !== oid || type !== 'blob' || !Number.isInteger(end) || end >= out.length) throw new Error(`git cat-file --batch answered ${JSON.stringify(head)} for ${oid}`);
    found.push(out.subarray(eol + 1, end));
    at = end + 1;
  }
  if (at !== out.length) throw new Error(`git cat-file --batch answered ${out.length - at} bytes more than its ${oids.length} blobs`);
  return found;
}

/** `v3.2.0` → `3.2.0`; anything else throws. */
export function versionOfTag(tag) {
  const m = /^v(\d+\.\d+\.\d+)$/.exec(tag ?? '');
  if (!m) throw new Error(`--tag must look like v3.2.0, got ${JSON.stringify(tag)}`);
  return m[1];
}

/** The full commit SHA a tag names; throws with the fetch line when it is missing. */
export function tagSha(root, tag) {
  try {
    return git(root, ['rev-parse', '--verify', '--quiet', `refs/tags/${tag}^{commit}`]).trim();
  } catch {
    throw new Error(`tag ${tag} is not in this clone; fetch it first: ${FETCH_LINE(tag)}`);
  }
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** Every file under `dir`, as sorted `/`-separated relative paths. */
export function listFiles(dir) {
  const out = [];
  const walk = (rel) => {
    for (const name of readdirSync(path.join(dir, rel))) {
      const child = rel ? `${rel}/${name}` : name;
      if (statSync(path.join(dir, child)).isDirectory()) walk(child);
      else out.push(child);
    }
  };
  walk('');
  return out.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function writeFile(dir, rel, bytes) {
  const file = path.join(dir, ...rel.split('/'));
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, bytes);
}

/**
 * Writes the bundle for `tag` into `outDir` (which must not exist or be empty).
 * `vendored`: the site guides to carry (readVendored entries); `site`: a site
 * checkout and commit to vendor them from instead; `recipes`: the recipes to
 * carry (readRecipes entries). Returns what it wrote and the diagnostics codes
 * that have no pair.
 */
export function generateBundle({ root = REPO_ROOT, tag, outDir, vendored = [], site = null, recipes = [] }) {
  const version = versionOfTag(tag);
  const sha = tagSha(root, tag);
  mkdirSync(outDir, { recursive: true });
  if (readdirSync(outDir).length > 0) throw new Error(`${outDir} is not empty`);

  // diagnostics.json: the K.2 script at the tag, validated by its own --check.
  const diagnosticsFile = path.join(outDir, 'diagnostics.json');
  try {
    execFileSync(process.execPath, [path.join(root, 'scripts', 'diagnostics-json.mjs'), '--ref', tag, '--out', diagnosticsFile, '--check'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    throw new Error(`scripts/diagnostics-json.mjs --ref ${tag} failed:\n${error.stderr || error.message}`);
  }
  const diagnostics = JSON.parse(readFileSync(diagnosticsFile, 'utf8'));
  if (diagnostics.forma_version !== version) {
    throw new Error(`diagnostics at ${tag} say Forma ${diagnostics.forma_version}, not ${version}`);
  }
  if (diagnostics.source_sha !== sha) throw new Error(`diagnostics source_sha ${diagnostics.source_sha} is not ${tag} (${sha})`);
  const known = new Set(diagnostics.codes.map((entry) => entry.code));

  // pairs/: every blob under the conformance pair directories, byte for byte.
  const sides = new Map();
  const pairFiles = [];
  const listing = git(root, ['ls-tree', '-r', '-z', '--full-tree', sha, '--', CONFORMANCE]).split('\0').filter(Boolean);
  for (const line of listing) {
    const tab = line.indexOf('\t');
    const [mode, type, oid] = line.slice(0, tab).split(' ');
    const file = line.slice(tab + 1);
    const m = PAIR_FILE.exec(file);
    if (!m) continue;
    if (type !== 'blob' || (mode !== '100644' && mode !== '100755')) throw new Error(`${file}: mode ${mode} ${type} is not a plain file`);
    const [, code, side, rest] = m;
    if (!known.has(code)) throw new Error(`${file}: ${code} is not in the ${tag} diagnostics`);
    pairFiles.push({ rel: `pairs/${code}/${side}/${rest}`, oid });
    sides.set(code, new Set([...(sides.get(code) ?? []), side]));
  }
  const bytesOf = blobs(root, pairFiles.map((f) => f.oid));
  pairFiles.forEach((f, i) => writeFile(outDir, f.rel, bytesOf[i]));
  for (const [code, seen] of sides) {
    if (!seen.has('fail') || !seen.has('pass')) throw new Error(`${CONFORMANCE}/${code} at ${tag} lacks a fail or pass directory`);
  }
  const pairs = [...sides.keys()].sort();
  const withoutPair = diagnostics.codes.map((entry) => entry.code).filter((code) => !sides.has(code));

  // docs/: the mono docs from the tag, the site guides vendored or carried.
  const fresh = site ? readSiteGuides({ siteRoot: site.root, commit: site.commit, tagSha: sha }) : null;
  const docs = buildDocs({ root, tag, sha, version, fresh, vendored });
  for (const [rel, bytes] of docs.files) writeFile(outDir, rel, bytes);

  // recipes/: carried as written, with their index.
  const recipeFiles = buildRecipes({ tag, version, entries: recipes });
  for (const [rel, bytes] of recipeFiles.files) writeFile(outDir, rel, bytes);

  // manifest.json: every other file with its SHA-256.
  const files = listFiles(outDir).map((rel) => ({ path: rel, sha256: sha256(readFileSync(path.join(outDir, ...rel.split('/')))) }));
  const manifest = { forma_version: version, source_ref: tag, source_sha: sha, files };
  writeFileSync(path.join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return { version, sha, codes: diagnostics.codes.length, pairs, withoutPair, docs: docs.documents, recipes: recipeFiles.documents, files: files.length + 1 };
}

/** Every difference between two bundle folders; empty when byte-identical. */
export function compareTrees(expectedDir, actualDir) {
  const problems = [];
  const expected = listFiles(expectedDir);
  const actual = new Set(listFiles(actualDir));
  for (const rel of expected) {
    if (!actual.has(rel)) {
      problems.push(`${rel}: missing`);
      continue;
    }
    actual.delete(rel);
    const a = readFileSync(path.join(expectedDir, ...rel.split('/')));
    const b = readFileSync(path.join(actualDir, ...rel.split('/')));
    if (!a.equals(b)) problems.push(`${rel}: differs from the regeneration`);
  }
  for (const rel of actual) problems.push(`${rel}: not produced by the regeneration`);
  return problems;
}

/** Regenerates `tag` into a temp folder and compares it with `dir`. */
export function checkBundle({ root = REPO_ROOT, tag, dir }) {
  const temp = mkdtempSync(path.join(tmpdir(), 'forma-knowledge-'));
  try {
    const vendored = readVendored(dir, readFileSync);
    const recipes = readRecipes(dir, readdirSync, readFileSync);
    const result = generateBundle({ root, tag, outDir: path.join(temp, 'bundle'), vendored: vendored.entries, recipes: recipes.entries });
    if (vendored.problems.length || recipes.problems.length) return { ...result, problems: [...vendored.problems, ...recipes.problems] };
    let problems;
    try {
      statSync(dir);
      problems = compareTrees(path.join(temp, 'bundle'), dir);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
      problems = [`${dir}: missing; run without --check to write it`];
    }
    return { ...result, problems };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

/** Writes the bundle to `dir`, replacing what was there only once it is complete. */
export function writeBundle({ root = REPO_ROOT, tag, dir, site = null }) {
  const staging = `${dir}.tmp-${process.pid}`;
  rmSync(staging, { recursive: true, force: true });
  try {
    let vendored = [];
    if (!site) {
      const read = readVendored(dir, readFileSync);
      if (read.problems.length) throw new Error(read.problems.join('; '));
      vendored = read.entries;
    }
    const recipes = readRecipes(dir, readdirSync, readFileSync);
    if (recipes.problems.length) throw new Error(recipes.problems.join('; '));
    const result = generateBundle({ root, tag, outDir: staging, vendored, site, recipes: recipes.entries });
    rmSync(dir, { recursive: true, force: true });
    renameSync(staging, dir);
    return result;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

function parseArgs(argv) {
  const options = { check: false };
  for (let k = 0; k < argv.length; k++) {
    const arg = argv[k];
    if (arg === '--check') options.check = true;
    else if (arg === '--tag' || arg === '--dir' || arg === '--vendor-site' || arg === '--commit') {
      if (!argv[k + 1] || argv[k + 1].startsWith('--')) throw new Error(`${arg} needs a value`);
      options[arg.slice(2).replace('vendor-site', 'site')] = argv[++k];
    } else throw new Error(`unknown argument ${arg}`);
  }
  if (!options.tag) throw new Error('--tag is required');
  if (Boolean(options.site) !== Boolean(options.commit)) throw new Error('--vendor-site and --commit go together');
  if (options.site && options.check) throw new Error('--vendor-site writes; it does not go with --check');
  versionOfTag(options.tag);
  return options;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`bundle-knowledge: ${error.message}`);
    console.error('usage: bundle-knowledge.mjs --tag vX.Y.Z [--check] [--dir <bundle folder>] [--vendor-site <site checkout> --commit <sha>]');
    process.exit(2);
  }
  const dir = path.resolve(options.dir ?? path.join(PACKAGE_DIR, 'knowledge', versionOfTag(options.tag)));
  try {
    const site = options.site ? { root: path.resolve(options.site), commit: options.commit } : null;
    const result = options.check ? checkBundle({ tag: options.tag, dir }) : writeBundle({ tag: options.tag, dir, site });
    const summary = `${result.codes} codes, ${result.pairs.length} pairs, ${result.docs} docs, ${result.recipes} recipes, ${result.files} files at ${options.tag} (${result.sha})`;
    console.log(`bundle-knowledge: ${result.withoutPair.length} codes without a pair: ${result.withoutPair.join(' ')}`);
    if (options.check && result.problems.length) {
      for (const problem of result.problems) console.error(`bundle-knowledge: ${problem}`);
      console.error(`bundle-knowledge: ${path.relative(process.cwd(), dir) || dir} differs from the regeneration of ${options.tag} (${result.problems.length} problem(s)); run without --check to rewrite it`);
      process.exit(1);
    }
    console.log(`bundle-knowledge: ${options.check ? 'matches' : 'wrote'} ${path.relative(process.cwd(), dir) || dir}: ${summary}`);
  } catch (error) {
    console.error(`bundle-knowledge: ${error.message}`);
    process.exit(1);
  }
}

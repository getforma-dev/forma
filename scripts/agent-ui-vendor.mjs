/**
 * The agent UI standards, vendored at pinned commits (FORMA-454).
 *
 * `spec/vendor/<name>/PROVENANCE.json` names a repository, a commit and the
 * upstream paths we copy. `MANIFEST.sha256` holds one checksum per copied file.
 * Verifying needs no network. Writing reads the pinned commit from a local
 * clone with git, so a file is copied exactly as upstream committed it and
 * nothing that was fetched is ever executed.
 *
 * Usage:
 *   node scripts/agent-ui-vendor.mjs
 *   node scripts/agent-ui-vendor.mjs --write <name> --from <local clone> [--at <commit>]
 *
 * `--at` moves the pin: it writes the commit and its date into PROVENANCE.json first.
 *
 * Verified by: scripts/agent-ui-vendor.test.mjs > "one changed byte in a vendored file is reported"
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const VENDOR_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../spec/vendor');
export const SOURCES = ['a2ui', 'ag-ui'];
const MANIFEST = 'MANIFEST.sha256';
const UPSTREAM = 'upstream';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const byPath = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export function readProvenance(name, root = VENDOR_ROOT) {
  const provenance = JSON.parse(readFileSync(join(root, name, 'PROVENANCE.json'), 'utf8'));
  if (!/^[0-9a-f]{40}$/.test(provenance.commit)) throw new Error(`${name}: PROVENANCE.json needs a full commit id`);
  return provenance;
}

/** Whether an upstream path is one we copy: under an included path, and not an excluded file name. */
export function isVendored(path, { include, exclude }) {
  if (exclude.includes(posix.basename(path))) return false;
  return include.some(entry => (entry.endsWith('/') ? path.startsWith(entry) : path === entry));
}

export function readManifest(name, root = VENDOR_ROOT) {
  const lines = readFileSync(join(root, name, MANIFEST), 'utf8').split('\n').filter(Boolean);
  return new Map(lines.map(line => {
    const match = /^([0-9a-f]{64}) {2}(upstream\/.+)$/.exec(line);
    if (!match) throw new Error(`${name}: unreadable line in ${MANIFEST}: ${line}`);
    return [match[2], match[1]];
  }));
}

/** Everything but the folders. A link is an entry too, and is not followed, as `readdirSync` with `recursive` would. */
function entriesUnder(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = join(directory, entry.name);
    return entry.isDirectory() ? entriesUnder(file) : [{ file, isFile: entry.isFile() }];
  });
}

/** Every difference between a vendored folder and its manifest, as sentences. An empty list means the copy is intact. */
export function verifySource(name, root = VENDOR_ROOT) {
  const folder = join(root, name);
  const provenance = readProvenance(name, root);
  const manifest = readManifest(name, root);
  const problems = [];
  const present = new Set();
  for (const { file, isFile } of entriesUnder(join(folder, UPSTREAM))) {
    const path = relative(folder, file).split(sep).join('/');
    present.add(path);
    const expected = manifest.get(path);
    if (!isFile) problems.push(`${name}/${path} is a link or another entry that is no file`);
    else if (expected === undefined) problems.push(`${name}/${path} is not in ${MANIFEST}`);
    else if (sha256(readFileSync(file)) !== expected) problems.push(`${name}/${path} differs from ${MANIFEST}`);
    if (!isVendored(path.slice(UPSTREAM.length + 1), provenance)) problems.push(`${name}/${path} is outside the paths PROVENANCE.json includes`);
  }
  for (const path of manifest.keys()) if (!present.has(path)) problems.push(`${name}/${path} is missing`);
  if (!present.has(provenance.licenseFile)) problems.push(`${name}: the license ${provenance.licenseFile} is missing`);
  return problems;
}

/** Whether a path stays in the folder it is joined to. Git takes a tree whose entries are named `..`. */
export const isInside = path => !path.includes('\\') && path.split('/').every(part => !['', '.', '..', '.git'].includes(part.toLowerCase()));

/** Write the copied files, a Map from upstream path to bytes, in place of those that are there, and the manifest. */
export function writeFiles(name, files, root = VENDOR_ROOT) {
  const outside = [...files.keys()].find(path => !isInside(path));
  if (outside !== undefined) throw new Error(`${name}: ${JSON.stringify(outside)} is not a path inside the folder`);
  const upstream = join(root, name, UPSTREAM);
  rmSync(upstream, { recursive: true, force: true });
  const lines = [...files].sort(([a], [b]) => byPath(a, b)).map(([path, bytes]) => {
    const target = join(upstream, ...path.split('/'));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
    return `${sha256(bytes)}  ${UPSTREAM}/${path}\n`;
  });
  writeFileSync(join(root, name, MANIFEST), lines.join(''));
}

/** Name another commit as the pinned one. The files are copied after that. */
export function movePin(name, { commit, committed, retrieved = new Date().toISOString().slice(0, 10) }, root = VENDOR_ROOT) {
  const provenance = { ...readProvenance(name, root), commit, committed, retrieved };
  writeFileSync(join(root, name, 'PROVENANCE.json'), `${JSON.stringify(provenance, null, 2)}\n`);
}

const gitIn = clone => (...args) => execFileSync('git', ['-C', clone, ...args], { maxBuffer: 64 * 1024 * 1024 });

/** Copy the pinned commit's included files out of a local clone and rewrite the manifest. */
export function writeSource(name, clone, root = VENDOR_ROOT) {
  const provenance = readProvenance(name, root);
  const git = gitIn(clone);
  const paths = git('ls-tree', '-r', '-z', '--name-only', provenance.commit).toString('utf8')
    .split('\0').filter(Boolean).filter(path => isVendored(path, provenance));
  if (paths.length === 0) throw new Error(`${name}: ${provenance.commit} has none of the included paths`);
  writeFiles(name, new Map(paths.map(path => [path, git('cat-file', 'blob', `${provenance.commit}:${path}`)])), root);
  return paths.length;
}

function main(argv) {
  const at = flag => { const index = argv.indexOf(flag); return index === -1 ? undefined : argv[index + 1]; };
  const name = at('--write');
  if (argv.includes('--write')) {
    const clone = at('--from');
    const commit = at('--at');
    if (!SOURCES.includes(name) || !clone || (argv.includes('--at') && !/^[0-9a-f]{40}$/.test(commit ?? ''))) {
      throw new Error(`usage: agent-ui-vendor.mjs --write <${SOURCES.join('|')}> --from <local clone> [--at <full commit id>]`);
    }
    if (commit) movePin(name, { commit, committed: gitIn(resolve(clone))('log', '-1', '--format=%cI', commit).toString('utf8').trim() });
    console.log(`${name}: copied ${writeSource(name, resolve(clone))} files at ${readProvenance(name).commit}`);
  }
  const problems = SOURCES.flatMap(source => verifySource(source));
  for (const problem of problems) console.error(`::error::${problem}`);
  if (problems.length > 0) return 1;
  for (const source of SOURCES) {
    const manifest = readManifest(source);
    console.log(`${source}: ${manifest.size} vendored files match ${MANIFEST} (${readProvenance(source).commit.slice(0, 12)})`);
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));

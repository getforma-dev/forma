/**
 * Compare the vendored agent UI standards with upstream, and say what a change does to us (FORMA-458, FORMA-481).
 *
 * Usage:
 *   node scripts/agent-ui-sync.mjs <a2ui|ag-ui> [<commit, tag or branch>] [--rehearse] [--json]
 *   node scripts/agent-ui-sync.mjs --weekly [--json]
 *
 * Without a reference it reads upstream's default branch. `--weekly` reads the
 * default branch and the newest tag of both standards, for the scheduled issue.
 * There, a comparison that fails is a line in the report and not an exit code,
 * so that it cannot hide the others; the first line then says `incomplete`.
 * `--rehearse`, which `--weekly` includes, runs our generators and gates against
 * the fetched files in a copy of this repository: see agent-ui-rehearse.mjs. It
 * takes about a minute, and the crates' dependencies from a `cargo fetch --locked`.
 * It reports and never moves a pin; `agent-ui-vendor.mjs --write` does that.
 *
 * Upstream is data. Git fetches one commit into an empty bare repository in a
 * temporary folder, so there is no working tree, no hook and no symlink to
 * follow. Only files that differ from ours are downloaded. Nothing fetched is
 * installed, imported or run. A rehearsal runs our own code, which reads them.
 *
 * Verified by: scripts/agent-ui-sync.test.mjs
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import { pathToFileURL } from 'node:url';
import { classify, compareTrees } from './agent-ui-sync-diff.mjs';
import { rehearse } from './agent-ui-rehearse.mjs';
import { hasNews, renderReport } from './agent-ui-sync-report.mjs';
import { isInside, isVendored, readManifest, readProvenance, SOURCES, VENDOR_ROOT, verifySource } from './agent-ui-vendor.mjs';

const PACKAGES = new URL('./agent-ui-packages.json', import.meta.url);
const WATCHED = new URL('./agent-ui-watch.json', import.meta.url);
// GitHub refuses an issue body over 65,536 characters.
const ISSUE_LIMIT = 60_000;

/** An empty repository that can fetch from `remote`, with no hooks, no user configuration and no prompt. */
function openRepository(remote) {
  const folder = mkdtempSync(join(tmpdir(), 'agent-ui-sync-'));
  const env = {
    PATH: process.env.PATH, HOME: folder, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: 'https:file', GIT_NO_LAZY_FETCH: '1',
  };
  const git = (args, input) => execFileSync('git', ['-C', folder, '-c', 'core.hooksPath=/dev/null', '-c', 'core.symlinks=false', ...args],
    { env, input, maxBuffer: 64 * 1024 * 1024, timeout: 120_000, stdio: ['pipe', 'pipe', 'pipe'] });
  git(['init', '--quiet', '--bare', '--template=']);
  // No fetch refspec: a tracking branch would make git refuse the later fetch of single files.
  git(['config', 'remote.origin.url', remote]);
  git(['config', 'remote.origin.promisor', 'true']);
  git(['config', 'remote.origin.partialclonefilter', 'blob:none']);
  const fetch = (filter, wanted) => git(['fetch', '--quiet', '--depth=1', `--filter=${filter}`, '--no-tags', '--no-recurse-submodules', '--stdin', 'origin'],
    wanted.map(name => `${name}\n`).join(''));
  return { git, fetch, close: () => rmSync(folder, { recursive: true, force: true }) };
}

const text = bytes => bytes.toString('utf8').trim();
const blobId = bytes => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

/**
 * The newest tag by date. Both projects tag many packages from one repository, so names do not sort.
 * It is fetched by `id`: git allows names we would not pass on, so the name is only printed.
 */
function newestTag(remote) {
  const repository = openRepository(remote);
  try {
    repository.fetch('tree:0', ['refs/tags/*:refs/tags/*']);
    const [id, name] = text(repository.git(['for-each-ref', '--sort=-creatordate', '--count=1', '--format=%(objectname)%0a%(refname:strip=2)', 'refs/tags'])).split('\n');
    return { kind: 'newest tag', name, id };
  } finally {
    repository.close();
  }
}

/** Folders beside a copied version folder that hold a higher version number, such as `spec/1.1/` beside `spec/1.0/`. */
export function newerVersions(paths, include) {
  const numbers = name => (/^v?\d+(?:[._]\d+)*$/.test(name) ? name.replace('v', '').split(/[._]/).map(Number) : undefined);
  const higher = (a, b) => {
    for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
      const difference = (a[index] ?? 0) - (b[index] ?? 0);
      if (difference !== 0) return difference > 0;
    }
    return false;
  };
  const found = include.filter(entry => entry.endsWith('/')).flatMap(entry => {
    const ours = numbers(posix.basename(entry));
    if (!ours) return [];
    const parent = `${posix.dirname(entry)}/`;
    return paths.filter(path => path.startsWith(parent)).map(path => path.slice(parent.length).split('/'))
      .filter(([name, ...rest]) => rest.length > 0 && numbers(name) && higher(numbers(name), ours)).map(([name]) => `${parent}${name}/`);
  });
  return [...new Set(found)].sort();
}

/** Read the included files of one upstream commit, downloading only those that differ from `vendored`. */
function readUpstream(remote, name, provenance, vendored) {
  const { git, fetch, close } = openRepository(remote);
  try {
    fetch('blob:none', [name]);
    const [commit, committed] = text(git(['log', '-1', '--format=%H%n%cI', 'FETCH_HEAD'])).split('\n');
    if (!commit) throw new Error('the reference does not lead to a commit');
    const entries = git(['ls-tree', '-r', '-z', '--full-tree', commit]).toString('utf8').split('\0').filter(Boolean).map(line => {
      const [, mode, id, path] = /^(\d+) \w+ ([0-9a-f]+)\t([\s\S]+)$/.exec(line);
      return { path, id, regular: (mode === '100644' || mode === '100755') && isInside(path) };
    });
    const included = entries.filter(({ path }) => isVendored(path, provenance));
    const wanted = included.filter(({ regular }) => regular);
    // The bridge's package.json is not vendored, but its version belongs in the report.
    const manifests = entries.filter(({ path, regular }) => regular && posix.basename(path) === 'package.json'
      && provenance.packages && provenance.include.includes(`${posix.dirname(path)}/`));
    const ours = new Map([...vendored.values()].map(bytes => [blobId(bytes), bytes]));
    const missing = [...new Set([...wanted, ...manifests].map(({ id }) => id).filter(id => !ours.has(id)))];
    if (missing.length > 0) fetch('blob:none', missing);
    const read = id => ours.get(id) ?? git(['cat-file', 'blob', id]);
    return {
      commit, committed,
      tree: new Map(wanted.map(({ path, id }) => [path, read(id)])),
      irregular: included.filter(({ regular }) => !regular).map(({ path }) => path),
      manifests: manifests.map(({ id }) => read(id)),
      newerVersions: newerVersions(entries.map(({ path }) => path), provenance.include),
    };
  } finally {
    close();
  }
}

function packageVersions(manifests) {
  return new Map(manifests.flatMap(bytes => {
    try {
      const { name, version } = JSON.parse(bytes.toString('utf8'));
      return typeof name === 'string' && typeof version === 'string' ? [[name, version]] : [];
    } catch { return []; }
  }));
}

/** Compare one standard's vendored copy with upstream at `reference`: `{ kind, name, id? }`. */
export function compareWithUpstream(standard, reference, { root = VENDOR_ROOT, remote } = {}) {
  // A leading dash would be an option to git, and a colon would write a ref.
  const wanted = reference.id ?? reference.name;
  if (!/^[\w@][\w.@+/-]*$/.test(wanted)) throw new Error('the reference is not a commit, tag or branch name');
  const problems = verifySource(standard, root);
  if (problems.length > 0) throw new Error(`the vendored copy is not intact, so there is nothing to compare with:\n${problems.join('\n')}`);
  const provenance = readProvenance(standard, root);
  const vendored = new Map([...readManifest(standard, root).keys()].map(path => [path.slice('upstream/'.length), readFileSync(join(root, standard, path))]));
  const upstream = readUpstream(remote ?? provenance.repository, wanted, provenance, vendored);
  const versions = packageVersions(upstream.manifests);
  const result = {
    standard, reference, repository: provenance.repository, pinned: provenance.commit, commit: upstream.commit, committed: upstream.committed,
    ...compareTrees(standard, vendored, upstream.tree),
    irregular: upstream.irregular,
    newerVersions: upstream.newerVersions,
    bridgePackages: Object.entries(provenance.packages ?? {}).map(([name, pinned]) => ({ name, pinned, found: versions.get(name) })),
  };
  return { ...result, level: classify(result, standard), tree: upstream.tree };
}

const sameTree = (a, b) => a.size === b.size && [...a].every(([path, bytes]) => b.get(path)?.equals(bytes));

/** Adds a `rehearsal` to each run that found something. A tag with the files of the default branch gets that one's. */
export async function addRehearsals(runs, options) {
  const found = runs.filter(({ level }) => level !== undefined && level !== 'none');
  const twinOf = run => found.slice(0, found.indexOf(run)).find(other => other.standard === run.standard && sameTree(other.tree, run.tree));
  const first = found.filter(run => twinOf(run) === undefined);
  const results = await rehearse(first, options);
  return runs.map(run => {
    if (!found.includes(run)) return run;
    const twin = twinOf(run);
    return { ...run, rehearsal: twin === undefined ? results[first.indexOf(run)] : { sameAs: twin.reference.kind } };
  });
}

/** Why a comparison failed. For git that is its last line, not node's message, which begins with the whole command. */
const reasonOf = error => error.stderr?.toString('utf8').trim().split('\n').at(-1)
  || (error.status ? 'git stopped without a message, as it does when there is nothing to fetch' : error.message);

/**
 * The default branch and the newest tag. A tag that adds nothing to the comparison is only named.
 * Whatever goes wrong with one of them becomes its `failed` reason, and the other is still compared.
 */
export function compareWeekly(standard, options = {}) {
  const attempt = (reference, work) => {
    try { return work(); } catch (error) { return { standard, reference, failed: reasonOf(error) }; }
  };
  const compare = reference => attempt(reference, () => compareWithUpstream(standard, reference, options));
  const provenance = readProvenance(standard, options.root);
  const branch = compare({ kind: 'default branch', name: 'HEAD' });
  const newest = attempt({ kind: 'newest tag' }, () => ({ reference: newestTag(options.remote ?? provenance.repository) }));
  const tag = newest.failed === undefined ? compare(newest.reference) : newest;
  if (tag.failed !== undefined) return [branch, tag];
  const { reference, commit, committed } = tag;
  if (commit === branch.commit) return [branch, { standard, reference, commit, committed, skipped: 'same' }];
  if (Date.parse(committed) < Date.parse(provenance.committed)) return [branch, { standard, reference, commit, committed, skipped: 'older' }];
  return [branch, tag];
}

/** The pinned development packages with npm's latest version. `latest` is absent when npm did not give a usable answer. */
export async function checkPackages(packages = JSON.parse(readFileSync(PACKAGES, 'utf8')), get = fetch) {
  return Promise.all(packages.map(async entry => {
    try {
      const response = await get(`https://registry.npmjs.org/-/package/${encodeURIComponent(entry.name)}/dist-tags`, { signal: AbortSignal.timeout(20_000) });
      const { latest } = response.ok ? await response.json() : {};
      return typeof latest === 'string' && /^\d+\.\d+\.\d+[\w.+-]*$/.test(latest) ? { ...entry, latest } : { ...entry };
    } catch { return { ...entry }; }
  }));
}

const STATES = { open: 'open', closed: 'closed' };

/**
 * The upstream discussions that touch something we added, as they stand now. Of GitHub's answer only
 * two known words, a number, a date and the title are taken. `state` is absent when it gave no usable answer.
 */
export async function checkWatched(watched = JSON.parse(readFileSync(WATCHED, 'utf8')), get = fetch) {
  return Promise.all(watched.map(async entry => {
    try {
      const response = await get(`https://api.github.com/repos/${entry.repository}/issues/${entry.number}`, { headers: { accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(20_000) });
      const { state, title, comments, updated_at: updated } = response.ok ? await response.json() : {};
      if (!Object.hasOwn(STATES, state) || typeof title !== 'string' || !Number.isSafeInteger(comments) || !/^\d{4}-\d\d-\d\dT/.test(updated)) return { ...entry };
      return { ...entry, state: STATES[state], title, comments, updated: updated.slice(0, 10) };
    } catch { return { ...entry }; }
  }));
}

async function main(argv) {
  const [json, weekly, rehearsed] = ['--json', '--weekly', '--rehearse'].map(flag => argv.includes(flag));
  const [standard, name, ...extra] = argv.filter(argument => !['--json', '--weekly', '--rehearse'].includes(argument));
  if (extra.length > 0 || (weekly ? standard !== undefined : !SOURCES.includes(standard))) {
    throw new Error(`usage: agent-ui-sync.mjs <${SOURCES.join('|')}> [<commit, tag or branch>] [--rehearse] [--json]\n       agent-ui-sync.mjs --weekly [--json]`);
  }
  const reference = name === undefined ? { kind: 'default branch', name: 'HEAD' } : { kind: 'given', name };
  const runs = weekly ? SOURCES.flatMap(source => compareWeekly(source)) : [compareWithUpstream(standard, reference)];
  const [packages, watched] = await Promise.all([checkPackages(), weekly ? checkWatched() : []]);
  const report = { runs: weekly || rehearsed ? await addRehearsals(runs) : runs, packages, watched };
  const withoutFiles = (key, value) => (key === 'tree' ? undefined : value);
  process.stdout.write(json ? `${JSON.stringify({ news: hasNews(report), ...report }, withoutFiles, 2)}\n` : renderReport(report, weekly ? ISSUE_LIMIT : Infinity));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(error => { console.error(`agent-ui-sync: ${error.message}`); process.exitCode = 1; });
}

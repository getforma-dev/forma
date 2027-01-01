// One release from the v3.2.0 maintenance line. Kept separate from the
// coordinated versioning and CLI bridge scripts. No registry writes here.
//
// The router's own commits are made and reviewed for main and picked here. One
// more of them makes another archive. Pin that everywhere with one command, in a
// checkout without changes, and commit what it writes:
//
//   git cherry-pick -x <commit>
//   node scripts/router-patch.mjs pin [<checkout of router-3.2.1-record>]
//
// It writes the digest into this script, its test, release.yml and the job's pin
// in check-release-workflow.rb, and into the registry check of the second
// checkout, which is the change for main. What the picked commits have under
// Unreleased in the change log gets the name 3.2.1. It needs the Node.js of
// .node-version, npm and Ruby.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = 'getforma-dev/forma';
const branch = 'maintenance/router-3.2';
const workflow = '.github/workflows/router-patch.yml';
const tag = 'router-v3.2.1';
export const artifact = 'getforma-router-3.2.1.tgz';
export const digest = '0000000000000000000000000000000000000000000000000000000000000000';

export function checkTag(env, maintenanceTip) {
  assert.equal(env.GITHUB_REPOSITORY, repo);
  assert.equal(env.GITHUB_EVENT_NAME, 'push');
  assert.equal(env.GITHUB_REF, 'refs/tags/' + tag);
  assert.match(env.GITHUB_SHA, /^[a-f0-9]{40}$/);
  assert.equal(env.GITHUB_SHA, maintenanceTip, 'release must be the current maintenance commit');
}

export function checkQualification(sha, run, jobs) {
  assert.equal(run.repository.full_name, repo);
  assert.equal(run.path, workflow);
  assert.equal(run.event, 'push');
  assert.equal(run.head_branch, branch);
  assert.equal(run.head_sha, sha);
  assert.equal(run.status, 'completed');
  assert.equal(run.conclusion, 'success');
  const expected = ['Router build'];
  for (const os of ['ubuntu-24.04', 'macos-latest', 'windows-latest']) {
    for (const node of [22, 24]) expected.push(`Consumer (${os}, ${node})`);
  }
  assert.deepEqual(jobs.map(job => job.name).sort(), expected.sort());
  for (const job of jobs) {
    assert.equal(job.head_sha, sha);
    assert.equal(job.status, 'completed');
    assert.equal(job.conclusion, 'success', job.name);
  }
}

function requirePush() {
  const api = path => JSON.parse(execFileSync('gh', ['api', `repos/${repo}/${path}`], { encoding: 'utf8' }));
  const tip = api('git/ref/heads/' + branch);
  assert.equal(tip.ref, 'refs/heads/' + branch);
  assert.equal(tip.object.type, 'commit');
  checkTag(process.env, tip.object.sha);
  const sha = process.env.GITHUB_SHA;
  const runs = api(`actions/runs?event=push&head_sha=${sha}&per_page=100`);
  const matches = runs.workflow_runs.filter(run => run.path === workflow && run.head_branch === branch);
  assert.equal(matches.length, 1, 'need one unambiguous maintenance push run');
  const [run] = matches;
  assert(Number.isSafeInteger(run.id) && run.id > 0);
  const results = api(`actions/runs/${run.id}/jobs?filter=latest&per_page=100`);
  assert.equal(results.total_count, results.jobs.length);
  checkQualification(sha, run, results.jobs);
  console.log(`Confirmed router qualification ${run.id} for ${sha}`);
}

const sha256 = filename => createHash('sha256').update(readFileSync(filename)).digest('hex');

export function checkArchive(filename) {
  assert.equal(sha256(filename), digest, 'package differs from the reviewed router archive');
  console.log(`${digest}  ${artifact}`);
}

function pin(record) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const run = (command, ...args) => execFileSync(command, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
  assert.equal(process.version, 'v' + readFileSync(join(root, '.node-version'), 'utf8').trim(), 'use the release Node.js');
  assert.equal(run('git', 'status', '--porcelain'), '', 'commit first: the archive is made of committed sources');
  const out = mkdtempSync(join(tmpdir(), 'forma-router-pin-'));
  let next;
  try {
    run('npm', 'ci', '--ignore-scripts');
    run('npm', 'run', 'build', '-w', 'packages/core', '-w', 'packages/router');
    run('npm', 'pack', '-w', 'packages/router', '--ignore-scripts', '--pack-destination', out);
    next = sha256(join(out, artifact));
  } finally { rmSync(out, { recursive: true, force: true }); }

  const replace = (dir, file, from, to) => {
    const path = join(dir, file), parts = readFileSync(path, 'utf8').split(from);
    assert.equal(parts.length, 2, `${path}: expected ${from} once`);
    writeFileSync(path, parts.join(to));
    console.log(`pinned in ${path}`);
  };
  if (next !== digest) {
    for (const file of ['scripts/router-patch.mjs', 'scripts/release-router-patch.test.mjs', '.github/workflows/release.yml']) replace(root, file, digest, next);
    // check-release-workflow.rb pins the whole publish job, which holds the digest.
    const guard = 'scripts/check-release-workflow.rb';
    const [, job] = /'router-publish' => '([a-f0-9]{64})'/.exec(readFileSync(join(root, guard), 'utf8'));
    replace(root, guard, job, run('ruby', '-ryaml', '-rjson', '-rdigest', '-e',
      "print Digest::SHA256.hexdigest(JSON.generate(YAML.safe_load(File.read('.github/workflows/release.yml'))['jobs']['router-publish']))"));
  }
  const log = join(root, 'packages/router/CHANGELOG.md'), text = readFileSync(log, 'utf8');
  if (text.startsWith('# Changelog\n\n## [Unreleased]\n')) writeFileSync(log, text.replace('## [Unreleased]', '## [3.2.1]'));
  // The other checkout can be behind this one, so the digest to replace is read there.
  if (record) for (const file of ['scripts/registry-reconcile.mjs', 'scripts/registry-reconcile.test.mjs']) {
    const [, known] = new RegExp(`file: '${artifact}',\\s+sha256: '([a-f0-9]{64})'`).exec(readFileSync(join(record, file), 'utf8'));
    if (known !== next) replace(record, file, known, next);
  }
  run('ruby', 'scripts/check-release-workflow.rb');
  console.log(`${next}  ${artifact}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === 'require-push') requirePush();
  else if (process.argv[2] === 'verify') checkArchive(resolve(process.argv[3], artifact));
  else if (process.argv[2] === 'pin') pin(process.argv[3] && resolve(process.argv[3]));
  else throw new Error('expected require-push, verify <artifact-directory> or pin [<record-checkout>]');
}

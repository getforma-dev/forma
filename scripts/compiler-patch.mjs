// One release from the v3.2.0 maintenance line. Kept separate from the
// coordinated versioning and CLI bridge scripts. No registry writes here.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const repo = 'getforma-dev/forma';
const branch = 'maintenance/compiler-3.2';
const workflow = '.github/workflows/compiler-patch.yml';
const tag = 'compiler-v3.2.1';
export const artifact = 'getforma-compiler-3.2.1.tgz';
export const digest = '42dd70bdc791c22924810bf9bf3593c807d7bda6bece7c3bba7075350d08172d';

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
  const expected = ['Compiler build'];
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
  console.log(`Confirmed compiler qualification ${run.id} for ${sha}`);
}

export function checkArchive(filename) {
  const sha = createHash('sha256').update(readFileSync(filename)).digest('hex');
  assert.equal(sha, digest, 'package differs from the reviewed compiler archive');
  console.log(`${digest}  ${artifact}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === 'require-push') requirePush();
  else if (process.argv[2] === 'verify') checkArchive(resolve(process.argv[3], artifact));
  else throw new Error('expected require-push or verify <artifact-directory>');
}

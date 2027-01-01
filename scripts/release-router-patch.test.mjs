import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkQualification, checkTag, digest, artifact } from './router-patch.mjs';

const sha = 'a'.repeat(40);
const names = ['Router build', ...['ubuntu-24.04', 'macos-latest', 'windows-latest']
  .flatMap(os => [22, 24].map(n => `Consumer (${os}, ${n})`))];
const jobs = names.map(name => ({ name, status: 'completed', conclusion: 'success', head_sha: sha }));
const run = { id: 42, path: '.github/workflows/router-patch.yml', event: 'push',
  head_branch: 'maintenance/router-3.2', head_sha: sha, status: 'completed', conclusion: 'success',
  repository: { full_name: 'getforma-dev/forma' } };
const context = { GITHUB_REPOSITORY: 'getforma-dev/forma', GITHUB_EVENT_NAME: 'push',
  GITHUB_REF: 'refs/tags/router-v3.2.1', GITHUB_SHA: sha };
test('only the router patch tag at the tested maintenance revision is admitted', () => {
  checkTag(context, sha);
  for (const other of ['v3.2.1','cli-v3.2.1','compiler-v3.2.1','router-v3.2.2','router-v3.2.1-rc.1']) {
    assert.throws(() => checkTag({ ...context, GITHUB_REF: 'refs/tags/' + other }, sha));
  }
  assert.throws(() => checkTag(context, 'b'.repeat(40)));
  assert.throws(() => checkTag({ ...context, GITHUB_EVENT_NAME: 'pull_request' }, sha));
  assert.throws(() => checkTag({ ...context, GITHUB_REPOSITORY: 'other/forma' }, sha));
});
test('a full successful maintenance push is mandatory', () => {
  checkQualification(sha, run, jobs);
  for (const change of [{ event: 'pull_request' }, { head_sha: 'b'.repeat(40) }, { head_branch: 'main' },
    { path: '.github/workflows/ci.yml' }, { conclusion: 'failure' }, { status: 'in_progress' },
    { repository: { full_name: 'another/forma' } }]) {
    assert.throws(() => checkQualification(sha, { ...run, ...change }, jobs));
  }
  for (const missing of jobs) {
    const rest = jobs.filter(job => job !== missing);
    assert.throws(() => checkQualification(sha, run, rest));
    for (const conclusion of ['failure', 'cancelled', 'skipped']) {
      assert.throws(() => checkQualification(sha, run, [...rest, { ...missing, conclusion }]));
    }
  }
  assert.throws(() => checkQualification(sha, run, [...jobs.slice(1), jobs[1]]));
  assert.throws(() => checkQualification(sha, run, [...jobs, jobs[0]]));
});
test('only the reviewed archive can be used', () => {
  assert.equal(artifact, 'getforma-router-3.2.1.tgz');
  assert.equal(digest, '0484d23022ee7f810b987c0feeda9018c2b895f0da55af19e012460059dd130b');
});
test('the publish job checks the same archive as the script', () => {
  // The tag is used once. Two different digests would show only after it is pushed.
  const release = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8');
  assert(release.includes(`echo '${digest}  ${artifact}' | sha256sum --check --strict`));
});

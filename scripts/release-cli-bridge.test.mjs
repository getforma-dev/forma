// FORMA-377 (agent tooling plan step 4.1): the @getforma/cli bridge line in
// release.yml. A cli-v* tag runs only the CLI jobs; every other tag never runs
// them; the SR43 lint refuses the changes that would break either; and the
// publish step's actual shell uses the bootstrap token or OIDC, never prints
// the token, and fails when it has neither.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const parsed = spawnSync('ruby', ['-ryaml', '-rjson', '-e',
  "d = YAML.safe_load(File.read(ARGV[0]), aliases: false); d['on'] = d.delete(true) if d.key?(true); puts JSON.generate(d)",
  join(root, '.github/workflows/release.yml')], { encoding: 'utf8' });
assert.equal(parsed.status, 0, parsed.stderr);
const workflow = JSON.parse(parsed.stdout);

const RUNTIME = ['check', 'engines', 'pack', 'verify', 'publish-crates', 'publish-npm', 'record'];
const CLI = ['cli-qualify', 'cli-publish'];

// GitHub's tag filter: `*` matches any characters except `/`.
const matches = (pattern, tag) => new RegExp(`^${pattern.split('*').map(s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')}$`).test(tag);

/**
 * The jobs GitHub runs for a tag push: the workflow triggers when a tag filter
 * matches; a job runs when every job it needs ran and its `if` holds (no status
 * function means success() &&, so a skipped need skips it). Only the
 * startsWith(github.ref, '...') conditions this workflow uses are understood.
 */
function jobsFor(doc, ref) {
  const tag = ref.replace(/^refs\/tags\//, '');
  if (!doc.on.push.tags.some(pattern => matches(pattern, tag))) return [];
  const ran = new Map();
  const visit = name => {
    if (ran.has(name)) return ran.get(name);
    const job = doc.jobs[name];
    const needs = [job.needs ?? []].flat();
    let runs = needs.every(visit);
    if (job.if !== undefined) {
      const m = /^startsWith\(github\.ref, '([^']+)'\)$/.exec(job.if);
      assert(m, `${name}: unexpected condition ${job.if}`);
      runs &&= ref.startsWith(m[1]);
    }
    ran.set(name, runs);
    return runs;
  };
  return Object.keys(doc.jobs).filter(visit).sort();
}

test('a cli-v* tag runs only the CLI qualify and publish jobs', () => {
  for (const ref of ['refs/tags/cli-v3.2.1', 'refs/tags/cli-v3.2.2', 'refs/tags/cli-v3.2.10']) {
    assert.deepEqual(jobsFor(workflow, ref), [...CLI].sort(), ref);
  }
});

test('runtime tags run the seven runtime jobs and never the CLI jobs', () => {
  for (const ref of ['refs/tags/v3.3.0', 'refs/tags/v3.3.0-rc.1', 'refs/tags/v3.2.0-rc.1', 'refs/tags/v3.0.0']) {
    assert.deepEqual(jobsFor(workflow, ref), [...RUNTIME].sort(), ref);
  }
});

test('no other tag starts the workflow', () => {
  for (const ref of ['refs/tags/cli3.2.1', 'refs/tags/router-v3.2.1', 'refs/tags/3.2.1', 'refs/tags/x-cli-v3.2.1']) {
    assert.deepEqual(jobsFor(workflow, ref), [], ref);
  }
});

test('the CLI jobs share no dependency with the runtime jobs', () => {
  for (const name of CLI) for (const need of [workflow.jobs[name].needs ?? []].flat()) assert(CLI.includes(need), `${name} needs ${need}`);
  for (const name of RUNTIME) for (const need of [workflow.jobs[name].needs ?? []].flat()) assert(RUNTIME.includes(need), `${name} needs ${need}`);
  assert.equal(workflow.jobs['cli-publish'].environment, 'npm-publish');
  assert.deepEqual(workflow.jobs['cli-publish'].permissions, { contents: 'read', 'id-token': 'write' });
  assert.deepEqual(workflow.jobs['cli-qualify'].permissions, { contents: 'read' });
});

function lint(doc) {
  const directory = mkdtempSync(join(tmpdir(), 'forma-release-cli-'));
  try {
    mkdirSync(join(directory, '.github/workflows'), { recursive: true });
    mkdirSync(join(directory, 'scripts'));
    writeFileSync(join(directory, '.github/workflows/release.yml'), JSON.stringify(doc));
    for (const name of ['check-release-workflow.rb', 'release-contracts.json']) {
      copyFileSync(join(root, 'scripts', name), join(directory, 'scripts', name));
    }
    return spawnSync('ruby', ['scripts/check-release-workflow.rb'], { cwd: directory, encoding: 'utf8' });
  } finally { rmSync(directory, { recursive: true, force: true }); }
}

test('the SR43 lint accepts the actual workflow', () => {
  const result = lint(workflow);
  assert.equal(result.status, 0, result.stderr);
});

const qualifyRun = doc => doc.jobs['cli-qualify'].steps.find(step => step.run);
const publishRun = doc => doc.jobs['cli-publish'].steps.find(step => step.run);
const mutations = [
  ['the runtime pipeline running on cli-v* tags', 'J5', doc => { delete doc.jobs.check.if; }],
  ['a CLI job running on runtime tags', 'J5', doc => { doc.jobs['cli-publish'].if = "startsWith(github.ref, 'refs/tags/v')"; }],
  ['a CLI job running on every tag', 'J5', doc => { delete doc.jobs['cli-qualify'].if; }],
  ['publishing without qualification', 'J2', doc => { delete doc.jobs['cli-publish'].needs; }],
  ['a third tag filter', 'T1', doc => { doc.on.push.tags.push('cli-*'); }],
  ['a skipped bug bash on the tag', 'K12', doc => { qualifyRun(doc).run += ' --skip-e2e'; }],
  ['a qualification of another tag', 'K12', doc => { qualifyRun(doc).run = qualifyRun(doc).run.replace('"$GITHUB_REF_NAME"', 'cli-v3.2.1'); }],
  ['a publish outside npm-publish', 'J4', doc => { doc.jobs['cli-publish'].environment = 'other'; }],
  ['a publish without the digest check', 'E4', doc => { publishRun(doc).run = publishRun(doc).run.replace(/^echo .*\n/m, ''); }],
  ['the bootstrap token in a job env', 'B11', doc => { doc.jobs['cli-publish'].env = { NODE_AUTH_TOKEN: '${{ secrets.NPM_BOOTSTRAP_TOKEN }}' }; }],
  ['the bootstrap token in the runtime publisher', 'B11', doc => { doc.jobs['publish-npm'].steps.at(-1).env.NPM_BOOTSTRAP_TOKEN = '${{ secrets.NPM_BOOTSTRAP_TOKEN }}'; }],
];
for (const [name, rule, mutate] of mutations) {
  test(`the SR43 lint refuses ${name}`, () => {
    const changed = structuredClone(workflow); mutate(changed);
    const result = lint(changed);
    assert.equal(result.status, 1, `${name}: ${result.stdout}\n${result.stderr}`);
    assert.match(result.stderr, new RegExp(`(?:^|\n)${rule} `), 'the intended policy must reject the mutation');
  });
}

// The publish step's actual shell, as GitHub runs it, with npm replaced by a
// recorder. On Linux (the runner's GNU coreutils) sha256sum is the real one;
// BSD sha256sum has no --strict, so elsewhere a shim reads the same check line.
const TOKEN = 'finite-test-token-not-a-credential';
function publish({ token = '', oidc = false, digest = null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'forma-cli-publish-'));
  try {
    const bin = join(dir, 'bin'), temp = join(dir, 'temp');
    mkdirSync(bin); mkdirSync(join(temp, 'cli'), { recursive: true });
    const tarball = join(temp, 'cli', 'getforma-cli-3.2.1.tgz');
    writeFileSync(tarball, 'packed bytes');
    const log = join(dir, 'npm.json');
    writeFileSync(join(bin, 'npm'), `#!/usr/bin/env node
const fs = require('node:fs');
const config = process.env.NPM_CONFIG_USERCONFIG;
fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify({
  args: process.argv.slice(2),
  token: process.env.NODE_AUTH_TOKEN ?? null,
  config: config ? { text: fs.readFileSync(config, 'utf8'), mode: fs.statSync(config).mode & 0o777, path: config } : null,
}));
`);
    chmodSync(join(bin, 'npm'), 0o755);
    if (process.platform !== 'linux') {
      writeFileSync(join(bin, 'sha256sum'), `#!/usr/bin/env node
const fs = require('node:fs');
if (process.argv.slice(2).join(' ') !== '--check --strict') process.exit(2);
const [want, file] = fs.readFileSync(0, 'utf8').trim().split(/  /);
const got = require('node:crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex');
console.log(file + ': ' + (got === want ? 'OK' : 'FAILED'));
process.exit(got === want ? 0 : 1);
`);
      chmodSync(join(bin, 'sha256sum'), 0o755);
    }
    const env = {
      PATH: `${bin}:${process.env.PATH}`, HOME: dir, RUNNER_TEMP: temp, GITHUB_REF_NAME: 'cli-v3.2.1',
      TARBALL_SHA256: digest ?? createHash('sha256').update('packed bytes').digest('hex'),
      NPM_BOOTSTRAP_TOKEN: token,
      ...(oidc ? { ACTIONS_ID_TOKEN_REQUEST_URL: 'https://example.invalid/token' } : {}),
    };
    const result = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', publishRun(workflow).run], { env, encoding: 'utf8' });
    const npm = existsSync(log) ? JSON.parse(readFileSync(log, 'utf8')) : null;
    return { result, npm, tarball, configLeft: Boolean(npm?.config && existsSync(npm.config.path)) };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('with the bootstrap secret, the one publish reads it through a private reference file and never prints it', () => {
  for (const oidc of [false, true]) {
    const { result, npm, tarball, configLeft } = publish({ token: TOKEN, oidc });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(npm.args, ['publish', tarball, '--ignore-scripts', '--provenance', '--access', 'public']);
    assert.equal(npm.token, TOKEN);
    assert.match(npm.config.text, /^\/\/registry\.npmjs\.org\/:_authToken=\$\{NODE_AUTH_TOKEN\}$/m);
    assert(!npm.config.text.includes(TOKEN));
    if (process.platform !== 'win32') assert.equal(npm.config.mode, 0o600);
    assert.equal(configLeft, false, 'the private config is removed after the publish');
    assert(!(result.stdout + result.stderr).includes(TOKEN), 'the token must never be printed');
  }
});

test('without the secret, trusted publishing (OIDC) publishes with no token or private config', () => {
  const { result, npm, tarball } = publish({ oidc: true });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(npm.args, ['publish', tarball, '--ignore-scripts', '--provenance', '--access', 'public']);
  assert.equal(npm.token, null);
  assert.equal(npm.config, null);
});

test('with neither the secret nor OIDC, or with a tarball other than the qualified one, nothing is published', () => {
  const neither = publish();
  assert.notEqual(neither.result.status, 0);
  assert.equal(neither.npm, null);
  assert.match(neither.result.stdout, /neither NPM_BOOTSTRAP_TOKEN nor an OIDC id-token/);
  const altered = publish({ token: TOKEN, oidc: true, digest: '0'.repeat(64) });
  assert.notEqual(altered.result.status, 0);
  assert.equal(altered.npm, null);
});

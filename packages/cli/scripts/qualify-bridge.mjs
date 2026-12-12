#!/usr/bin/env node
// Qualifies the packed @getforma/cli bridge tarball (agent tooling plan step 4.1,
// FORMA-377; D10, D35, D38, D41). release.yml runs it on a cli-v3.2.N tag before
// the publish job; the cli-bridge workflow runs it on pull requests that touch
// packages/cli, on Linux, Windows and macOS.
//
//   node packages/cli/scripts/qualify-bridge.mjs [--tag cli-v3.2.N] [--out <dir>]
//        [--e2e-apps <a,b>] [--skip-e2e] [--no-install]
//
// It installs packages/cli's locked graph with scripts off, builds it, runs
// `npm pack`, and asserts on the packed tarball:
//   1. npm-shrinkwrap.json is inside, and the packed package.json is publishable;
//   2. no locked runtime package has hasInstallScript;
//   3. no runtime dependency on the MCP SDK (D38: it is bundled into dist);
//   4. dist/THIRD-PARTY-NOTICES.txt is present and names the bundled SDK;
//   5. a clean install of the tarball follows the shrinkwrap, and the count and
//      total unpacked size of its runtime packages stay within BUDGET;
//   6. `npm audit signatures` passes on that clean install;
//   7. the bundled knowledge/3.2.0 is the byte-identical regeneration of tag
//      v3.2.0 (bundle-knowledge --check --dir <the packed copy>);
//   8. the bug bash harness scripts/e2e.mjs passes, and a re-pack afterwards
//      gives the same bytes, so the harness ran on this exact tarball.
//
// --tag (release.yml only) also requires the tag to be cli-v3.2.N (N>=1) on a
// commit reachable from origin/main, and package.json's version to be 3.2.N.
// With --tag, or on a cli-v* tag in GitHub Actions, a missing e2e.mjs fails and
// --skip-e2e is refused: --skip-e2e is for local development only.
//
// The tarball stays in --out (default: a new temp folder), with qualify.json.
// Under GitHub Actions the tarball name and SHA-256 go to $GITHUB_OUTPUT.
// Node built-ins only. Exit 0 pass, 1 fail, 2 bad arguments.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

export const CLI_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NAME = '@getforma/cli';
const SDK = '@modelcontextprotocol/';
const KNOWLEDGE_TAG = 'v3.2.0';
const NOTICES = 'package/dist/THIRD-PARTY-NOTICES.txt';
const SHRINKWRAP = 'package/npm-shrinkwrap.json';

/**
 * The runtime dependency budget: the locked runtime packages a user installs
 * with the CLI (the shrinkwrap's non-dev entries, without the CLI itself).
 * Measured 2026-12-11 on a clean install of the 3.2.1 tarball (macOS, npm
 * 11.19.1): 9 packages, 11,760,935 bytes: @babel/parser, @babel/types,
 * @babel/helper-string-parser, @babel/helper-validator-identifier, zod, and
 * @getforma/create-app 3.2.0 (forma new) with prompts, kleur and sisteransi.
 * The limits are the measurement plus 10%; raise them only with a new
 * measurement and its date.
 */
export const BUDGET = Object.freeze({
  measured: '2026-12-11',
  packages: 9,
  bytes: 11_760_935,
  headroom: 0.1,
});

export const limits = (budget = BUDGET) => ({
  packages: budget.packages * (1 + budget.headroom),
  bytes: budget.bytes * (1 + budget.headroom),
});

// ---------------------------------------------------------------------------
// The tarball
// ---------------------------------------------------------------------------

/**
 * Reads a gzipped tar (what `npm pack` writes) into a Map of path -> bytes,
 * regular files only. Handles ustar prefixes and pax/GNU long names.
 * @param {Buffer} gz
 * @returns {Map<string, Buffer>}
 */
export function readTarball(gz) {
  const tar = gunzipSync(gz);
  const files = new Map();
  let offset = 0;
  let longName = null;
  const text = (start, length) => {
    const raw = tar.subarray(start, start + length);
    const end = raw.indexOf(0);
    return raw.subarray(0, end === -1 ? raw.length : end).toString('utf8');
  };
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) break;
    const size = parseInt(text(offset + 124, 12).trim() || '0', 8);
    const type = String.fromCharCode(header[156] || 48);
    const magic = text(offset + 257, 6);
    const prefix = magic.startsWith('ustar') ? text(offset + 345, 155) : '';
    let name = text(offset, 100);
    if (prefix) name = `${prefix}/${name}`;
    const body = tar.subarray(offset + 512, offset + 512 + size);
    if (type === 'x') {
      const m = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(body.toString('utf8'));
      if (m) longName = m[1];
    } else if (type === 'L') {
      longName = body.toString('utf8').replace(/\0+$/, '');
    } else {
      if (longName) name = longName;
      longName = null;
      if (type === '0' || type === '\0' || type === '7') files.set(name.replace(/^\.\//, ''), Buffer.from(body));
    }
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

const pkgName = (lockPath) => lockPath.slice(lockPath.lastIndexOf('node_modules/') + 'node_modules/'.length);

/** The shrinkwrap's runtime entries (non-dev, not the root), as lock path -> entry. */
export function runtimeEntries(shrinkwrap) {
  const out = new Map();
  for (const [key, entry] of Object.entries(shrinkwrap?.packages ?? {})) {
    if (key === '' || entry?.dev || entry?.link) continue;
    out.set(key, entry);
  }
  return out;
}

/**
 * Checks 1-4 on the packed files. Returns problems (empty when it passes) and
 * the parsed shrinkwrap for the install checks.
 * @param {Map<string, Buffer>} files
 */
export function checkPacked(files) {
  const problems = [];
  const manifestBytes = files.get('package/package.json');
  if (!manifestBytes) return { problems: ['the tarball has no package/package.json'], shrinkwrap: null };
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  if (manifest.name !== NAME) problems.push(`packed package.json names ${JSON.stringify(manifest.name)}, not ${NAME}`);
  if (manifest.private === true) problems.push('packed package.json is "private": true, which npm refuses to publish');
  if (manifest.publishConfig?.access !== 'public' || manifest.publishConfig?.provenance !== true) {
    problems.push('packed package.json needs publishConfig { "access": "public", "provenance": true }');
  }

  // 1. The shrinkwrap.
  let shrinkwrap = null;
  const shrinkwrapBytes = files.get(SHRINKWRAP);
  if (!shrinkwrapBytes) {
    problems.push('npm-shrinkwrap.json is not in the tarball (add it to package.json "files")');
  } else {
    shrinkwrap = JSON.parse(shrinkwrapBytes.toString('utf8'));
    const root = shrinkwrap.packages?.[''];
    if (!(shrinkwrap.lockfileVersion >= 2) || !root) problems.push('npm-shrinkwrap.json is not a lockfileVersion 2+ lock with a root entry');
    else if (root.name !== manifest.name || root.version !== manifest.version) {
      problems.push(`npm-shrinkwrap.json's root is ${root.name}@${root.version}, the package is ${manifest.name}@${manifest.version}`);
    }
    // 2. Install scripts. Dev entries (esbuild, fsevents) stay in the lock but a
    // user's install never fetches them; every runtime entry must be script-free.
    for (const [key, entry] of runtimeEntries(shrinkwrap)) {
      if (entry.hasInstallScript) problems.push(`locked runtime package ${pkgName(key)}@${entry.version} has an install script (hasInstallScript)`);
    }
  }

  // 3. The MCP SDK is bundled (D38), never installed.
  for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
    for (const dep of Object.keys(manifest[field] ?? {})) {
      if (dep.startsWith(SDK)) problems.push(`packed package.json ${field} names ${dep}; the SDK must be bundled (D38)`);
    }
  }
  for (const dep of [manifest.bundleDependencies, manifest.bundledDependencies].flat().filter(Boolean)) {
    if (String(dep).startsWith(SDK)) problems.push(`packed package.json bundles ${dep} as a dependency; D38 bundles it into dist`);
  }
  if (shrinkwrap) {
    for (const key of runtimeEntries(shrinkwrap).keys()) {
      if (pkgName(key).startsWith(SDK)) problems.push(`npm-shrinkwrap.json locks ${pkgName(key)} as a runtime package; the SDK must be a devDependency (D38)`);
    }
  }

  // 4. The bundled SDK's notices.
  const notices = files.get(NOTICES);
  if (!notices) problems.push('dist/THIRD-PARTY-NOTICES.txt is not in the tarball');
  else if (!notices.toString('utf8').includes('@modelcontextprotocol/sdk@')) {
    problems.push('dist/THIRD-PARTY-NOTICES.txt does not name the bundled @modelcontextprotocol/sdk');
  }
  return { problems, shrinkwrap, manifest };
}

/**
 * Check 5's comparison: the clean install's runtime packages against the
 * shrinkwrap and the budget.
 * @param {{ installed: {name: string, version: string, bytes: number}[], shrinkwrap: object, budget?: typeof BUDGET }} input
 */
export function checkInstall({ installed, shrinkwrap, budget = BUDGET }) {
  const problems = [];
  const locked = [...runtimeEntries(shrinkwrap)].map(([key, e]) => `${pkgName(key)}@${e.version}`).sort();
  const got = installed.map((p) => `${p.name}@${p.version}`).sort();
  if (JSON.stringify(locked) !== JSON.stringify(got)) {
    problems.push(`the clean install did not follow npm-shrinkwrap.json: locked [${locked.join(', ')}], installed [${got.join(', ')}]`);
  }
  for (const p of installed) {
    if (p.name.startsWith(SDK)) problems.push(`the clean install has ${p.name}; the SDK must not be a runtime dependency (D38)`);
  }
  const count = installed.length;
  const bytes = installed.reduce((sum, p) => sum + p.bytes, 0);
  const max = limits(budget);
  if (count > max.packages) {
    problems.push(`dependency budget: ${count} runtime packages, over ${budget.packages} measured ${budget.measured} + ${budget.headroom * 100}%`);
  }
  if (bytes > max.bytes) {
    problems.push(`dependency budget: ${bytes} unpacked bytes, over ${budget.bytes} measured ${budget.measured} + ${budget.headroom * 100}%`);
  }
  return { problems, count, bytes };
}

/**
 * The --tag checks: cli-v3.2.N (N>=1), the version, and main ancestry.
 * @param {{ tag: string, version: string, onMain: boolean, head?: string, sha?: string }} input
 */
export function checkTag({ tag, version, onMain, head, sha }) {
  const problems = [];
  const m = /^cli-v(3\.2\.[1-9]\d*)$/.exec(tag ?? '');
  if (!m) problems.push(`tag ${JSON.stringify(tag)} is not cli-v3.2.N with N >= 1`);
  else if (m[1] !== version) problems.push(`tag ${tag} names ${m[1]}, packages/cli/package.json is ${version}`);
  if (sha && head && sha !== head) problems.push(`checked-out HEAD ${head} is not the tagged commit ${sha}`);
  if (!onMain) problems.push(`the tagged commit ${head ?? ''} is not on main (not an ancestor of origin/main)`);
  return problems;
}

// ---------------------------------------------------------------------------
// Processes
// ---------------------------------------------------------------------------

// npm through process.execPath with an argv array, never a shell: on Windows
// the .cmd shim needs one, which would turn arguments into shell source.
export function npmCli() {
  const dir = path.dirname(process.execPath);
  const candidates = [];
  const execpath = process.env.npm_execpath;
  if (execpath && /npm-cli\.js$/.test(execpath)) candidates.push(execpath);
  candidates.push(
    path.join(dir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'), // Unix
    path.join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js'), // Windows
  );
  const hit = candidates.find((c) => existsSync(c));
  if (!hit) throw new Error(`cannot find npm-cli.js beside ${process.execPath}`);
  return hit;
}

function run(command, args, cwd, { capture = false, env = {} } = {}) {
  const r = spawnSync(command, args, {
    cwd,
    env: { ...process.env, npm_config_update_notifier: 'false', npm_config_fund: 'false', ...env },
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.error) throw r.error;
  return r;
}

function must(r, what) {
  if (r.status !== 0) throw new Error(`${what} failed (exit ${r.status})${r.stdout ? `\n${r.stdout}` : ''}${r.stderr ? `\n${r.stderr}` : ''}`);
  return r;
}

function git(args) {
  return run('git', args, CLI_DIR, { capture: true });
}

/** Sums regular-file sizes under dir, skipping nested node_modules (their own entries). */
function treeBytes(dir) {
  let sum = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules') sum += treeBytes(p);
    } else if (entry.isFile()) sum += lstatSync(p).size;
  }
  return sum;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const flags = { tag: null, out: null, apps: null, skipE2e: false, install: true };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) throw new UsageError(`${arg} needs a value`);
      return v;
    };
    if (arg === '--tag') flags.tag = value();
    else if (arg === '--out') flags.out = path.resolve(value());
    else if (arg === '--e2e-apps') flags.apps = value();
    else if (arg === '--skip-e2e') flags.skipE2e = true;
    else if (arg === '--no-install') flags.install = false;
    else throw new UsageError(`unknown flag ${arg}`);
  }
  const ciTag = process.env.GITHUB_ACTIONS === 'true' && (process.env.GITHUB_REF ?? '').startsWith('refs/tags/cli-v');
  if (ciTag && flags.tag !== process.env.GITHUB_REF_NAME) throw new UsageError(`on a cli-v* tag run, --tag must be ${process.env.GITHUB_REF_NAME}`);
  if ((flags.tag || ciTag) && flags.skipE2e) throw new UsageError('--skip-e2e is for local development; a release qualification runs the bug bash');
  if ((flags.tag || ciTag) && flags.apps) throw new UsageError('--e2e-apps limits the bug bash for pull requests; a release qualification runs every app');
  if (flags.skipE2e && flags.apps) throw new UsageError('--skip-e2e and --e2e-apps do not go together');
  return flags;
}

class UsageError extends Error {}

function step(title) {
  console.log(`\n### qualify-bridge: ${title}`);
}

async function main() {
  const flags = parseArgs(process.argv.slice(2));
  const manifest = JSON.parse(readFileSync(path.join(CLI_DIR, 'package.json'), 'utf8'));
  const problems = [];
  const fail = (list) => {
    for (const p of list) console.error(`qualify-bridge: FAIL ${p}`);
    problems.push(...list);
  };
  const npm = npmCli();

  if (flags.tag) {
    step(`tag ${flags.tag}`);
    const head = must(git(['rev-parse', 'HEAD']), 'git rev-parse HEAD').stdout.trim();
    const onMain = git(['merge-base', '--is-ancestor', 'HEAD', 'refs/remotes/origin/main']).status === 0;
    const tagProblems = checkTag({ tag: flags.tag, version: manifest.version, onMain, head, sha: process.env.GITHUB_SHA });
    fail(tagProblems);
    if (tagProblems.length) throw new Error('the tag does not name a qualifying bridge release');
  }

  const out = flags.out ?? mkdtempSync(path.join(tmpdir(), 'forma-qualify-bridge-'));
  mkdirSync(out, { recursive: true });
  const work = mkdtempSync(path.join(tmpdir(), 'forma-qualify-work-'));
  try {
    if (flags.install) {
      step('install the locked graph with scripts off');
      must(run(process.execPath, [npm, 'ci', '--ignore-scripts', '--no-audit', '--no-fund'], CLI_DIR), 'npm ci');
    }
    step('build and pack');
    must(run(process.execPath, [npm, 'run', 'build'], CLI_DIR), 'npm run build');
    const pack = must(run(process.execPath, [npm, 'pack', '--json', '--ignore-scripts', '--pack-destination', out], CLI_DIR, { capture: true }), 'npm pack');
    const tarball = path.join(out, JSON.parse(pack.stdout)[0].filename);
    const bytes = readFileSync(tarball);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    console.log(`${path.basename(tarball)} sha256 ${sha256}`);

    step('packed contents: shrinkwrap, install scripts, MCP SDK, notices');
    const files = readTarball(bytes);
    const packed = checkPacked(files);
    fail(packed.problems);

    let install = null;
    if (packed.shrinkwrap) {
      step('clean install of the tarball: shrinkwrap and dependency budget');
      const app = path.join(work, 'install');
      mkdirSync(app);
      writeFileSync(path.join(app, 'package.json'), '{"name":"qualify-bridge-install","version":"0.0.0","private":true}\n');
      must(run(process.execPath, [npm, 'install', '--ignore-scripts', '--no-audit', '--no-fund', tarball], app), 'npm install <tarball>');
      const lock = JSON.parse(readFileSync(path.join(app, 'package-lock.json'), 'utf8'));
      const installed = [];
      for (const [key, entry] of Object.entries(lock.packages ?? {})) {
        if (key === '' || key === `node_modules/${NAME}` || entry.link) continue;
        installed.push({ name: pkgName(key), version: entry.version, bytes: treeBytes(path.join(app, ...key.split('/'))) });
      }
      install = checkInstall({ installed, shrinkwrap: packed.shrinkwrap });
      const max = limits();
      console.log(`runtime packages: ${install.count} (limit ${max.packages.toFixed(1)}), unpacked bytes: ${install.bytes} (limit ${Math.floor(max.bytes)})`);
      fail(install.problems);

      step('npm audit signatures on the clean install');
      const audit = run(process.execPath, [npm, 'audit', 'signatures'], app);
      if (audit.status !== 0) fail([`npm audit signatures failed on the clean install (exit ${audit.status})`]);
    }

    step(`bundled knowledge/3.2.0 against tag ${KNOWLEDGE_TAG}`);
    const knowledge = path.join(work, 'knowledge', '3.2.0');
    const prefix = 'package/knowledge/3.2.0/';
    let count = 0;
    for (const [name, body] of files) {
      if (!name.startsWith(prefix)) continue;
      const target = path.join(knowledge, ...name.slice(prefix.length).split('/'));
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, body);
      count++;
    }
    if (!count) fail(['the tarball has no knowledge/3.2.0']);
    else {
      if (git(['rev-parse', '--verify', '--quiet', `refs/tags/${KNOWLEDGE_TAG}^{commit}`]).status !== 0) {
        fail([`tag ${KNOWLEDGE_TAG} is not in this clone; fetch it: git fetch --no-tags --depth=1 origin +refs/tags/${KNOWLEDGE_TAG}:refs/tags/${KNOWLEDGE_TAG}`]);
      } else {
        const check = run(process.execPath, [path.join(CLI_DIR, 'scripts', 'bundle-knowledge.mjs'), '--tag', KNOWLEDGE_TAG, '--check', '--dir', knowledge], CLI_DIR);
        if (check.status !== 0) fail([`the packed knowledge/3.2.0 is not the regeneration of ${KNOWLEDGE_TAG}`]);
      }
    }

    const e2e = path.join(CLI_DIR, 'scripts', 'e2e.mjs');
    if (flags.skipE2e) {
      step('bug bash: SKIPPED (--skip-e2e, local development only)');
    } else if (!existsSync(e2e)) {
      step('bug bash');
      fail(['packages/cli/scripts/e2e.mjs is missing: the bug bash (D35) gates every bridge publish']);
    } else {
      step(`bug bash: scripts/e2e.mjs${flags.apps ? ` --apps ${flags.apps}` : ''}`);
      const args = [e2e, '--report', path.join(out, 'e2e-report.json')];
      if (flags.apps) args.push('--apps', flags.apps);
      const bash = run(process.execPath, args, CLI_DIR);
      if (bash.status !== 0) fail([`the bug bash failed (exit ${bash.status}); see ${path.join(out, 'e2e-report.json')}`]);
      // e2e.mjs builds and packs packages/cli itself. The same tree must pack
      // the same bytes, so the bash ran on exactly the qualified tarball.
      const again = must(run(process.execPath, [npm, 'pack', '--json', '--ignore-scripts', '--pack-destination', work], CLI_DIR, { capture: true }), 'npm pack (after the bug bash)');
      const repacked = createHash('sha256').update(readFileSync(path.join(work, JSON.parse(again.stdout)[0].filename))).digest('hex');
      if (repacked !== sha256) fail([`after the bug bash the tree packs ${repacked}, not the qualified ${sha256}`]);
    }

    const result = {
      tarball: path.basename(tarball),
      sha256,
      version: manifest.version,
      tag: flags.tag,
      runtime: install && { packages: install.count, bytes: install.bytes, budget: BUDGET },
      e2e: flags.skipE2e ? 'skipped' : flags.apps ? `apps ${flags.apps}` : 'all apps',
      problems,
    };
    writeFileSync(path.join(out, 'qualify.json'), `${JSON.stringify(result, null, 2)}\n`);
    if (problems.length) {
      console.error(`\nqualify-bridge: ${problems.length} problem(s); ${path.basename(tarball)} does not qualify`);
      return 1;
    }
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `tarball=${result.tarball}\ntarball-sha256=${sha256}\n`);
    console.log(`\nqualify-bridge: ${result.tarball} qualifies (${sha256}); bug bash: ${result.e2e}; out: ${out}`);
    return 0;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(
    (code) => process.exit(code),
    (error) => {
      if (error instanceof UsageError) {
        console.error(`qualify-bridge: ${error.message}`);
        console.error('usage: qualify-bridge.mjs [--tag cli-v3.2.N] [--out <dir>] [--e2e-apps <a,b>] [--skip-e2e] [--no-install]');
        process.exit(2);
      }
      console.error(`qualify-bridge: ${error.message}`);
      process.exit(1);
    },
  );
}

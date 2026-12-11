// What the two end-to-end scripts share (e2e.mjs and agent-e2e.mjs): npm run
// without a shell, the environment their children get, and the packed tarball.
// Node built-ins only.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** packages/cli. */
export const CLI_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NPM_TIMEOUT_MS = 600_000;

// ---------------------------------------------------------------------------
// npm and npx through process.execPath with argv arrays, never a shell: on
// Windows the .cmd shims need one, which would turn arguments into shell source.
// ---------------------------------------------------------------------------

function npmCli(name) {
  const dir = path.dirname(process.execPath);
  const candidates = [];
  const execpath = process.env.npm_execpath;
  if (execpath && /(?:npm|npx)-cli\.js$/.test(execpath)) candidates.push(path.join(path.dirname(execpath), `${name}-cli.js`));
  candidates.push(
    path.join(dir, '..', 'lib', 'node_modules', 'npm', 'bin', `${name}-cli.js`), // Unix
    path.join(dir, 'node_modules', 'npm', 'bin', `${name}-cli.js`), // Windows
  );
  const hit = candidates.find((c) => existsSync(c));
  if (!hit) throw new Error(`cannot find ${name}-cli.js beside ${process.execPath}`);
  return hit;
}

export const NPM = npmCli('npm');
export const NPX = npmCli('npx');

/** The shared cargo target directory of this run, set once the work directory is known. */
let cargoTargetDir = null;

/** Makes every child of this run build Rust in `dir`, unless the environment names a folder. */
export function shareCargoTarget(dir) {
  cargoTargetDir = dir;
}

/** create-app makes the app's first git commit (scaffolding, forma new); CI runners have no identity. */
const GIT_IDENTITY = {
  GIT_AUTHOR_NAME: 'forma-cli-e2e',
  GIT_AUTHOR_EMAIL: 'forma-cli-e2e@example.invalid',
  GIT_COMMITTER_NAME: 'forma-cli-e2e',
  GIT_COMMITTER_EMAIL: 'forma-cli-e2e@example.invalid',
};

export function baseEnv() {
  const env = { ...process.env, npm_config_update_notifier: 'false', npm_config_fund: 'false', npm_config_audit: 'false', ...GIT_IDENTITY };
  if (cargoTargetDir && !env.CARGO_TARGET_DIR) env.CARGO_TARGET_DIR = cargoTargetDir;
  // A re-executed child never re-executes; the harness starts fresh.
  delete env.FORMA_CLI_REEXEC;
  return env;
}

export function npm(args, cwd, extraEnv = {}) {
  const env = { ...baseEnv(), ...extraEnv };
  const r = spawnSync(process.execPath, [NPM, ...args], { cwd, env, encoding: 'utf8', timeout: NPM_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`npm ${args.join(' ')} failed in ${cwd} (${r.error ?? `exit ${r.status}`})\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
}

// ---------------------------------------------------------------------------
// The tarball
// ---------------------------------------------------------------------------

/** Builds packages/cli and packs it into <work>/pack; the tarball's path. */
export function buildAndPack(work) {
  npm(['run', 'build'], CLI_DIR);
  const packDir = path.join(work, 'pack');
  rmSync(packDir, { recursive: true, force: true });
  mkdirSync(packDir, { recursive: true });
  const out = JSON.parse(npm(['pack', '--json', '--pack-destination', packDir], CLI_DIR));
  return path.join(packDir, out[0].filename);
}

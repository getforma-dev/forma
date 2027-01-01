// Takes the starter `agent-surface` as a person takes it: into an empty folder outside of the repository, from the
// packed archives of this tree's packages and crates. Until the first release nothing of it is on a registry, so the
// archives stand in for one, and `create-app` does not offer the starter: this copies the folder with that package's
// own functions. FORMA-537 moves the folder, and then `create-app` and its scaffold gate do all of this.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { request } from 'node:http';
import { appendFileSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NEVER_COPY, applicationName, replacePlaceholders, restoreGitignores } from '../../packages/create-app/src/scaffold.ts';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const STARTER = join(ROOT, 'packages/create-app/unreleased/agent-surface');
const PACKAGES = ['core', 'compiler', 'build', 'ag-ui', 'a2ui', 'a2ui-data'];
const CRATES = ['forma-ir-derive', 'forma-ir', 'forma-server', 'forma-ag-ui', 'forma-a2ui'];
/** The lock of a template that `create-app` offers: every tool that builds the starter's page builds that one too. */
const NPM_LOCK = join(ROOT, 'packages/create-app/templates/minimal/admin/package-lock.json');
/** Only against a command that hangs: a cold build of the server took four minutes on a busy machine. */
const LIMIT_MS = 15 * 60_000;

/** Runs a command and gives what it printed. What it printed on the error stream is in the failure. */
export function run(command, args, cwd, env = {}) {
  return execFileSync(command, args, { cwd, env: { ...process.env, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024, timeout: LIMIT_MS });
}

/** Where Cargo builds. Beside the e2e lanes by default, so that what they compiled is not compiled again. */
export const targetDir = () => process.env.CARGO_TARGET_DIR ?? join(ROOT, 'e2e/target');

/**
 * The archives: each npm package as `npm pack` writes it, and each crate as `cargo package` does, unpacked for Cargo.
 * @returns {{ archives: string[], crates: Record<string, string> }}
 */
export function pack(into, packages = PACKAGES) {
  for (const name of packages) {
    if (!existsSync(join(ROOT, 'packages', name, 'dist'))) throw new Error(`packages/${name} is not built: run \`npm run build\` first`);
  }
  mkdirSync(join(into, 'npm'), { recursive: true });
  const packed = JSON.parse(run('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', join(into, 'npm'), ...packages.flatMap(name => ['-w', `packages/${name}`])], ROOT));
  const archives = packed.map(({ filename }) => join(into, 'npm', basename(filename)));
  // Without a lockfile and unverified: neither can be had for a crate whose dependency is on no registry yet.
  run('cargo', ['package', '--no-verify', '--allow-dirty', '--exclude-lockfile', '--offline', ...CRATES.flatMap(name => ['-p', name])], ROOT, { CARGO_TARGET_DIR: join(into, 'cargo') });
  const crates = {};
  for (const file of readdirSync(join(into, 'cargo/package')).filter(name => name.endsWith('.crate'))) {
    const name = CRATES.find(crate => new RegExp(`^${crate}-\\d`).test(file));
    crates[name] = join(into, 'crates', name);
    mkdirSync(crates[name], { recursive: true });
    run('tar', ['-xzf', join(into, 'cargo/package', file), '-C', crates[name], '--strip-components=1'], into);
    // An unpacked crate is no member of a workspace around it.
    appendFileSync(join(crates[name], 'Cargo.toml'), '\n[workspace]\n');
  }
  return { archives, crates };
}

const nameOf = path => path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length);
const isTheirs = ([path]) => path !== '' && !nameOf(path).startsWith('@getforma/');

/**
 * Installs the archives, and everything that is not ours as the reviewed lock has it, version and digest. So a release
 * of somebody else changes nothing here, and nothing runs that nobody looked at.
 */
function installPage(admin, archives) {
  const file = join(admin, 'package-lock.json');
  const { lockfileVersion, packages } = JSON.parse(readFileSync(NPM_LOCK, 'utf8'));
  const reviewed = Object.entries(packages).filter(isTheirs);
  // Each at the top, where npm looks for what an archive needs. What the template itself has there comes first.
  const seed = {};
  for (const [path, entry] of reviewed) seed[`node_modules/${nameOf(path)}`] ??= entry;
  writeFileSync(file, JSON.stringify({ lockfileVersion, requires: true, packages: { '': JSON.parse(readFileSync(join(admin, 'package.json'), 'utf8')), ...seed } }));
  run('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', ...archives], admin);
  const digests = new Set(reviewed.map(([, { integrity }]) => integrity));
  for (const [path, { version, integrity }] of Object.entries(JSON.parse(readFileSync(file, 'utf8')).packages).filter(isTheirs)) {
    if (!integrity || !digests.has(integrity)) throw new Error(`${path} ${version} is not in ${NPM_LOCK}: the starter needs something that nobody reviewed`);
  }
}

/**
 * The starter as an application named `name`, in a folder outside of the repository, installed from the archives.
 * `into` is that folder, for a person who names one (`take-starter.mjs`). Without it the folder is a new one.
 * @returns {{ app: string, seconds: Record<string, number> }}
 */
export function takeStarter(name, into = mkdtempSync(join(tmpdir(), 'forma-starter-'))) {
  const seconds = {};
  const timed = (what, work) => { const start = Date.now(); const result = work(); seconds[what] = Math.round((Date.now() - start) / 1000); return result; };
  const outside = realpathSync(into);
  if (outside.startsWith(realpathSync(ROOT))) throw new Error('the folder for the starter is inside the repository');
  const { archives, crates } = timed('pack', () => pack(join(outside, 'archives')));

  // What `createApp` does with a template, with its own functions.
  const app = join(outside, name);
  cpSync(STARTER, app, { recursive: true, errorOnExist: true, force: false, filter: source => !NEVER_COPY.has(basename(source)) });
  restoreGitignores(app);
  replacePlaceholders(app, { __PROJECT_NAME__: name, '{{PROJECT_NAME}}': name, '{{APP_NAME}}': applicationName(name), '{{project-name}}': name });

  // In place of a registry: the crates by a patch, and the packages by their archives. Cargo starts from the lock of
  // the two examples, and npm from the one of a template, so the application builds with versions that were reviewed.
  mkdirSync(join(app, '.cargo'));
  writeFileSync(join(app, '.cargo/config.toml'), `[patch.crates-io]\n${Object.entries(crates).map(([crate, path]) => `${crate} = { path = ${JSON.stringify(path)} }`).join('\n')}\n`);
  copyFileSync(join(ROOT, 'examples/agent-ui/Cargo.lock'), join(app, 'Cargo.lock'));
  timed('install', () => installPage(join(app, 'admin'), archives));
  return { app, seconds };
}

let builds = 0;
/** Builds the server of the application, and gives a copy of its binary: the next build writes the same file. */
export function buildServer(app, name, features = []) {
  run('cargo', ['build', ...features.flatMap(feature => ['--features', feature])], app, { CARGO_TARGET_DIR: targetDir() });
  const binary = join(app, `server-${builds += 1}`);
  copyFileSync(join(targetDir(), 'debug', name), binary);
  return binary;
}

/** What a server answers under the name that a request gives it, which is the page's address in a browser. */
const asked = (server, host, { path = '/', method = 'GET' } = {}) => new Promise((resolve, reject) => {
  const sent = request(`${server.origin}${path}`, { method, headers: { host, origin: `http://${host}`, 'content-type': 'application/json' } }, answer => {
    let body = '';
    answer.setEncoding('utf8').on('data', text => { body += text; }).on('end', () => resolve({ status: answer.statusCode, cookie: answer.headers['set-cookie'], to: answer.headers.location, body }));
  });
  sent.on('error', reject).end(method === 'POST' ? '{}' : undefined);
});

/**
 * A site that has pointed its own name at this machine is of one origin with what it finds here. So only the names of this
 * machine find anything, and those that are not the page's address are sent there: a page is drawn for one address.
 */
export async function answersToItsNames(server) {
  const { hostname, port } = new URL(server.origin);
  for (const host of [hostname, `${hostname}:${port}`]) {
    const { status, body } = await asked(server, host);
    assert.deepEqual([status, body.includes('data-forma-place')], [200, true], host);
    assert.notEqual((await asked(server, host, { path: '/agent', method: 'POST' })).status, 403, host);
  }
  for (const host of ['localhost', `localhost:${port}`, `[::1]:${port}`]) {
    assert.deepEqual(await asked(server, host, { path: '/?a=1' }), { status: 307, cookie: undefined, to: `${server.origin}/?a=1`, body: '' }, host);
  }
  for (const host of ['evil.example', `evil.example:${port}`, `localhost.evil.example:${port}`, `127.0.0.1.evil.example:${port}`, `localhost@evil.example:${port}`]) {
    for (const to of [{}, { path: '/agent', method: 'POST' }]) assert.deepEqual(await asked(server, host, to), { status: 403, cookie: undefined, to: undefined, body: '' }, host);
  }
}

/**
 * Puts a Row of eight buttons without a weight into the first surface of the page, as the renderer draws one, and gives
 * for each width of the window how wide the page is and whether the row scrolls in itself. The row is gone after that.
 */
export async function wideRow(page, widths) {
  const before = page.viewportSize();
  await page.evaluate(() => {
    const row = Object.assign(document.createElement('div'), { id: 'wide-row', className: 'a2ui-row' });
    for (let at = 0; at < 8; at += 1) row.append(Object.assign(document.createElement('button'), { className: 'a2ui-button', textContent: 'Take a place' }));
    document.querySelector('.a2ui-surface-content > *').append(row);
  });
  const found = [];
  for (const width of widths) {
    await page.setViewportSize({ width, height: 844 });
    found.push(await page.evaluate(() => {
      const row = document.querySelector('#wide-row');
      return [document.documentElement.scrollWidth, row.scrollWidth > row.clientWidth];
    }));
  }
  await page.evaluate(() => document.querySelector('#wide-row').remove());
  await page.setViewportSize(before);
  return found;
}

const started = new Set();
/** Stops every server that is still running, as after a test that failed. */
export const stopServers = () => Promise.all([...started].map(stop => stop()));

/**
 * Starts the server on a free port. `output()` is everything that it has printed so far, on both streams. `stepped`:
 * an agent that has a pace takes its next step when `step()` is called, so a test is its clock.
 * @returns {Promise<{ origin: string, output(): string, stop(): Promise<void>, step(steps?: number): void }>}
 */
export async function serve(binary, env = {}, { stepped = false } = {}) {
  // Without the variables of whoever runs the tests: a key of theirs is none of this server's.
  const { ANTHROPIC_API_KEY: _key, ANTHROPIC_BASE_URL: _url, ANTHROPIC_MODEL: _model, ...own } = process.env;
  const child = spawn(binary, { env: { ...own, FORMA_PORT: '0', ...(stepped && { STEP: '1' }), ...env }, stdio: [stepped ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
  let printed = '';
  const exited = once(child, 'exit').catch(() => undefined);
  const stop = async () => { started.delete(stop); child.kill(); await exited; };
  started.add(stop);
  const listening = new Promise((resolve, reject) => {
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', text => {
      printed += text;
      const [, origin] = /^FORMA_LISTENING (http:\/\/127\.0\.0\.1:\d+)$/m.exec(printed) ?? [];
      if (origin) resolve(origin);
    });
    child.once('exit', () => reject(new Error(`the server ended before it listened: ${printed}`)));
    setTimeout(() => reject(new Error(`the server did not listen in time: ${printed}`)), 60_000).unref();
  });
  try {
    return { origin: await listening, output: () => printed, stop, step: (steps = 1) => { child.stdin.write('\n'.repeat(steps)); } };
  } catch (error) {
    await stop();
    throw error;
  }
}

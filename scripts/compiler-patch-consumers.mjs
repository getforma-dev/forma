// Qualify the packed 3.2.1 compiler in published 3.2.0 apps, outside the monorepo.
// Run with Node 22 or 24, npm, Cargo and access to npm and crates.io.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { commandInvocation } from './portable-command.mjs';

const apps = [
  { template: 'minimal', mode: 'ssr', modules: 2, requests: 2 },
  { template: 'native-router', mode: 'ssr', modules: 3, requests: 4 },
  { template: 'dashboard', mode: 'browser', modules: 0, requests: 1 },
];
const babel = '7.29.20';
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const install = ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--include=dev'];

function run(cwd, executable, argv) {
  const { command, args } = commandInvocation(executable, argv);
  const result = spawnSync(command, args, {
    cwd, encoding: 'utf8', timeout: 960_000,
    env: {
      ...process.env,
      npm_config_ignore_scripts: 'true',
      CARGO_TARGET_DIR: join(work, 'target'),
      CARGO_BUILD_JOBS: process.env.CARGO_BUILD_JOBS ?? '4',
      GIT_AUTHOR_NAME: 'forma-test', GIT_COMMITTER_NAME: 'forma-test',
      GIT_AUTHOR_EMAIL: 'forma-test@example.invalid', GIT_COMMITTER_EMAIL: 'forma-test@example.invalid',
    },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} in ${cwd} failed (${result.signal ?? result.status})\n${result.stdout}\n${result.stderr}`);
  }
  return result.stdout;
}

function qualify({ template, mode, modules, requests }) {
  console.log(`Checking ${template} on ${process.platform} ${process.version}`);
  const name = `app-${template}`;
  const app = join(work, name);
  const admin = join(app, 'admin');
  run(work, process.execPath, [scaffold, name, '--template', template]);

  // The shipped lock already works with older Babel. Exercise the broken fresh
  // resolution and keep the other Forma packages at their published versions.
  const path = join(admin, 'package.json');
  const pkg = json(path);
  pkg.dependencies['@getforma/core'] = '3.2.0';
  if (template !== 'minimal') pkg.dependencies['@getforma/router'] = '3.2.0';
  pkg.devDependencies['@getforma/build'] = '3.2.0';
  pkg.devDependencies['@getforma/compiler'] = 'file:../../compiler.tgz';
  pkg.devDependencies['@babel/traverse'] = babel;
  writeFileSync(path, JSON.stringify(pkg));
  rmSync(join(admin, 'package-lock.json'));
  run(admin, 'npm', install);

  const lock = json(join(admin, 'package-lock.json'));
  assert.equal(lock.packages['node_modules/@getforma/compiler'].integrity, integrity);
  // Resolve from the installed compiler. The app can have a different copy.
  const fromCompiler = createRequire(join(admin, 'node_modules/@getforma/compiler/dist/index.js'));
  assert.equal(fromCompiler('@babel/traverse/package.json').version, babel);

  const versions = {
    cli: '3.2.3', core: '3.2.0', build: '3.2.0', compiler: '3.2.1',
    forma_ir: '3.2.0', forma_server: '3.2.0',
  };
  if (template !== 'minimal') versions.router = '3.2.0';
  const check = JSON.parse(run(app, process.execPath, [cli, 'check', '--json']));
  assert.equal(check.ok, true);
  assert.deepEqual(check.versions, versions);
  assert.deepEqual(check.layers, { compiler: modules ? 'ran' : 'n/a', lint: 'ran', types: 'ran' });

  const full = JSON.parse(run(app, process.execPath, [cli, 'verify', 'full', '--timeout', '900', '--json']));
  assert.equal(full.ok, true);
  assert.equal(full.done, true);
  assert.equal(full.stale, false);
  assert.equal(full.dist_mode, mode);
  assert.deepEqual(full.versions, versions);
  assert.deepEqual(full.steps, { build: 'ok', dist: 'ok', cargo: 'ok', bind: 'ok', pages: 'ok' });
  assert(full.info.includes(`server: started in the app root and listened on loopback; ${requests} GET${requests === 1 ? '' : 's'}`));

  // The build manifest keeps its own version. Every SSR route must actually
  // carry a 3.2.1 FMIR writer, consumed above by the published 3.2.0 server.
  const dist = join(admin, 'dist');
  const manifest = json(join(dist, 'manifest.json'));
  assert.equal(manifest.writer, '3.2.0');
  const files = new Set(Object.values(manifest.routes).map(route => route.ir).filter(Boolean));
  assert.equal(files.size, modules);
  for (const file of files) {
    const bytes = readFileSync(join(dist, file));
    assert.deepEqual([8, 10, 12].map(offset => bytes.readUInt16LE(offset)), [3, 2, 1]);
  }
  console.log(JSON.stringify({ template, versions, babel, mode, modules, requests, steps: full.steps }));
}

assert.equal(process.argv.length, 3, 'Usage: node scripts/compiler-patch-consumers.mjs <compiler.tgz>');
const tarball = readFileSync(process.argv[2]);
const integrity = 'sha512-' + createHash('sha512').update(tarball).digest('base64');
const work = realpathSync.native(mkdtempSync(join(tmpdir(), 'forma-321-')));
const tools = join(work, 'tools');
const scaffold = join(tools, 'node_modules/@getforma/create-app/dist/index.js');
const cli = join(tools, 'node_modules/@getforma/cli/bin/forma.js');
try {
  writeFileSync(join(work, 'compiler.tgz'), tarball);
  mkdirSync(tools);
  writeFileSync(join(tools, 'package.json'), '{"private":true}');
  run(tools, 'npm', [...install, '--save-exact', '@getforma/create-app@3.2.0', '@getforma/cli@3.2.3']);
  assert.equal(json(join(tools, 'node_modules/@getforma/create-app/package.json')).version, '3.2.0');
  for (const app of apps) qualify(app);
  console.log(`All published starters passed with ${integrity}`);
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
}

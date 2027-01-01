// Qualify the packed 3.2.1 router in published 3.2.0 apps, outside the monorepo.
// Run with Node 22 or 24, npm, Cargo, Google Chrome and access to npm and crates.io.
//
// Two of the three published starters have the router: native-router, whose pages
// Rust renders, and dashboard, whose pages the browser renders. The third,
// minimal, has no router and is left out.
//
// Each app is first built from the lock it comes with, which has router 3.2.0. In
// a real browser it must show the faults of FORMA-658, or these cases could not
// tell a repaired router from a broken one. Then the packed router goes in its
// place, as `npm install --save-exact` does for a user, and they must be gone.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withOwnedServer } from './owned-server.mjs';
import { commandInvocation } from './portable-command.mjs';

// What a reader sees after each step, as "address heading". A "-" is a page without
// its heading. A step for which the browser loaded no other page says so, or a router
// that does nothing at all could pass for a repaired one.
const SAME = ', same document';
const apps = [
  { template: 'native-router', build: 'build:ssr', packages: ['core', 'build', 'compiler'], cases: [
    { name: 'two returns to the tab', act: returns('/', 2),
      fault: ['/ Home', '/ -' + SAME], repaired: ['/ Home', '/ Home'] },
    { name: 'a reload, then Back, Forward and Back', act: backAfterReload('/about', 'About'),
      fault: ['/ Home', '/about About', '/ About' + SAME], repaired: ['/ Home', '/about About', '/ Home'] },
    { name: 'two clicks on a link outside the routes', act: outsideLink,
      fault: ['/sw.js -', '/ Home' + SAME], repaired: ['/sw.js -', '/sw.js -'] },
    { name: 'a return to the tab at a fragment', act: returns('/about#x', 1),
      fault: ['/about#x -' + SAME], repaired: ['/about#x About'] },
  ] },
  // A page that the browser renders stays as it is when its reader returns to the tab.
  { template: 'dashboard', build: 'build', packages: ['core', 'build'], cases: [
    { name: 'a reload, then Back, Forward and Back', act: backAfterReload('/servers', 'Server Fleet'),
      fault: ['/ Infrastructure Overview', '/servers Server Fleet', '/ Server Fleet' + SAME],
      repaired: ['/ Infrastructure Overview', '/servers Server Fleet', '/ Infrastructure Overview'] },
    { name: 'two clicks on a link outside the routes', act: outsideLink,
      fault: ['/sw.js -', '/ Infrastructure Overview' + SAME], repaired: ['/sw.js -', '/sw.js -'] },
  ] },
];
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const flags = ['--ignore-scripts', '--no-audit', '--no-fund', '--include=dev'];

function run(cwd, executable, argv) {
  const { command, args } = commandInvocation(executable, argv);
  const result = spawnSync(command, args, {
    cwd, encoding: 'utf8', timeout: 960_000, maxBuffer: 64 * 1024 * 1024,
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

const see = page => page.evaluate(same =>
  `${location.pathname}${location.hash} ${document.querySelector('#app h1')?.textContent ?? '-'}${window.before ? same : ''}`, SAME);
const ready = page => page.waitForFunction(() =>
  document.querySelector('[data-forma-router-status]')?.textContent === 'Page ready');

// Act as a reader, then wait until the browser has another page or the router says
// that it stopped. Where neither comes, the reader is left with what is there.
async function after(page, act) {
  await page.evaluate(() => { window.before = true; });
  await act();
  await page.waitForFunction(() => {
    const status = document.querySelector('[data-forma-router-status]')?.textContent;
    if (window.before) return status?.startsWith('Recovery stopped');
    return document.readyState === 'complete' && (!document.querySelector('#app') || status === 'Page ready');
  }, null, { timeout: 10_000 }).catch(error => { if (error.name !== 'TimeoutError') throw error; });
  return see(page);
}

// A reader leaves the tab and comes back. A headless browser has no other tab to go
// to, so the two events are fired here; a tab that was never left is not returned to.
// In the router's first second a return does nothing.
function returns(path, times) {
  return async (page, origin) => {
    const seen = [];
    await page.goto(origin + path);
    for (let turn = 0; turn < times; turn++) {
      await ready(page);
      await page.waitForTimeout(1_100);
      seen.push(await after(page, () => page.evaluate(() => {
        let state;
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
        for (state of ['hidden', 'visible']) document.dispatchEvent(new Event('visibilitychange'));
      })));
    }
    return seen;
  };
}
function backAfterReload(path, heading) {
  return async (page, origin) => {
    const seen = [];
    await page.goto(origin + '/');
    await ready(page);
    await page.click(`#app a[href="${path}"]`);
    await page.waitForFunction(text => document.querySelector('#app h1')?.textContent === text, heading);
    await page.reload();
    await ready(page);
    for (const way of ['back', 'forward', 'back']) {
      seen.push(await after(page, () => page.evaluate(way => { history[way](); }, way)));
    }
    return seen;
  };
}
async function outsideLink(page, origin) {
  const seen = [];
  for (let turn = 0; turn < 2; turn++) {
    await page.goto(origin + '/');
    await ready(page);
    await page.evaluate(() => {
      const link = Object.assign(document.createElement('a'), { id: 'outside', href: '/sw.js', textContent: 'Outside the routes' });
      (document.querySelector('#app main') ?? document.querySelector('#app')).prepend(link);
    });
    seen.push(await after(page, () => page.click('#outside')));
  }
  return seen;
}

async function visit(app, { template, build, cases }, version, expected) {
  const installed = json(join(app, 'admin/node_modules/@getforma/router/package.json'));
  assert.equal(installed.version, version);
  run(join(app, 'admin'), 'npm', ['run', build]);
  run(app, 'cargo', ['build', '--locked']);
  const binary = join(work, 'target/debug', `app-${template}${process.platform === 'win32' ? '.exe' : ''}`);
  await withOwnedServer(binary, [], app, async (_response, origin) => {
    for (const { name, act, ...outcome } of cases) {
      const context = await browser.newContext();
      try {
        const page = await context.newPage(), errors = [];
        page.on('pageerror', error => errors.push(String(error)));
        const seen = await act(page, origin);
        console.log(`${template}, router ${version}, ${name}: ${JSON.stringify(seen)}`);
        assert.deepEqual(seen, outcome[expected], `${template} with router ${version}: ${name}`);
        assert.deepEqual(errors, [], `${template} with router ${version}: ${name}`);
      } finally { await context.close(); }
    }
  });
}

async function qualify(spec) {
  const { template, packages } = spec;
  console.log(`Checking ${template} on ${process.platform} ${process.version}`);
  const app = join(work, `app-${template}`);
  const admin = join(app, 'admin');
  run(work, process.execPath, [scaffold, `app-${template}`, '--template', template]);
  run(admin, 'npm', ['ci', ...flags]);
  await visit(app, spec, '3.2.0', 'fault');

  run(admin, 'npm', ['install', '--save-exact', ...flags, '../../router.tgz']);
  const lock = json(join(admin, 'package-lock.json')).packages;
  assert.equal(lock['node_modules/@getforma/router'].integrity, integrity);
  for (const name of packages) assert.equal(lock[`node_modules/@getforma/${name}`].version, '3.2.0');
  await visit(app, spec, '3.2.1', 'repaired');
}

assert.equal(process.argv.length, 3, 'Usage: node scripts/router-patch-consumers.mjs <router.tgz>');
const tarball = readFileSync(process.argv[2]);
const integrity = 'sha512-' + createHash('sha512').update(tarball).digest('base64');
const playwright = json(new URL('../package-lock.json', import.meta.url)).packages['node_modules/playwright-core'];
const work = realpathSync.native(mkdtempSync(join(tmpdir(), 'forma-321-')));
const tools = join(work, 'tools');
const scaffold = join(tools, 'node_modules/@getforma/create-app/dist/index.js');
let browser;
try {
  writeFileSync(join(work, 'router.tgz'), tarball);
  mkdirSync(tools);
  writeFileSync(join(tools, 'package.json'), '{"private":true}');
  run(tools, 'npm', ['install', ...flags, '--save-exact', '@getforma/create-app@3.2.0', `playwright-core@${playwright.version}`]);
  assert.equal(json(join(tools, 'node_modules/@getforma/create-app/package.json')).version, '3.2.0');
  assert.equal(json(join(tools, 'package-lock.json')).packages['node_modules/playwright-core'].integrity, playwright.integrity);
  // The Google Chrome that GitHub's Ubuntu, macOS and Windows machines come with.
  browser = await createRequire(join(tools, 'package.json'))('playwright-core').chromium.launch({ channel: 'chrome' });
  console.log(`Google Chrome ${browser.version()}`);
  for (const app of apps) await qualify(app);
  console.log(`Both published starters with a router passed with ${integrity}`);
} finally {
  await browser?.close();
  rmSync(work, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
}

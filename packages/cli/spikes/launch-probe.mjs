#!/usr/bin/env node
// Spike 0.3 (FORMA-373): launch and client probe. Throwaway; no dependencies.
//
//   node packages/cli/spikes/launch-probe.mjs --selftest [--work DIR] [--sdk 1.32.2]
//
// Builds, under DIR (default <tmpdir>/forma-spike-0.3):
//   cli-pkg/            a fake @getforma/cli whose bin/forma.js is mcp-stub.mjs
//   app/                fake app root (Cargo.toml + admin/) with that package
//                       installed from a packed tarball (a copy, not a symlink)
//   app-nocli/admin/    an admin/ without the package
//   empty/              a root with no admin/ (for the CLI-003 refusal)
// then runs:
//   L1 `npx --offline --no-install @getforma/cli version` in app/admin
//   L2 `node admin/node_modules/@getforma/cli/bin/forma.js version` at app/
//   L3 L1 in app-nocli/admin with an empty cache: fails at once, ENOTCACHED
//   L4 L3 plus --registry http://127.0.0.1:9 (unreachable): still fast
//   L5 L3 against a local counting registry: 0 requests with --offline;
//      the same without --offline is measured for contrast (404s only)
//   M1-M4 a raw newline-delimited JSON-RPC client (no SDK, so the wire format
//      is checked independently) against `node admin/.../forma.js mcp`.
// The unscoped `forma` package is never requested (someone else's package).
// Exit 0 when every assertion holds; prints one JSON report on stdout.
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STUB = path.join(HERE, 'mcp-stub.mjs');
const VERIFY_LINE = 'npx --offline --no-install @getforma/cli verify full (shell, in admin/)';

const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
};
if (!args.includes('--selftest')) {
  process.stderr.write('usage: launch-probe.mjs --selftest [--work DIR] [--sdk VERSION]\n');
  process.exit(2);
}
const WORK = path.resolve(opt('--work', path.join(os.tmpdir(), 'forma-spike-0.3')));
const SDK = opt('--sdk', '1.32.2');

// npm and npx through process.execPath with argv arrays, never shell:true.
function npmCli(name) {
  const dir = path.dirname(process.execPath);
  const candidates = [
    path.join(dir, '..', 'lib', 'node_modules', 'npm', 'bin', `${name}-cli.js`), // unix
    path.join(dir, 'node_modules', 'npm', 'bin', `${name}-cli.js`), // windows
  ];
  const hit = candidates.find((c) => existsSync(c));
  if (!hit) throw new Error(`cannot find ${name}-cli.js beside ${process.execPath}`);
  return hit;
}
const NPM = npmCli('npm');
const NPX = npmCli('npx');

function run(cli, argv, cwd, timeoutMs = 120_000) {
  const t0 = performance.now();
  const r = spawnSync(process.execPath, [cli, ...argv], { cwd, encoding: 'utf8', timeout: timeoutMs, env: { ...process.env, npm_config_update_notifier: 'false' } });
  return { status: r.status, signal: r.signal, ms: Math.round(performance.now() - t0), stdout: r.stdout.trim(), stderr: r.stderr.trim() };
}

function runAsync(cli, argv, cwd, timeoutMs = 120_000) {
  return new Promise((resolve) => {
    const t0 = performance.now();
    const child = spawn(process.execPath, [cli, ...argv], { cwd, env: { ...process.env, npm_config_update_notifier: 'false' } });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('close', (status, signal) => {
      clearTimeout(timer);
      resolve({ status, signal, ms: Math.round(performance.now() - t0), stdout: stdout.trim(), stderr: stderr.trim() });
    });
  });
}

const excerpt = (s, n = 300) => s.replace(/\s+/g, ' ').slice(0, n);

function setup() {
  mkdirSync(WORK, { recursive: true });
  const pkg = path.join(WORK, 'cli-pkg');
  mkdirSync(path.join(pkg, 'bin'), { recursive: true });
  writeFileSync(
    path.join(pkg, 'package.json'),
    JSON.stringify({ name: '@getforma/cli', version: '0.0.0-spike', type: 'module', bin: { forma: 'bin/forma.js' }, dependencies: { '@modelcontextprotocol/sdk': SDK } }, null, 2),
  );
  copyFileSync(STUB, path.join(pkg, 'bin', 'forma.js'));
  for (const f of readdirSync(WORK)) if (f.endsWith('.tgz')) rmSync(path.join(WORK, f));
  const packed = run(NPM, ['pack', pkg, '--pack-destination', WORK, '--silent'], WORK);
  if (packed.status !== 0) throw new Error(`npm pack failed: ${packed.stderr}`);
  const tgz = path.join(WORK, packed.stdout.split('\n').pop());

  const app = path.join(WORK, 'app');
  mkdirSync(path.join(app, 'admin'), { recursive: true });
  writeFileSync(path.join(app, 'Cargo.toml'), '[package]\nname = "fake-app"\nversion = "0.0.0"\nedition = "2021"\n');
  const adminPkg = path.join(app, 'admin', 'package.json');
  if (!existsSync(adminPkg)) writeFileSync(adminPkg, JSON.stringify({ name: 'fake-admin', private: true }, null, 2));
  const inst = run(NPM, ['i', '-D', '-E', tgz, '--prefer-offline', '--no-audit', '--no-fund', '--silent'], path.join(app, 'admin'), 300_000);
  if (inst.status !== 0) throw new Error(`npm i failed: ${inst.stderr}`);

  const nocli = path.join(WORK, 'app-nocli', 'admin');
  mkdirSync(nocli, { recursive: true });
  writeFileSync(path.join(nocli, 'package.json'), JSON.stringify({ name: 'fake-admin-nocli', private: true }, null, 2));
  mkdirSync(path.join(WORK, 'empty'), { recursive: true });
  const emptyCache = path.join(WORK, 'empty-npm-cache');
  rmSync(emptyCache, { recursive: true, force: true });
  mkdirSync(emptyCache);
  const log = path.join(app, 'admin', 'node_modules', '@getforma', 'cli', 'stub-launch.log');
  rmSync(log, { force: true });
  return { app, nocli, emptyCache, log };
}

function countingRegistry() {
  return new Promise((resolve) => {
    const hits = [];
    const srv = http.createServer((req, res) => {
      hits.push(`${req.method} ${req.url}`);
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end('{"error":"not found"}');
    });
    srv.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${srv.address().port}/`, hits, close: () => srv.close() }));
  });
}

// Raw newline-delimited JSON-RPC over stdio.
function mcpSession(cmd, argv, cwd) {
  const child = spawn(cmd, argv, { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '';
  const stray = [];
  const waiting = new Map();
  let stderr = '';
  child.stderr.on('data', (d) => (stderr += d));
  child.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        stray.push(line);
        continue;
      }
      const w = waiting.get(msg.id);
      if (w) {
        waiting.delete(msg.id);
        w(msg);
      }
    }
  });
  let id = 0;
  const exited = new Promise((r) => child.on('close', (code, signal) => r({ code, signal })));
  return {
    request(method, params, timeoutMs = 15_000) {
      const myId = ++id;
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: myId, method, params }) + '\n');
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error(`timeout on ${method}; stderr: ${stderr}`)), timeoutMs);
        waiting.set(myId, (m) => {
          clearTimeout(t);
          resolve(m);
        });
      });
    },
    notify(method, params) {
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
    },
    async close() {
      child.stdin.end();
      const t = setTimeout(() => child.kill('SIGKILL'), 5_000);
      const r = await exited;
      clearTimeout(t);
      return r;
    },
    stray,
    get stderr() {
      return stderr;
    },
  };
}

async function init(s) {
  const t0 = performance.now();
  const r = await s.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'launch-probe', version: '0' } });
  s.notify('notifications/initialized', {});
  return { r, ms: Math.round(performance.now() - t0) };
}

const results = [];
function check(id, what, ok, evidence) {
  results.push({ id, what, ok: Boolean(ok), evidence });
}

const { app, nocli, emptyCache, log } = setup();
const env = { node: process.version, npm: run(NPM, ['--version'], WORK).stdout, platform: `${process.platform}-${process.arch}`, sdk: SDK };

// L1: local bin through npx, offline.
const l1 = run(NPX, ['--offline', '--no-install', '@getforma/cli', 'version'], path.join(app, 'admin'));
check('L1', 'npx --offline --no-install @getforma/cli in admin/ runs the local bin', l1.status === 0 && l1.stdout.includes(path.join('admin', 'node_modules', '@getforma', 'cli')), { ms: l1.ms, stdout: excerpt(l1.stdout) });

// L2: node path from the app root.
const l2rel = spawnSync(process.execPath, ['admin/node_modules/@getforma/cli/bin/forma.js', 'version'], { cwd: app, encoding: 'utf8' });
check('L2', 'node admin/node_modules/@getforma/cli/bin/forma.js runs from the app root', l2rel.status === 0 && l2rel.stdout.includes(`cwd=${app}`), { stdout: excerpt(l2rel.stdout) });

// L3: missing package, offline, empty cache.
const l3 = run(NPX, ['--offline', '--no-install', '--cache', emptyCache, '@getforma/cli', 'version'], nocli);
check('L3', 'missing package fails at once offline (ENOTCACHED)', l3.status !== 0 && /ENOTCACHED/.test(l3.stderr) && l3.ms < 10_000, { status: l3.status, ms: l3.ms, stderr: excerpt(l3.stderr) });

// L3b: same with the user's default cache (no package by that name is published yet).
const l3b = run(NPX, ['--offline', '--no-install', '@getforma/cli', 'version'], nocli);
check('L3b', 'missing package fails at once offline with the default cache', l3b.status !== 0 && l3b.ms < 10_000, { status: l3b.status, ms: l3b.ms, stderr: excerpt(l3b.stderr) });

// L4: unreachable registry.
const l4 = run(NPX, ['--offline', '--no-install', '--cache', emptyCache, '--registry', 'http://127.0.0.1:9', '@getforma/cli', 'version'], nocli);
check('L4', 'missing package fails fast with --registry http://127.0.0.1:9 (offline)', l4.status !== 0 && l4.ms < 10_000, { status: l4.status, ms: l4.ms, stderr: excerpt(l4.stderr) });
const l4b = run(NPX, ['--no-install', '--cache', emptyCache, '--registry', 'http://127.0.0.1:9', '@getforma/cli', 'version'], nocli, 180_000);
check('L4b', 'contrast, not a pass condition: --no-install WITHOUT --offline, unreachable registry', true, { status: l4b.status, signal: l4b.signal, ms: l4b.ms, stderr: excerpt(l4b.stderr) });

// L5: counting registry.
const reg = await countingRegistry();
const l5 = await runAsync(NPX, ['--offline', '--no-install', '--cache', emptyCache, '--registry', reg.url, '@getforma/cli', 'version'], nocli);
const hitsOffline = [...reg.hits];
const l5b = await runAsync(NPX, ['--no-install', '--cache', emptyCache, '--registry', reg.url, '@getforma/cli', 'version'], nocli, 180_000);
const hitsOnline = reg.hits.slice(hitsOffline.length);
reg.close();
check('L5', '--offline makes zero registry requests for a missing package', l5.status !== 0 && hitsOffline.length === 0, { ms: l5.ms, hits: hitsOffline });
check('L5b', 'contrast, not a pass condition: --no-install WITHOUT --offline, live (404) registry', true, { status: l5b.status, ms: l5b.ms, hits: hitsOnline, stderr: excerpt(l5b.stderr, 200) });

// M1: the MCP door from the app root, as .mcp.json launches it.
const s = mcpSession(process.execPath, ['admin/node_modules/@getforma/cli/bin/forma.js', 'mcp'], app);
const { r: initR, ms: initMs } = await init(s);
check('M1', 'initialize: server forma-stack with instructions', initR.result?.serverInfo?.name === 'forma-stack' && initR.result?.instructions?.length > 0, {
  ms: initMs,
  protocolVersion: initR.result?.protocolVersion,
  instructionsChars: initR.result?.instructions?.length,
});
const list = await s.request('tools/list', {});
const names = list.result?.tools?.map((t) => t.name) ?? [];
const listChars = JSON.stringify(list.result).length;
check('M2', 'tools/list returns the five appendix tools', names.join(',') === 'info,check,explain,docs,scaffold', { names, minifiedChars: listChars, budget: 4200 });
const chk = await s.request('tools/call', { name: 'check', arguments: {} });
const sc = chk.result?.structuredContent;
check('M3', 'check returns structuredContent done:false with the verify line first', !chk.result?.isError && sc?.schema === 'forma-check/1' && sc.done === false && sc.next?.[0] === VERIFY_LINE && chk.result.content[0].text.split('\n')[0] === VERIFY_LINE, {
  structuredContent: sc,
});
const ref2 = await s.request('tools/call', { name: 'check', arguments: { source: 'bind-log', path: '../../etc/passwd' } });
check('M4a', 'path outside the root: isError CLI-002', ref2.result?.isError === true && ref2.result.structuredContent?.code === 'CLI-002', { content: ref2.result?.content });
const end1 = await s.close();
check('M5', 'stdout carries only JSON-RPC; exit on stdin close', s.stray.length === 0 && end1.code === 0, { stray: s.stray.slice(0, 3), exit: end1 });

// M4b: refusal with a next line (root without an app).
const s2 = mcpSession(process.execPath, [path.join(app, 'admin/node_modules/@getforma/cli/bin/forma.js'), 'mcp', '--root', path.join(WORK, 'empty')], WORK);
await init(s2);
const ref3 = await s2.request('tools/call', { name: 'info', arguments: {} });
await s2.close();
check('M4b', 'no app under the root: isError CLI-003 with one next line', ref3.result?.isError === true && ref3.result.structuredContent?.code === 'CLI-003' && ref3.result.structuredContent.next.length === 1 && /\nnext: /.test(ref3.result.content[0].text), {
  content: ref3.result?.content,
});

// M6: launch from another cwd with the absolute bin path: the root still comes from the bin.
const s3 = mcpSession(process.execPath, [path.join(app, 'admin/node_modules/@getforma/cli/bin/forma.js'), 'mcp'], os.tmpdir());
await init(s3);
const info3 = await s3.request('tools/call', { name: 'info', arguments: {} });
await s3.close();
check('M6', 'absolute launch from a foreign cwd still finds the root via the bin path', info3.result?.structuredContent?.root && !info3.result.isError, {
  root: info3.result?.structuredContent?.root,
  launchCwd: info3.result?.structuredContent?.launchCwd,
});
// M7: the relative launch line from a foreign cwd fails (what a client that does not start in the root would hit).
const m7 = spawnSync(process.execPath, ['admin/node_modules/@getforma/cli/bin/forma.js', 'mcp'], { cwd: os.tmpdir(), encoding: 'utf8', input: '' });
check('M7', 'relative launch line from a foreign cwd fails (MODULE_NOT_FOUND)', m7.status !== 0 && /MODULE_NOT_FOUND|Cannot find module/.test(m7.stderr), { status: m7.status, stderr: excerpt(m7.stderr, 160) });

const launches = existsSync(log)
  ? readFileSync(log, 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l))
      .filter((e) => e.event === 'mcp-start')
      .map((e) => ({ cwd: e.cwd, root: e.root }))
  : [];
check('M8', 'stub logged process.cwd() for each MCP launch', launches.length === 3, { log, launches });

const ok = results.every((r) => r.ok);
process.stdout.write(JSON.stringify({ ok, env, work: WORK, results }, null, 2) + '\n');
process.exit(ok ? 0 : 1);

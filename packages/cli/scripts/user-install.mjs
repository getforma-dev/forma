// Installs the packed CLI as its users do, for the release check in
// qualify-bridge.mjs (FORMA-550). npm 11 and older read a dependency's
// npm-shrinkwrap.json only when the package's registry says that it has one, and
// then install every entry in it. From a .tgz file they never read it, so an
// install of the file cannot show what a published lock brings along. This serves
// the tarball from a registry on this machine and sends every other request to
// the real one. npm 12 reads no npm-shrinkwrap.json at all (FORMA-561).
// Node built-ins only.

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { promisify } from 'node:util';
import { baseEnv, NPM } from './e2e-npm.mjs';

/** Every package on disk in the node_modules folder `modules`, at any depth. */
function packagesIn(modules) {
  return readdirSync(modules, { withFileTypes: true }).flatMap((entry) => {
    const dir = path.join(modules, entry.name);
    if (!entry.isDirectory() || entry.name.startsWith('.')) return [];
    if (entry.name.startsWith('@')) return packagesIn(dir);
    const { name, version } = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
    const nested = path.join(dir, 'node_modules');
    return [{ name, version, dir }, ...(existsSync(nested) ? packagesIn(nested) : [])];
  });
}

/**
 * Runs `npm install <name>@<version>` in the new folder `app`, with an empty npm
 * cache and none of the user's npm settings, and lists the packages npm put on
 * disk beside the installed one. Throws when a package it needs is missing.
 * @param {{ manifest: { name: string, version: string }, tarball: Buffer, app: string, upstream?: string }} input
 * @returns {Promise<{ name: string, version: string, dir: string }[]>}
 */
export async function installAsUser({ manifest, tarball, app, upstream = 'https://registry.npmjs.org' }) {
  const { name, version } = manifest;
  const server = createServer((req, res) => {
    const url = `http://${req.headers.host}`;
    if (req.url === '/packed.tgz') res.end(tarball);
    else if (decodeURIComponent(req.url) === `/${name}`) {
      const integrity = `sha512-${createHash('sha512').update(tarball).digest('base64')}`;
      const published = { ...manifest, _hasShrinkwrap: true, dist: { tarball: `${url}/packed.tgz`, integrity } };
      res.end(JSON.stringify({ name, 'dist-tags': { latest: version }, versions: { [version]: published } }));
    } else res.writeHead(302, { location: `${upstream}${req.url}` }).end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    mkdirSync(app, { recursive: true });
    writeFileSync(path.join(app, 'package.json'), '{"private":true}\n');
    const settings = [
      `--registry=http://127.0.0.1:${server.address().port}`,
      `--cache=${path.join(app, '.npm-cache')}`,
      `--userconfig=${path.join(app, '.no-npmrc')}`,
    ];
    const run = (...args) =>
      promisify(execFile)(process.execPath, [NPM, ...args, ...settings], { cwd: app, env: baseEnv(), timeout: 600_000, maxBuffer: 64 * 1024 * 1024 });
    await run('install', '--ignore-scripts', `${name}@${version}`);
    // npm installs what the lock lists, even when the lock lacks a package that
    // the CLI needs. This fails then, and names the package.
    await run('ls', '--all');
  } finally {
    server.close();
  }
  return packagesIn(path.join(app, 'node_modules')).filter((p) => p.name !== name);
}

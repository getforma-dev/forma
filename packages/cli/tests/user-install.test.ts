// scripts/user-install.mjs (FORMA-550): the release check that installs the CLI
// as its users do. npm 11 and older read a dependency's npm-shrinkwrap.json when
// the package comes from a registry and never when it comes from a .tgz file, so
// an install of the file cannot show what a published lock brings along.
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { npm } from '../scripts/e2e-npm.mjs';
import { installAsUser } from '../scripts/user-install.mjs';
import { tempDir, write } from './fixtures.js';

/** A real npm tarball of a small package. */
function pack(manifest: { name: string; version: string }, files: Record<string, string> = {}): Buffer {
  const [dir, out] = [tempDir(), tempDir()];
  for (const [name, text] of Object.entries({ 'package.json': JSON.stringify(manifest), ...files })) write(path.join(dir, name), text);
  return readFileSync(path.join(out, JSON.parse(npm(['pack', dir, '--json', '--pack-destination', out], dir))[0].filename));
}

const lib = { name: 'tiny-lib', version: '1.0.0' };
const tool = { name: '@tiny/tool', version: '2.0.0' };
const cli = { name: '@getforma/cli', version: '3.2.99', dependencies: { [lib.name]: lib.version }, devDependencies: { [tool.name]: tool.version } };
const locked = (p: { name: string; version: string }, dev?: true) => ({
  [`node_modules/${p.name}`]: { version: p.version, resolved: `https://registry.npmjs.org/${p.name}/-/${p.name.split('/').pop()}-${p.version}.tgz`, dev },
});
const tarball = (packages: object) => pack(cli, { 'npm-shrinkwrap.json': JSON.stringify({ name: cli.name, version: cli.version, lockfileVersion: 3, packages: { '': cli, ...packages } }) });

describe('installAsUser', () => {
  // Stands in for registry.npmjs.org, with the two small packages.
  const files = new Map([lib, tool].map((p) => [`/${p.name}/-/${p.name.split('/').pop()}-${p.version}.tgz`, pack(p)]));
  const upstream = createServer((req, res) => {
    const body = files.get(req.url ?? '');
    res.writeHead(body ? 200 : 404).end(body);
  });
  beforeAll(() => new Promise<void>((resolve) => void upstream.listen(0, '127.0.0.1', resolve)));
  afterAll(() => new Promise((resolve) => void upstream.close(resolve)));

  afterEach(() => vi.unstubAllEnvs());

  const upstreamUrl = () => `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
  const install = async (packages: object) => {
    const app = tempDir();
    const found = await installAsUser({ manifest: cli, tarball: tarball(packages), app, upstream: upstreamUrl() });
    for (const p of found) expect(JSON.parse(readFileSync(path.join(p.dir, 'package.json'), 'utf8')).name).toBe(p.name);
    return found.map((p) => `${p.name}@${p.version}`).sort();
  };

  it('finds the development packages that a published lock brings along', async () => {
    expect(await install({ ...locked(lib), ...locked(tool, true) })).toEqual(['@tiny/tool@2.0.0', 'tiny-lib@1.0.0']);
  });

  it('finds the runtime packages alone when the lock holds nothing else', async () => {
    expect(await install(locked(lib))).toEqual(['tiny-lib@1.0.0']);
  });

  it('refuses a package whose lock lacks something it needs', async () => {
    await expect(install({})).rejects.toThrow(/missing: tiny-lib@1\.0\.0/);
  });

  it("does not follow the npm settings of the person who runs it", async () => {
    const npmrc = path.join(tempDir(), 'npmrc');
    write(npmrc, `@getforma:registry=${upstreamUrl()}\n`); // a registry without the CLI
    vi.stubEnv('npm_config_userconfig', npmrc);
    expect(await install(locked(lib))).toEqual(['tiny-lib@1.0.0']);
  });
});

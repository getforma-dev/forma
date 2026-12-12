// scripts/qualify-bridge.mjs (FORMA-377, plan step 4.1): each tarball check
// passes on the real packed CLI and fails on a tarball built to break it.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  BUDGET,
  CLI_DIR,
  checkInstall,
  checkPacked,
  checkTag,
  limits,
  npmCli,
  readTarball,
} from '../scripts/qualify-bridge.mjs';
import { tempDir } from './fixtures.js';

/** A gzipped ustar archive of the given files, as npm pack lays them out. */
function tarball(files: Record<string, string>): Buffer {
  const blocks: Buffer[] = [];
  for (const [name, text] of Object.entries(files)) {
    const body = Buffer.from(text);
    const header = Buffer.alloc(512);
    header.write(name, 0, 100, 'utf8');
    header.write('0000644\0', 100);
    header.write('0000000\0', 108);
    header.write('0000000\0', 116);
    header.write(`${body.length.toString(8).padStart(11, '0')}\0`, 124);
    header.write('00000000000\0', 136);
    header.write('        ', 148);
    header.write('0', 156);
    header.write('ustar\0', 257);
    header.write('00', 263);
    let sum = 0;
    for (const b of header) sum += b;
    header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
    blocks.push(header, body, Buffer.alloc((512 - (body.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocks));
}

const manifest = {
  name: '@getforma/cli',
  version: '3.2.1',
  publishConfig: { access: 'public', provenance: true },
  dependencies: { zod: '4.6.7' },
  devDependencies: { '@modelcontextprotocol/sdk': '1.32.2', esbuild: '0.28.1' },
};
const shrinkwrap = {
  name: '@getforma/cli',
  version: '3.2.1',
  lockfileVersion: 3,
  packages: {
    '': { name: '@getforma/cli', version: '3.2.1' },
    'node_modules/zod': { version: '4.6.7' },
    'node_modules/esbuild': { version: '0.28.1', dev: true, hasInstallScript: true },
    'node_modules/@modelcontextprotocol/sdk': { version: '1.32.2', dev: true },
  },
};
const notices = 'Packages bundled into dist.\n\n@modelcontextprotocol/sdk@1.32.2 (MIT)\n';

function packed(edit: (m: any, s: any, files: Record<string, string>) => void = () => {}, withShrinkwrap = true) {
  const m = structuredClone(manifest);
  const s = structuredClone(shrinkwrap);
  const files: Record<string, string> = { 'package/dist/THIRD-PARTY-NOTICES.txt': notices };
  edit(m, s, files);
  files['package/package.json'] ??= JSON.stringify(m);
  if (withShrinkwrap) files['package/npm-shrinkwrap.json'] = JSON.stringify(s);
  return checkPacked(readTarball(tarball(files)));
}

describe('qualify-bridge: the packed tarball', () => {
  it('passes the built fixture, where dev-only entries may keep their install scripts', () => {
    expect(packed().problems).toEqual([]);
  });

  it('fails a tarball without npm-shrinkwrap.json', () => {
    const r = packed(undefined, false);
    expect(r.problems.join('\n')).toMatch(/npm-shrinkwrap\.json is not in the tarball/);
  });

  it('fails a locked runtime package with an install script', () => {
    const r = packed((_m, s) => {
      s.packages['node_modules/zod'].hasInstallScript = true;
    });
    expect(r.problems.join('\n')).toMatch(/zod@4\.6\.7 has an install script/);
  });

  it('fails a runtime dependency on the MCP SDK, in package.json or the lock', () => {
    const declared = packed((m) => {
      m.dependencies['@modelcontextprotocol/sdk'] = '1.32.2';
    });
    expect(declared.problems.join('\n')).toMatch(/dependencies names @modelcontextprotocol\/sdk/);
    const locked = packed((_m, s) => {
      delete s.packages['node_modules/@modelcontextprotocol/sdk'].dev;
    });
    expect(locked.problems.join('\n')).toMatch(/locks @modelcontextprotocol\/sdk as a runtime package/);
  });

  it('fails without the third-party notices, or when they omit the bundled SDK', () => {
    const missing = packed((_m, _s, files) => {
      delete files['package/dist/THIRD-PARTY-NOTICES.txt'];
    });
    expect(missing.problems.join('\n')).toMatch(/THIRD-PARTY-NOTICES\.txt is not in the tarball/);
    const silent = packed((_m, _s, files) => {
      files['package/dist/THIRD-PARTY-NOTICES.txt'] = 'nothing bundled\n';
    });
    expect(silent.problems.join('\n')).toMatch(/does not name the bundled/);
  });

  it('fails a private package or one without public, provenance publishConfig', () => {
    expect(packed((m) => (m.private = true)).problems.join('\n')).toMatch(/private/);
    expect(packed((m) => delete m.publishConfig).problems.join('\n')).toMatch(/publishConfig/);
  });

  it('passes the real packed CLI (npm pack of this package, as built by npm test)', () => {
    const out = tempDir();
    const json = execFileSync(process.execPath, [npmCli(), 'pack', '--json', '--ignore-scripts', '--pack-destination', out], {
      cwd: CLI_DIR,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const files = readTarball(readFileSync(path.join(out, JSON.parse(json)[0].filename)));
    expect(files.has('package/npm-shrinkwrap.json')).toBe(true);
    expect(files.has('package/knowledge/3.2.0/manifest.json')).toBe(true);
    expect(checkPacked(files).problems).toEqual([]);
  });
});

describe('qualify-bridge: the clean install and its dependency budget', () => {
  const sw = JSON.parse(readFileSync(path.join(CLI_DIR, 'npm-shrinkwrap.json'), 'utf8'));
  const runtime = Object.entries(sw.packages as Record<string, { version: string; dev?: boolean }>)
    .filter(([key, e]) => key && !e.dev)
    .map(([key, e]) => ({ name: key.slice(key.lastIndexOf('node_modules/') + 13), version: e.version }));
  const share = Math.floor(BUDGET.bytes / runtime.length);

  it('records a dated measurement with 10% headroom', () => {
    expect(BUDGET.measured).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(BUDGET.packages).toBe(runtime.length);
    expect(limits().packages).toBeCloseTo(BUDGET.packages * 1.1);
    expect(limits().bytes).toBeCloseTo(BUDGET.bytes * 1.1);
  });

  it('passes the locked runtime set at the measured size', () => {
    const installed = runtime.map((p) => ({ ...p, bytes: share }));
    expect(checkInstall({ installed, shrinkwrap: sw }).problems).toEqual([]);
  });

  it('fails an over-budget dependency: one package too many, or 10% too many bytes', () => {
    const extra = { name: 'left-pad', version: '1.3.0', bytes: 1 };
    const lock = structuredClone(sw);
    lock.packages['node_modules/left-pad'] = { version: '1.3.0' };
    const more = checkInstall({ installed: [...runtime.map((p) => ({ ...p, bytes: share })), extra], shrinkwrap: lock });
    expect(more.problems.join('\n')).toContain(`dependency budget: ${runtime.length + 1} runtime packages`);
    const heavy = runtime.map((p, i) => ({ ...p, bytes: i === 0 ? Math.ceil(BUDGET.bytes * 1.1) : 0 }));
    expect(checkInstall({ installed: heavy, shrinkwrap: sw }).problems.join('\n')).toMatch(/dependency budget: \d+ unpacked bytes/);
  });

  it('fails an install that did not follow the shrinkwrap', () => {
    const drifted = runtime.map((p) => ({ ...p, version: p.name === 'zod' ? '4.0.0' : p.version, bytes: 1 }));
    expect(checkInstall({ installed: drifted, shrinkwrap: sw }).problems.join('\n')).toMatch(/did not follow npm-shrinkwrap/);
  });
});

describe('qualify-bridge: the release tag', () => {
  const ok = { tag: 'cli-v3.2.1', version: '3.2.1', onMain: true, head: 'a'.repeat(40), sha: 'a'.repeat(40) };
  it('passes cli-v3.2.N on main with the matching version', () => {
    expect(checkTag(ok)).toEqual([]);
  });
  it.each([
    ['a runtime tag', { tag: 'v3.2.1' }, /not cli-v3\.2\.N/],
    ['cli-v3.2.0', { tag: 'cli-v3.2.0' }, /not cli-v3\.2\.N/],
    ['a 3.3 tag', { tag: 'cli-v3.3.0' }, /not cli-v3\.2\.N/],
    ['a version mismatch', { tag: 'cli-v3.2.2' }, /names 3\.2\.2, packages\/cli\/package\.json is 3\.2\.1/],
    ['a commit off main', { onMain: false }, /not on main/],
    ['another checkout', { head: 'b'.repeat(40) }, /is not the tagged commit/],
  ])('fails %s', (_name, edit, pattern) => {
    expect(checkTag({ ...ok, ...edit }).join('\n')).toMatch(pattern);
  });
});

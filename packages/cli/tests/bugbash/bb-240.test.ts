// BB-240 (3.2.4 bug hunt, round 1, A.1 and D.1): with NODE_ENV=production or
// omit=dev, npm leaves out an app's dev dependencies, and Forma's build,
// compiler and CLI are such. CLI-003's `npm ci` succeeded, changed nothing, and
// the same refusal came back without end. Where npm leaves them out, each npm
// install line that forma prints for the app carries --include=dev, and CLI-003
// says why. Everywhere else the lines are as they were.

import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { agentsCommand, type AgentsData } from '../../src/commands/agents.js';
import { syncAgents } from '../../src/core/agents.js';
import { CliRefusal } from '../../src/core/codes.js';
import { importInstalled, loadEsbuild, resolveInstalled, serviceRefusal } from '../../src/core/compiler.js';
import { findProject } from '../../src/core/project.js';
import { babelMisread, readVersions } from '../../src/core/versions.js';
import { assertOwnInstall, BIN_UNDER_ROOT, mcpLaunch } from '../../src/mcp.js';
import { makeCheckApp } from '../check-fixtures.js';
import { install, makeStack, makeTsOnly, tempDir, write } from '../fixtures.js';
import { call, connect } from '../mcp-client.js';
import { forma } from '../scaffold-app.js';
import { CLI, stackApp, verify } from './r3-verify-app.js';

const WHY = "npm can leave out dev dependencies";

afterEach(() => {
  vi.unstubAllEnvs();
});

/** A package lock (lockfile 3): @getforma/core, and @getforma/build as a dev dependency or not. */
const lock = (dev: boolean) =>
  JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/@getforma/core': { version: '3.2.0' }, 'node_modules/@getforma/build': { version: '3.2.0', ...(dev ? { dev } : {}) } } });
const CORE_ONLY = JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/@getforma/core': { version: '3.2.0' } } });

/** An app with only @getforma/core installed: what npm leaves where it omits dev dependencies. */
function coreOnly(): string {
  const root = makeStack(tempDir(), { core: '3.2.0' });
  write(path.join(root, 'admin', 'package.json'), JSON.stringify({ dependencies: { '@getforma/core': '=3.2.0' }, devDependencies: { '@getforma/build': '=3.2.0' } }));
  write(path.join(root, 'admin', 'package-lock.json'), lock(true));
  return root;
}

async function refusal(fn: () => unknown): Promise<CliRefusal> {
  try {
    await fn();
  } catch (err) {
    if (err instanceof CliRefusal) return err;
    throw err;
  }
  throw new Error('expected a refusal');
}

const env = (name: string, value: string) => () => vi.stubEnv(name, value);
const npmrc = (text: string) => (admin: string) => write(path.join(admin, '.npmrc'), text);
const installed = (text: string) => (admin: string) => write(path.join(admin, 'node_modules', '.package-lock.json'), text);

describe('BB-240: when npm leaves dev dependencies out', () => {
  it.each<[string, (admin: string) => unknown]>([
    ['NODE_ENV=production', env('NODE_ENV', 'production')],
    ['npm_config_omit=dev', env('npm_config_omit', 'dev')],
    ['NPM_CONFIG_OMIT with another kind too', env('NPM_CONFIG_OMIT', 'peer\n\ndev')],
    ['npm_config_production=true', env('npm_config_production', 'true')],
    ['NPM_CONFIG_PRODUCTION=true', env('NPM_CONFIG_PRODUCTION', 'true')],
    ['omit=dev in .npmrc', npmrc('ignore-scripts=true\nomit=dev\n')],
    ['omit[]=dev in .npmrc', npmrc('omit[]=peer\r\nomit[] = dev ; the server\r\n')],
    ['production=true in .npmrc', npmrc('production=true')],
    ['an install that left them out', installed(CORE_ONLY)],
  ])('%s: CLI-003 says --include=dev and why, in its message and its next line', async (_name, sign) => {
    const root = coreOnly();
    sign(path.join(root, 'admin'));
    const err = await refusal(() => readVersions(findProject(root)));
    expect(err).toMatchObject({ code: 'CLI-003', next: ['npm ci --include=dev'] });
    expect(err.message).toContain('run npm ci --include=dev in admin/');
    expect(err.message).toContain(WHY);
  });

  it.each<[string, (admin: string) => unknown]>([
    ['another NODE_ENV', env('NODE_ENV', 'development')],
    ['another kind left out', env('npm_config_omit', 'peer')],
    ['npm_config_production=false', env('npm_config_production', 'false')],
    ['npm_config_include=dev, which wins', () => (env('NODE_ENV', 'production')(), env('npm_config_omit', 'dev')(), env('npm_config_include', 'dev')())],
    ['npm_config_production=false, which wins over NODE_ENV', () => (env('NODE_ENV', 'production')(), env('npm_config_production', 'false')())],
    ['an .npmrc that says it of another kind, or in a comment', npmrc('omit=peer\nproduction=false\n; omit=dev\n# production=true\nomitted=dev\n')],
    ['an .npmrc that is no file', (admin) => mkdirSync(path.join(admin, '.npmrc'))],
    ['an .npmrc that leads out of the app', (admin) => {
      const outside = path.join(tempDir(), 'npmrc');
      write(outside, 'omit=dev\n');
      try {
        symlinkSync(outside, path.join(admin, '.npmrc'));
      } catch {
        // Windows makes no link to a file without the right to: then there is no .npmrc.
      }
    }],
    ['an install with its dev dependencies', installed(lock(true))],
    ['an install forma cannot read', installed('{ "packages": ')],
  ])('%s: the line is as it was, and nothing is said of dev dependencies', async (_name, other) => {
    const root = coreOnly();
    other(path.join(root, 'admin'));
    const err = await refusal(() => readVersions(findProject(root)));
    expect(err).toMatchObject({ code: 'CLI-003', next: ['npm ci'] });
    expect(err.message).not.toContain('dev dep');
  });

  it('an app whose lockfile has no dev dependency is not one that npm left them out of', async () => {
    const root = coreOnly();
    write(path.join(root, 'admin', 'package-lock.json'), lock(false));
    installed(CORE_ONLY)(path.join(root, 'admin'));
    expect((await refusal(() => readVersions(findProject(root)))).next).toEqual(['npm ci']);
  });

  it('forma mcp gives the same line and reason', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const root = coreOnly();
    for (const tool of ['info', 'check']) {
      const { structuredContent } = await call(await connect(root), tool);
      expect(structuredContent).toMatchObject({ code: 'CLI-003', next: ['cd admin && npm ci --include=dev'], message: expect.stringContaining(WHY) });
    }
  });
});

/** The npm install commands among some lines. */
const installs = (lines: readonly string[]) => lines.flatMap((line) => line.split('&&')).filter((part) => /\bnpm (?:--prefix \S+ )?(?:ci|i|install)\b/.test(part));

/** The next lines of a refusal, or of the CLI-001 report. */
async function versionNext(root: string): Promise<readonly string[]> {
  try {
    return readVersions(findProject(root)).next;
  } catch (err) {
    if (err instanceof CliRefusal) return err.next;
    throw err;
  }
}
const old = (npm: string, crate: string | null = npm) =>
  makeStack(tempDir(), { core: npm, build: npm, compiler: npm }, crate === null ? null : { 'forma-server': crate, 'forma-ir': crate });

/** An app with a tool in node_modules whose package.json is `pkg`. */
function withTool(name: string, pkg: string): string {
  const admin = path.join(makeStack(tempDir()), 'admin');
  write(path.join(admin, 'node_modules', name, 'package.json'), pkg);
  return admin;
}
function babel(declared: boolean): string {
  const root = makeStack(tempDir());
  const admin = path.join(root, 'admin');
  write(path.join(admin, 'node_modules', '@babel', 'traverse', 'package.json'), '{"version":"7.29.18"}');
  if (declared) write(path.join(admin, 'package.json'), JSON.stringify({ dependencies: { '@getforma/core': '3.2.0' }, devDependencies: { '@babel/traverse': '7.29.18' } }));
  return root;
}
const agentsNext = (root: string, args: { client?: 'claude'; check?: boolean } = {}) => (agentsCommand.run(args, { cwd: root, cliVersion: CLI }) as { data: AgentsData }).data.next;

const LINES: Array<[string, () => Promise<readonly string[]> | readonly string[]]> = [
  ['an unfinished install', () => {
    const root = makeStack(tempDir());
    write(path.join(root, 'admin', 'node_modules', '@getforma', 'build', 'package.json'), '{"version":"3.2.0","main":"dist/index.js"}');
    return versionNext(root);
  }],
  ['a TypeScript-only app', () => versionNext(makeTsOnly(tempDir(), {}))],
  ['Forma in a node_modules above', () => {
    const base = tempDir();
    install(base, { core: '3.2.0', build: '3.2.0' });
    return versionNext(makeStack(path.join(base, 'web'), {}));
  }],
  ['CLI-001 for an older app', () => versionNext(old('3.1.0', null))],
  ['CLI-001 for an older npm side', () => versionNext(old('3.1.0', '3.2.0'))],
  ['CLI-001 for a newer app', () => versionNext(old('9.9.0'))],
  ['CLI-001 for a stale install', () => {
    const root = old('3.1.0', null);
    write(path.join(root, 'admin', 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: Object.fromEntries(['core', 'build', 'compiler'].map((name) => [`node_modules/@getforma/${name}`, { version: '3.2.0' }])) }));
    return versionNext(root);
  }],
  ['the Babel pin', () => [babelMisread(findProject(babel(false)))!.next]],
  ["the Babel pin where the app has Babel of its own", () => [babelMisread(findProject(babel(true)))!.next]],
  ['agents, the CLI not declared', () => agentsNext(makeStack(tempDir()))],
  ['agents --check, the CLI not installed', () => agentsNext(makeStack(tempDir()), { client: 'claude', check: true })],
  ['agents, the CLI declared and not installed', () => {
    const root = makeStack(tempDir());
    write(path.join(root, 'admin', 'package.json'), JSON.stringify({ dependencies: { '@getforma/core': '=3.2.0' }, devDependencies: { '@getforma/cli': CLI } }));
    return agentsNext(root);
  }],
  ['agents, with Forma in a node_modules above', () => {
    const base = tempDir();
    install(base, { core: '3.2.0', build: '3.2.0' });
    return agentsNext(makeStack(path.join(base, 'web'), {}));
  }],
  ['agents, a declared range of another minor', async () => {
    const root = makeStack(tempDir(), {});
    write(path.join(root, 'admin', 'package.json'), JSON.stringify({ dependencies: { '@getforma/core': '3.1.0' } }));
    return (await refusal(() => agentsNext(root))).next;
  }],
  ['agents, an installed core of another minor', async () => (await refusal(() => agentsNext(old('3.1.0')))).next],
  ['agents, a CLI older than the lock', async () => {
    const root = makeStack(tempDir());
    write(path.join(root, 'admin', 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/@getforma/cli': { version: '3.2.2' } } }));
    const err = await refusal(() => syncAgents(root, { cliVersion: '3.2.1' }));
    expect(err.message).toContain(WHY);
    return err.next;
  }],
  ['forma mcp, another version installed', async () => {
    const root = makeStack(tempDir());
    write(path.join(root, ...BIN_UNDER_ROOT.slice(0, 4), 'package.json'), '{"version":"3.2.0"}');
    return (await refusal(() => assertOwnInstall(root, '3.2.1'))).next;
  }],
  ['forma mcp, no version to read', async () => (await refusal(() => assertOwnInstall(makeStack(tempDir()), '3.2.1'))).next],
];

/** CLI-003 for a tool of the app that is installed and cannot be used. */
const TOOLS: Array<[string, () => Promise<CliRefusal>]> = [
  ['an unreadable package.json', () => refusal(() => resolveInstalled(withTool('@getforma/compiler', '{'), '@getforma/compiler', false))],
  ['no entry declared', () => refusal(() => resolveInstalled(withTool('@getforma/compiler', '{"exports":{}}'), '@getforma/compiler', false))],
  ['an entry that is not there', () => refusal(() => resolveInstalled(withTool('@getforma/compiler', '{"exports":"./gone.js"}'), '@getforma/compiler', false))],
  ['one that does not load', () => {
    const npmDir = tempDir();
    return refusal(() => importInstalled({ file: path.join(npmDir, 'gone.js') }, 'esbuild', npmDir));
  }],
  ['esbuild not installed', () => refusal(() => loadEsbuild(path.join(makeStack(tempDir()), 'admin')))],
  ['esbuild without build()', () => {
    const npmDir = withTool('esbuild', '{"main":"main.js"}');
    write(path.join(npmDir, 'node_modules', 'esbuild', 'main.js'), '');
    return refusal(() => loadEsbuild(npmDir));
  }],
  ["esbuild's service did not run", async () => serviceRefusal('EPIPE', tempDir())],
];

describe('BB-240: each npm install line that forma prints for such an app', () => {
  it.each(LINES)('%s', async (_name, lines) => {
    vi.stubEnv('NODE_ENV', 'production');
    const found = installs(await lines());
    expect(found).not.toEqual([]);
    for (const line of found) expect(line).toContain(' --include=dev');
  });

  it.each(TOOLS)('check, %s: with the reason', async (_name, refuse) => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(await refuse()).toMatchObject({ code: 'CLI-003', next: ['npm install --include=dev'], message: expect.stringMatching(new RegExp(`npm install --include=dev.*${WHY}`)) });
  });

  it('a linked admin/node_modules that forma mcp does not serve', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const root = makeStack(tempDir(), {});
    const shared = path.join(tempDir(), 'node_modules');
    write(path.join(shared, ...BIN_UNDER_ROOT.slice(2)), '');
    symlinkSync(shared, path.join(root, 'admin', 'node_modules'), 'junction');
    expect((await refusal(() => mcpLaunch(path.join(root, ...BIN_UNDER_ROOT)))).next).toEqual([expect.stringContaining('npm install --include=dev in admin/')]);
  });

  it('verify, esbuild that cannot run', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const root = stackApp("console.error('Error: The package \"@esbuild/linux-x64\" could not be found, and is needed by esbuild.'); process.exitCode = 1;");
    expect((await verify(root, 'build')).data.next).toEqual([expect.stringMatching(/^npm install --include=dev in admin\//)]);
  }, 60_000);

  it('forma new, whose closing lines go by the environment alone', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const { exit, out } = await forma(tempDir(), ['new', 'shop', '--template', 'minimal', '--json']);
    expect(exit).toBe(0);
    const found = installs(JSON.parse(out).next);
    expect(found).toHaveLength(2);
    for (const line of found) expect(line).toContain(' --include=dev');
  }, 60_000);
});

describe('BB-240: the texts that do not know the shell always have the flag', () => {
  /** The npm install commands of a text. */
  const lines = (text: string) => text.match(/npm (?:ci|install|i)\b(?: -[DE]| @getforma\/cli@\S+| --include=dev)*/g) ?? [];

  it('the rules block that forma agents writes', () => {
    const root = makeStack(tempDir());
    agentsNext(root);
    expect(lines(readFileSync(path.join(root, 'AGENTS.md'), 'utf8')).filter((line) => line.startsWith('npm ci'))).toEqual(['npm ci --include=dev']);
  });

  it.each(['CLI-001', 'CLI-003'])('forma explain %s, in the shell and in forma mcp', async (code) => {
    const root = coreOnly();
    const mcp = await call(await connect(root), 'explain', { code });
    for (const text of [(await forma(root, ['explain', code, '--json'])).out, JSON.stringify(mcp.structuredContent)]) {
      const found = lines(text);
      expect(found).not.toEqual([]);
      for (const line of found) expect(line).toMatch(/ --include=dev$/);
    }
  });
});

describe('BB-240: the printed line, run where it was printed, ends the refusal', () => {
  /** Runs an npm line in the environment as it is now, from local folders only. */
  function npm(cwd: string, line: string): void {
    const local = { npm_config_cache: tempDir(), npm_config_offline: 'true', npm_config_audit: 'false', npm_config_fund: 'false', npm_config_install_links: 'true' };
    const r = spawnSync(line, { cwd, shell: true, encoding: 'utf8', env: { ...process.env, ...local } });
    expect(r.status, r.stderr).toBe(0);
  }

  it.each<[string, (admin: string) => unknown]>([
    ['NODE_ENV=production', env('NODE_ENV', 'production')],
    ['omit=dev in .npmrc', npmrc('omit=dev\n')],
    // Only what the install left on disk can tell of this one.
    ["omit=dev in the user's own .npmrc", () => {
      const file = path.join(tempDir(), 'npmrc');
      write(file, 'omit=dev\n');
      vi.stubEnv('npm_config_userconfig', file);
    }],
  ])('%s: npm ci, forma check, its next line, forma check', async (_name, set) => {
    const root = makeCheckApp(tempDir());
    const admin = path.join(root, 'admin');
    renameSync(path.join(admin, 'node_modules'), path.join(admin, 'vendor'));
    const from = (names: string[]) => Object.fromEntries(names.map((name) => [name, `file:vendor/${name}`]));
    write(path.join(admin, 'package.json'), JSON.stringify({ name: 'admin', private: true, dependencies: from(['@getforma/core']), devDependencies: from(['@getforma/build', '@getforma/compiler', 'esbuild']) }));
    npm(admin, 'npm install --package-lock-only');
    set(admin);
    npm(admin, 'npm ci');

    const refused = JSON.parse((await forma(root, ['check', '--json'])).out);
    expect(refused.code).toBe('CLI-003');
    npm(root, refused.next[0]);
    const checked = await forma(root, ['check', '--json']);
    expect(checked.exit, checked.out).toBe(0);
    expect(JSON.parse(checked.out)).toMatchObject({ ok: true, layers: { compiler: 'ran' } });
  }, 60_000);
});

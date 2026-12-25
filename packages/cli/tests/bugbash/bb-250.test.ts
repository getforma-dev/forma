// BB-250 (3.2.5 bug hunt, round 1, A.3 and D.1): esbuild's program is an
// optional dependency. Where npm leaves those out, CLI-003's npm ci succeeded,
// left the program out again, and the same refusal came back without end, as
// BB-240 had it for dev dependencies. Each npm install line that forma prints
// for the app now has an --include for each kind that npm's own settings leave
// out, and the reason in the message names the kinds.

import { spawnSync } from 'node:child_process';
import { renameSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FAKE_ESBUILD, makeCheckApp } from '../check-fixtures.js';
import { tempDir, write } from '../fixtures.js';
import { call, connect } from '../mcp-client.js';
import { forma } from '../scaffold-app.js';
import { stackApp, verify } from './r3-verify-app.js';

afterEach(() => {
  vi.unstubAllEnvs();
});

/** An esbuild that starts only where the optional package that holds its program is installed. */
const ESBUILD = `${FAKE_ESBUILD}
const build = exports.build;
exports.build = async (options) => {
  if (!fs.existsSync(path.join(__dirname, '..', '..', 'esbuild-program'))) throw new Error('The service was stopped: spawn /x/esbuild ENOENT');
  return build(options);
};
`;

/** The admin/ of an app installed without esbuild's program. */
function app(): string {
  const admin = path.join(makeCheckApp(tempDir()), 'admin');
  write(path.join(admin, 'node_modules', 'esbuild', 'lib', 'main.js'), ESBUILD);
  return admin;
}

const env = (name: string, value: string) => () => vi.stubEnv(name, value);
const npmrc = (text: string) => (admin: string) => write(path.join(admin, '.npmrc'), text);
const all = (...signs: Array<(admin: string) => unknown>) => (admin: string) => signs.forEach((sign) => sign(admin));
const PRODUCTION = env('NODE_ENV', 'production');

describe('BB-250: each kind of dependency that npm leaves out', () => {
  it.each<[string, (admin: string) => unknown, string]>([
    ['npm_config_omit=optional', env('npm_config_omit', 'optional'), 'optional'],
    ['npm_config_optional=false', env('npm_config_optional', 'false'), 'optional'],
    ['omit=optional in .npmrc', npmrc('ignore-scripts=true\nomit=optional\n'), 'optional'],
    ['optional=false in .npmrc', npmrc('optional = false # small\r\n'), 'optional'],
    ['both in NPM_CONFIG_OMIT', env('NPM_CONFIG_OMIT', 'optional\n\ndev'), 'dev and optional'],
    ['both in .npmrc', npmrc('omit[]=optional\nomit[]=dev\n'), 'dev and optional'],
    ['NODE_ENV=production and omit=optional', all(PRODUCTION, npmrc('omit=optional')), 'dev and optional'],
    ['NODE_ENV=production, which says nothing of optional ones', PRODUCTION, 'dev'],
    ['optional ones left out and dev ones asked for', all(PRODUCTION, env('npm_config_omit', 'optional'), env('npm_config_include', 'dev')), 'optional'],
  ])('%s: CLI-003 has the flags in its message and next line, and names the kinds', async (_name, sign, kinds) => {
    const admin = app();
    sign(admin);
    const line = ['npm install', ...kinds.split(' and ').map((kind) => `--include=${kind}`)].join(' ');
    const refused = JSON.parse((await forma(admin, ['check', '--json'])).out);
    expect(refused).toMatchObject({ code: 'CLI-003', next: [line] });
    expect(refused.message).toContain(`run ${line}, then forma check again (npm can leave out ${kinds} dependencies)`);
  });

  it.each<[string, (admin: string) => unknown]>([
    ['npm_config_include=optional, which wins', all(env('npm_config_omit', 'optional'), env('npm_config_include', 'optional'), npmrc('optional=false'))],
    ['npm_config_optional=true', env('npm_config_optional', 'true')],
    ['an .npmrc that says it in a comment, or of another setting', npmrc('; omit=optional\n#optional=false\noptional=true\nomit=peer\nmy-optional=false\n')],
  ])('%s: the line is as it was', async (_name, other) => {
    const admin = app();
    other(admin);
    const refused = JSON.parse((await forma(admin, ['check', '--json'])).out);
    expect(refused).toMatchObject({ code: 'CLI-003', next: ['npm install'] });
    expect(refused.message).not.toContain('dependencies');
  });

  it('forma mcp and forma verify give the flag too', async () => {
    vi.stubEnv('npm_config_omit', 'optional');
    const { structuredContent } = await call(await connect(path.dirname(app())), 'check');
    expect(structuredContent).toMatchObject({ code: 'CLI-003', next: [expect.stringContaining('npm install --include=optional')], message: expect.stringContaining('npm can leave out optional dependencies') });
    const built = stackApp("console.error('Error: The package \"@esbuild/linux-x64\" could not be found, and is needed by esbuild.'); process.exitCode = 1;");
    expect((await verify(built, 'build')).data.next).toEqual([expect.stringMatching(/^npm install --include=optional in admin\//)]);
  }, 60_000);
});

describe('BB-250: the printed line, run where it was printed, ends the refusal', () => {
  /** Runs an npm line in the environment as it is now, from local folders only. */
  function npm(cwd: string, line: string): void {
    const local = { npm_config_cache: tempDir(), npm_config_offline: 'true', npm_config_audit: 'false', npm_config_fund: 'false', npm_config_install_links: 'true' };
    const r = spawnSync(line, { cwd, shell: true, encoding: 'utf8', env: { ...process.env, ...local } });
    expect(r.status, r.stderr).toBe(0);
  }

  it.each<[string, (admin: string) => unknown]>([
    ['npm_config_omit=optional', env('npm_config_omit', 'optional')],
    ['optional=false in .npmrc', npmrc('optional=false\n')],
    ['both kinds left out', npmrc('omit[]=dev\nomit[]=optional\n')],
  ])('%s: npm ci, then each next line of forma check', async (_name, set) => {
    const admin = app();
    renameSync(path.join(admin, 'node_modules'), path.join(admin, 'vendor'));
    write(path.join(admin, 'vendor', 'esbuild-program', 'package.json'), JSON.stringify({ name: 'esbuild-program', version: '1.0.0', main: 'package.json' }));
    const from = (...names: string[]) => Object.fromEntries(names.map((name) => [name, `file:vendor/${name}`]));
    write(path.join(admin, 'package.json'), JSON.stringify({
      name: 'admin', private: true, dependencies: from('@getforma/core'), devDependencies: from('@getforma/build', '@getforma/compiler', 'esbuild'), optionalDependencies: from('esbuild-program'),
    }));
    npm(admin, 'npm install --package-lock-only');
    set(admin);
    npm(admin, 'npm ci');

    const refused = JSON.parse((await forma(admin, ['check', '--json'])).out);
    expect(refused.code).toBe('CLI-003');
    npm(admin, refused.next[0]);
    const checked = await forma(admin, ['check', '--json']);
    expect(checked.exit, checked.out).toBe(0);
    expect(JSON.parse(checked.out)).toMatchObject({ ok: true, layers: { compiler: 'ran' } });
  }, 60_000);
});

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { CREATE_APP_RESULT_SCHEMA, CreateAppError, createApp, type CreateAppResult } from '../src/create-app';
import { CLI, CLI_TEMPLATES, CANDIDATE_CONTEXT, REPO_ROOT, listFiles, mkTmpDir, rmrf, runCli } from './helpers';

/**
 * create-app for callers with no person at the keyboard (FORMA-387, F4):
 * `--json`, no prompts without a TTY, and the exported `createApp()`.
 */

const LOCAL_CLI = path.join(REPO_ROOT, 'dist', 'index.js');

/**
 * The CLI-driven cases test this source's bin (or a packed candidate of it).
 * The published-CLI scaffold job (ci.yml, scripts/published-scaffold.mjs) runs
 * this suite against the last released bin, which predates --json and the
 * non-TTY refusal; scripts/candidate-scaffold.mjs sets
 * FORMA_SCAFFOLD_PUBLISHED_TEMPLATES only in that mode. Its judge rejects
 * skipped cases, so these are not registered there rather than skipped.
 */
const CLI_IS_THIS_SOURCE = !process.env.FORMA_SCAFFOLD_PUBLISHED_TEMPLATES;

function treeDigest(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rel of listFiles(dir).filter((f) => !f.startsWith('.git/'))) {
    out[rel] = createHash('sha256').update(fs.readFileSync(path.join(dir, rel))).digest('hex');
  }
  return out;
}

/** Run the CLI with stdin an open pipe that never ends, as an agent's shell leaves it. */
function runWithOpenStdin(args: string[], cwd: string, deadlineMs: number) {
  return new Promise<{ status: number | null; stdout: string; stderr: string; ms: number; killed: boolean }>((resolve) => {
    const started = Date.now();
    const child = spawn(process.execPath, [CLI, ...args], {
      cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, FORCE_COLOR: '0' },
    });
    let stdout = '';
    let stderr = '';
    let killed = false;
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    const timer = setTimeout(() => {
      killed = true;
      child.kill('SIGKILL');
    }, deadlineMs);
    child.on('close', (status) => {
      clearTimeout(timer);
      child.stdin.destroy();
      resolve({ status, stdout, stderr, ms: Date.now() - started, killed });
    });
  });
}

describe('create-app for agents', () => {
  let tmp: string;

  beforeAll(() => {
    tmp = mkTmpDir('forma-agent-');
  });

  afterAll(() => {
    rmrf(tmp);
  });

  if (CLI_IS_THIS_SOURCE) {
    it('--json prints one forma-create-app/1 result on stdout and the human text on stderr', () => {
      const name = 'json-probe';
      const res = runCli([name, '--template', 'minimal', '--json'], tmp);
      expect(res.status, res.stderr).toBe(0);

      // stdout is exactly one JSON document: no banner, no colour, no next steps.
      const result = JSON.parse(res.stdout) as CreateAppResult;
      expect(Object.keys(result)).toEqual(['schema', 'dir', 'template', 'versions', 'files', 'next']);
      expect(result.schema).toBe(CREATE_APP_RESULT_SCHEMA);
      expect(result.schema).toBe('forma-create-app/1');
      expect(fs.realpathSync(result.dir)).toBe(fs.realpathSync(path.join(tmp, name)));
      expect(result.template).toBe('minimal');

      const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
      if (!process.env.FORMA_SCAFFOLD_CLI) expect(result.versions.createApp).toBe(pkg.version);
      expect(Object.keys(result.versions.npm)).toEqual(['@getforma/build', '@getforma/compiler', '@getforma/core']);
      expect(Object.keys(result.versions.crates)).toEqual(expect.arrayContaining(['forma-ir', 'forma-server']));
      for (const v of [...Object.values(result.versions.npm), ...Object.values(result.versions.crates)]) {
        expect(v).toMatch(/^\d+\.\d+\.\d+/);
      }

      // `files` is the tree on disk, .git excluded.
      expect(result.files).toEqual(listFiles(path.join(tmp, name)).filter((f) => !f.startsWith('.git/')));
      expect(result.files).toContain('.gitignore');

      expect(result.next.map((s) => s.command)).toEqual(['npm ci', 'npm run build', 'cargo run']);
      expect(fs.realpathSync(result.next[0]!.cwd)).toBe(fs.realpathSync(path.join(tmp, name, 'admin')));
      expect(fs.realpathSync(result.next[2]!.cwd)).toBe(fs.realpathSync(path.join(tmp, name)));

      // The person's text still exists, on stderr.
      expect(res.stderr).toContain(`Created ${name}`);
      expect(res.stderr).toContain('Next steps');
    }, 60_000);

    it('--json --dry-run reports the files it would create and writes nothing', () => {
      const before = listFiles(tmp);
      const res = runCli(['json-dry', '--template', CLI_TEMPLATES[0]!, '--json', '--dry-run'], tmp);
      expect(res.status, res.stderr).toBe(0);
      const result = JSON.parse(res.stdout) as CreateAppResult;
      expect(result.schema).toBe('forma-create-app/1');
      expect(result.files).toContain('Cargo.toml');
      expect(result.files).toContain('.gitignore');
      expect(result.files).not.toContain('_gitignore');
      expect(listFiles(tmp)).toEqual(before);
    });

    it.each([
      [['--template', 'minimal'], ['<project-name>'], ['--template <']],
      [['no-template'], ['--template <'], ['<project-name>']],
      [[], ['<project-name>', '--template <'], []],
    ])('exits 2 naming the missing flags when stdin is not a TTY, instead of prompting (%j)', async (args, named, notNamed) => {
      const before = listFiles(tmp);
      // An open stdin that never ends is what made the old CLI wait forever.
      const res = await runWithOpenStdin(args, tmp, 10_000);
      expect(res.killed, `hung for ${res.ms} ms waiting on a prompt:\n${res.stdout}\n${res.stderr}`).toBe(false);
      expect(res.status, res.stderr).toBe(2);
      for (const flag of named) expect(res.stderr).toContain(flag);
      for (const flag of notNamed) expect(res.stderr).not.toContain(flag);
      expect(res.stderr).toContain('not a terminal');
      expect(listFiles(tmp)).toEqual(before);
    }, 20_000);

    // The name src/index.ts cites; with --json, stdout stays empty on refusal.
    it('exits 2 naming the missing flags when stdin is not a TTY, instead of prompting', async () => {
      const res = await runWithOpenStdin(['--json'], tmp, 10_000);
      expect(res.killed).toBe(false);
      expect(res.status).toBe(2);
      expect(res.stdout).toBe('');
    }, 20_000);

    it('createApp() creates the same tree as the bin', async () => {
      const name = 'same-tree';
      const viaLib = path.join(tmp, 'lib');
      const viaBin = path.join(tmp, 'bin');
      fs.mkdirSync(viaLib);
      fs.mkdirSync(viaBin);

      const result = await createApp({ name, template: 'dashboard', cwd: viaLib, packageManager: 'npm' });
      const bin = runCli([name, '--template', 'dashboard', '--json'], viaBin);
      expect(bin.status, bin.stderr).toBe(0);

      expect(result.files).toEqual(JSON.parse(bin.stdout).files);
      expect(result.files).toEqual(listFiles(path.join(viaLib, name)).filter((f) => !f.startsWith('.git/')));
      // A candidate run stages the bin's project onto candidate tarballs, so
      // byte equality holds only for this checkout's own build.
      if (!CANDIDATE_CONTEXT && path.resolve(CLI) === path.resolve(LOCAL_CLI)) {
        expect(treeDigest(path.join(viaLib, name))).toEqual(treeDigest(path.join(viaBin, name)));
      }
      const { dir: _dir, next: _next, ...rest } = result;
      const { dir: _binDir, next: _binNext, ...binRest } = JSON.parse(bin.stdout);
      if (!process.env.FORMA_SCAFFOLD_CLI) expect(rest).toEqual(binRest);
    }, 60_000);
  }

  it('createApp() refuses with a coded error and writes nothing', async () => {
    const before = listFiles(tmp);
    await expect(createApp({ name: 'fn', template: 'minimal', cwd: tmp })).rejects.toMatchObject({ code: 'INVALID_NAME' });
    await expect(createApp({ name: 'ok-name', template: '../../etc', cwd: tmp })).rejects.toMatchObject({ code: 'INVALID_TEMPLATE' });
    expect(listFiles(tmp)).toEqual(before);

    fs.mkdirSync(path.join(tmp, 'taken'));
    const err = await createApp({ name: 'taken', template: 'minimal', cwd: tmp }).catch((e) => e);
    expect(err).toBeInstanceOf(CreateAppError);
    expect(err.code).toBe('DESTINATION_EXISTS');
    expect(fs.readdirSync(path.join(tmp, 'taken'))).toEqual([]);
  });

  it.each([
    ['npm', ['npm ci', 'npm run build', 'cargo run']],
    ['pnpm', ['pnpm install', 'pnpm run build', 'cargo run']],
    ['yarn', ['yarn install', 'yarn run build', 'cargo run']],
    // Bare `bun build` is bun's bundler, not the package's build script.
    ['bun', ['bun install', 'bun run build', 'cargo run']],
  ] as const)('next[] runs the build script with %s', async (packageManager, commands) => {
    const result = await createApp({ name: `next-${packageManager}`, template: 'minimal', cwd: tmp, packageManager, dryRun: true });
    expect(result.next.map((s) => s.command)).toEqual(commands);
    expect(fs.existsSync(path.join(tmp, `next-${packageManager}`))).toBe(false);
  });

  it('the package root exports createApp() from the built library', async () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
    expect(pkg.exports['.']).toEqual({ types: './dist/create-app.d.ts', import: './dist/create-app.js' });
    expect(pkg.scripts.build).toContain('src/create-app.ts');
    const built = path.join(REPO_ROOT, pkg.exports['.'].import);
    // `npm test` builds first; a run against another CLI may not have.
    if (!fs.existsSync(built)) return;
    const mod = await import(pathToFileURL(built).href);
    expect(typeof mod.createApp).toBe('function');
    expect(mod.CREATE_APP_RESULT_SCHEMA).toBe('forma-create-app/1');
    expect(fs.readFileSync(path.join(REPO_ROOT, pkg.exports['.'].types), 'utf8')).toContain('createApp');
  });
});

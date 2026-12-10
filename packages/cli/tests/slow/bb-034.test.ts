// BB-034 (bug bash stage 1 round 2, T2.2), slow suite: `forma verify full` in
// a COPY of a built app (target/ included, file times kept, as cp -a, rsync -a
// and Finder Duplicate make it) said done: yes while the binary it started
// read the ORIGINAL folder's admin/dist. cargo calls the copied binary fresh,
// and rust-embed's debug build reads the absolute folder compiled into it. A
// real BIND-101 in the copy was missed; a renamed app folder failed with
// VERIFY-003 'Frontend not built yet' beside 'build ok, dist ok'.
//
// The app keeps its own target/ here (no shared CARGO_TARGET_DIR): the defect
// needs the binary inside the folder that is copied. Needs the npm registry
// and cargo. POSIX only: the copy is `cp -Rp`, the triage's own.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifyCommand } from '../../src/commands/verify.js';
import type { VerifyData } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';

const POSIX = process.platform !== 'win32';
const keep = process.env.FORMA_CLI_SLOW_WORK;
const work = keep ? path.join(path.resolve(keep), 'bb-034') : mkdtempSync(path.join(tmpdir(), 'forma-cli-bb034-'));
let app = '';

function npm(args: string[], cwd: string): void {
  const e = {
    ...process.env,
    GIT_AUTHOR_NAME: 'forma-cli-test',
    GIT_AUTHOR_EMAIL: 'forma-cli-test@example.invalid',
    GIT_COMMITTER_NAME: 'forma-cli-test',
    GIT_COMMITTER_EMAIL: 'forma-cli-test@example.invalid',
  };
  const cli = process.env.npm_execpath;
  const r =
    cli && /\.[cm]?js$/.test(cli)
      ? spawnSync(process.execPath, [cli, ...args], { cwd, env: e, encoding: 'utf8', timeout: 300_000 })
      : spawnSync('npm', args, { cwd, env: e, encoding: 'utf8', timeout: 300_000 });
  if (r.status !== 0) throw new Error(`npm ${args.join(' ')} failed in ${cwd}: ${r.error ?? ''}\n${r.stdout}\n${r.stderr}`);
}

async function verifyFull(root: string): Promise<{ exit: number; data: VerifyData }> {
  const env: NodeJS.ProcessEnv = { ...process.env, CARGO_BUILD_JOBS: process.env.CARGO_BUILD_JOBS ?? '4' };
  // The app's own target/, and the real commands.
  delete env.CARGO_TARGET_DIR;
  delete env.FORMA_CLI_NO_EXEC;
  return verifyCommand.run({ level: 'full' }, { cwd: root, cliVersion: ownVersion(), env });
}

const codes = (data: VerifyData) => data.diagnostics.map((d) => d.code);

beforeAll(() => {
  if (!POSIX) return;
  mkdirSync(work, { recursive: true });
  for (const name of ['app', 'copy', 'moved']) rmSync(path.join(work, name), { recursive: true, force: true });
  npm(['exec', '--yes', '--', '@getforma/create-app@3.2.0', 'app', '--template', 'minimal'], work);
  npm(['ci', '--ignore-scripts', '--no-audit', '--no-fund'], path.join(work, 'app', 'admin'));
  app = realpathSync.native(path.join(work, 'app'));
}, 900_000);

afterAll(() => {
  if (!keep) rmSync(work, { recursive: true, force: true });
});

describe.skipIf(!POSIX)('verify full proves the binary was built in this folder (BB-034)', () => {
  it('a copy with times kept, then a TypeScript-only props rename: BIND-101, never done', async () => {
    const first = await verifyFull(app);
    expect(codes(first.data)).toEqual([]);
    expect(first.data.done).toBe(true);

    const copy = path.join(path.dirname(app), 'copy');
    const cp = spawnSync('cp', ['-Rp', app, copy], { encoding: 'utf8' });
    expect(cp.status, cp.stderr).toBe(0);
    const home = path.join(copy, 'admin', 'src', 'home', 'app.tsx');
    const edited = readFileSync(home, 'utf8')
      .replace(/count: number/g, 'total: number')
      .replace(/props\.count/g, 'props.total')
      .replace(/count=\{props\.total\}/g, 'total={props.total}')
      .replace(/Home\(\{ count: 0 \}\)/g, 'Home({ total: 0 })');
    expect(edited).toContain('total: number');
    writeFileSync(home, edited);

    const r = await verifyFull(copy);
    expect(r.data.done).toBe(false);
    expect(r.exit).toBe(2);
    // The binary was rebuilt in the copy, so it read the copy's dist and met the drift.
    expect(codes(r.data)).toContain('BIND-101');
    expect(r.data.info.some((l) => l.includes('built in another folder'))).toBe(true);
  }, 1_800_000);

  it('the built app folder renamed, nothing edited: done after the rebuild, not VERIFY-003', async () => {
    // The dep-info of a bin that is gone (removed before the move): cargo never rewrites it (review of #262, D65a).
    writeFileSync(path.join(app, 'target', 'debug', 'oldbin.d'), `${path.join(app, 'target', 'debug', 'oldbin')}: ${path.join(app, 'src', 'bin', 'oldbin.rs')}\n`);
    const moved = path.join(path.dirname(app), 'moved');
    renameSync(app, moved);
    expect(existsSync(app)).toBe(false);
    const r = await verifyFull(moved);
    expect(codes(r.data)).toEqual([]);
    expect(r.data.done).toBe(true);
    expect(r.exit).toBe(0);
    expect(r.data.info.filter((l) => l.includes('built in another folder'))).toHaveLength(1);

    // After the rebuild here the check finds nothing: the next run does not clean again.
    const again = await verifyFull(moved);
    expect(again.data.info.filter((l) => l.includes('built in another folder'))).toEqual([]);
    expect(again.data.done).toBe(true);
    expect(again.exit).toBe(0);
  }, 1_800_000);
});

// What the tests of forma add share: apps from the pinned create-app@3.2.0
// (offline), so the shapes are the published templates', and a run of the
// shell door.

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll } from 'vitest';
import { run } from '../src/cli.js';
import { createAppBin } from '../src/commands/new.js';
import { CliRefusal, UsageError } from '../src/core/codes.js';
import { install } from './fixtures.js';

const work = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'forma-cli-add-')));
afterAll(() => rmSync(work, { recursive: true, force: true }));

let count = 0;
/** An app of a template, with what the version gate reads of an install (CLI-003). */
export function scaffold(template: 'minimal' | 'native-router' | 'dashboard'): string {
  const parent = path.join(work, String(count++));
  mkdirSync(parent);
  const r = spawnSync(process.execPath, [createAppBin(), 'app', '--template', template], {
    cwd: parent,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'forma-cli-test',
      GIT_AUTHOR_EMAIL: 'forma-cli-test@example.invalid',
      GIT_COMMITTER_NAME: 'forma-cli-test',
      GIT_COMMITTER_EMAIL: 'forma-cli-test@example.invalid',
    },
    encoding: 'utf8',
    timeout: 60_000,
  });
  if (r.status !== 0) throw new Error(`create-app failed: ${r.stderr}`);
  const root = path.join(parent, 'app');
  install(path.join(root, 'admin'), { core: '3.2.0', build: '3.2.0' });
  return root;
}

export async function forma(cwd: string, argv: string[]): Promise<{ exit: number; out: string; err: string }> {
  let out = '';
  let err = '';
  const exit = await run(argv, { cwd, reexec: false, stdout: { write: (c: string) => (out += c) }, stderr: { write: (c: string) => (err += c) } });
  return { exit, out, err };
}

export const read = (root: string, rel: string) => readFileSync(path.join(root, rel), 'utf8');
export async function refusal(fn: () => unknown): Promise<CliRefusal | UsageError> {
  try {
    await fn();
  } catch (err) {
    if (err instanceof CliRefusal || err instanceof UsageError) return err;
    throw err;
  }
  throw new Error('expected a refusal');
}

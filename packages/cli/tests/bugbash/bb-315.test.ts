// BB-315 (3.2.8 bug hunt, round 1, A.4): create-app makes each app a Git
// repository of its own. Inside another one that was not said: git add there
// takes the app for an embedded repository, the commit holds none of its files,
// and a clone has an empty folder. forma new deletes nothing and runs no git: a
// step says it, and what to delete for an app that is to be part of the outer
// one. Tried with git 2.50: with the app's .git gone before the first git add,
// the clone has every file.

import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NewData } from '../../src/commands/new.js';
import { tempDir, write } from '../fixtures.js';
import { forma } from '../scaffold-app.js';

afterEach(() => vi.unstubAllEnvs());

const STEP =
  "create-app made web/ a Git repository of its own, and it stands inside another one. A commit in the outer one holds none of the app's files. If the app is to be part of it, delete web/.git before you add the app there.";
const made = async (cwd: string): Promise<NewData> => JSON.parse((await forma(cwd, ['new', 'web', '--template', 'minimal', '--json'])).out);

/** An empty folder below one where `name` stands. */
function below(name: string | null): string {
  const outer = tempDir();
  if (name !== null) write(path.join(outer, name), 'ref: refs/heads/main\n');
  const cwd = path.join(outer, 'code', 'apps');
  mkdirSync(cwd, { recursive: true });
  return cwd;
}

describe('BB-315: forma new inside another Git repository', () => {
  it.each([
    ['a repository', '.git/HEAD'],
    ["a worktree or a submodule, whose .git is a file", '.git'],
  ])('below %s: one step says so, and nothing is deleted', async (_name, file) => {
    const cwd = below(file);
    const { steps } = await made(cwd);
    expect(steps.filter((step) => /\bGit\b/.test(step))).toEqual([STEP]);
    // The first verification stays last.
    expect(steps.at(-1)).toContain('first verification');
    expect(existsSync(path.join(cwd, 'web', '.git', 'HEAD'))).toBe(true);
  });

  it('in the folder of the repository itself, in the text form', async () => {
    const cwd = tempDir();
    write(path.join(cwd, '.git', 'HEAD'), 'ref: refs/heads/main\n');
    expect((await forma(cwd, ['new', 'web', '--template', 'dashboard'])).out).toContain(`\nstep: ${STEP}\n`);
  });

  it('control: no other repository around it, or none of its own, since there is no git', async () => {
    for (const around of [null, '.git/description']) expect(JSON.stringify((await made(below(around))).steps)).not.toMatch(/\bGit\b/);
    vi.stubEnv('PATH', tempDir());
    vi.stubEnv('Path', tempDir());
    const cwd = below('.git/HEAD');
    expect(JSON.stringify((await made(cwd)).steps)).not.toMatch(/\bGit\b/);
    expect(existsSync(path.join(cwd, 'web', '.git'))).toBe(false);
  });
});

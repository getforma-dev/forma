import { renameSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { infoCommand } from '../../src/commands/info.js';
import { verifyCommand } from '../../src/commands/verify.js';
import { knowledgeVersionFor } from '../../src/core/knowledge.js';
import { findProject, npmLine, npxLine } from '../../src/core/project.js';
import { install, makeStack, makeTsOnly, tempDir, write } from '../fixtures.js';

const cliVersion = '3.2.1';
const info = (cwd: string) => infoCommand.run({}, { cwd, cliVersion });

it('targets the admin lock even when the calling stack root is also an installed npm project', async () => {
  const cwd = makeStack(tempDir(), { core: '3.2.0' });
  const dir = path.join(cwd, 'admin');
  write(path.join(dir, 'package-lock.json'), '{"lockfileVersion":3}');
  write(path.join(cwd, 'package.json'), '{"name":"handbook"}');
  write(path.join(cwd, 'package-lock.json'), '{"lockfileVersion":3}');
  const ctx = { cwd, cliVersion };
  const refusal = { code: 'CLI-003', next: ['npm --prefix admin ci'], detail: { dir } };
  await expect(async () => info(cwd)).rejects.toMatchObject(refusal);
  await expect(async () => checkCommand.run({}, ctx)).rejects.toMatchObject(refusal);
  await expect(async () => verifyCommand.run({ level: 'full' }, ctx)).rejects.toMatchObject(refusal);
  await expect(async () => knowledgeVersionFor(cwd, cliVersion)).rejects.toMatchObject(refusal);
});

it('installs in admin when a nested npm project has its own lock and admin has none', async () => {
  const root = makeStack(tempDir(), {});
  const dir = path.join(root, 'admin');
  const cwd = path.join(dir, 'examples', 'desk notes');
  write(path.join(cwd, 'package.json'), '{"name":"desk-notes"}');
  write(path.join(cwd, 'package-lock.json'), '{"lockfileVersion":3}');
  await expect(async () => info(cwd)).rejects.toMatchObject({ next: ['npm --prefix ../.. install'], detail: { dir } });
  await expect(async () => info(dir)).rejects.toMatchObject({ next: ['npm install'], detail: { dir } });
});

it('lets npm find the install folder from an ordinary directory inside it', async () => {
  const root = makeStack(tempDir(), {});
  const dir = path.join(root, 'admin');
  write(path.join(dir, 'package-lock.json'), '{"lockfileVersion":3}');
  const cwd = path.join(dir, 'src');
  write(path.join(cwd, 'page.ts'), '');
  await expect(async () => info(cwd)).rejects.toMatchObject({ next: ['npm ci'], detail: { dir } });
});

it('targets a TS-only app from an npm project nested in its source', async () => {
  const dir = makeTsOnly(tempDir(), {});
  const cwd = path.join(dir, 'tools', 'calendar');
  write(path.join(cwd, 'package.json'), '{"name":"calendar"}');
  await expect(async () => info(cwd)).rejects.toMatchObject({ next: ['npm --prefix ../.. install'], detail: { dir } });
});

it('targets an unfinished install in admin from the Rust source directory', async () => {
  const root = makeStack(tempDir());
  const dir = path.join(root, 'admin');
  write(path.join(dir, 'node_modules/@getforma/build/package.json'), '{"version":"3.2.0","main":"dist/index.js"}');
  const cwd = path.join(root, 'src');
  write(path.join(cwd, 'main.rs'), '');
  await expect(async () => info(cwd)).rejects.toMatchObject({ next: ['npm --prefix ../admin install'], detail: { dir } });
});

it('keeps the workspace-specific install in admin instead of changing the workspace root', async () => {
  const root = makeStack(tempDir(), {});
  install(root, { core: '3.2.0', build: '3.2.0' });
  const dir = path.join(root, 'admin');
  await expect(async () => info(root)).rejects.toMatchObject({ next: ['npm --prefix admin install --no-workspaces'], detail: { dir } });
  await expect(async () => info(dir)).rejects.toMatchObject({ next: ['npm install --no-workspaces'], detail: { dir } });
});

it('uses the real linked frontend from the frontend itself and its package subdirectories (BB-194)', async () => {
  const base = tempDir();
  const root = makeStack(path.join(base, 'backend'), {});
  const admin = path.join(root, 'admin');
  const frontend = path.join(base, 'Frontend desk');
  renameSync(admin, frontend);
  symlinkSync(frontend, admin, process.platform === 'win32' ? 'junction' : 'dir');
  write(path.join(frontend, 'package-lock.json'), '{"lockfileVersion":3}');
  const nested = path.join(frontend, 'deep', 'Notes pkg');
  write(path.join(nested, 'package.json'), '{"name":"notes"}');

  for (const cwd of [frontend, admin]) {
    await expect(async () => info(cwd)).rejects.toMatchObject({ next: ['npm ci'], detail: { dir: admin } });
  }
  await expect(async () => info(nested)).rejects.toMatchObject({ next: ['npm --prefix ../.. ci'], detail: { dir: admin } });
  await expect(async () => info(root)).rejects.toMatchObject({ next: ['npm --prefix admin ci'], detail: { dir: admin } });
  const project = findProject(nested);
  expect(npmLine(project, nested, 'run build:ssr')).toBe('npm --prefix ../.. run build:ssr');
  expect(npxLine(project, nested, 'info')).toBe('cd ../.. && npx --offline --no-install @getforma/cli info');
});

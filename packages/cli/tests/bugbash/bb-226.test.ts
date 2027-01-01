import { spawnSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, it } from 'vitest';
import { compilerWorker } from '../../src/core/compiler-host.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir, write } from '../fixtures.js';
import { installCli, mcpChild } from './r3-fixtures.js';

function interrupted() {
  const app = makeCheckApp(tempDir());
  const admin = path.join(app, 'admin');
  installCli(app);
  const cli = path.join(admin, 'node_modules', '@getforma', 'cli');
  const file = path.join(cli, 'dist', 'compiler-worker.js');
  const original = readFileSync(file);
  rmSync(file);
  write(path.join(admin, 'package-lock.json'), '{"lockfileVersion":3}');
  return { app, cli, file, original };
}

it('repairs the missing installed compiler worker from the calling folder with dev dependencies included', () => {
  const { app, cli } = interrupted();
  const nested = path.join(app, 'admin', 'src', 'home');
  for (const [cwd, folder] of [[app, 'admin'], [nested, '../..']]) {
    const result = spawnSync(process.execPath, [path.join(cli, 'bin', 'forma.js'), 'check', '--json'], {
      cwd, encoding: 'utf8', env: { ...process.env, NODE_ENV: 'production' },
    });
    expect(result.status, result.stderr).toBe(3);
    expect(JSON.parse(result.stdout)).toMatchObject({ code: 'CLI-003', next: [`npm --prefix "${folder}" ci --include=dev`] });
  }
});

it('refuses concurrent MCP checks and loads the restored compiler worker in the same session', async () => {
  const { app, file, original } = interrupted();
  const mcp = await mcpChild(app);
  try {
    const check = () => mcp.call('check', { noTypes: true });
    for (const answer of await Promise.all([check(), check()])) {
      expect(answer).toMatchObject({ isError: true, structuredContent: { code: 'CLI-003', next: ['npm --prefix "admin" ci --include=dev'] } });
    }
    writeFileSync(file, original);
    expect((await check()).structuredContent).toMatchObject({ ok: true, layers: { compiler: 'ran' } });
  } finally {
    expect(await mcp.close()).toBe(0);
  }
}, 30_000);

// FORMA-586: the worker's request for one file's transform is gone; the bundle of the pages is asked of it in its place.
it('distinguishes a missing bundle worker from a loaded worker that loses an application module', async () => {
  const root = tempDir();
  const file = path.join(root, 'worker.mjs');
  const worker = compilerWorker({ file: pathToFileURL(file) });
  const bundle = () => worker.bundle({ npmDir: root, root, entries: [path.join(root, 'src.ts')] });
  try {
    await expect(bundle()).rejects.toMatchObject({ code: 'CLI-003', message: expect.stringContaining('@getforma/cli') });
    write(file, "import { parentPort } from 'node:worker_threads';\nparentPort.on('message', () => import('./missing-app-module.mjs'));\n");
    await expect(bundle()).resolves.toEqual({ kind: 'none', why: 'service' });
  } finally {
    await worker.close();
  }
});

// The official client is a development tool. It is pinned, and it reaches nobody who uses our packages.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = new URL('../../', import.meta.url);
const read = path => readFileSync(new URL(path, ROOT), 'utf8');
const NAME = '@ag-ui/client';

test('the pin is the one the weekly upstream report follows', () => {
  const { version } = JSON.parse(read('scripts/agent-ui-packages.json')).find(({ name }) => name === NAME);
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.deepEqual(JSON.parse(read('e2e/agent-ui/package.json')).dependencies, { [NAME]: version });
  const { packages } = JSON.parse(read('e2e/agent-ui/package-lock.json'));
  const installed = JSON.parse(read(`e2e/agent-ui/node_modules/${NAME}/package.json`));
  assert.deepEqual([packages[`node_modules/${NAME}`].version, installed.version], [version, version]);
});

test('no published package and no root install contains the official client', () => {
  assert(!read('package-lock.json').includes('"node_modules/@ag-ui/'), 'the root lockfile');
  for (const folder of ['packages/ag-ui', 'packages/a2ui']) {
    const [{ files }] = JSON.parse(execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: fileURLToPath(new URL(folder, ROOT)), encoding: 'utf8' }));
    assert(files.some(({ path }) => path === 'package.json') && files.some(({ path }) => path === 'dist/index.js'), folder);
    for (const { path } of files) assert(!read(`${folder}/${path}`).includes(NAME), `${folder}/${path}`);
  }
});

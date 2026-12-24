// The round trip of a page tool that packages/ag-ui holds against a scripted agent, held against our server.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { text } from 'node:stream/consumers';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { startServer } from './server.mjs';

const path = file => fileURLToPath(new URL(file, import.meta.url));

test('the page-tool round trip of the reader holds against the Rust server', async () => {
  const server = await startServer();
  try {
    const child = spawn(process.execPath, [path('../../node_modules/vitest/vitest.mjs'), 'run', '--root', path('./round-trip'), '--reporter', 'json'],
      { env: { ...process.env, AGENT_ORIGIN: server.origin }, stdio: ['ignore', 'pipe', 'inherit'] });
    const report = JSON.parse(await text(child.stdout));
    const failures = report.testResults.flatMap(file => [file.message, ...file.assertionResults.flatMap(each => each.failureMessages)]).filter(Boolean);
    assert.deepEqual(failures, []);
    assert.deepEqual([report.numPassedTests, report.numTotalTests], [3, 3]);
  } finally {
    await server.stop();
  }
});

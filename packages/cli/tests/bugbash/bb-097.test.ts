// BB-097 (bug bash round 4, E.2): with NODE_USE_ENV_PROXY=1, as a sandbox that
// reaches the network through a proxy sets it, Node sent verify's own requests
// to 127.0.0.1 through that proxy, which refuses them: VERIFY-004 on every
// page of a healthy app. The proxy variables only: a global dispatcher that a
// preload sets still carries the requests (verify.test.ts holds them to the
// global fetch).

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { VerifyData } from '../../src/core/render.js';
import { verifyEnv } from './r3-verify-app.js';
import { listens, serverApp, verifyServer } from './r4-verify-app.js';

const BIN = fileURLToPath(new URL('../../bin/forma.js', import.meta.url));

/** forma verify full --json, as a process of its own: Node reads the proxy variables when it starts. */
async function verifyBehindProxy(noProxy: NodeJS.ProcessEnv): Promise<{ data: VerifyData; proxied: string[] }> {
  const proxied: string[] = [];
  const proxy = createServer((req, res) => {
    proxied.push(`${req.method} ${req.url}`);
    res.writeHead(403).end();
  });
  proxy.on('connect', (req, socket) => {
    proxied.push(`CONNECT ${req.url}`);
    socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
  });
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  try {
    const app = serverApp(listens("res.end('ok');"), ['/', '/about']);
    const url = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
    const env: NodeJS.ProcessEnv = { ...verifyEnv(app.bin), NODE_USE_ENV_PROXY: '1', HTTP_PROXY: url, HTTPS_PROXY: url };
    for (const name of ['NO_PROXY', 'no_proxy', 'http_proxy', 'https_proxy']) delete env[name];
    const child = spawn(process.execPath, [BIN, 'verify', 'full', '--json'], { cwd: path.join(app.root, 'admin'), env: { ...env, ...noProxy }, stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', (chunk) => (out += chunk));
    await once(child, 'close');
    return { data: JSON.parse(out) as VerifyData, proxied };
  } finally {
    proxy.close();
  }
}

describe.skipIf(process.platform === 'win32')('BB-097: the loopback requests never go through a proxy', () => {
  for (const [what, noProxy] of [
    ['with no NO_PROXY', {}],
    ['with a NO_PROXY for other hosts', { NO_PROXY: 'example.com' }],
  ] as const) {
    it(what, async () => {
      const { data, proxied } = await verifyBehindProxy(noProxy);
      expect(proxied).toEqual([]);
      expect(data.diagnostics).toEqual([]);
      expect(data.steps.pages).toBe('ok');
    }, 60_000);
  }

  it("the caller's own NO_PROXY is as it was after the requests", async () => {
    const before = { ...process.env };
    await verifyServer(listens("res.end('ok');"));
    expect({ ...process.env }).toEqual(before);
  }, 60_000);
});

// BB-094 (bug bash round 4, A.8): in a sandbox that refuses the network the
// build script's local pipe (tsx) fails with `listen EPERM`, or verify's own
// GETs fail with `connect EPERM`. Both were the app's fault: VERIFY-001, or
// VERIFY-004 on every healthy page. It is CLI-010, exit 3, with a next line
// that asks for a run outside the sandbox.

import { Socket } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { listens, verifyServer } from './r4-verify-app.js';
import { stackApp, verify } from './r3-verify-app.js';

const next = (level: string) => `Run forma verify ${level} again outside the sandbox (with approval): it builds the app, compiles it and requests its pages on 127.0.0.1`;

afterEach(() => {
  vi.restoreAllMocks();
});

describe('BB-094: a sandbox that refuses local connections is CLI-010', () => {
  for (const refusal of ['listen EPERM', 'listen EACCES', 'connect EPERM', 'connect EACCES']) {
    it(`the frontend build fails with ${refusal}`, async () => {
      const r = await verify(stackApp(`console.error('node:net:1\\n    throw er;\\n\\nError: ${refusal}: operation not permitted /tmp/tsx-501/97759.pipe\\n    at Server.listen (node:net:1:1)');\nprocess.exit(1);\n`), 'build');
      expect(r.data.diagnostics.map((d) => [d.code, d.layer, d.message])).toEqual([['CLI-010', 'build', `this sandbox refuses local connections (${refusal})`]]);
      expect(r.data.steps).toEqual({ build: 'failed' });
      expect(r.data.next).toEqual([next('build')]);
      expect(r.exit).toBe(3);
    }, 60_000);
  }

  it("the finding's fix is the sandbox's, not cargo fetch's; another CLI-010 keeps its own", async () => {
    const r = await verify(stackApp("console.error('Error: listen EPERM: operation not permitted /tmp/tsx-501/97759.pipe');\nprocess.exit(1);\n"), 'build');
    expect(r.data.diagnostics[0].fix).toBe('Run forma verify outside the sandbox (with approval), or let it listen and connect on this machine (127.0.0.1); nothing in the app needs a change.');
    const npm = await verify(stackApp("console.error('npm error code E403');\nprocess.exit(1);\n"), 'build');
    expect(npm.data.diagnostics.map((d) => d.code)).toEqual(['CLI-010']);
    expect(npm.data.diagnostics[0].fix).toContain('cargo fetch --locked');
  }, 60_000);

  it.skipIf(process.platform === 'win32')("verify's own requests are refused: no VERIFY-004", async () => {
    vi.spyOn(Socket.prototype, 'connect').mockImplementation(function (this: Socket) {
      const err = Object.assign(new Error('connect EPERM 127.0.0.1:1 - Local (0.0.0.0:0)'), { code: 'EPERM', syscall: 'connect' });
      process.nextTick(() => this.destroy(err));
      return this;
    });
    const r = await verifyServer(listens("res.end('ok');"), ['/', '/about']);
    expect(r.data.diagnostics.map((d) => [d.code, d.layer, d.message])).toEqual([['CLI-010', 'serve', 'this sandbox refuses local connections (connect EPERM)']]);
    expect(r.data.diagnostics[0].fix).toContain('outside the sandbox');
    expect(r.data.steps).toMatchObject({ bind: 'ok', pages: 'failed' });
    expect(r.data.next).toEqual([next('full')]);
    expect(r.exit).toBe(3);
  }, 60_000);
});

// BB-090 (bug bash round 4, A.2): a server that dies while verify requests
// pages (a stack overflow, an abort, process::exit in a handler) was reported
// as VERIFY-004 on every later page, healthy ones too, and no line said the
// server had exited. Now: one VERIFY-003 that names the route, and no
// VERIFY-004 for it or a later one.

import { describe, expect, it } from 'vitest';
import { listens, verifyServer } from './r4-verify-app.js';

const codes = (r: Awaited<ReturnType<typeof verifyServer>>) => r.data.diagnostics.map((d) => `${d.code} ${d.route ?? ''}`.trim());

describe.skipIf(process.platform === 'win32')('BB-090: a server that dies while verify requests pages', () => {
  it('is one VERIFY-003 naming the route and the cause; an earlier VERIFY-004 and a RENDER finding stay', async () => {
    const r = await verifyServer(
      listens(`if (req.url === '/bad') { res.statusCode = 500; return res.end(); }
if (req.url !== '/dies') return res.end('ok');
console.log('2026-12-11T04:00:00.000000Z ERROR app: RENDER-404 route /dies props count: Vec needs an array declared type');
process.stderr.write('\\nfatal runtime error: stack overflow\\n', () => process.kill(process.pid, 'SIGKILL'));`),
      ['/', '/bad', '/dies', '/about', '/healthy'],
    );
    expect(codes(r).sort()).toEqual(['RENDER-404 /dies', 'VERIFY-003', 'VERIFY-004 /bad']);
    const died = r.data.diagnostics.find((d) => d.code === 'VERIFY-003');
    expect(died?.message).toBe('the server exited with SIGKILL while verify requested /dies: fatal runtime error: stack overflow');
    // The title is true of a server that listened.
    expect(died?.title).not.toContain('before it listened');
    expect(r.data.steps).toMatchObject({ bind: 'ok', pages: 'failed' });
    expect(r.exit).toBe(2);
  }, 60_000);

  it('one that exits after it answered the last page is the same', async () => {
    const r = await verifyServer(listens("res.end('ok', () => setTimeout(() => process.exit(3), 20));"));
    expect(codes(r)).toEqual(['VERIFY-003']);
    expect(r.data.diagnostics[0].message).toMatch(/^the server exited with 3 while verify requested \//);
    expect(r.data.steps.pages).toBe('failed');
    expect(r.data.done).toBe(false);
  }, 60_000);

  it('a connection that fails while the process lives is VERIFY-004, as before', async () => {
    const r = await verifyServer(listens("if (req.url === '/') return req.socket.destroy();\nres.end('ok');"), ['/', '/about']);
    expect(codes(r)).toEqual(['VERIFY-004 /']);
  }, 60_000);
});

// BB-125 (bug bash round 5): for BIND-110, whose answer lists every unbound
// page, verify's next line said that one run shows one page.

import { describe, expect, it } from 'vitest';
import { serveOutcome, VERIFY_NEXT, type RunState } from '../../src/commands/verify.js';

const unbound = (route: string) => `BIND-110 route ${route} props <root>: SSR module x.ir has no verified handler; bind it before opening the listener`;
const load = (route: string) => `route ${route}: IR file x.ir: LOAD-102 the file is not there`;
const bind = (route: string, prop: string) => `BIND-101 route ${route} props ${prop}: TypeScript declares it, but Rust has no such field`;

/** The routes named and the next lines of a server that printed this and exited. */
function stopped(...stderr: string[]): { routes: Array<string | undefined>; next: string[] } {
  const st: RunState = { diagnostics: [], info: [], steps: {}, next: [] };
  serveOutcome({ url: null, loopback: false, exitedEarly: true, exitCode: 1, stdout: '', stderr: `${stderr.join('\n')}\n`, findings: [], pages: 0 }, { manifest: null, config: null, root: '/work/app' }, () => null, st);
  return { routes: st.diagnostics.map((d) => d.route), next: st.next };
}

describe('BB-125: the next line of a server that stopped at start', () => {
  it('is the plain one when the answer lists every page', () => {
    const plain = [VERIFY_NEXT.fixThenVerify('full', false)];
    expect(stopped(unbound('/blog'), unbound('/about'))).toEqual({ routes: ['/blog', '/about'], next: plain });
    expect(stopped(unbound('/blog')).next).toEqual(plain);
    expect(stopped(load('/'), load('/about'))).toEqual({ routes: ['/', '/about'], next: plain });
    expect(stopped(bind('/', 'a'), load('/about')).next).toEqual(plain);
  });

  it('sends to a file:line only where a finding has one (BB-129)', () => {
    const placed = 'BIND-101 route / props count: TypeScript declares it, but Rust has no such field; TypeScript src/home/app.tsx:3:26; Rust src/main.rs:17:10';
    expect(stopped(placed, load('/about')).next).toEqual([VERIFY_NEXT.fixThenVerify('full', true)]);
    expect(VERIFY_NEXT.fixThenVerify('full', false)).not.toContain('file:line');
  });

  it('says that one run shows one page when the answer names one', () => {
    expect(stopped(bind('/', 'a'), bind('/', 'b'))).toEqual({ routes: ['/', '/'], next: [VERIFY_NEXT.onePage] });
    expect(stopped(load('/')).next).toEqual([VERIFY_NEXT.onePage]);
  });
});

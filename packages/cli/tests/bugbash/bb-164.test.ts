// BB-164 (bug bash round 6, C.4 and E.2): axum matches the percent-encoded
// form of a route, so an app whose build.ts says /école and whose main.rs says
// /%C3%A9cole works, and `forma info` said "route not in main.rs". Two routes
// are the same when they are the same address, whichever way it is written.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { pageStruct, routeRegistered, scanRust } from '../../src/core/rust-scan.js';
import { makeStack, tempDir, write } from '../fixtures.js';

function scan(main: string) {
  const root = makeStack(tempDir());
  write(path.join(root, 'src', 'main.rs'), main);
  return scanRust(root);
}
const scanOf = (route: string) => scan(`fn main() { Router::new().route("${route}", get(h)); }\n`);

describe('BB-164: two spellings of one address are one route', () => {
  it.each([
    ['/école', '/%C3%A9cole'],
    ['/%C3%A9cole', '/école'],
    ['/école', '/%c3%a9cole'],
    ['/école', '/école'],
    ['/a b', '/a%20b'],
    ['/é/{id}', '/%C3%A9/{person_id}'],
    // A malformed escape stays as written, and the rest of the route is read.
    ['/100%/é', '/100%/%C3%A9'],
    ['/%E9cole', '/%E9cole'],
  ])('%s is %s', (route, inRust) => {
    expect(routeRegistered(scanOf(inRust), route)).toBe(true);
  });

  it.each([
    ['/école', '/%E9cole'],
    ['/école', '/%C3%A8cole'],
    ['/100%', '/100'],
    // An encoded slash is no slash.
    ['/a/b', '/a%2Fb'],
  ])('%s is not %s', (route, inRust) => {
    expect(routeRegistered(scanOf(inRust), route)).toBe(false);
  });

  it("a bind at the route is the page's", () => {
    const s = scan('#[derive(PageProps)]\nstruct School {}\nfn main() { pages.bind::<School>("/%C3%A9cole"); }\n');
    expect(pageStruct(s, 'school', ['/école'])).toMatchObject({ name: 'School' });
  });
});

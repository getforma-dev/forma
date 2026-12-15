// BB-163 (bug bash round 6, A.9 and C.4): a route that main.rs adds in a way
// the scan does not read (axum-extra's typed routes and route_with_tsr,
// utoipa's .routes, aide's .api_route) was "route not in main.rs", for a page
// that verify full requested and got. Such a call makes the route list
// incomplete, as .nest and .merge do: the note is "unknown" (D71(f)).

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { routeRegistered, scanRust } from '../../src/core/rust-scan.js';
import { makeStack, tempDir, write } from '../fixtures.js';

function scan(call: string) {
  const root = makeStack(tempDir());
  write(path.join(root, 'src', 'main.rs'), `fn main() {\n    Router::new().route("/", get(home))\n        ${call};\n}\n`);
  return scanRust(root);
}

describe('BB-163: a way of adding routes that the scan does not read leaves the list incomplete', () => {
  it.each([
    ['.typed_get(about)', 'typed_get'],
    ['.typed_post( save )', 'typed_post'],
    ['.route_with_tsr("/about", get(about))', 'route_with_tsr'],
    ['.routes(routes!(about))', 'routes'],
    ['.api_route("/about", get(about))', 'api_route'],
  ])('%s', (call, method) => {
    const s = scan(call);
    expect(routeRegistered(s, '/about')).toBe('unknown');
    expect(routeRegistered(s, '/')).toBe(true);
    expect(s.unknown).toEqual([`.${method}( at src/main.rs:3 may serve routes the scan does not list`]);
  });

  // The headers crate reads a typed header with the same names, and a manifest has routes: neither adds one.
  it.each(['.typed_get()', '.typed_get::<Host>()', '.typed_insert(host)', '.routes()', '.routes.get("/")'])('control: %s adds no route', (call) => {
    const s = scan(call);
    expect(routeRegistered(s, '/about')).toBe(false);
    expect(s.unknown).toEqual([]);
  });
});

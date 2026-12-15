// BB-183 (bug bash round 7, C.1): info said "route not in main.rs" of a page
// that main.rs serves through an axum parameter or catch-all route
// (`/docs/{page}`, `/{*path}`), because routes were compared for equality
// only. Such a route may serve the address: the handler decides, so the
// answer is "unknown", never false.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { routeRegistered, scanRust } from '../../src/core/rust-scan.js';
import { makeStack, tempDir, write } from '../fixtures.js';

function scanOf(route: string) {
  const root = makeStack(tempDir());
  write(path.join(root, 'src', 'main.rs'), `fn main() { Router::new().route("${route}", get(h)); }\n`);
  return scanRust(root);
}

describe('BB-183: a route that a pattern may serve is unknown', () => {
  it.each([
    ['/people/{id}', '/people/{*rest}'],
    ['/teams/{id}/edit', '/{area}/support/edit'],
    ['/docs/about', '/docs/{page}'],
    ['/docs/about', '/docs/:page'],
    ['/docs/about', '/{*path}'],
    ['/docs/about/team', '/docs/{*rest}'],
    ['/docs/about', '/*rest'],
    ['/a/b/c', '/{x}/b/{y}'],
  ])('%s under %s', (route, inRust) => {
    expect(routeRegistered(scanOf(inRust), route)).toBe('unknown');
  });

  it.each([
    ['/docs', '/docs/{page}'],
    ['/docs/about/team', '/docs/{page}'],
    ['/blog/about', '/docs/{page}'],
    ['/blog/{id}/edit', '/docs/{*path}'],
    ['/pages/{id}/edit', '/pages/{id}/archive'],
    ['/', '/{*path}'],
  ])('%s is not %s', (route, inRust) => {
    expect(routeRegistered(scanOf(inRust), route)).toBe(false);
  });

  it('an equal shape is still true', () => {
    expect(routeRegistered(scanOf('/docs/{page}'), '/docs/{slug}')).toBe(true);
  });
});

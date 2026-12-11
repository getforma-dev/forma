// BB-142 (bug bash round 5, D.10): build.ts and main.rs may give a route's
// parameter different names; axum serves both as one route. `forma info` said
// "route not in main.rs", and adding the route made the server panic.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { infoCommand, type InfoData } from '../../src/commands/info.js';
import { pageStruct, routeRegistered, scanRust, type RustScan } from '../../src/core/rust-scan.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeStack, tempDir, write } from '../fixtures.js';

function app(main: string): string {
  const root = makeStack(tempDir());
  write(path.join(root, 'src', 'main.rs'), main);
  return root;
}
const scanOf = (route: string): RustScan => scanRust(app(`fn main() { Router::new().route("${route}", get(h)); }\n`));

const SAME: Array<[string, string]> = [
  ['/people/{id}', '/people/{person_id}'],
  ['/people/:id', '/people/{person_id}'],
  ['/people/{id}', '/people/:person_id'],
  ['/a/{x}/b/{y}', '/a/{y}/b/{x}'],
  ['/files/{*path}', '/files/{*rest}'],
];
const OTHER: Array<[string, string]> = [
  ['/people/{id}', '/people'],
  ['/people/{id}', '/people/id'],
  ['/people/{id}', '/people/{id}/edit'],
  ['/people/{id}', '/people/{*id}'],
  ['/people/{id}', '/users/{id}'],
  ['/a:b', '/a:c'],
];

describe("routes that differ only in a parameter's name are the same (BB-142)", () => {
  it.each(SAME)('%s is %s', (route, inRust) => {
    expect(routeRegistered(scanOf(inRust), route)).toBe(true);
  });

  it.each(OTHER)('%s is not %s', (route, inRust) => {
    expect(routeRegistered(scanOf(inRust), route)).toBe(false);
  });

  it('a bind at the route is the page\'s', () => {
    const root = app('#[derive(PageProps)]\nstruct Person { id: u32 }\nfn main() { pages.bind::<Person>("/people/{person_id}"); Router::new().route("/people/{person_id}", get(h)); }\n');
    expect(pageStruct(scanRust(root), 'person', ['/people/:id'])).toMatchObject({ name: 'Person' });
    write(
      path.join(root, 'admin', 'build.ts'),
      "import { build } from '@getforma/build';\nawait build({ ssr: true, entryPoints: [{ entry: 'src/p/app.tsx', outfile: 'person.js' }], routes: { '/people/{id}': { js: ['person'], css: [] } } });\n",
    );
    const { data } = infoCommand.run({}, { cwd: root, cliVersion: ownVersion() }) as { data: InfoData };
    expect(data.pages?.[0]).toMatchObject({ route: '/people/{id}', rust_route: true, rust_struct: { name: 'Person' } });
  });
});

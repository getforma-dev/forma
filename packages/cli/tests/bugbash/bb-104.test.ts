// BB-104 (bug bash stage 1 round 4, B.5): forma-server's Pages::bind takes a
// route as well as a page name ("accepts an exact route or an unambiguous
// logical page alias"), and info said "rust none" for a page bound by its
// route. The page of a route is the first name in its `js`: the one whose
// module the build ties to it (packages/build/src/manifest.ts).

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { infoCommand, type InfoData } from '../../src/commands/info.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeStack, tempDir, write } from '../fixtures.js';

const ROUTES = "{ '/': { js: ['home', 'extra'], css: [] }, '/about': { js: ['about'], css: [] }, '/about-us': { js: ['about'], css: [] } }";
const HEAD = "import { build } from '@getforma/build';\nimport { shared } from './shared.js';\n";
const buildTs = (routes = ROUTES) => `${HEAD}await build({
  ssr: true,
  entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }, { entry: 'src/extra/app.tsx', outfile: 'extra.js' }, { entry: 'src/about/app.tsx', outfile: 'about.js' }],
  routes: ${routes},
});
`;
const STRUCTS = '#[derive(PageProps)]\nstruct HomeProps { count: u32 }\n#[derive(PageProps)]\nstruct AboutProps {}\n';

/** Each page's struct as info shows it, for these binds. */
function structs(binds: string, build = buildTs()): Record<string, unknown> {
  const root = makeStack(tempDir());
  write(path.join(root, 'admin', 'build.ts'), build);
  write(path.join(root, 'src', 'main.rs'), `${STRUCTS}fn main() { ${binds} }\n`);
  const { data } = infoCommand.run({}, { cwd: root, cliVersion: ownVersion() }) as { data: InfoData };
  return Object.fromEntries((data.pages ?? []).map((p) => [p.name, p.rust_struct === null || p.rust_struct === 'unknown' ? p.rust_struct : p.rust_struct.name]));
}

describe('BB-104: a page bound by its route', () => {
  it('bind::<T>("/about") binds the page of that route, and only that one', () => {
    expect(structs('pages.bind::<HomeProps>("/"); pages.bind::<AboutProps>("/about");')).toEqual({ home: 'HomeProps', extra: null, about: 'AboutProps' });
  });

  it('a page at two routes, bound at each: one struct when both name it, unknown when they differ', () => {
    expect(structs('pages.bind::<AboutProps>("/about"); pages.bind::<AboutProps>("/about-us");').about).toBe('AboutProps');
    expect(structs('pages.bind::<AboutProps>("/about"); pages.bind::<HomeProps>("/about-us");').about).toBe('unknown');
  });

  it('bind_with, with its limits, binds as bind does', () => {
    expect(structs('pages.bind_with::<HomeProps>("home", Limits::default()); pages.bind_with::<AboutProps>("/about", limits);')).toEqual({ home: 'HomeProps', extra: null, about: 'AboutProps' });
  });

  it('routes that could not all be read: a bind at a route they do not list may be any page, so no page is "none"', () => {
    expect(structs('pages.bind::<AboutProps>("/about");', buildTs('{ ...shared }'))).toEqual({ home: 'unknown', extra: 'unknown', about: 'unknown' });
  });

  it('control: a page bound by its name, and a page not bound', () => {
    expect(structs('pages.bind::<HomeProps>("home");')).toEqual({ home: 'HomeProps', extra: null, about: null });
  });
});

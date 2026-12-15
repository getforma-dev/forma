// FORMA-397: forma info gives a native-router app's pages one label whether
// or not admin/dist exists, and the label matches how main.rs serves them.
//
// The template's src/main.rs serves its pages by explicit routes
// (`.route("/", get(home))`, `.route("/about", get(about))`), with no
// fallback and no catch-all for pages; the shell (`/_layout`) is never an
// HTTP route: each handler renders it as the owner around the page. So:
//   - a page main.rs routes has no route note, before and after a build;
//   - a page main.rs does not route is "route not in main.rs", before and
//     after a build: nothing else serves it;
//   - the layout is the owner that declares the outlet. The built manifest
//     names it; before a build its own entry does (`data-forma-outlet`).
// Before the fix every navigation owner main.rs did not route was called a
// layout until the build, and "route not in main.rs" after it: an agent that
// read "layout (not a route)" for `/about` added no route.
//
// The fixtures are the template's own files (packages/create-app), and the
// manifest has the shape its build writes.

import { cpSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { infoCommand, type InfoData } from '../src/commands/info.js';
import { ownVersion } from '../src/core/versions.js';
import { makeStack, tempDir, write } from './fixtures.js';

const TEMPLATE = fileURLToPath(new URL('../../create-app/templates/native-router/', import.meta.url));
const MAIN_RS = readFileSync(path.join(TEMPLATE, 'src', 'main.rs'), 'utf8');

/** admin/dist/manifest.json as the template's build writes its routes (the hashes and file lists left out). */
const MANIFEST = JSON.stringify({
  routes: {
    '/_layout': { mode: 'ssr', ir: 'shell.f80ce450.ir', js: [], css: [], navigation: { group: 'main', owner: 'shell', outlet: 'main' } },
    '/': { mode: 'ssr', ir: 'home.4ff1d4b3.ir', js: [], css: [], navigation: { group: 'main', owner: 'home', outlet: null } },
    '/about': { mode: 'ssr', ir: 'about.35f37114.ir', js: [], css: [], navigation: { group: 'main', owner: 'about', outlet: null } },
  },
  aliases: {},
});

/** The template as create-app writes it, with `mainRs` as its src/main.rs; built when `built`. */
function app(mainRs: string, built: boolean): string {
  const root = makeStack(tempDir());
  cpSync(path.join(TEMPLATE, 'admin', 'src'), path.join(root, 'admin', 'src'), { recursive: true });
  write(path.join(root, 'admin', 'build.ts'), readFileSync(path.join(TEMPLATE, 'admin', 'build.ts'), 'utf8').replace('{{APP_NAME}}', 'app'));
  write(path.join(root, 'src', 'main.rs'), mainRs);
  if (built) write(path.join(root, 'admin', 'dist', 'manifest.json'), MANIFEST);
  return root;
}

function info(root: string): { data: InfoData; lines: Record<string, string>; exit: number } {
  const r = infoCommand.run({}, { cwd: root, cliVersion: ownVersion() }) as { exit: number; data: InfoData };
  const lines: Record<string, string> = {};
  for (const line of infoCommand.text(r.data).split('\n')) {
    const page = /^ {2}(shell|home|about): /.exec(line)?.[1];
    if (page) lines[page] = line;
  }
  return { data: r.data, lines, exit: r.exit };
}

/** What a page's line says after its Rust struct: the route note, or '' when there is none. */
const note = (line: string) => /\(src\/main\.rs:\d+\)(.*)$/.exec(line)?.[1] ?? /, rust (?:none|unknown)(.*)$/.exec(line)?.[1] ?? '<no rust part>';
const flags = (data: InfoData) => data.pages?.map((p) => [p.name, p.rust_route, p.layout_owner ?? false]);

/** main.rs with the two page routes taken out: nothing serves `/` or `/about`. */
const UNROUTED = MAIN_RS.replace('.route("/", get(home))', '').replace('.route("/about", get(about))', '');
/** main.rs that is not Rust at all (the e2e plant hand-edited-main-rs): no struct and no route is found. */
const NOT_RUST = '// hand-edited\nfn main( {{{ this is not rust\n#[derive(PageProps\nstruct\n';

describe('FORMA-397: a native-router page has one label, before and after a build', () => {
  it('the fixtures are the template: its main.rs routes / and /about and nothing else serves a page', () => {
    expect(MAIN_RS).toContain('.route("/", get(home))');
    expect(MAIN_RS).toContain('.route("/about", get(about))');
    expect(MAIN_RS).not.toMatch(/\.fallback\(|\.nest\(|\.merge\(/);
    expect(MAIN_RS).not.toContain('"/_layout"');
    expect(UNROUTED).not.toMatch(/get\((home|about)\)/);
  });

  it('the template as it is: / and /about are served by their routes, so neither has a route note, unbuilt or built', () => {
    const [unbuilt, built] = [info(app(MAIN_RS, false)), info(app(MAIN_RS, true))];
    for (const r of [unbuilt, built]) {
      expect(flags(r.data)).toEqual([
        ['shell', false, true],
        ['home', true, false],
        ['about', true, false],
      ]);
      expect(note(r.lines.home)).toBe('');
      expect(note(r.lines.about)).toBe('');
      expect(r.exit).toBe(0);
    }
    expect(unbuilt.lines.home.replace('built missing', 'built ssr')).toBe(built.lines.home);
    expect(unbuilt.lines.about.replace('built missing', 'built ssr')).toBe(built.lines.about);
    // The shell is the layout in both states.
    expect(note(unbuilt.lines.shell)).toMatch(/^, layout \(not a route\)/);
    expect(note(built.lines.shell)).toBe(', a layout owner (not an HTTP route)');
  });

  for (const [what, mainRs] of [
    ['main.rs routes neither page', UNROUTED],
    ['main.rs is not Rust (no route is found)', NOT_RUST],
  ] as const) {
    it(`${what}: / and /about are "route not in main.rs" unbuilt and built, never a layout; the shell is the layout in both`, () => {
      const [unbuilt, built] = [info(app(mainRs, false)), info(app(mainRs, true))];
      for (const r of [unbuilt, built]) {
        expect(flags(r.data)).toEqual([
          ['shell', false, true],
          ['home', false, false],
          ['about', false, false],
        ]);
        expect(note(r.lines.home)).toBe(', route not in main.rs');
        expect(note(r.lines.about)).toBe(', route not in main.rs');
        expect(r.lines.home).not.toContain('layout');
        expect(r.lines.about).not.toContain('layout');
      }
      // One label per page, whether or not admin/dist exists.
      expect(note(unbuilt.lines.home)).toBe(note(built.lines.home));
      expect(note(unbuilt.lines.about)).toBe(note(built.lines.about));
      expect(note(unbuilt.lines.shell)).toMatch(/^, layout \(not a route\)/);
      expect(note(built.lines.shell)).toBe(', a layout owner (not an HTTP route)');
    });
  }

  it('one route missing: /about alone is "route not in main.rs", in both states', () => {
    const mainRs = MAIN_RS.replace('.route("/about", get(about))', '');
    for (const built of [false, true]) {
      const r = info(app(mainRs, built));
      expect(flags(r.data)).toEqual([
        ['shell', false, true],
        ['home', true, false],
        ['about', false, false],
      ]);
      expect(note(r.lines.about)).toBe(', route not in main.rs');
      expect(note(r.lines.home)).toBe('');
    }
  });

  it('a fallback in main.rs: a page it does not route may still be served, so the note is "unknown" in both states', () => {
    const mainRs = UNROUTED.replace('.with_state(state)', '.fallback(get(home)).with_state(state)');
    for (const built of [false, true]) {
      const r = info(app(mainRs, built));
      expect(note(r.lines.home)).toBe(', route in main.rs unknown');
      expect(note(r.lines.about)).toBe(', route in main.rs unknown');
    }
  });

  it("before a build, when no owner's entry shows an outlet (the entries are not there to read), an unrouted owner keeps the layout note", () => {
    const root = app(UNROUTED, false);
    rmSync(path.join(root, 'admin', 'src'), { recursive: true });
    const r = info(root);
    expect(flags(r.data)).toEqual([
      ['shell', false, true],
      ['home', false, true],
      ['about', false, true],
    ]);
  });
});

// BB-170 (bug bash round 6, C.6): with a .fallback in main.rs, which forma's
// own add-page recipe adds, `forma info` said "route in main.rs unknown" of
// the native-router shell, while its JSON said layout_owner: true. What forma
// knows to be a layout (the built manifest's outlet; before a build, the
// owner's own data-forma-outlet) reads as one whatever the scan says of
// main.rs: the route note is for pages.

import { cpSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { infoCommand, type InfoData } from '../../src/commands/info.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeStack, tempDir, write } from '../fixtures.js';

const TEMPLATE = fileURLToPath(new URL('../../../create-app/templates/native-router/', import.meta.url));
const MAIN_RS = readFileSync(path.join(TEMPLATE, 'src', 'main.rs'), 'utf8');
const page = (owner: string, outlet: string | null) => ({ mode: 'ssr', ir: `${owner}.1.ir`, js: [], css: [], navigation: { group: 'main', owner, outlet } });
const MANIFEST = JSON.stringify({ routes: { '/_layout': page('shell', 'main'), '/': page('home', null), '/about': page('about', null) }, aliases: {} });

function app(mainRs: string, built: boolean): string {
  const root = makeStack(tempDir());
  cpSync(path.join(TEMPLATE, 'admin', 'src'), path.join(root, 'admin', 'src'), { recursive: true });
  write(path.join(root, 'admin', 'build.ts'), readFileSync(path.join(TEMPLATE, 'admin', 'build.ts'), 'utf8').replace('{{APP_NAME}}', 'app'));
  write(path.join(root, 'src', 'main.rs'), mainRs);
  if (built) write(path.join(root, 'admin', 'dist', 'manifest.json'), MANIFEST);
  return root;
}

/** What info's text says of each page after its Rust struct, and which pages the JSON calls a layout. */
function info(root: string) {
  const { data } = infoCommand.run({}, { cwd: root, cliVersion: ownVersion() }) as { data: InfoData };
  const line = (name: string) => infoCommand.text(data).split('\n').find((l) => l.startsWith(`  ${name}: `))!;
  const note = (name: string) => line(name).replace(/^.*, rust (?:none|unknown|.*\(src\/main\.rs:\d+\))/, '');
  return { notes: { shell: note('shell'), home: note('home'), about: note('about') }, layouts: data.pages!.filter((p) => p.layout_owner).map((p) => p.name) };
}

const FALLBACK = MAIN_RS.replace('.with_state(state)', '.fallback(missing).with_state(state)');
const ROUTED = MAIN_RS.replace('.with_state(state)', '.route("/_layout", get(home)).with_state(state)');
const BUILT = ', a layout owner (not an HTTP route)';
const UNBUILT = ', layout (not a route): its entry declares the navigation outlet';

describe('BB-170: what forma knows to be a layout reads as one whatever the scan says of main.rs', () => {
  it.each([
    ['a fallback', FALLBACK, true, BUILT],
    ['a fallback', FALLBACK, false, UNBUILT],
    ['a route of its own', ROUTED, true, BUILT],
    ['a route of its own', ROUTED, false, UNBUILT],
  ])('main.rs with %s (%#)', (_what, mainRs, built, shell) => {
    const r = info(app(mainRs, built));
    expect(r.notes).toEqual({ shell, home: '', about: '' });
    expect(r.layouts).toEqual(['shell']);
  });

  it('a main.rs that could not be read: its pages are "unknown", and the layout is one', () => {
    const r = info(app(`mod gone;\n${MAIN_RS.replace('.route("/about", get(about))', '')}`, false));
    expect(r.notes).toEqual({ shell: UNBUILT, home: '', about: ', route in main.rs unknown' });
  });

  it('control: the template as it is keeps its notes', () => {
    expect(info(app(MAIN_RS, true)).notes.shell).toBe(BUILT);
    expect(info(app(MAIN_RS, false)).notes.shell).toBe(', layout (not a route): a navigation owner main.rs does not route');
  });

  it('control: no outlet is known, so main.rs decides, and what it does not say is unknown', () => {
    const root = app(FALLBACK, false);
    rmSync(path.join(root, 'admin', 'src'), { recursive: true });
    const r = info(root);
    expect(r.notes.shell).toBe(', route in main.rs unknown');
    expect(r.layouts).toEqual([]);
  });
});

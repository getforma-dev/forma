// BB-162 (bug bash round 6, A.8): a Rust source that is not valid UTF-8 (what
// Windows PowerShell's `>` writes is UTF-16) was decoded loosely, so the scan
// found nothing in it: `forma info` said "rust none" and "route not in
// main.rs" for every page, with no line on the file. rustc refuses the file:
// it is one that could not be read, and nothing is said to be absent (D71(f)).

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { infoCommand, type InfoData } from '../../src/commands/info.js';
import { embedReport, scanRust } from '../../src/core/rust-scan.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeStack, tempDir, write } from '../fixtures.js';

const MAIN = '#[derive(PageProps)]\nstruct HomeProps {}\nfn main() { pages.bind::<HomeProps>("home"); Router::new().route("/", get(home)); }\n';

function app(files: Record<string, string | Buffer>): string {
  const root = makeStack(tempDir());
  write(path.join(root, 'admin', 'build.ts'), "import { build } from '@getforma/build';\nawait build({ ssr: true, entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }], routes: { '/': { js: ['home'], css: [] } } });\n");
  for (const [name, text] of Object.entries(files)) {
    write(path.join(root, 'src', name), '');
    writeFileSync(path.join(root, 'src', name), text);
  }
  return root;
}

function info(root: string): { data: InfoData; text: string } {
  const { data } = infoCommand.run({}, { cwd: root, cliVersion: ownVersion() }) as { data: InfoData };
  return { data, text: infoCommand.text(data) };
}

const utf16 = (text: string) => Buffer.from(`﻿${text}`, 'utf16le');

describe('BB-162: a Rust source that is not valid UTF-8 could not be read', () => {
  it.each([
    ['UTF-16 with its mark', utf16(MAIN)],
    ['one byte that is not UTF-8', Buffer.concat([Buffer.from(MAIN), Buffer.from('// caf\xe9\n', 'latin1')])],
  ])('src/main.rs: %s', (_what, bytes) => {
    const root = app({ 'main.rs': bytes });
    const { data, text } = info(root);
    expect(data.pages?.[0]).toMatchObject({ rust_struct: 'unknown', rust_route: 'unknown' });
    expect(text).not.toContain('not in main.rs');
    expect(text).not.toContain('rust none');
    expect(data.info).toEqual(['rust: src/main.rs could not be read: it is not valid UTF-8']);
    // Verify's "no #[folder] in the Rust sources" is said only of sources read whole.
    expect(embedReport(scanRust(root)).whole).toBe(false);
  });

  it('a module: what was read stands, and nothing else is said to be absent', () => {
    const { data } = info(app({ 'main.rs': 'mod pages;\nfn main() { pages.bind::<HomeProps>("home"); }\n', 'pages.rs': utf16(MAIN) }));
    expect(data.pages?.[0]).toMatchObject({ rust_struct: { name: 'HomeProps', fields: 'unknown' }, rust_route: 'unknown' });
    expect(data.info).toEqual(['rust: src/pages.rs could not be read: it is not valid UTF-8']);
  });

  it('control: UTF-8 with a mark, and with letters past ASCII', () => {
    const { data } = info(app({ 'main.rs': `﻿// café, 東京\n${MAIN}` }));
    expect(data.pages?.[0]).toMatchObject({ rust_struct: { name: 'HomeProps' }, rust_route: true });
    expect(data.info).toEqual([]);
  });
});

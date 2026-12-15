// BB-148 (bug bash round 5, E.6): in a cargo workspace whose root is a package
// the app depends on, a Rust error in that package was shown in the app's own
// file of the same relative path. cargo names a file from the workspace root
// cargo metadata gives: a place there that is outside the app is shown so.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { write } from '../fixtures.js';
import { stackApp, stubCargo, verify, WRITES_MANIFEST } from './r3-verify-app.js';

const error = (file: string) => JSON.stringify({ reason: 'compiler-message', message: { level: 'error', message: 'mismatched types', code: { code: 'E0308' }, spans: [{ file_name: file, line_start: 4, column_start: 5, is_primary: true }] } });

describe.skipIf(process.platform === 'win32')("BB-148: cargo's locations are from its workspace root", () => {
  it('a file of the workspace root with the name of one of the app, and a file of the app', async () => {
    const root = stackApp(WRITES_MANIFEST());
    write(path.join(root, 'src', 'lib.rs'), '');
    const meta = JSON.stringify({ packages: [], workspace_root: path.dirname(root), target_directory: path.join(path.dirname(root), 'target') });
    const bin = stubCargo(`if [ "$1" = metadata ]; then printf '%s\\n' '${meta}'; exit 0; fi\nprintf '%s\\n' '${error('src/lib.rs')}' '${error(`${path.basename(root)}/src/main.rs`)}'\nexit 101`);
    const r = await verify(root, 'full', bin);
    expect(r.data.diagnostics.map((d) => `${d.file}:${d.line}:${d.column}`)).toEqual(['<outside-root>/lib.rs:4:5', 'src/main.rs:4:5']);
  }, 60_000);

  it('guard: cargo metadata that says nothing: looked for from the app root, as before', async () => {
    const r = await verify(stackApp(WRITES_MANIFEST()), 'full', stubCargo(`[ "$1" = metadata ] && exit 101\nprintf '%s\\n' '${error('src/main.rs')}'\nexit 101`));
    expect(r.data.diagnostics.map((d) => d.file)).toEqual(['src/main.rs']);
  }, 60_000);
});

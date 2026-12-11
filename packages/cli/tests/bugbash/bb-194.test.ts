// BB-194 (bug bash round 7, B.2): backend/admin was a link to ../frontend.
// From backend/admin, forma took the app as TypeScript-only at frontend/ (the
// real path of where it ran), and the BB-156 search skipped backend/Cargo.toml
// as another app's, so verify full said done: yes over a server that does not
// compile. A Cargo.toml in a folder whose admin/ is, by real path, this
// package's own folder is this app's: forma takes that folder as the root.
// Two such folders: verify full is not done (CLI-003, BB-156's line).

import { symlinkSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { findProject } from '../../src/core/project.js';
import { makeTsOnly, tempDir, write } from '../fixtures.js';
import { buildTs, verify, WRITES_MANIFEST } from './r3-verify-app.js';

const CRATE = '[package]\nname = "app"\nversion = "0.1.0"\n\n[dependencies]\nforma-server = "^3.2.0"\n';

/** `<temp>/lk/frontend`, a package whose build passes, and `<temp>/lk/<name>` with a Cargo.toml and admin/ a link to it, for each name. */
function linked(...names: string[]): string {
  const lk = path.join(tempDir(), 'lk');
  const front = makeTsOnly(path.join(lk, 'frontend'));
  write(path.join(front, 'package.json'), JSON.stringify({ name: 'web', private: true, scripts: { build: 'node build-fake.cjs', 'build:ssr': 'node build-fake.cjs' }, dependencies: { '@getforma/core': '3.2.0' } }));
  write(path.join(front, 'build-fake.cjs'), WRITES_MANIFEST());
  write(path.join(front, 'build.ts'), buildTs());
  write(path.join(front, 'src', 'home', 'app.tsx'), "import { mount } from '@getforma/core';\n");
  for (const name of names) {
    write(path.join(lk, name, 'Cargo.toml'), CRATE);
    symlinkSync(path.join('..', 'frontend'), path.join(lk, name, 'admin'), 'dir');
  }
  return lk;
}

describe.skipIf(process.platform === 'win32')('BB-194: an admin/ that is a link', () => {
  it('from the linked admin/, the folder that holds it is the Stack app root, as when run there', () => {
    const lk = linked('backend');
    const here = findProject(path.join(lk, 'backend', 'admin'));
    expect(here).toEqual(findProject(path.join(lk, 'backend')));
    expect(here.mode).toBe('stack');
  });

  it('two such folders: verify full is CLI-003, exit 3, never done', async () => {
    const lk = linked('backend', 'server');
    const r = await verify(path.join(lk, 'frontend'), 'full');
    expect(r.exit).toBe(3);
    expect(r.data.done).toBe(false);
    expect(r.data.diagnostics.map((d) => d.code)).toContain('CLI-003');
    expect(r.data.diagnostics.map((d) => d.message).join('\n')).toContain('backend/Cargo.toml');
  }, 60_000);
});

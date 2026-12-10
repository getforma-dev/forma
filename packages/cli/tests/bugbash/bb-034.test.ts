// BB-034, the fast half (the fix commit's tests; the regression itself is
// tests/slow/bb-034.test.ts, which builds a real app): what verify reads to
// know that a target/ was built in another folder, and that the answer is
// "nothing to say" wherever it cannot be told.

import { mkdirSync, renameSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { targetFolder } from '../../src/commands/verify.js';
import { builtElsewhere, depInfoTarget } from '../../src/core/cargo.js';
import { findProject } from '../../src/core/project.js';
import { makeStack, tempDir, write } from '../fixtures.js';

/** A root with target/debug/app.d as cargo writes it for a binary built in `builtIn`. */
function built(root: string, builtIn: string, name = 'app'): string {
  const debug = path.join(root, 'target', 'debug');
  const esc = (p: string) => p.replace(/ /g, '\\ ');
  write(path.join(debug, `${name}.d`), `${esc(path.join(builtIn, 'target', 'debug', name))}: ${esc(path.join(builtIn, 'src', 'main.rs'))} ${esc(path.join(builtIn, 'admin', 'dist', 'manifest.json'))}\n`);
  return debug;
}

describe('a cargo dep-info file names the artifact it is for (BB-034)', () => {
  it('the path before the first ": ", with "\\ " for a space; null for anything else', () => {
    expect(depInfoTarget('/a/app/target/debug/app: /a/app/src/main.rs\n')).toBe('/a/app/target/debug/app');
    expect(depInfoTarget('/a/my\\ app/target/debug/app: /a/my\\ app/src/main.rs')).toBe('/a/my app/target/debug/app');
    expect(depInfoTarget('C:\\work\\app\\target\\debug\\app.exe: C:\\work\\app\\src\\main.rs\r\n')).toBe('C:\\work\\app\\target\\debug\\app.exe');
    expect(depInfoTarget('/a/app/target/debug/app:')).toBe('/a/app/target/debug/app');
    expect(depInfoTarget('')).toBeNull();
    expect(depInfoTarget('no colon here')).toBeNull();
  });
});

// POSIX spellings below ('/somewhere/else', '\\ ' beside '/'); the Windows form of a dep-info line is covered above.
describe.skipIf(process.platform === 'win32')('builtElsewhere: a target/debug that came from another folder (BB-034)', () => {
  it('a dep-info that names this folder: null', () => {
    const root = tempDir();
    expect(builtElsewhere(built(root, root))).toBeNull();
  });

  it('a dep-info that names another folder that still exists (a copy): that folder', () => {
    const original = tempDir();
    built(original, original);
    const copy = tempDir();
    expect(builtElsewhere(built(copy, original))).toBe(path.join(original, 'target', 'debug'));
  });

  it('a dep-info that names a folder that is gone (the app was moved): that folder', () => {
    const parent = tempDir();
    const before = path.join(parent, 'app');
    mkdirSync(before);
    built(before, before);
    const after = path.join(parent, 'moved');
    renameSync(before, after);
    expect(builtElsewhere(path.join(after, 'target', 'debug'))).toBe(path.join(before, 'target', 'debug'));
  });

  it('a folder with a space in its name, built in place: null', () => {
    const root = path.join(tempDir(), 'my app');
    mkdirSync(root);
    expect(builtElsewhere(built(root, root))).toBeNull();
  });

  it('one foreign dep-info among several is enough', () => {
    const root = tempDir();
    built(root, root, 'app');
    expect(builtElsewhere(built(root, '/somewhere/else', 'libhelper'))).toBe('/somewhere/else/target/debug');
  });

  it('nothing to say, never a guess: no target/, no dep-info, relative paths (build.dep-info-basedir), other text', () => {
    const root = tempDir();
    expect(builtElsewhere(path.join(root, 'target', 'debug'))).toBeNull();
    write(path.join(root, 'target', 'debug', 'app'), 'binary');
    expect(builtElsewhere(path.join(root, 'target', 'debug'))).toBeNull();
    write(path.join(root, 'target', 'debug', 'app.d'), 'target/debug/app: src/main.rs\n');
    expect(builtElsewhere(path.join(root, 'target', 'debug'))).toBeNull();
    write(path.join(root, 'target', 'debug', 'app.d'), 'not a dep-info file');
    expect(builtElsewhere(path.join(root, 'target', 'debug'))).toBeNull();
  });
});

describe.skipIf(process.platform === 'win32')('the target folder verify looks in (BB-034)', () => {
  it("the app's own target/, or the one the environment names", () => {
    const root = makeStack(tempDir());
    const project = findProject(root);
    expect(targetFolder(project, {})).toBe(path.join(root, 'target'));
    expect(targetFolder(project, { CARGO_TARGET_DIR: '/shared/target' })).toBe('/shared/target');
    expect(targetFolder(project, { CARGO_TARGET_DIR: 'rel' })).toBe(path.join(root, 'rel'));
    expect(targetFolder(project, { CARGO_BUILD_TARGET_DIR: '/b' })).toBe('/b');
  });
});

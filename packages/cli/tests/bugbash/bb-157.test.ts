// BB-157 (bug bash round 6, B.1 and C.2): any Cargo.toml beside any
// admin/package.json was the app, ahead of a nearer Forma package, so commands
// run in a second frontend answered for, and wrote into, another folder.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { agentsCommand } from '../../src/commands/agents.js';
import { CliRefusal } from '../../src/core/codes.js';
import { findProject } from '../../src/core/project.js';
import { readVersions } from '../../src/core/versions.js';
import { makeStack, makeTsOnly, tempDir, write } from '../fixtures.js';
import { CLI } from './r3-verify-app.js';

const REACT = JSON.stringify({ name: 'panel', dependencies: { react: '19.0.0' } });
const INSIDE = "this package is a TypeScript-only app inside a Forma Stack app; this answer is not about that app's admin/ or its server";
const said = (dir: string) => readVersions(findProject(dir), CLI).info ?? [];

/** A crate with an admin/ panel that is not Forma's. */
function panel(root: string, cargoToml = '[package]\nname = "api"\n'): string {
  write(path.join(root, 'Cargo.toml'), cargoToml);
  write(path.join(root, 'admin', 'package.json'), REACT);
  return root;
}

describe('BB-157: the nearest Forma app wins', () => {
  it('a Forma package below a crate whose admin/ is not Forma is the app', () => {
    const root = panel(tempDir());
    const site = makeTsOnly(path.join(root, 'site'));
    write(path.join(site, 'src', 'a.ts'), '');
    for (const cwd of [site, path.join(site, 'src')]) expect(findProject(cwd)).toEqual({ root: site, mode: 'ts-only', npmDir: site });
    expect(said(site)).not.toContain(INSIDE);
  });

  it('a second frontend of a Stack app is its own app, and the answer says where it lies', () => {
    const shop = makeStack(tempDir());
    const kiosk = makeTsOnly(path.join(shop, 'kiosk'));
    expect(findProject(kiosk)).toEqual({ root: kiosk, mode: 'ts-only', npmDir: kiosk });
    expect(said(kiosk).filter((line) => line === INSIDE)).toHaveLength(1);
    expect(said(shop)).not.toContain(INSIDE);
  });

  it('forma agents there writes nothing, and does not say that there is no Stack app above', () => {
    const shop = makeStack(tempDir());
    const kiosk = makeTsOnly(path.join(shop, 'kiosk'));
    let err: unknown;
    try {
      agentsCommand.run({}, { cwd: kiosk, cliVersion: CLI });
    } catch (thrown) {
      err = thrown;
    }
    expect(err).toBeInstanceOf(CliRefusal);
    expect((err as CliRefusal).code).toBe('CLI-003');
    expect((err as CliRefusal).message).not.toContain('no Cargo.toml');
    expect(existsSync(path.join(shop, 'AGENTS.md'))).toBe(false);
  });

  it("a crate of the Stack app around it is not a server of the second frontend's (BB-156)", () => {
    const shop = makeStack(tempDir());
    write(path.join(shop, 'models', 'Cargo.toml'), '[package]\nname = "models"\n\n[dependencies]\nforma-ir = "3.2.0"\n');
    expect(said(makeTsOnly(path.join(shop, 'kiosk')))).toEqual([INSIDE]);
  });

  it('a Stack app inside another, and a bare panel inside a Forma app', () => {
    const outer = makeStack(tempDir());
    const inner = makeStack(path.join(outer, 'apps', 'inner'));
    expect(findProject(inner).root).toBe(inner);
    expect(findProject(panel(path.join(outer, 'legacy'))).root).toBe(outer);
    const web = makeTsOnly(tempDir());
    expect(findProject(panel(path.join(web, 'bare'))).root).toBe(web);
  });

  it('guard: a package inside the admin/ of a Stack app belongs to that app', () => {
    const root = makeStack(tempDir());
    const widget = makeTsOnly(path.join(root, 'admin', 'packages', 'widget'));
    expect(findProject(widget)).toEqual({ root, mode: 'stack', npmDir: path.join(root, 'admin') });
  });

  it('guard: what still is a Stack app ahead of a package around it', () => {
    const around = makeTsOnly(tempDir());
    for (const [name, pkg, cargo] of [
      ['another Forma package', JSON.stringify({ devDependencies: { '@getforma/build': '3.2.0' } }), '[package]\nname = "a"\n'],
      ['a package.json cut short', '{ "dependencies": {', '[package]\nname = "a"\n'],
      ['a crate of Forma', REACT, '[package]\nname = "a"\n\n[dependencies]\nforma-server = "3.2.0"\n'],
    ]) {
      const root = path.join(around, name.replace(/\W/g, '-'));
      write(path.join(root, 'Cargo.toml'), cargo);
      write(path.join(root, 'admin', 'package.json'), pkg);
      expect(findProject(path.join(root, 'admin')), name).toEqual({ root, mode: 'stack', npmDir: path.join(root, 'admin') });
    }
  });

  it('guard: no Forma app at all: the nearest crate beside an admin/, as before', () => {
    const root = panel(tempDir());
    expect(findProject(path.join(root, 'admin'))).toEqual({ root, mode: 'stack', npmDir: path.join(root, 'admin') });
  });
});

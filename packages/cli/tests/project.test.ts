import { mkdirSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CliRefusal } from '../src/core/codes.js';
import { CREATE_APP_LINE, STACK_APP_LINE, containedPath, findProject, findStack } from '../src/core/project.js';
import { makeStack, makeTsOnly, tempDir, write } from './fixtures.js';

function refusal(fn: () => unknown): CliRefusal {
  try {
    fn();
  } catch (err) {
    if (err instanceof CliRefusal) return err;
    throw err;
  }
  throw new Error('expected a CliRefusal');
}

// Directory links that work without privileges on Windows too.
const dirLink = (target: string, link: string) => symlinkSync(target, link, 'junction');

describe('project discovery', () => {
  it('finds stack mode from the root, from admin/ and from a nested source folder', () => {
    const root = makeStack(tempDir());
    mkdirSync(path.join(root, 'admin', 'src', 'home'), { recursive: true });
    mkdirSync(path.join(root, 'src'), { recursive: true });
    for (const cwd of [root, path.join(root, 'admin'), path.join(root, 'admin', 'src', 'home'), path.join(root, 'src')]) {
      expect(findProject(cwd)).toEqual({ root, mode: 'stack', npmDir: path.join(root, 'admin') });
    }
  });

  it('prefers the stack root over admin/package.json, which also depends on @getforma/core', () => {
    const root = makeStack(tempDir());
    // admin/package.json depends on core, so a TS-only search from admin/ would stop there.
    expect(findProject(path.join(root, 'admin')).mode).toBe('stack');
    expect(findProject(path.join(root, 'admin')).root).toBe(root);
  });

  it('finds TS-only mode at the nearest package.json that depends on @getforma/core', () => {
    const root = makeTsOnly(tempDir(), undefined, 'devDependencies');
    // A nested package.json without core is passed over.
    write(path.join(root, 'tools', 'package.json'), JSON.stringify({ name: 'tools', dependencies: { zod: '4.0.0' } }));
    expect(findProject(path.join(root, 'tools'))).toEqual({ root, mode: 'ts-only', npmDir: root });
    expect(findProject(root)).toEqual({ root, mode: 'ts-only', npmDir: root });
  });

  it('does not take a Cargo.toml without admin/package.json for a stack app', () => {
    const root = makeTsOnly(tempDir());
    write(path.join(root, 'Cargo.toml'), '[package]\nname = "x"\n');
    expect(findProject(root).mode).toBe('ts-only');
  });

  it('refuses a folder with no app with CLI-003, exit 3, and the create-app line', () => {
    const dir = tempDir();
    write(path.join(dir, 'package.json'), JSON.stringify({ name: 'not-forma', dependencies: { react: '19.0.0' } }));
    const err = refusal(() => findProject(dir));
    expect(err.code).toBe('CLI-003');
    expect(err.exit).toBe(3);
    expect(err.next).toEqual(['npx -y @getforma/create-app@3.2.0 <name> --template minimal']);
    expect(CREATE_APP_LINE).toBe(err.next[0]);
  });

  it('above a TypeScript-only app in admin/, points into it and not at a new app (#317)', () => {
    const root = tempDir();
    const admin = makeTsOnly(path.join(root, 'admin'));
    const err = refusal(() => findProject(root));
    expect(err.code).toBe('CLI-003');
    expect(err.message).toContain('admin/ is a TypeScript-only one');
    expect(err.next).toEqual(['cd admin, then run the command again there, as npx --offline --no-install @getforma/cli <command> if the CLI is installed in admin/']);
    // The line works: from there it is found.
    expect(findProject(path.join(root, 'admin'))).toEqual({ root: admin, mode: 'ts-only', npmDir: admin });
  });

  it('that app comes before a Rust server further up whose own admin/ has no Forma (#317)', () => {
    const repo = tempDir();
    write(path.join(repo, 'Cargo.toml'), '[package]\nname = "api"\n');
    write(path.join(repo, 'admin', 'package.json'), JSON.stringify({ name: 'admin', dependencies: { react: '19.0.0' } }));
    const tools = path.join(repo, 'tools');
    makeTsOnly(path.join(tools, 'admin'));
    expect(refusal(() => findProject(tools)).message).toContain('admin/ is a TypeScript-only one');
    expect(refusal(() => findStack(tools, 'forma agents')).message).toContain('admin/ here is a TypeScript-only one');
    // From anywhere else in the repository that server is still the app that lacks Forma.
    for (const dir of [repo, path.join(repo, 'admin')]) expect(findProject(dir)).toEqual({ root: repo, mode: 'stack', npmDir: path.join(repo, 'admin') });
  });

  it('an admin/ that is no TypeScript-only app gets the create-app line', () => {
    const noCore = tempDir();
    write(path.join(noCore, 'admin', 'package.json'), JSON.stringify({ name: 'admin', dependencies: { react: '19.0.0' } }));
    // admin/ is a link to a Stack app's own (BB-194): that app is not here.
    const linked = tempDir();
    dirLink(path.join(makeStack(tempDir()), 'admin'), path.join(linked, 'admin'));
    for (const dir of [noCore, linked]) expect(refusal(() => findProject(dir)).next).toEqual([CREATE_APP_LINE]);
  });

  it("an admin/package.json that does not parse may be the app's: it is named before a new app is (#317, BB-161)", () => {
    const root = tempDir();
    makeTsOnly(path.join(root, 'admin'));
    write(path.join(root, 'admin', 'package.json'), '{\n  "name": "web",\n  "dependencies": { "@getforma/core": "3.2.0" },\n}\n');
    for (const find of [findProject, (dir: string) => findStack(dir, 'forma agents')]) {
      const err = refusal(() => find(root));
      expect([err.code, err.message]).toEqual(['CLI-003', 'No Forma app found here: admin/package.json is not valid JSON (line 4 column 1)']);
      expect(err.next).toEqual(['Fix admin/package.json, then run the command again', CREATE_APP_LINE]);
    }
  });

  it('a package.json further up that does not parse does not hide the app in admin/; this folder\'s own does (#317, BB-161)', () => {
    const up = tempDir();
    const root = path.join(up, 'site');
    makeTsOnly(path.join(root, 'admin'));
    write(path.join(up, 'package.json'), '{,}');
    expect(refusal(() => findProject(root)).message).toBe('No Forma app found here, but admin/ is a TypeScript-only one (no Cargo.toml beside it)');
    write(path.join(root, 'package.json'), '{,}');
    expect(refusal(() => findProject(root)).message).toMatch(/^No Forma app found here: package\.json is not valid JSON/);
  });

  it('a command that needs a Stack app says so there, and does not send the reader into admin/', () => {
    const root = tempDir();
    makeTsOnly(path.join(root, 'admin'));
    const err = refusal(() => findStack(root, 'forma agents'));
    expect(err.code).toBe('CLI-003');
    expect(err.message).toBe('forma agents needs a Forma Stack app: admin/ here is a TypeScript-only one (no Cargo.toml beside it)');
    expect(err.next).toEqual([STACK_APP_LINE]);
    // An app above still answers, whatever stands in this folder's admin/.
    const stack = makeStack(tempDir());
    makeTsOnly(path.join(stack, 'tools', 'admin'));
    expect(findStack(path.join(stack, 'tools'), 'forma agents').root).toBe(stack);
  });

  it('with no TypeScript-only app in admin/, a command that needs a Stack app claims none (#317)', () => {
    const noCore = tempDir();
    write(path.join(noCore, 'admin', 'package.json'), JSON.stringify({ name: 'admin' }));
    for (const dir of [tempDir(), noCore]) {
      const err = refusal(() => findStack(dir, 'forma agents'));
      expect([err.code, err.message]).toEqual(['CLI-003', 'No Forma app found here: no Cargo.toml beside admin/package.json, and no package.json that depends on @getforma/core']);
      expect(err.next).toEqual([CREATE_APP_LINE]);
    }
  });
});

describe('containment', () => {
  it('accepts paths inside the root, existing or not', () => {
    const root = makeStack(tempDir());
    expect(containedPath(root, 'admin/package.json')).toBe(path.join(root, 'admin', 'package.json'));
    expect(containedPath(root, 'admin/src/new-page/app.tsx')).toBe(path.join(root, 'admin', 'src', 'new-page', 'app.tsx'));
    expect(containedPath(root, path.join(root, 'src', '..', 'Cargo.toml'))).toBe(path.join(root, 'Cargo.toml'));
    expect(containedPath(root, '.')).toBe(root);
  });

  it('refuses .. and absolute paths outside the root with CLI-002, exit 2', () => {
    const base = tempDir();
    const root = makeStack(path.join(base, 'app'));
    for (const target of ['..', '../other/file', 'admin/../../x', path.join(base, 'secret'), 'missing/../../x']) {
      const err = refusal(() => containedPath(root, target));
      expect(err.code).toBe('CLI-002');
      expect(err.exit).toBe(2);
    }
    // A sibling whose name starts with the root's name is still outside.
    expect(refusal(() => containedPath(root, path.join(base, 'app-other', 'x'))).code).toBe('CLI-002');
  });

  it('refuses a path that escapes through a symlink, and accepts one that stays inside', () => {
    const base = tempDir();
    const root = makeStack(path.join(base, 'app'));
    write(path.join(base, 'outside', 'secret.txt'), 'secret');
    dirLink(path.join(base, 'outside'), path.join(root, 'escape'));
    dirLink(path.join(root, 'admin'), path.join(root, 'admin-link'));

    expect(refusal(() => containedPath(root, 'escape/secret.txt')).code).toBe('CLI-002');
    expect(refusal(() => containedPath(root, 'escape/new-file.ts')).code).toBe('CLI-002');
    expect(refusal(() => containedPath(root, 'escape')).code).toBe('CLI-002');
    expect(containedPath(root, 'admin-link/package.json')).toBe(path.join(root, 'admin', 'package.json'));
  });

  it('resolves link/.. as the operating system does, from the link target', () => {
    const base = tempDir();
    const root = makeStack(path.join(base, 'app'));
    mkdirSync(path.join(base, 'outside', 'deep'), { recursive: true });
    dirLink(path.join(base, 'outside', 'deep'), path.join(root, 'deep'));
    // Lexically this is <root>/Cargo.toml; the OS opens <base>/outside/Cargo.toml.
    expect(refusal(() => containedPath(root, 'deep/../Cargo.toml')).code).toBe('CLI-002');
  });

  it('refuses a dangling link, whose write target cannot be proven inside', () => {
    const base = tempDir();
    const root = makeStack(path.join(base, 'app'));
    dirLink(path.join(base, 'gone'), path.join(root, 'dangling'));
    expect(refusal(() => containedPath(root, 'dangling/x.ts')).code).toBe('CLI-002');
  });
});

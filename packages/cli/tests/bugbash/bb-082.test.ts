// BB-082 (bug bash round 3, T3.10 and T4.3): an npm next line is written for
// the folder the command ran in. In admin/ (where the AGENTS.md block says to
// run the tool) info's SSR build line and agents' install line are plain
// `npm ...`; from the app root they name the folder with --prefix. Before,
// both assumed the app root: `npm --prefix admin ...` run in admin/ looked for
// admin/admin/package.json, and `cd admin && ...` found no admin there.

import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { agentsCommand, type AgentsData } from '../../src/commands/agents.js';
import { infoCommand, type InfoData } from '../../src/commands/info.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeStack, makeTsOnly, tempDir, write } from '../fixtures.js';

const CLI = ownVersion();

const BUILD_TS = `import { build } from '@getforma/build';
const isSsr = process.argv.includes('--ssr');
await build({
  entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }],
  routes: { '/': { js: ['home'], css: ['app'] } },
  outputDir: 'dist',
  ssr: isSsr,
  ...(isSsr ? { ssrEntryPoints: { home: 'src/home/app.tsx' } } : {}),
});
`;
const SCRIPTS = { build: 'tsx build.ts --strict', 'build:ssr': 'tsx build.ts --ssr --strict' };
const BROWSER_DIST = JSON.stringify({ version: 1, app: 'x', routes: { '/': { mode: 'browser', js: [], css: [] } } });

/** A stack app whose one SSR page was last built in browser mode: info flags CLI-007. */
function staleStack(): string {
  const root = makeStack(tempDir());
  const admin = path.join(root, 'admin');
  write(path.join(admin, 'package.json'), JSON.stringify({ private: true, scripts: SCRIPTS, dependencies: { '@getforma/core': '=3.2.0' } }));
  write(path.join(admin, 'build.ts'), BUILD_TS);
  write(path.join(admin, 'src', 'home', 'app.tsx'), "import { mount } from '@getforma/core';\n");
  write(path.join(admin, 'dist', 'manifest.json'), BROWSER_DIST);
  write(path.join(root, 'src', 'main.rs'), 'fn main() {}\n');
  return root;
}

function infoNext(cwd: string): { next: string[]; last: string } {
  const r = infoCommand.run({}, { cwd, cliVersion: CLI }) as { exit: number; data: InfoData };
  expect(r.data.pages?.map((p) => p.flag)).toEqual(['CLI-007']);
  return { next: r.data.next, last: infoCommand.text(r.data).split('\n').at(-1)! };
}

function agentsNext(cwd: string): string[] {
  const r = agentsCommand.run({ client: 'claude', check: true }, { cwd, cliVersion: CLI }) as { exit: number; data: AgentsData };
  return r.data.next;
}

describe('BB-082: info\'s SSR build line runs in the folder it was printed in', () => {
  it('in admin/ and below it: npm run build:ssr, with no --prefix', () => {
    const root = staleStack();
    for (const cwd of [path.join(root, 'admin'), path.join(root, 'admin', 'src'), path.join(root, 'admin', 'src', 'home')]) {
      expect(infoNext(cwd), cwd).toEqual({ next: ['npm run build:ssr (the SSR build)'], last: 'next: npm run build:ssr (the SSR build)' });
    }
  });

  it('at the app root it stays npm --prefix admin run build:ssr; in another folder of the app the prefix is relative to it', () => {
    const root = staleStack();
    expect(infoNext(root).next).toEqual(['npm --prefix admin run build:ssr (the SSR build)']);
    expect(infoNext(path.join(root, 'src')).next).toEqual(['npm --prefix ../admin run build:ssr (the SSR build)']);
  });

  it('a TS-only app: npm run build:ssr wherever it ran', () => {
    const root = makeTsOnly(tempDir());
    write(path.join(root, 'package.json'), JSON.stringify({ name: 'web', scripts: SCRIPTS, dependencies: { '@getforma/core': '3.2.0' } }));
    write(path.join(root, 'build.ts'), BUILD_TS);
    write(path.join(root, 'src', 'home', 'app.tsx'), "import { mount } from '@getforma/core';\n");
    write(path.join(root, 'dist', 'manifest.json'), BROWSER_DIST);
    for (const cwd of [root, path.join(root, 'src')]) expect(infoNext(cwd).next, cwd).toEqual(['npm run build:ssr (the SSR build)']);
  });
});

describe('BB-082: agents\' install line runs in the folder it was printed in', () => {
  it('in admin/: npm i -D -E, with no cd admin', () => {
    const root = makeStack(tempDir());
    mkdirSync(path.join(root, 'admin', 'src'));
    for (const cwd of [path.join(root, 'admin'), path.join(root, 'admin', 'src')]) {
      const next = agentsNext(cwd);
      expect(next.at(-1), cwd).toBe(`npm i -D -E @getforma/cli@${CLI}`);
      expect(next.join('\n')).not.toContain('cd admin');
    }
  });

  it('at the app root: the same install, with --prefix admin', () => {
    const root = makeStack(tempDir());
    expect(agentsNext(root).at(-1)).toBe(`npm --prefix admin i -D -E @getforma/cli@${CLI}`);
  });
});

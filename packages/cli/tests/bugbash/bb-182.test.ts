// BB-182 (bug bash round 7, A.6): when native-router's shell lost its outlet,
// the build wrote navigation.outlet null, and verify full requested /_layout
// (two false VERIFY-004 findings) while info said "route not in main.rs" of the
// layout. A navigation owner main.rs does not route, in a group where no owner
// has an outlet, is the layout, after a build as before one.

import { chmodSync, cpSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { infoCommand, type InfoData } from '../../src/commands/info.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeStack, tempDir, write } from '../fixtures.js';
import { stackApp, verify } from './r3-verify-app.js';
import { cargoNaming, listens } from './r4-verify-app.js';

const TEMPLATE = fileURLToPath(new URL('../../../create-app/templates/native-router/', import.meta.url));
const MAIN_RS = readFileSync(path.join(TEMPLATE, 'src', 'main.rs'), 'utf8');
const page = (owner: string) => ({ mode: 'ssr', ir: `${owner}.1.ir`, js: [], css: [], navigation: { group: 'main', owner, outlet: null } });
const MANIFEST = { routes: { '/_layout': page('shell'), '/': page('home'), '/about': page('about') }, aliases: {} };

describe('BB-182: a layout that lost its outlet', () => {
  it('info calls the shell a layout after the build, as it does before', () => {
    const root = makeStack(tempDir());
    cpSync(path.join(TEMPLATE, 'admin', 'src'), path.join(root, 'admin', 'src'), { recursive: true });
    const shell = path.join(root, 'admin', 'src', 'shell', 'app.tsx');
    write(shell, readFileSync(shell, 'utf8').replace(' data-forma-outlet="main"', ''));
    write(path.join(root, 'admin', 'build.ts'), readFileSync(path.join(TEMPLATE, 'admin', 'build.ts'), 'utf8').replace('{{APP_NAME}}', 'app'));
    write(path.join(root, 'src', 'main.rs'), MAIN_RS);
    write(path.join(root, 'admin', 'dist', 'manifest.json'), JSON.stringify(MANIFEST));
    const { data } = infoCommand.run({}, { cwd: root, cliVersion: ownVersion() }) as { data: InfoData };
    expect(data.pages!.filter((p) => p.layout_owner).map((p) => p.name)).toEqual(['shell']);
    expect(infoCommand.text(data)).not.toContain('route not in main.rs');
  });

  const app = (mainRs: string) => {
    const writes = `const fs = require('fs');\nfs.mkdirSync('dist', { recursive: true });\nfs.writeFileSync('dist/manifest.json', ${JSON.stringify(JSON.stringify(MANIFEST))});\n`;
    const root = stackApp(writes);
    write(path.join(root, 'src', 'main.rs'), `${readFileSync(path.join(root, 'src', 'main.rs'), 'utf8').replace('fn main() {}', '')}${mainRs}`);
    const server = path.join(root, 'target', 'debug', 'app');
    write(server, `#!${process.execPath}\n${listens("res.writeHead(req.url === '/_layout' ? 404 : 200).end('ok');")}`);
    chmodSync(server, 0o755);
    return { root, bin: cargoNaming(root, server) };
  };
  const ROUTES = 'fn main() {\n    let app = Router::new()\n        .route("/", get(home))\n        .route("/about", get(about));\n}\n';
  const layoutAsked = (r: Awaited<ReturnType<typeof verify>>) => r.data.diagnostics.some((d) => d.code === 'VERIFY-004' && d.message.includes('/_layout'));

  it.skipIf(process.platform === 'win32')('verify full gives /_layout no GET', async () => {
    const { root, bin } = app(ROUTES);
    const r = await verify(root, 'full', bin);
    expect(layoutAsked(r)).toBe(false);
    expect(r.data.steps.pages).toBe('ok');
  }, 60_000);

  it.skipIf(process.platform === 'win32')('control: where main.rs was not read whole, /_layout is requested', async () => {
    const { root, bin } = app(`mod gone;\n${ROUTES}`);
    expect(layoutAsked(await verify(root, 'full', bin))).toBe(true);
  }, 60_000);
});

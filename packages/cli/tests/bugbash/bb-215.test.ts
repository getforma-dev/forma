// BB-215 (bug bash round 12, C.1): info asked main.rs about a page's first
// build.ts route only. A later route that main.rs does not serve was never
// said, and rust_route stayed true. Every route of the page is asked now.

import { cpSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { INFO_CAPS, infoCommand, infoText, type InfoData } from '../../src/commands/info.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeStack, tempDir, write } from '../fixtures.js';

/** info of an app whose page about has these routes, under this main.rs router. */
function info(routes: string[], router: string): InfoData {
  const root = makeStack(tempDir());
  write(
    path.join(root, 'admin', 'build.ts'),
    `import { build } from '@getforma/build';
await build({
  ssr: true,
  entryPoints: [{ entry: 'src/about/app.tsx', outfile: 'about.js' }],
  routes: { ${routes.map((r) => `'${r}': { js: ['about'], css: [] }, `).join('')} },
});
`,
  );
  write(path.join(root, 'src', 'main.rs'), `fn main() { Router::new()${router}; }\n`);
  return (infoCommand.run({}, { cwd: root, cliVersion: ownVersion() }) as { data: InfoData }).data;
}

const about = (data: InfoData) => data.pages?.[0];
const line = (data: InfoData) => infoText(data).split('\n').find((l) => l.startsWith('  about:')) ?? '';

describe('BB-215: info asks main.rs about every route of a page', () => {
  it('a second route main.rs does not serve: false, and named', () => {
    const data = info(['/about', '/company'], '.route("/about", get(a))');
    expect(about(data)?.rust_route).toBe(false);
    expect(line(data)).toContain('route /company not in main.rs');
    expect(line(data)).not.toContain('route /about not in main.rs');
  });

  it('each unserved route is named', () => {
    const data = info(['/about', '/company', '/team'], '.route("/company", get(a))');
    expect(about(data)?.rust_route).toBe(false);
    expect(line(data)).toContain('route /about not in main.rs');
    expect(line(data)).toContain('route /team not in main.rs');
    expect(line(data)).not.toContain('route /company not in main.rs');
  });

  it('none unserved but one a pattern may serve: unknown', () => {
    const data = info(['/about', '/docs/x'], '.route("/about", get(a)).route("/docs/{page}", get(d))');
    expect(about(data)?.rust_route).toBe('unknown');
    expect(line(data)).toContain('in main.rs unknown');
    expect(line(data)).not.toContain('not in main.rs');
  });

  it('unserved beats unknown', () => {
    const data = info(['/docs/x', '/company'], '.route("/docs/{page}", get(d))');
    expect(about(data)?.rust_route).toBe(false);
    expect(line(data)).toContain('route /company not in main.rs');
  });

  it('every route served: true, and nothing said', () => {
    const data = info(['/about', '/company'], '.route("/about", get(a)).route("/company", get(c))');
    expect(about(data)?.rust_route).toBe(true);
    expect(line(data)).not.toContain('main.rs');
  });

  it('the unserved routes named are capped as the routes are', () => {
    const routes = Array.from({ length: INFO_CAPS.routes + 3 }, (_, i) => `/r${i}`);
    const data = info(routes, '.route("/about", get(a))');
    expect(about(data)?.rust_route).toBe(false);
    expect(line(data).split('not in main.rs').length - 1).toBe(INFO_CAPS.routes);
    expect(line(data)).not.toContain(`route /r${INFO_CAPS.routes} not`);
  });

  it('an unserved route past the cap is counted where the routes left out are said', () => {
    const routes = Array.from({ length: INFO_CAPS.routes + 3 }, (_, i) => `/r${i}`);
    const data = info(routes, routes.slice(0, INFO_CAPS.routes + 1).map((r) => `.route("${r}", get(a))`).join(''));
    expect(about(data)?.rust_route).toBe(false);
    expect(about(data)?.rust_unrouted).toBeUndefined();
    expect(data.info?.find((l) => l.includes('not in main.rs'))).toMatch(/\b2\b[^,]*not in main\.rs/);
  });

  it('when the answer-size cut drops every named unserved route, rust_unrouted is absent and the count is said', () => {
    const routes = Array.from({ length: INFO_CAPS.routes }, (_, i) => `/${'a'.repeat(250)}${i}`);
    const data = info(routes, routes.slice(0, -1).map((r) => `.route("${r}", get(a))`).join(''));
    expect(data.truncated).toBe(true);
    expect(about(data)?.routes?.length).toBeLessThan(INFO_CAPS.routes);
    expect(about(data)?.rust_route).toBe(false);
    expect(about(data) ?? {}).not.toHaveProperty('rust_unrouted');
    expect(data.info?.find((l) => l.includes('not in main.rs'))).toMatch(/\b1\b[^,]*not in main\.rs/);
  });

  it('a layout owner whose first route is served reads by its entry, whatever a later route', () => {
    const template = fileURLToPath(new URL('../../../create-app/templates/native-router/', import.meta.url));
    const root = makeStack(tempDir());
    cpSync(path.join(template, 'admin', 'src'), path.join(root, 'admin', 'src'), { recursive: true });
    const build = readFileSync(path.join(template, 'admin', 'build.ts'), 'utf8').replace('{{APP_NAME}}', 'app');
    write(path.join(root, 'admin', 'build.ts'), build.replace("'/_layout': { js: ['shell'], css: ['app'] },", "$&\n    '/_frame': { js: ['shell'], css: ['app'] },"));
    const mainRs = readFileSync(path.join(template, 'src', 'main.rs'), 'utf8');
    write(path.join(root, 'src', 'main.rs'), mainRs.replace('.with_state(state)', '.route("/_layout", get(home)).with_state(state)'));
    const data = (infoCommand.run({}, { cwd: root, cliVersion: ownVersion() }) as { data: InfoData }).data;
    const shell = data.pages?.find((p) => p.name === 'shell');
    expect(shell?.routes).toEqual(['/_layout', '/_frame']);
    expect(shell?.layout_owner).toBe(true);
    expect(infoText(data).split('\n').find((l) => l.startsWith('  shell:'))).toContain('entry declares');
  });
});

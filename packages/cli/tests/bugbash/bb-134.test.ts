// BB-134 (bug bash round 5, B.8): `forma info` gave a page's first route and
// dropped the others that build.ts gives it, with `truncated: false` and no
// line saying so.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { INFO_CAPS, infoCommand, infoText, type InfoData } from '../../src/commands/info.js';
import { ANSWER_CAP, toJson } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeStack, tempDir, write } from '../fixtures.js';

/** info of an app whose page home has these routes and whose page about has one. */
function info(home: string[]): InfoData {
  const root = makeStack(tempDir());
  write(
    path.join(root, 'admin', 'build.ts'),
    `import { build } from '@getforma/build';
await build({
  ssr: true,
  entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }, { entry: 'src/about/app.tsx', outfile: 'about.js' }],
  routes: { ${home.map((r) => `'${r}': { js: ['home'], css: [] }, `).join('')}'/about': { js: ['about'], css: [] } },
});
`,
  );
  write(path.join(root, 'src', 'main.rs'), `fn main() { Router::new().route("/overview", get(h)).route("/about", get(a)); }\n`);
  return (infoCommand.run({}, { cwd: root, cliVersion: ownVersion() }) as { data: InfoData }).data;
}

describe('info shows every route of a page (BB-134)', () => {
  it('the first as route, and all of them as routes, in JSON and in text', () => {
    const data = info(['/', '/overview', '/deployments']);
    expect(data.pages?.[0]).toMatchObject({ name: 'home', route: '/', routes: ['/', '/overview', '/deployments'] });
    expect(data.truncated).toBe(false);
    expect(infoText(data)).toContain('  home: routes /, /overview, /deployments, declared ssr');
    // Which of them main.rs does not route is said.
    expect(infoText(data)).toContain(', route / not in main.rs');
    expect(data.untrusted_fields).toContain('pages[].routes');
  });

  it('a page with one route is as it was', () => {
    const data = info(['/']);
    expect(data.pages?.[1]).toMatchObject({ name: 'about', route: '/about' });
    expect(data.pages?.[1]).not.toHaveProperty('routes');
    expect(infoText(data)).toContain('  about: route /about, declared ssr');
    expect(infoText(data)).toContain(', route not in main.rs');
  });

  it('past the cap, a line says how many were left out', () => {
    const routes = Array.from({ length: INFO_CAPS.routes + 3 }, (_, i) => `/r${i}`);
    const data = info(routes);
    expect(data.pages?.[0].routes).toEqual(routes.slice(0, INFO_CAPS.routes));
    expect(data.truncated).toBe(true);
    expect(data.info).toContain(`page home: 3 of ${routes.length} routes were left out (at most ${INFO_CAPS.routes})`);
  });

  it('routes too long for one answer are cut to fit it, and said so', () => {
    const data = info(Array.from({ length: INFO_CAPS.routes }, (_, i) => `/r${i}/${'x'.repeat(400)}`));
    expect(toJson(data).length).toBeLessThanOrEqual(ANSWER_CAP);
    expect(infoText(data).length).toBeLessThanOrEqual(ANSWER_CAP);
    const kept = data.pages?.[0].routes?.length ?? 0;
    expect(kept).toBeGreaterThan(1);
    expect(data.truncated).toBe(true);
    expect(data.info).toContain(`page home: ${INFO_CAPS.routes - kept} of ${INFO_CAPS.routes} routes were left out to keep the answer within ${ANSWER_CAP} characters`);
  });
});

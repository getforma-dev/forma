// BB-159 (bug bash round 6, A.4 and D.1): node_modules copied from another
// system. esbuild could not start, and verify answered VERIFY-001 with the
// message "Error:", exit 2, where check answers CLI-003, exit 3, npm ci.

import { describe, expect, it } from 'vitest';
import { stackApp, tsOnlyApp, verify } from './r3-verify-app.js';

/** A build script that prints this on stderr and fails. */
const fails = (stderr: string) => `process.stderr.write(${JSON.stringify(stderr)});\nprocess.exitCode = 1;\n`;

const STACK = "    at generateBinPath (/x/node_modules/esbuild/lib/main.js:2033:17) {\n  name: 'TransformError'\n}\n\nNode.js v24.22.0\n";
const OTHER = `Error: \nYou installed esbuild for another platform than the one you're currently using.\nThis won't work because esbuild is written with native code.\n\nSpecifically the "@esbuild/linux-x64" package is present but this platform\nneeds the "@esbuild/darwin-arm64" package instead.\n\n${STACK}`;

describe("BB-159: esbuild's own program is not there for this machine", () => {
  for (const [what, stderr, said] of [
    ['of another platform', OTHER, "You installed esbuild for another platform than the one you're currently using."],
    ['not installed', `Error: The package "@esbuild/darwin-arm64" could not be found, and is needed by esbuild.\n\nIf you are installing esbuild with npm, make sure\n${STACK}`, 'The package "@esbuild/darwin-arm64" could not be found, and is needed by esbuild'],
    ['of another version', `Error: Cannot start service: Host version "0.28.2" does not match binary version "0.25.0"\n${STACK}`, 'Host version "0.28.2" does not match binary version "0.25.0"'],
  ] as const) {
    it(`${what}: CLI-003 with esbuild's words, exit 3, next npm install`, async () => {
      const r = await verify(stackApp(fails(stderr)), 'build');
      expect(r.data.diagnostics.map((d) => [d.layer, d.code])).toEqual([['build', 'CLI-003']]);
      expect(r.data.diagnostics[0].message).toContain(JSON.stringify(said).slice(1, -1));
      expect(r.data.next).toEqual(['npm install in admin/ (with network approval), then forma verify again']);
      expect(r.data.steps).toEqual({ build: 'failed' });
      expect(r.exit).toBe(3);
    }, 60_000);
  }

  it('a TypeScript-only app: npm install in the app root', async () => {
    const r = await verify(tsOnlyApp(fails(OTHER)), 'full');
    expect(r.data.next).toEqual(['npm install in the app root (with network approval), then forma verify again']);
    expect(r.exit).toBe(3);
  }, 60_000);

  it('a build that also names an error of the code keeps it', async () => {
    const r = await verify(stackApp(fails(`src/home/app.tsx:1:8: ERROR: Could not resolve "./nope"\n${OTHER}`)), 'build');
    expect(r.data.diagnostics.map((d) => d.code)).toEqual(['VERIFY-001']);
    expect(r.data.diagnostics[0]).toMatchObject({ doc: { see: 'forma explain VERIFY-001' } });
    expect(r.exit).toBe(2);
  }, 60_000);
});

describe('BB-159: the message of VERIFY-001 is never a bare error word', () => {
  for (const [what, stderr, message] of [
    ['the next line that is not blank', 'Error: \n\nThe icons are out of date.\nRun the icons script.\n    at x (/x/icons.js:1:1)\n', 'The icons are out of date.'],
    ['no line at all', 'Error:\n', 'the build script exited with 1 and said only "Error:"'],
  ] as const) {
    it(what, async () => {
      const r = await verify(stackApp(fails(stderr)), 'build');
      expect(r.data.diagnostics.map((d) => [d.code, d.message])).toEqual([['VERIFY-001', message]]);
      expect(r.exit).toBe(2);
    }, 60_000);
  }

  it('what goes on under the error word is its text, as it was', async () => {
    const r = await verify(stackApp(fails('Error:\n  - app is missing\n  - routes is missing\nmore\n')), 'build');
    expect(r.data.diagnostics[0].message).toBe('- app is missing - routes is missing');
  }, 60_000);
});

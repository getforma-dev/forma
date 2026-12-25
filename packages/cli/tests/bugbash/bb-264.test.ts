// BB-264 (3.2.5 round 2, A.3): Node.js prints the place, the source line and a
// caret line before an uncaught error. Where that source line holds `Error:`,
// VERIFY-001 gave it (a piece of tsx's own code) as what the build said.

import { describe, expect, it } from 'vitest';
import { parseBuildOutput } from '../../src/core/build-report.js';
import { stackApp, verify } from './r3-verify-app.js';

const message = (stderr: string) => {
  const found = parseBuildOutput(stderr, true, '/x');
  expect(found.map((d) => d.code)).toEqual(['VERIFY-001']);
  return found[0].message;
};
const SOURCE = '  throw new TypeError("Config Error: " + why);';

describe('BB-264: the source line Node.js quotes is not the error', () => {
  it.each([
    ['a file URL', 'file:///x/node_modules/tsx/dist/a.mjs:7'],
    ['a path', '/x/my app/build.ts:28'],
    ['a Windows path', 'C:\\x\\build.ts:28'],
    ["Node's own file", 'node:internal/modules/run_main:123'],
  ])('%s: the line that names the error is the message', (_what, place) => {
    expect(message(`${place}\n${SOURCE}\n        ^\n\nTypeError: Config Error: no url\n    at ${place}:9\n\nNode.js v24.22.0\n`)).toBe('Config Error: no url');
    expect(message(`${place}\r\n${SOURCE}\r\n\t^^^^^\r\nSyntaxError: Unexpected token\r\n`)).toBe('Unexpected token');
  });

  it('an error that the script printed before it is still the first', () => {
    expect(message(`Error: the icons are out of date\n/x/build.ts:28\n${SOURCE}\n        ^\n\nTypeError: Config Error: no url\n`)).toBe('the icons are out of date');
  });

  it('a line under a place with no caret line is what the script said', () => {
    expect(message('/x/build.ts:28\nError: the icons are out of date\nbye\n')).toBe('the icons are out of date');
  });

  it('a build script that throws, at forma verify build', async () => {
    const r = await verify(stackApp('const why = "no url"; if (why) { throw new TypeError("Config Error: " + why); }\n'), 'build');
    expect(r.data.diagnostics.map((d) => [d.code, d.message])).toEqual([['VERIFY-001', 'Config Error: no url']]);
  }, 60_000);
});

// BB-139 (bug bash round 5, D.3): esbuild's API prints a plugin error with no
// place as `error: <text>`, under "Build failed with 1 error:". verify read
// neither line for what it is: VERIFY-001, "names no BUILD code", with that
// heading as the message.

import { describe, expect, it } from 'vitest';
import { parseBuildOutput } from '../../src/core/build-report.js';

const failed = (line: string) => `/x/main.js:1467\n  let error = new Error(text);\n              ^\n\nError: Build failed with 1 error:\n${line}\n    at failureErrorWithLog (/x/main.js:1467:15)\n`;

describe("BB-139: esbuild's error line with no place", () => {
  it('one that starts with a code is the BUILD finding, with the page it names', () => {
    const found = parseBuildOutput(failed('error: BUILD-606 IR emission failed for home: Unexpected token (2:0)'), true, '/x');
    expect(found).toEqual([{ layer: 'build', code: 'BUILD-606', severity: 'error', file: '', line: 0, column: 0, page: 'home', message: 'IR emission failed for home: Unexpected token (2:0)' }]);
  });

  it('a code and no page', () => {
    const found = parseBuildOutput(failed('error: BUILD-401 no entry'), true, '/x');
    expect(found).toMatchObject([{ code: 'BUILD-401', message: 'no entry' }]);
    expect(found[0]).not.toHaveProperty('page');
  });

  it("any other text is VERIFY-001's message", () => {
    expect(parseBuildOutput(failed('error: The plugin "css" was triggered twice'), true, '/x')).toMatchObject([{ code: 'VERIFY-001', message: 'The plugin "css" was triggered twice' }]);
  });

  it('the heading is the message only when nothing is under it', () => {
    expect(parseBuildOutput('Error: Build failed with 1 error:\n', true, '/x')).toMatchObject([{ code: 'VERIFY-001', message: 'Build failed with 1 error:' }]);
  });
});

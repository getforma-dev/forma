// Bug bash round 8, integration: BB-198's stderr line names two folders of the
// user's disk, the served app root and the admin/node_modules it links to. They
// are project text (BB-120): an invisible or bidi character in a folder name is
// not passed through to the line.

import { describe, expect, it } from 'vitest';
import { linkedModulesLine } from '../../src/mcp.js';

describe("BB-198's stderr line shows its folders as project text", () => {
  it('drops a bidi override and a zero-width space from both folder names', () => {
    const line = linkedModulesLine('/w/feature‮app', '/w/main​app/admin/node_modules');
    expect(line).not.toMatch(/[‮​]/);
    expect(line).toContain('featureapp');
    expect(line).toContain('mainapp');
  });
});

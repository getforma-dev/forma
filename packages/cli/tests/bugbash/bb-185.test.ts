// BB-185 (bug bash round 7, C.5): forma-server's own line for a route of two
// or more parts (`route=/company/about ir_file=about.d8100830.ir`) was shown
// as `route=<outside-root>/about ir_file=...`: the path rule read the route,
// the space and the next field as one absolute file path. A space in a path
// never leads into a `name=` field.

import { describe, expect, it } from 'vitest';
import { relativizeText } from '../../src/core/render.js';
import { tempDir } from '../fixtures.js';

describe("BB-185: a logger's next field is no part of a path", () => {
  const ctx = { root: tempDir() };

  it.each([
    'Loaded IR module for SSR route=/company/about ir_file=about.d8100830.ir',
    'route=/a/b/c ir_file=c.1.ir',
    'route=/company/about http.method=GET',
  ])('%s is shown as printed', (line) => {
    expect(relativizeText(line, ctx)).toBe(line);
  });

  it('a real file path in the next field is still rewritten', () => {
    const out = relativizeText('route=/company/about file=/srv/other place/x.ir', ctx);
    expect(out).toContain('route=/company/about file=');
    expect(out).toContain('<outside-root>/x.ir');
    expect(out).not.toContain('srv');
  });

  it('a path with a space in a folder name is still one path', () => {
    expect(relativizeText('at /home/John Smith/x.ts', ctx)).toBe('at <outside-root>/x.ts');
  });
});

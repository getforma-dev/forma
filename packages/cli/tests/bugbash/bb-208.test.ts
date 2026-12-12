// BB-208 (bug bash round 10, E.1): a props key with a space, which the derive's
// rename accepts, is printed by the server as a bracketed, quoted segment:
// `props ["first name"]:`. The props form read the path as one word, so the
// line fell to the coded fallback: no route, no props path, no place, and the
// whole line in the message. The path is now read in the server's own syntax.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseServerOutput, stripFields, type ResolveContext } from '../../src/core/bind-parse.js';
import { readBuildConfig } from '../../src/core/entries.js';
import { findProject } from '../../src/core/project.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir } from '../fixtures.js';

function context(): ResolveContext {
  const root = makeCheckApp(tempDir());
  return { manifest: null, config: readBuildConfig(findProject(root)), root };
}

const MISSING = (key: string) => `BIND-101 route / props ${key}: TypeScript declares a field, but Rust has no such field; TypeScript app.tsx:11:35; Rust src/main.rs:21:8`;
const EXTRA = (key: string) => `BIND-201 route / props ${key}: extra Rust field is ignored and never encoded; Rust src/main.rs:22:5`;

describe('BB-208: a props key with a space', () => {
  it.each(['["first name"]', '["say \\"hi\\" now"]', 'user["first name"].city'])('%s: route, props path and both places', (key) => {
    const ctx = context();
    expect(parseServerOutput('', `${MISSING(key)}\n`, ctx)).toMatchObject([
      { code: 'BIND-101', route: '/', prop_path: key, file: path.join(ctx.root, 'admin', 'src', 'home', 'app.tsx'), line: 11, rust: { line: 21 } },
    ]);
  });

  it('its RENDER twin keeps its place too', () => {
    const ctx = context();
    const line = 'RENDER-402 route / props ["first name"]: number must be finite; TypeScript app.tsx:3:20; Rust src/main.rs:21:5';
    expect(parseServerOutput('', `${line}\n`, ctx)).toMatchObject([{ code: 'RENDER-402', prop_path: '["first name"]', line: 3 }]);
  });

  it('a BIND-201 tracing line with the key in its path= field: the finding has its place, and no field in its message', () => {
    const ctx = context();
    const line = `2026-12-11T00:43:52.835947Z  WARN forma_server: ${EXTRA('["first name"]')} code="BIND-201" route=/ path=["first name"]`;
    const [found] = parseServerOutput(`${line}\n`, '', ctx);
    expect(found).toMatchObject({ code: 'BIND-201', route: '/', prop_path: '["first name"]', rust: { line: 22 } });
    expect(found.message).not.toContain('path=');
  });

  it('a path= field whose value holds a space is a field', () => {
    expect(stripFields('extra field code="BIND-201" route=/ path=["first name"]')).toBe('extra field');
  });
});

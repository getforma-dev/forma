// BB-098 (bug bash round 4, A.4): rustc and file!() name a Rust file from the
// cargo workspace root. In an app that is a member of a workspace above it,
// the CLI took that path as relative to the app, and named a file that does
// not exist (`apps/minimal/src/main.rs` inside apps/minimal).

import { mkdirSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { logLayer } from '../../src/commands/check.js';
import { parseServerOutput, type ResolveContext } from '../../src/core/bind-parse.js';
import { parseCargo } from '../../src/core/cargo.js';
import { readBuildConfig } from '../../src/core/entries.js';
import { findProject } from '../../src/core/project.js';
import { displayPath } from '../../src/core/render.js';
import { makeCheckApp } from '../check-fixtures.js';
import { tempDir, write } from '../fixtures.js';

/** A workspace with the app as its member `apps/minimal`; the app's root and the context its findings resolve in. */
function member(): { ws: string; root: string; ctx: ResolveContext } {
  const ws = tempDir();
  const root = path.join(ws, 'apps', 'minimal');
  mkdirSync(root, { recursive: true });
  makeCheckApp(root);
  write(path.join(root, 'src', 'main.rs'), 'fn main() {}\n');
  return { ws, root, ctx: { manifest: null, config: readBuildConfig(findProject(root)), root } };
}

const rustc = (file: string) =>
  `${JSON.stringify({ reason: 'compiler-message', message: { level: 'error', message: 'cannot find type `Strng` in this scope', code: { code: 'E0425' }, spans: [{ file_name: file, line_start: 21, column_start: 12, is_primary: true }] } })}\n`;
const bind = (file: string) => `BIND-101 route / props count: TypeScript declares "count", but Rust has no such field (Rust fields: ["counter"]); TypeScript app.tsx:3:20; Rust ${file}:20:8\n`;
/** A finding's Rust file as an answer shows it. */
const shown = (file: string | undefined, root: string) => displayPath(file ?? '', { root });

describe('a Rust path in a member of a cargo workspace is the file inside the app root (BB-098)', () => {
  it("cargo's finding", () => {
    const { root } = member();
    const out = parseCargo(rustc('apps/minimal/src/main.rs'), '', 101, root);
    expect(out.findings).toHaveLength(1);
    expect(shown(out.findings[0].file, root)).toBe('src/main.rs');
    expect(out.findings[0]).toMatchObject({ line: 21, column: 12 });
  });

  it('a BIND and a RENDER location, in verify full and in check --log', () => {
    const { root, ctx } = member();
    const at = { line: 20, col: 8 };
    const started = parseServerOutput('', bind('apps/minimal/src/main.rs'), ctx);
    expect(started[0].rust).toMatchObject(at);
    expect(shown(started[0].rust?.file, root)).toBe('src/main.rs');
    const served = parseServerOutput(`2026-12-10T04:00:00Z ERROR app: ${bind('apps/minimal/src/main.rs').replace('BIND-101', 'RENDER-404')}`, '', ctx);
    expect(shown(served[0].rust?.file, root)).toBe('src/main.rs');
    const log = logLayer(findProject(root), ctx.config, { text: bind('apps/minimal/src/main.rs'), info: [] });
    expect(shown(log.diagnostics[0].rust?.file, root)).toBe('src/main.rs');
  });

  it('the app root is looked in first, and a path found nowhere stays as it was', () => {
    const { ws, root } = member();
    write(path.join(ws, 'src', 'main.rs'), 'fn main() {}\n');
    const of = (file: string) => shown(parseCargo(rustc(file), '', 101, root).findings[0].file, root);
    expect(of('src/main.rs')).toBe('src/main.rs');
    expect(of('src/gone.rs')).toBe('src/gone.rs');
    // Another member's file is not the app's: it exists above the root, and its real path is outside it.
    write(path.join(ws, 'crates', 'shared', 'src', 'lib.rs'), '');
    expect(of('crates/shared/src/lib.rs')).toBe('crates/shared/src/lib.rs');
  });

  it.skipIf(process.platform === 'win32')('a link above the root that leads into it is the file it leads to; one inside that leads out is not shown as inside', () => {
    const { ws, root } = member();
    symlinkSync(path.join(root, 'src'), path.join(ws, 'linked'));
    write(path.join(ws, 'secret.rs'), '');
    symlinkSync(path.join(ws, 'secret.rs'), path.join(ws, 'apps', 'minimal', 'src', 'out.rs'));
    const of = (file: string) => shown(parseCargo(rustc(file), '', 101, root).findings[0].file, root);
    expect(of('linked/main.rs')).toBe('src/main.rs');
    expect(of('apps/minimal/src/out.rs')).toBe('apps/minimal/src/out.rs');
  });
});

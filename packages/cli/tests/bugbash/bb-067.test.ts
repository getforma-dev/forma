// BB-067 (bug bash round 3, T4.8): a failed build always said it "leaves the
// previous admin/dist in place", also in a TypeScript-only app (no admin/) and
// when no dist was ever built, while the same answer said "dist: absent".
// forma explain VERIFY-001 repeated it.
//
// The line names the folder the build writes (outputDir, from the app root)
// and says "previous" only when an earlier build's manifest was there. The
// other lines that named admin/ or admin/dist as constants follow the app.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { VERIFY_CATALOGUE } from '../../src/commands/verify.js';
import { write } from '../fixtures.js';
import { MANIFEST, stackApp, tsOnlyApp, verify, WRITES_MANIFEST } from './r3-verify-app.js';

const FAILS = "process.stderr.write('Error: boom\\n');\nprocess.exit(1);\n";
const about = (info: string[]) => info.filter((l) => l.includes('nothing after the build ran'));

describe('BB-067: what a failed build left, by its real folder', () => {
  it('a TypeScript-only app that was never built: no admin/dist, no "previous"', async () => {
    const r = await verify(tsOnlyApp(FAILS), 'build');
    expect(r.data.dist_mode).toBe('absent');
    expect(about(r.data.info)).toEqual(['a failed build wrote no dist; nothing after the build ran']);
    expect(r.data.info.join('\n')).not.toMatch(/admin\/dist|previous/);
  }, 60_000);

  it('a stack app that was never built: admin/dist, no "previous"', async () => {
    const r = await verify(stackApp(FAILS), 'build');
    expect(about(r.data.info)).toEqual(['a failed build wrote no admin/dist; nothing after the build ran']);
  }, 60_000);

  it('a stack app with an earlier dist keeps the line as it was', async () => {
    const root = stackApp(FAILS);
    write(path.join(root, 'admin', 'dist', 'manifest.json'), MANIFEST);
    const r = await verify(root, 'build');
    expect(about(r.data.info)).toEqual(['a failed build leaves the previous admin/dist in place; nothing after the build ran']);
  }, 60_000);

  it('another outputDir is named as it is', async () => {
    const root = stackApp(FAILS, 'public/out');
    write(path.join(root, 'admin', 'public', 'out', 'manifest.json'), MANIFEST);
    const r = await verify(root, 'build');
    expect(about(r.data.info)).toEqual(['a failed build leaves the previous admin/public/out in place; nothing after the build ran']);
    const ts = tsOnlyApp(FAILS);
    write(path.join(ts, 'dist', 'manifest.json'), MANIFEST);
    expect(about((await verify(ts, 'build')).data.info)).toEqual(['a failed build leaves the previous dist in place; nothing after the build ran']);
  }, 60_000);

  it('a failed build that wrote the manifest, or removed the earlier one, is said to have', async () => {
    const wrote = await verify(stackApp(`${WRITES_MANIFEST()}process.exit(1);\n`), 'build');
    expect(about(wrote.data.info)).toEqual(['a failed build wrote admin/dist before it failed; nothing after the build ran']);
    const root = stackApp("require('fs').rmSync('dist', { recursive: true });\nprocess.exit(1);\n");
    write(path.join(root, 'admin', 'dist', 'manifest.json'), MANIFEST);
    expect(about((await verify(root, 'build')).data.info)).toEqual(['a failed build removed the previous admin/dist; nothing after the build ran']);
  }, 60_000);

  it('VERIFY-001 does not say which folder, or that there was an earlier build', async () => {
    expect(VERIFY_CATALOGUE['VERIFY-001'].why).not.toMatch(/admin\/dist|previous/);
    const r = await verify(tsOnlyApp(FAILS), 'build');
    expect(r.data.diagnostics.map((d) => d.code)).toEqual(['VERIFY-001']);
    expect(r.data.diagnostics[0].why).not.toMatch(/admin\/dist|previous/);
  }, 60_000);
});

describe('BB-067: the other lines that named admin/ or admin/dist as constants', () => {
  it('a TypeScript-only app whose build wrote no manifest: the next line names no admin/', async () => {
    const r = await verify(tsOnlyApp('// writes nothing\n'), 'build');
    expect(r.data.diagnostics.map((d) => d.code)).toEqual(['CLI-007']);
    expect(r.data.next).toEqual(['npm run build in the app root, then forma verify full']);
    expect(r.data.diagnostics[0].why).not.toContain('admin/');
    expect(r.data.diagnostics[0].fix).not.toContain('admin/');
  }, 60_000);

  it('a stack app keeps its next line as it was', async () => {
    const r = await verify(stackApp('// writes nothing\n'), 'build');
    expect(r.data.next).toEqual(['npm run build:ssr in admin/, then forma verify full']);
  }, 60_000);

  it('browser-mode routes for server-rendered pages are said of the folder the build wrote', async () => {
    const browser = JSON.stringify({ routes: { '/': { mode: 'browser' } }, aliases: {} });
    const root = stackApp(WRITES_MANIFEST('public/out').replace(JSON.stringify(MANIFEST), JSON.stringify(browser)), 'public/out');
    const r = await verify(root, 'build');
    expect(r.data.dist_mode).toBe('browser');
    expect(r.data.info.filter((l) => l.includes('browser-mode routes'))).toEqual(['admin/public/out holds browser-mode routes for server-rendered pages (as npm run build leaves them)']);
  }, 60_000);
});

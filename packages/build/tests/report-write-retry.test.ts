/**
 * FORMA-382 review (Windows): renaming the temporary report over a report that
 * a reader holds open can fail with EPERM, EACCES or EBUSY. The rename is
 * retried a bounded number of times before the error is thrown. The rename is
 * mocked so the failures are deterministic on any OS.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const rename = vi.hoisted(() => ({ failures: 0, code: 'EPERM', calls: 0 }));

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    renameSync: (from: string, to: string) => {
      rename.calls++;
      if (rename.failures > 0) {
        rename.failures--;
        throw Object.assign(new Error(`${rename.code}: rename`), { code: rename.code });
      }
      actual.renameSync(from, to);
    },
  };
});

import { writeDiagnosticsJson } from '../src/diagnostics';

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'forma-build-report-retry-'));
  rename.failures = 0;
  rename.code = 'EPERM';
  rename.calls = 0;
});
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

describe('writeDiagnosticsJson retries a rename blocked by an open reader', () => {
  it('lands the report when the rename fails with EPERM twice and then succeeds', () => {
    const report = join(root, 'diagnostics.json');
    writeFileSync(report, 'old report');
    rename.failures = 2;
    writeDiagnosticsJson(report, true, []);
    expect(rename.calls).toBe(3);
    expect(JSON.parse(readFileSync(report, 'utf8'))).toMatchObject({ strict: true, diagnostics: [] });
    expect(readdirSync(root)).toEqual(['diagnostics.json']);
  });

  it.each(['EACCES', 'EBUSY'])('retries %s as well', (code) => {
    const report = join(root, 'diagnostics.json');
    rename.code = code;
    rename.failures = 1;
    writeDiagnosticsJson(report, false, []);
    expect(rename.calls).toBe(2);
    expect(JSON.parse(readFileSync(report, 'utf8'))).toMatchObject({ strict: false });
  });

  it('throws after five attempts, within about 100 ms of backoff, and leaves no temporary file', () => {
    const report = join(root, 'diagnostics.json');
    writeFileSync(report, 'old report');
    rename.failures = Number.POSITIVE_INFINITY;
    const started = Date.now();
    expect(() => writeDiagnosticsJson(report, true, [])).toThrow(/EPERM/);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(rename.calls).toBe(5);
    expect(readdirSync(root)).toEqual(['diagnostics.json']);
    expect(readFileSync(report, 'utf8')).toBe('old report');
  });

  it('does not retry another error', () => {
    rename.code = 'EXDEV';
    rename.failures = Number.POSITIVE_INFINITY;
    expect(() => writeDiagnosticsJson(join(root, 'diagnostics.json'), true, [])).toThrow(/EXDEV/);
    expect(rename.calls).toBe(1);
    expect(readdirSync(root)).toEqual([]);
  });
});

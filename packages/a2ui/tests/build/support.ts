import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect } from 'vitest';

/** A path as the compiler and a module's address have it, on Windows too. */
export const slashed = (path: string): string => path.replaceAll('\\', '/');

/** The two example catalogs: what an application writes, and with `generated/` what it commits. */
export const REPORTS = resolve(__dirname, '../fixtures/reports');
export const CONTROLS = resolve(__dirname, '../fixtures/controls');
export const UPSTREAM = resolve(__dirname, '../../../../spec/vendor/a2ui/upstream');
export const readJson = (file: string): Record<string, unknown> => JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;

/** What to change in the example catalog: a file, a text in it, and the text in its place. No text takes the file away, and "" to replace makes a new one. */
export type Edit = readonly [file: string, from: string, to?: string];
export interface Declared {
  readonly files?: Readonly<Record<string, string>>;
  readonly written?: readonly string[];
  readonly again?: readonly string[];
  readonly error?: { readonly name: string; readonly message: string; readonly file?: string; readonly line?: number; readonly column?: number; readonly stack: string };
}

/** One text of a file replaced. A text that is not there exactly once would test nothing. */
export function edited(text: string, from: string, to: string): string {
  expect(text.split(from), from).toHaveLength(2);
  return text.replace(from, () => to);
}

/** Declares the example catalog once for each list of edits, each in a folder of its own, in a process that knows nothing of this one. */
export function declare(cases: readonly (readonly Edit[])[], look: (folders: readonly string[], results: readonly Declared[]) => void): void {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'forma-a2ui-define-')));
  try {
    const folders = cases.map((edits, index) => {
      const folder = join(scratch, String(index), 'reports');
      cpSync(REPORTS, folder, { recursive: true });
      for (const [file, from, to] of edits) {
        if (to === undefined) rmSync(join(folder, file));
        else if (from === '') writeFileSync(join(folder, file), to, { flag: 'wx' });
        else writeFileSync(join(folder, file), edited(readFileSync(join(folder, file), 'utf8'), from, to));
      }
      return folder;
    });
    const { stdout, stderr, status } = spawnSync(process.execPath, [join(__dirname, 'declare.mjs'), ...folders], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    expect(status, stderr).toBe(0);
    look(folders, JSON.parse(stdout) as Declared[]);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

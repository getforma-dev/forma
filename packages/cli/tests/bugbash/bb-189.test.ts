// BB-189 (bug bash round 7, D.5): when a crate the app uses, and not the app,
// needs a newer Rust, verify said "older than the app asks for (rust-version
// 1.85 in Cargo.toml)" of a Rust that meets 1.85.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCargo } from '../../src/core/cargo.js';
import { tempDir, write } from '../fixtures.js';

const app = (): string => {
  const root = tempDir();
  write(path.join(root, 'Cargo.toml'), '[package]\nname = "minimal"\nversion = "0.1.0"\nrust-version = "1.85"\n');
  return root;
};
const tooOld = (...packages: string[]) => `error: rustc 1.85.1 is not supported by the following packages:\n${packages.map((p) => `  ${p} requires rustc 1.88.0\n`).join('')}\n`;

describe("BB-189: the app's rust-version is quoted only of the app", () => {
  it('only other packages listed: a crate the app uses, and no rust-version', () => {
    const environment = parseCargo('', tooOld('darling@0.24.1', 'diesel@2.4.1'), 101, app()).environment!;
    expect(environment.code).toBe('CLI-003');
    expect(environment.message).toContain('a crate the app uses');
    expect(environment.message).not.toContain('rust-version');
  });

  it("control: the app's own package listed: its rust-version is quoted", () => {
    expect(parseCargo('', tooOld('diesel@2.4.1', 'minimal@0.1.0'), 101, app()).environment!.message).toContain('rust-version 1.85');
  });
});

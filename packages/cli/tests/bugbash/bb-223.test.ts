import path from 'node:path';
import { expect, it } from 'vitest';
import { findProject } from '../../src/core/project.js';
import { readVersions } from '../../src/core/versions.js';
import { makeStack, tempDir, write } from '../fixtures.js';

it('names only the Cargo requirements that exclude the exact prerelease in the repair command', () => {
  const version = '3.2.0-rc.3';
  const root = makeStack(tempDir(), { core: version, build: version }, { 'forma-server': '3.1.0', 'forma-ir': '3.1.0' });
  write(
    path.join(root, 'Cargo.toml'),
    '[package]\nname = "app"\nversion = "0.1.0"\n\n[dependencies]\nforma-server = "^3.1.0"\nforma-ir = "3.2.0-rc.1"\n',
  );
  expect(readVersions(findProject(root), '3.2.1').next[0]).toBe('Set forma-server to 3.2.0-rc.3 in Cargo.toml (in the app root)');
});

it('resolves changed prerelease requirements before selecting the precise versions', () => {
  const version = '3.2.0-rc.3';
  const root = makeStack(tempDir(), { core: version, build: version }, { 'forma-server': '3.1.0', 'forma-ir': '3.1.0' });
  write(
    path.join(root, 'Cargo.toml'),
    '[package]\nname = "app"\nversion = "0.1.0"\n\n[dependencies]\nforma-server = "3.2.0-rc.1"\nforma-ir = "3.2.0-rc.1"\n',
  );
  const commands = readVersions(findProject(root), '3.2.1').next.filter((line) => line.startsWith('cargo '));
  expect(commands.slice(0, 2)).toEqual(['cargo update --workspace', 'cargo update -p forma-server --precise 3.2.0-rc.3']);
});

it.each([
  ['>3.1, <=3.2.0-rc.3', true],
  ['3.2, >=3.2.0-rc.1', true],
  ['<=3.2, >=3.2.0-rc.1', false],
  ['~3.2, >=3.2.0-rc.1', false],
  ['3.*, >=3.2.0-rc.1', false],
] as const)('uses Cargo semantics for the partial requirement %s', (requirement, admitted) => {
  const version = '3.2.0-rc.3';
  const root = makeStack(tempDir(), { core: version, build: version }, { 'forma-server': '3.1.0' });
  write(path.join(root, 'Cargo.toml'), `[package]\nname = "app"\nversion = "0.1.0"\n\n[dependencies]\nforma-server = "${requirement}"\n`);
  const edits = readVersions(findProject(root), '3.2.1').next.filter((line) => line.startsWith('Set '));
  expect(edits).toEqual(admitted ? [] : ['Set forma-server to 3.2.0-rc.3 in Cargo.toml (in the app root)']);
});

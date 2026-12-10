// BB-017 (bug bash stage 1, T2.4): a UTF-8 BOM before a JSON file's text is
// accepted wherever the CLI reads JSON, as npm accepts it. verify used to
// refuse with a false CLI-003 "package.json has no build:ssr or build script".

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { verifyCommand } from '../../src/commands/verify.js';
import { parseJson } from '../../src/core/json.js';
import { findProject } from '../../src/core/project.js';
import type { VerifyData } from '../../src/core/render.js';
import { ownVersion, readVersions } from '../../src/core/versions.js';
import { makeStack, makeTsOnly, tempDir, write } from '../fixtures.js';

const CLI = ownVersion();
const BOM = '\uFEFF';
const MANIFEST = JSON.stringify({ routes: { '/': { mode: 'ssr' } }, aliases: {} });

function withBom(file: string): void {
  writeFileSync(file, BOM + readFileSync(file, 'utf8'));
}

describe('BB-017: a leading BOM in JSON', () => {
  it('verify build runs the build:ssr script of an admin/package.json with a BOM (no CLI-003)', async () => {
    const root = makeStack(tempDir());
    const pkg = path.join(root, 'admin', 'package.json');
    const script = `node -e "require('fs').mkdirSync('dist',{recursive:true});require('fs').writeFileSync('dist/manifest.json','${MANIFEST.replace(/"/g, '\\"')}')"`;
    write(pkg, BOM + JSON.stringify({ name: 'admin', private: true, scripts: { 'build:ssr': script }, dependencies: { '@getforma/core': '=3.2.0' } }));
    const env = { ...process.env };
    delete env.FORMA_CLI_NO_EXEC;
    const r = (await verifyCommand.run({ level: 'build' }, { cwd: root, cliVersion: CLI, env })) as { exit: number; data: VerifyData };
    expect(r.data.diagnostics.map((d) => d.code)).not.toContain('CLI-003');
    expect(r.data.steps.build).toBe('ok');
    expect(r.exit).toBe(0);
  });

  it('finds a TypeScript-only app whose package.json starts with a BOM', () => {
    const root = makeTsOnly(tempDir());
    withBom(path.join(root, 'package.json'));
    expect(findProject(root).mode).toBe('ts-only');
  });

  it('reads an installed package.json with a BOM', () => {
    const root = makeStack(tempDir());
    withBom(path.join(root, 'admin', 'node_modules', '@getforma', 'core', 'package.json'));
    expect(readVersions(findProject(root), CLI).versions.core).toBe('3.2.0');
  });

  it('parseJson drops one leading BOM and nothing else', () => {
    expect(parseJson(`${BOM}{"a":1}`)).toEqual({ a: 1 });
    expect(parseJson('{"a":1}')).toEqual({ a: 1 });
    expect(() => parseJson(`${BOM}${BOM}{"a":1}`)).toThrow();
  });

  it('no source file holds the BOM as a literal, invisible character (it is written \\uFEFF)', () => {
    const src = path.join(import.meta.dirname, '..', '..', 'src');
    const holding = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.ts'))
      .filter((f) => readFileSync(path.join(src, f), 'utf8').includes(BOM));
    expect(holding).toEqual([]);
  });
});

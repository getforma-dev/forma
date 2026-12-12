// Fake apps for the round 3 verify tests (BB-063 to BB-067): a stack app whose
// build script is a node file, a stub cargo on PATH, and verify run in-process.
// Only what verify reads is there; nothing is downloaded or compiled.

import { chmodSync } from 'node:fs';
import path from 'node:path';
import { verifyCommand } from '../../src/commands/verify.js';
import type { VerifyData } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeStack, makeTsOnly, tempDir, write } from '../fixtures.js';

export const CLI = ownVersion();
export const MANIFEST = JSON.stringify({ routes: { '/': { mode: 'ssr' } }, aliases: {} });

export const buildTs = (outputDir = 'dist') => `import { build } from '@getforma/build';

await build({
  app: 'fake',
  ssr: true,
  entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }],
  routes: { '/': { js: ['home'], css: [] } },
  outputDir: '${outputDir}',
});
`;

const embed = (outputDir: string) => `use rust_embed::RustEmbed;

#[derive(RustEmbed)]
#[folder = "admin/${outputDir}/"]
struct Assets;

fn main() {}
`;

/** The build script's first lines: it writes the manifest, as a passing build does. */
export const WRITES_MANIFEST = (outputDir = 'dist') =>
  `const fs = require('fs');\nfs.mkdirSync('${outputDir}', { recursive: true });\nfs.writeFileSync('${outputDir}/manifest.json', ${JSON.stringify(MANIFEST)});\n`;

/** A stack app whose build:ssr script is `node build-fake.cjs` with `buildJs` as its text (run in admin/). */
export function stackApp(buildJs: string, outputDir = 'dist'): string {
  const root = makeStack(tempDir());
  const admin = path.join(root, 'admin');
  write(path.join(admin, 'package.json'), JSON.stringify({ name: 'admin', private: true, scripts: { 'build:ssr': 'node build-fake.cjs' }, dependencies: { '@getforma/core': '=3.2.0' } }));
  write(path.join(admin, 'build-fake.cjs'), buildJs);
  write(path.join(admin, 'build.ts'), buildTs(outputDir));
  write(path.join(admin, 'src', 'home', 'app.tsx'), "import { mount } from '@getforma/core';\n");
  write(path.join(root, 'src', 'main.rs'), embed(outputDir));
  return root;
}

/** A TypeScript-only app (no admin/, no Cargo.toml) with the same build script, run in the root. */
export function tsOnlyApp(buildJs: string, outputDir = 'dist'): string {
  const root = makeTsOnly(tempDir());
  write(path.join(root, 'package.json'), JSON.stringify({ name: 'web', private: true, scripts: { build: 'node build-fake.cjs' }, dependencies: { '@getforma/core': '3.2.0' } }));
  write(path.join(root, 'build-fake.cjs'), buildJs);
  write(path.join(root, 'build.ts'), buildTs(outputDir));
  write(path.join(root, 'src', 'home', 'app.tsx'), "import { mount } from '@getforma/core';\n");
  return root;
}

/** A folder to put first on PATH: its `cargo` is `sh` (a POSIX shell script; `$*` is cargo's arguments). */
export function stubCargo(sh: string): string {
  const bin = tempDir();
  write(path.join(bin, 'cargo'), `#!/bin/sh\n${sh}\n`);
  chmodSync(path.join(bin, 'cargo'), 0o755);
  return bin;
}

/** The environment verify runs in: `bin` (a stub cargo) first on PATH, and no cargo setting of the caller's. */
export function verifyEnv(bin?: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  if (bin) env.PATH = [bin, path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter);
  if (bin) delete env.Path;
  delete env.FORMA_CLI_NO_EXEC;
  delete env.CARGO_TARGET_DIR;
  delete env.CARGO_BUILD_TARGET_DIR;
  delete env.CARGO_BUILD_TARGET;
  return env;
}

export interface Ran {
  exit: number;
  data: VerifyData;
}

/** forma verify <level> in `root`, in-process. */
export async function verify(root: string, level: 'build' | 'full', bin?: string): Promise<Ran> {
  return (await verifyCommand.run({ level }, { cwd: root, cliVersion: CLI, env: verifyEnv(bin) })) as Ran;
}

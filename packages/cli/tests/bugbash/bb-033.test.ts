// BB-033 (bug bash stage 1 round 2, T2.1): `forma verify full` said done: yes
// while the server served a stale admin/dist. build.ts wrote to another
// outputDir ('out') than the folder src/main.rs embeds (`#[folder =
// "admin/dist/"]`): BB-015's fix taught verify to follow outputDir, so the
// manifest in admin/out proved the build, and the binary was then bound and
// probed against the earlier admin/dist. D17: verify full is the done
// command; CLI-007 is 'Stale or browser-mode dist for an SSR page'.
//
// The build is a stub script, as in bb-015.test.ts. PATH holds no cargo, so a
// run that passes the dist step stops at 'cargo was not found' (CLI-003):
// that refusal is how these tests see "the dist step passed".

import { utimesSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { verifyCommand } from '../../src/commands/verify.js';
import { CliRefusal } from '../../src/core/codes.js';
import type { VerifyData } from '../../src/core/render.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeStack, tempDir, write } from '../fixtures.js';

const CLI = ownVersion();
const MANIFEST = JSON.stringify({ routes: { '/': { mode: 'ssr' } }, aliases: {} });

const buildTs = (outputDir: string) => `import { build } from '@getforma/build';

await build({
  app: 'fake',
  ssr: true,
  entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }],
  routes: { '/': { js: ['home'], css: [] } },
  outputDir: '${outputDir}',
});
`;

const mainRs = (folder: string) => `use rust_embed::RustEmbed;

// #[folder = "admin/commented-out/"]
#[derive(RustEmbed)]
#[folder = "${folder}"]
struct Assets;

fn main() {}
`;

/** An app whose build script writes <outputDir>/manifest.json in the run, with an hour-old admin/dist beside it. */
function app(outputDir: string, folder: string | null): string {
  const root = makeStack(tempDir());
  const admin = path.join(root, 'admin');
  write(path.join(admin, 'package.json'), JSON.stringify({ name: 'admin', private: true, scripts: { 'build:ssr': 'node build-fake.cjs' }, dependencies: { '@getforma/core': '=3.2.0' } }));
  write(path.join(admin, 'build-fake.cjs'), `const fs = require('fs');\nfs.mkdirSync(${JSON.stringify(outputDir)}, { recursive: true });\nfs.writeFileSync(${JSON.stringify(`${outputDir}/manifest.json`)}, ${JSON.stringify(MANIFEST)});\n`);
  write(path.join(admin, 'build.ts'), buildTs(outputDir));
  write(path.join(admin, 'src', 'home', 'app.tsx'), "import { mount } from '@getforma/core';\n");
  write(path.join(root, 'src', 'main.rs'), folder === null ? 'fn main() {}\n' : mainRs(folder));
  const stale = path.join(admin, 'dist', 'manifest.json');
  write(stale, MANIFEST);
  const old = new Date(Date.now() - 3600_000);
  utimesSync(stale, old, old);
  return root;
}

type Outcome = { kind: 'answer'; exit: number; data: VerifyData } | { kind: 'cargo-not-found' };

/** verify full with no cargo on PATH: the answer, or the refusal that says the run reached the cargo step. */
async function verifyFull(root: string): Promise<Outcome> {
  const env = { ...process.env, PATH: [path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter) };
  delete (env as Record<string, unknown>).FORMA_CLI_NO_EXEC;
  delete (env as Record<string, unknown>).Path;
  try {
    const r = (await verifyCommand.run({ level: 'full' }, { cwd: root, cliVersion: CLI, env })) as { exit: number; data: VerifyData };
    return { kind: 'answer', ...r };
  } catch (err) {
    if (err instanceof CliRefusal && err.code === 'CLI-003' && err.message === 'cargo was not found on PATH') return { kind: 'cargo-not-found' };
    throw err;
  }
}

describe.skipIf(process.platform === 'win32')('verify full ties the dist the build wrote to the dist the binary embeds (BB-033)', () => {
  it("outputDir 'out' but src/main.rs embeds admin/dist: CLI-007 naming both folders, dist failed, not done, exit 2", async () => {
    const r = await verifyFull(app('out', 'admin/dist/'));
    expect(r.kind).toBe('answer');
    if (r.kind !== 'answer') return;
    const found = r.data.diagnostics.find((d) => d.code === 'CLI-007');
    expect(found?.message).toContain('admin/out');
    expect(found?.message).toContain('admin/dist');
    expect(found?.message).toContain('src/main.rs');
    expect(r.data.steps.dist).toBe('failed');
    // Nothing after the dist step ran.
    expect(r.data.steps.cargo).toBeUndefined();
    expect(r.data.done).toBe(false);
    expect(r.exit).toBe(2);
    expect(r.data.next[0]).toContain('admin/build.ts');
  }, 60_000);

  it("control: outputDir 'out' and #[folder = \"admin/out/\"]: the dist step passes", async () => {
    expect((await verifyFull(app('out', 'admin/out/'))).kind).toBe('cargo-not-found');
  }, 60_000);

  it("control: the template's shape, outputDir 'dist' and #[folder = \"admin/dist/\"], passes", async () => {
    expect((await verifyFull(app('dist', 'admin/dist/'))).kind).toBe('cargo-not-found');
  }, 60_000);
});

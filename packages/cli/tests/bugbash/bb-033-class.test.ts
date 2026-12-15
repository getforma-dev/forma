// BB-033, the members of its class (the fix commit's tests): every place
// verify or info assumes which dist the running server reads.

import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { infoCommand } from '../../src/commands/info.js';
import { distLink, manifestFile, outputFolder } from '../../src/core/build-report.js';
import { readBuildConfig } from '../../src/core/entries.js';
import { findProject } from '../../src/core/project.js';
import { embedFoldersIn } from '../../src/core/rust-scan.js';
import { ownVersion } from '../../src/core/versions.js';
import { makeStack, tempDir, write } from '../fixtures.js';

const buildTs = (outputDir: string) => `import { build } from '@getforma/build';
await build({
  app: 'fake',
  ssr: true,
  entryPoints: [{ entry: 'src/home/app.tsx', outfile: 'home.js' }],
  routes: { '/': { js: ['home'], css: [] } },
  outputDir: ${outputDir},
});
`;

function app(outputDir: string, mainRs: string) {
  const root = makeStack(tempDir());
  write(path.join(root, 'admin', 'build.ts'), buildTs(outputDir));
  write(path.join(root, 'admin', 'src', 'home', 'app.tsx'), "import { mount } from '@getforma/core';\n");
  write(path.join(root, 'src', 'main.rs'), mainRs);
  const project = findProject(root);
  return { root, project, config: readBuildConfig(project) };
}

const embed = (folder: string) => `#[derive(RustEmbed)]\n#[folder = ${folder}]\nstruct Assets;\nfn main() {}\n`;

describe('the #[folder] attributes of a Rust source (BB-033)', () => {
  it('a literal, a raw string and a spaced attribute are read, with their lines; a comment and a string are not', () => {
    const src = [
      '// #[folder = "in/a/comment/"]',
      'const S: &str = "#[folder = \\"in/a/string/\\"]";',
      '#[derive(RustEmbed)]',
      '#[folder = "admin/dist/"]',
      'struct A;',
      '# [ folder = r#"admin/raw/"# ]',
      'struct B;',
      '#[folder = FOLDER]',
      'struct C;',
    ].join('\n');
    expect(embedFoldersIn(src, '/app/src/main.rs')).toEqual([
      { folder: 'admin/dist/', file: '/app/src/main.rs', line: 4 },
      { folder: 'admin/raw/', file: '/app/src/main.rs', line: 6 },
      { folder: null, file: '/app/src/main.rs', line: 8 },
    ]);
  });
});

describe('distLink: the folder the build writes against the folder the binary embeds (BB-033)', () => {
  it("same: the template's shape, and an outputDir outside admin/ that the embed names", () => {
    const template = app("'dist'", embed('"admin/dist/"'));
    expect(distLink(template.project, template.config)).toEqual({ state: 'same' });
    const outside = app("'../static'", embed('"static"'));
    expect(distLink(outside.project, outside.config)).toEqual({ state: 'same' });
  });

  it('same: no outputDir at all is dist', () => {
    const a = app('undefined', embed('"admin/dist/"'));
    expect(distLink(a.project, a.config)).toEqual({ state: 'same' });
  });

  it('differs: the embed names another folder of the frontend; it says where', () => {
    const a = app("'out'", embed('"admin/dist/"'));
    expect(distLink(a.project, a.config)).toEqual({
      state: 'differs',
      built: path.join(a.root, 'admin', 'out'),
      embedded: path.join(a.root, 'admin', 'dist'),
      file: path.join(a.root, 'src', 'main.rs'),
      line: 2,
    });
  });

  it('same wins: two embeds, one of them the build folder', () => {
    const a = app("'out'", `${embed('"admin/dist/"')}#[derive(RustEmbed)]\n#[folder = "admin/out"]\nstruct Other;\n`);
    expect(distLink(a.project, a.config)).toEqual({ state: 'same' });
  });

  it('unknown, never a refusal: no attribute, a non-literal one, a $VAR path, an embed of something that is not the frontend, no main.rs', () => {
    for (const mainRs of ['fn main() {}\n', embed('FOLDER'), embed('"$CARGO_MANIFEST_DIR/admin/dist"'), embed('"migrations/"')]) {
      const a = app("'out'", mainRs);
      expect(distLink(a.project, a.config), mainRs).toEqual({ state: 'unknown' });
    }
    const root = makeStack(tempDir());
    expect(distLink(findProject(root), null)).toEqual({ state: 'unknown' });
  });
});

describe('one dist for verify, check --log and info (BB-033)', () => {
  it('manifestFile and outputFolder follow outputDir; a non-literal outputDir falls back to dist and is named unread', () => {
    const out = app("'out'", 'fn main() {}\n');
    expect(outputFolder(out.project, out.config)).toBe(path.join(out.root, 'admin', 'out'));
    expect(manifestFile(out.project, out.config)).toBe(path.join(out.root, 'admin', 'out', 'manifest.json'));
    const computed = app("process.env.OUT ?? 'elsewhere'", 'fn main() {}\n');
    expect(computed.config!.outputDir).toBeUndefined();
    expect(computed.config!.unread).toContain('outputDir');
    expect(outputFolder(computed.project, computed.config)).toBe(path.join(computed.root, 'admin', 'dist'));
  });

  const info = async (root: string) => (await infoCommand.run({}, { cwd: root, cliVersion: ownVersion() })).data as { info?: string[]; pages?: Array<{ name: string; built?: string | null }> };

  it("info reads the built modes from the build's folder: outputDir 'out' with a matching embed", async () => {
    const a = app("'out'", embed('"admin/out/"'));
    // The build's own manifest says ssr; an older admin/dist says browser.
    write(path.join(a.root, 'admin', 'out', 'manifest.json'), JSON.stringify({ routes: { '/': { mode: 'ssr', ir: 'home.ir' } }, aliases: {} }));
    write(path.join(a.root, 'admin', 'dist', 'manifest.json'), JSON.stringify({ routes: { '/': { mode: 'browser' } }, aliases: {} }));
    const data = await info(a.root);
    expect(JSON.stringify(data)).toContain('"mode_built":"ssr"');
    expect(JSON.stringify(data)).not.toContain('"mode_built":"browser"');
    expect((data.info ?? []).some((l) => l.includes('embeds'))).toBe(false);
  });

  it('info says so when the server embeds another folder than the build writes', async () => {
    const a = app("'out'", embed('"admin/dist/"'));
    const data = await info(a.root);
    expect(data.info).toContain('build.ts writes admin/out, but src/main.rs embeds admin/dist: the server serves that folder, not this build');
  });

  it('info names a non-literal outputDir as unread', async () => {
    const a = app("process.env.OUT ?? 'elsewhere'", embed('"admin/dist/"'));
    const data = await info(a.root);
    expect((data.info ?? []).some((l) => l.includes('outputDir is not a literal'))).toBe(true);
  });
});

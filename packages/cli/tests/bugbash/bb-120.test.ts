// BB-120 (bug bash stage 1 round 4, E.4): a file name, an outputDir, a page
// or a route of the project stood as it is written in info lines, next lines
// and messages of forma's own, so a name that holds `$(id)`, a backtick, a
// semicolon or a line break read as forma's own words, in lines an agent is
// told to act on and a shell may be given. Every such text goes through one
// function (render.ts projectText): plain when it is made of letters, digits
// and . _ / - @ + # and spaces, quoted and escaped otherwise. This file lists
// the sites.

import { readdirSync, readFileSync, symlinkSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkCommand } from '../../src/commands/check.js';
import { infoCommand, type InfoData } from '../../src/commands/info.js';
import { embedLevel, manifestShown, serveOutcome, startupNext, type RunState } from '../../src/commands/verify.js';
import { cargoConfigEnv, cleanPlan, parseCargo } from '../../src/core/cargo.js';
import { resolveInstalled } from '../../src/core/compiler.js';
import { readBuildConfig } from '../../src/core/entries.js';
import { lintLayer, LINT_FILE_CAP } from '../../src/core/lint.js';
import { findProject } from '../../src/core/project.js';
import * as render from '../../src/core/render.js';
import type { CheckData } from '../../src/core/render.js';
import { probePages, type ServeResult } from '../../src/core/serve-probe.js';
import { typesLayer } from '../../src/core/types.js';
import { ownVersion } from '../../src/core/versions.js';
import { BUILD_TS, makeCheckApp } from '../check-fixtures.js';
import { tempDir, write } from '../fixtures.js';
import { stackApp, stubCargo, tsOnlyApp, verify, WRITES_MANIFEST } from './r3-verify-app.js';

const CLI = ownVersion();
const POSIX = process.platform !== 'win32';

/** A text of the project's that no line may hold as it is. */
const TEXT = 'a$(id)`id`; b\nc';
/** The same as a file or folder name: Windows takes no line break in one. */
const NAME = POSIX ? TEXT : TEXT.replace('\n', ' ');
/** With no `$`: a #[folder] that holds one is not read (BB-103). */
const FOLDER = 'a(id)`id`; b';

/** The lines that hold the text: each has it in quotes, with every `$`, backtick and line break escaped or gone. */
function quoted(lines: readonly string[]): string[] {
  const found = lines.filter((l) => /\(id\)/.test(l));
  for (const line of found) {
    expect(line).toMatch(/"[^"]*\(id\)\\u0060id\\u0060; b[^"]*"/);
    expect(line).not.toMatch(/[$`\n]/);
  }
  return found;
}

const lit = (text: string) => JSON.stringify(text);
const embeds = (folder: string) => `#[derive(RustEmbed)]\n#[folder = ${lit(folder)}]\nstruct Assets;\nfn main() {}\n`;
const buildTs = (o: { outputDir?: string; outfile?: string; route?: string; more?: string } = {}) =>
  `import { build } from '@getforma/build';\nawait build({ ssr: true, entryPoints: [{ entry: 'src/home/app.tsx', outfile: ${lit(o.outfile ?? 'home.js')} }], routes: { ${lit(o.route ?? '/')}: { js: [${lit((o.outfile ?? 'home.js').replace(/\.js$/, ''))}], css: [] } }, outputDir: ${lit(o.outputDir ?? 'dist')}, ${o.more ?? ''} });\n`;

/** A stack app with this build.ts and src/main.rs. */
function app(build: string, mainRs = 'fn main() {}\n'): string {
  const root = makeCheckApp(tempDir(), {}, build);
  write(path.join(root, 'src', 'main.rs'), mainRs);
  return root;
}

const info = (root: string) => (infoCommand.run({}, { cwd: root, cliVersion: CLI }) as { data: InfoData }).data.info ?? [];
const check = async (root: string) => ((await checkCommand.run({ noTypes: true }, { cwd: root, cliVersion: CLI })) as { data: CheckData }).data;
const run = (): RunState => ({ diagnostics: [], info: [], steps: {}, next: [] });

describe('BB-120: the one function that shows project text', () => {
  it('plain, when it is letters, digits, . _ / - @ + # and spaces', () => {
    for (const text of ['admin/src/home/app.tsx', 'my app/@x/a_b-c+d#1.ts', 'HomeProps', 'two words']) expect(render.projectText(text)).toBe(text);
  });

  it('quoted and escaped when it holds anything else', () => {
    for (const ch of ['$', '`', ';', '|', '&', '(', ')', '<', '>', '"', "'", '\\', '*', '?', '[', ']', '{', '}', '~', '!', '=', ',', ':', '%', '^']) {
      expect(render.projectText(`a${ch}b`), ch).toBe(render.toJson(`a${ch}b`));
    }
    expect(render.projectText(TEXT)).toBe('"a\\u0024(id)\\u0060id\\u0060; b c"');
    expect(render.projectText('')).toBe('""');
  });

  it('no sentence in src/ takes a path from displayPath itself', () => {
    const src = fileURLToPath(new URL('../../src/', import.meta.url));
    const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(20);
    for (const file of files) expect(readFileSync(path.join(src, file), 'utf8'), file).not.toMatch(/\$\{\s*(?:quote\()?displayPath\(/);
  });
});

describe('BB-120: info', () => {
  it('the folder build.ts writes, and the one the server embeds', () => {
    const writes = quoted(info(app(buildTs({ outputDir: TEXT }), embeds('admin/dist/'))));
    expect(writes).toEqual([expect.stringMatching(/^build\.ts writes ".*", but src\/main\.rs embeds admin\/dist: /)]);
    const embedded = quoted(info(app(buildTs(), embeds(`admin/${FOLDER}/`))));
    expect(embedded).toEqual([expect.stringMatching(/^build\.ts writes admin\/dist, but src\/main\.rs embeds ".*": /)]);
  });

  it('the manifest it could not read', () => {
    for (const [text, why] of [['{', 'is not valid JSON'], ['{}', 'has no routes object']]) {
      const root = app(buildTs({ outputDir: NAME }));
      write(path.join(root, 'admin', NAME, 'manifest.json'), text);
      expect(quoted(info(root)).filter((l) => l.includes(why))).toHaveLength(1);
    }
  });

  it('which of several build() calls was read', () => {
    const lines = quoted(info(app(buildTs({ outputDir: TEXT }) + buildTs({ outputDir: 'other' }).split('\n')[1])));
    expect(lines).toEqual([expect.stringMatching(/^build\.ts calls build\(\) 2 times; forma reads the one that writes "/)]);
  });

  it('a page whose fields were cut, and a navigation group whose owners were', () => {
    const fields = Array.from({ length: 70 }, (_, i) => `    field_${i}: Vec<${'Option<'.repeat(40)}u8${'>'.repeat(40)}>,`).join('\n');
    const mainRs = `#[derive(PageProps)]\nstruct Big {\n${fields}\n}\nfn main() { pages.bind::<Big>("/x"); }\n`;
    const groups = `navigationGroups: [{ id: ${lit(TEXT)}, owners: [${Array.from({ length: 100 }, (_, i) => `'o${i}'`).join(', ')}] }],`;
    const lines = quoted(info(app(buildTs({ outfile: `${TEXT}.js`, route: '/x', more: groups }), mainRs)));
    expect(lines.filter((l) => l.startsWith('page '))).toHaveLength(2);
    expect(lines.filter((l) => l.startsWith('navigation group '))).toHaveLength(1);
  });

  it.skipIf(!POSIX)('a Rust file, reached through a link', () => {
    const root = app(buildTs(), 'mod a;\nfn main() {}\n');
    write(path.join(root, `${NAME}.rs`), '#[path = "x.rs"]\nmod z;\nmod gone;\n');
    symlinkSync(path.join(root, `${NAME}.rs`), path.join(root, 'src', 'a.rs'));
    const lines = quoted(info(root));
    expect(lines).toContainEqual(expect.stringMatching(/^rust: module z at ".*\.rs":2 is declared in a way the scan does not follow$/));
    expect(lines).toContainEqual(expect.stringMatching(/^rust: module gone declared in ".*\.rs" was not found inside the app root$/));
  });

  it('control: plain names and spaces stay plain', () => {
    expect(info(app(buildTs({ outputDir: 'my out' }), embeds('admin/dist/')))).toContain('build.ts writes admin/my out, but src/main.rs embeds admin/dist: the server serves that folder, not this build');
  });
});

describe('BB-120: check', () => {
  const browser = (files: Record<string, string>) => {
    const root = app(buildTs().replace("outfile: \"home.js\"", "outfile: 'home.js', ssr: false"));
    for (const [name, text] of Object.entries(files)) write(path.join(root, 'admin', 'src', 'home', name), text);
    return root;
  };

  it('a file it did not read, and one it did not check', async () => {
    const root = browser({ 'app.tsx': `import ${lit(`./${NAME}.ts`)};\n`, [`${NAME}.ts`]: `export const big = 1;\n${'// filler\n'.repeat(LINT_FILE_CAP / 10 + 1)}` });
    expect(quoted((await check(root)).info)).toEqual([expect.stringMatching(/^"admin\/src\/home\/.*\.ts" was not read: /)]);
    expect(quoted([render.uncheckedFileInfo(`/r/${NAME}.ts`, 1, 2, { root: '/r' })])).toHaveLength(1);
  });

  it('a page it skipped', () => {
    const ctx = { root: '/r' };
    const lines = [
      render.skippedEntryInfo(TEXT, `/r/${TEXT}`, ctx),
      render.skippedPageInfo(TEXT, `/r/${TEXT}`, 'is not a regular file', ctx),
      render.unreadFileInfo(TEXT, `/r/${TEXT}`, 'is not a regular file', ctx),
      render.notRegularEntryInfo(TEXT, `/r/${TEXT}`, ctx),
      render.guardBoundInfo(TEXT, 1),
      render.lintBoundInfo(TEXT, 1),
      render.stalledPageInfo(TEXT, 6000),
      render.machinePageInfo(TEXT, 'EMFILE'),
      render.machinePageInfo(TEXT, 'ENAMETOOLONG'),
      render.unbuiltPageInfo(TEXT, 3),
    ];
    expect(quoted(lines)).toEqual(lines);
    expect(render.skippedPageInfo('home', '/r/my app/a.ts', 'is not a regular file', ctx)).toBe('page home skipped: my app/a.ts, which its build reads, is not a regular file');
  });

  it("a finding's own message: the file of a CHECK-101, the page, entry and keys of a CHECK-102", () => {
    const file = `${NAME}.tsx`;
    const root = app(
      `import { build } from '@getforma/build';\nawait build({ ssr: true, entryPoints: [{ entry: ${lit(`src/${file}`)}, outfile: ${lit(`${TEXT}.js`)} }], ssrEntryPoints: { ${lit(`k${TEXT}`)}: 'src/home/app.tsx' }, outputDir: 'dist' });\n`,
    );
    write(path.join(root, 'admin', 'src', file), "import { createSignal, mount } from '@getforma/core';\nconst [count, setCount] = createSignal(0);\nfunction App() { return <p>{count()}</p>; }\nmount(() => <App />, '#app');\n");
    const project = findProject(root);
    const found = lintLayer(project, readBuildConfig(project), { root }).diagnostics;
    expect(found.map((d) => d.code).sort()).toEqual(['CHECK-101', 'CHECK-102']);
    expect(quoted(found.map((d) => d.message))).toHaveLength(2);
    // projectText's own quotes are the only ones; a plain name keeps the message's.
    const message = found.find((d) => d.code === 'CHECK-102')!.message;
    expect(message).toMatch(/^page "a[^"]*" \("/);
    expect(message).toMatch(/lists only "ka[^"]*"$/);
    expect(message).not.toContain("'");
  });

  it("the entry of an installed package that does not resolve", () => {
    const message = (entry: string) => {
      const npmDir = tempDir();
      write(path.join(npmDir, 'node_modules', '@getforma', 'compiler', 'package.json'), JSON.stringify({ name: '@getforma/compiler', version: '3.2.0', exports: { '.': { import: `./${entry}` } } }));
      try {
        resolveInstalled(npmDir, '@getforma/compiler', false);
      } catch (err) {
        return (err as Error).message;
      }
      return '';
    };
    expect(quoted([message(NAME)])).toEqual([expect.stringMatching(/^@getforma\/compiler's entry "\.\/a/)]);
    expect(message('my dist/a.js')).toBe("@getforma/compiler's entry ./my dist/a.js is missing from node_modules; run npm install");
  });

  it("the entry that typescript's package.json names", async () => {
    const root = app(BUILD_TS);
    write(path.join(root, 'admin', 'tsconfig.json'), '{}');
    write(path.join(root, 'admin', 'node_modules', 'typescript', 'package.json'), JSON.stringify({ name: 'typescript', version: '5.9.3', main: TEXT }));
    const { info: lines } = await typesLayer(findProject(root));
    expect(quoted(lines)).toEqual([expect.stringMatching(/^types layer n\/a: typescript's entry "/)]);
  });
});

describe('BB-120: verify', () => {
  it('the inputs that changed, in the info line and the next line', async () => {
    const r = await verify(stackApp(`${WRITES_MANIFEST()}fs.writeFileSync(${lit(`src/${NAME}.ts`)}, String(process.hrtime.bigint()));\n`), 'build');
    expect(quoted(r.data.info)).toEqual([expect.stringMatching(/^inputs changed while verify ran: "admin\/src\//)]);
    expect(quoted(r.data.next)).toEqual([expect.stringMatching(/^Inputs changed while verify ran \("admin\/src\/.*"\): run forma verify build again$/)]);
  }, 60_000);

  const built = (script: string, build: string, level: 'build' | 'full' = 'build') => {
    const root = stackApp(script);
    write(path.join(root, 'admin', 'build.ts'), build);
    return verify(root, level);
  };
  const writes = (manifest: unknown) =>
    `const fs = require('fs');\nfs.mkdirSync(${lit(NAME)}, { recursive: true });\nfs.writeFileSync(${lit(`${NAME}/manifest.json`)}, ${lit(JSON.stringify(manifest))});\n`;

  it('the folder a build failed in, did not write, or wrote in browser mode', async () => {
    const failed = await built('process.exit(1);\n', buildTs({ outputDir: NAME }));
    expect(quoted(failed.data.info)).toEqual([expect.stringMatching(/^a failed build wrote no "/)]);
    const none = await built('', buildTs({ outputDir: NAME }));
    expect(quoted(none.data.diagnostics.map((d) => d.message))).toEqual([expect.stringMatching(/ did not write ".*\/manifest\.json" in this run; there is no "/)]);
    const list = await built(writes([]).replace('"[]"', '"null"'), buildTs({ outputDir: NAME }), 'full');
    expect(quoted(list.data.diagnostics.map((d) => d.message))).toEqual([expect.stringMatching(/^the build wrote no readable "/)]);
    const route = `/${TEXT}`;
    const browser = await built(writes({ routes: { [route]: { mode: 'browser' } }, aliases: {} }), buildTs({ outputDir: NAME, outfile: `${TEXT}.js`, route }), 'full');
    expect(quoted(browser.data.info)).toEqual([expect.stringMatching(/^".*" holds browser-mode routes /)]);
    expect(quoted(browser.data.diagnostics.map((d) => d.message))).toEqual([expect.stringMatching(/^route "\/.*" is a browser shell, but build\.ts declares its page ".*" server-rendered$/)]);
  }, 60_000);

  it('the folder it guessed', async () => {
    const root = app(buildTs().replace('outputDir: "dist"', 'outputDir: process.env.OUT'), embeds(`admin/${FOLDER}/`));
    write(path.join(root, 'admin', 'package.json'), JSON.stringify({ name: 'admin', private: true, scripts: { 'build:ssr': 'node build-fake.cjs' }, dependencies: { '@getforma/core': '=3.2.0' } }));
    write(path.join(root, 'admin', 'build-fake.cjs'), '');
    const r = await verify(root, 'build');
    expect(quoted(r.data.info)).toEqual([expect.stringMatching(/; it looked for the build in "/)]);
    expect(quoted(r.data.diagnostics.map((d) => d.message))).toHaveLength(1);
  }, 60_000);

  it('the folder the build writes and the one the server embeds, in the dist step', () => {
    const dist = (build: string, mainRs: string) => {
      const project = findProject(app(build, mainRs));
      const st = run();
      embedLevel(project, readBuildConfig(project), st);
      return quoted([...st.info, ...st.diagnostics.map((d) => d.message)]);
    };
    expect(dist(buildTs({ outputDir: TEXT }), embeds('admin/dist/'))).toEqual([expect.stringMatching(/^build\.ts writes ".*", but src\/main\.rs embeds admin\/dist; /)]);
    expect(dist(buildTs(), embeds(`admin/${FOLDER}/`))).toEqual([expect.stringMatching(/^build\.ts writes admin\/dist, but src\/main\.rs embeds "/)]);
    expect(dist(buildTs({ outputDir: TEXT }), 'fn main() {}\n')).toEqual([expect.stringMatching(/ in the Rust sources names ".*", so verify could not tie /)]);
    expect(dist(buildTs({ outputDir: TEXT }), 'mod gone;\nfn main() {}\n')).toEqual([expect.stringMatching(/, so it could not tie ".*" to it$/)]);
  });

  it('the manifest, in the next line of a MANIFEST code', () => {
    const project = findProject(app(buildTs({ outputDir: TEXT })));
    const shown = manifestShown(project, readBuildConfig(project));
    expect(quoted(startupNext([{ layer: 'bind', code: 'MANIFEST-101', severity: 'error', file: '', line: 0, column: 0, message: '' }], () => null, shown))).toEqual([expect.stringMatching(/ so "admin\/.*" matches the server, /)]);
  });

  it('a route it requested, and one it did not', async () => {
    const server = createServer((_req, res) => res.writeHead(404).end());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const ssr = { mode: 'ssr', ir: 'x' };
      const r = await probePages(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, { routes: { '/x$(id)': ssr, [`//${TEXT}`]: ssr }, aliases: {} } as never, { remainingMs: () => 10_000 });
      expect(r.findings.map((f) => f.message).sort()).toEqual(['GET "/x\\u0024(id)" answered 404', expect.stringMatching(/^route "\/\/a\\u0024\(id\)\\u0060id\\u0060; b c" is not a path on the server/)]);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  const served = (r: Partial<ServeResult>) => {
    const st = run();
    serveOutcome({ url: null, loopback: false, exitedEarly: false, exitCode: null, stdout: '', stderr: '', findings: [], pages: 0, ...r }, { manifest: null, config: null, root: '/r' }, () => null, st);
    return st.diagnostics.map((d) => d.message);
  };

  it('the route a server died on, and why a binary could not be started', () => {
    const died = served({ url: 'http://127.0.0.1:1', loopback: true, died: { with: 'SIGKILL', route: `/${TEXT}` } });
    expect(quoted(died)).toEqual([expect.stringMatching(/^the server exited with SIGKILL while verify requested "\/a/)]);
    expect(served({ url: 'http://127.0.0.1:1', loopback: true, died: { with: 'SIGKILL', route: '/about' } })).toEqual(['the server exited with SIGKILL while verify requested /about']);
    expect(quoted(served({ exitedEarly: true, startError: TEXT }))).toEqual([expect.stringMatching(/^the app's binary could not be started \("a/)]);
  });

  it('the names [env] of .cargo/config.toml gives that it could not read', () => {
    const unread = (name: string) => {
      const root = tempDir();
      write(path.join(root, '.cargo', 'config.toml'), `[env]\n${lit(name)} = 5\n`);
      return cargoConfigEnv(root, {}).unread;
    };
    expect(unread(TEXT)).toBe('[env] of .cargo/config.toml: "a\\u0024(id)\\u0060id\\u0060; b c" could not be read, so the app was started without');
    expect(unread('MY NAME')).toBe('[env] of .cargo/config.toml: MY NAME could not be read, so the app was started without');
  });

  it("control: a sandbox's refusal and a missing toolchain, whose lines of forma's own take no text but the plain", async () => {
    const refused = await verify(stackApp(`console.error(${lit(`Error: listen EPERM: operation not permitted ${NAME}`)});\nprocess.exit(1);\n`), 'build');
    expect(quoted([...refused.data.diagnostics.map((d) => d.message), ...refused.data.info, ...refused.data.next])).toEqual([]);
    expect(refused.data.diagnostics.map((d) => d.code)).toEqual(['CLI-010']);
    if (!POSIX) return;
    const missing = await verify(stackApp(WRITES_MANIFEST()), 'full', stubCargo(`cat >&2 <<'X'\nerror: toolchain '${NAME.replace('\n', ' ')}' is not installed\nX\nexit 1`));
    expect(missing.data.next).toEqual(['rustup default stable']);
  }, 60_000);

  it('the names and folders of Cargo.toml', () => {
    const plan = (cargoToml: string, crate?: string) => {
      const root = tempDir();
      write(path.join(root, 'src', 'main.rs'), 'fn main() {}\n');
      if (crate) write(path.join(root, crate, 'Cargo.toml'), 'not toml');
      return cleanPlan(root, cargoToml, path.join(root, 'target', 'debug'));
    };
    const pkg = (name: string, members: string) => `[package]\nname = ${lit(name)}\nversion = "0.1.0"\n[workspace]\nmembers = [${lit(members)}]\n`;
    const why = (name: string) => (plan(pkg(name, 'a')) as { why: string }).why;
    expect(quoted([why(TEXT)])).toHaveLength(1);
    expect(why('my app')).toBe('the package name my app in Cargo.toml is not a name cargo takes');
    expect(quoted(plan(pkg('app', `${TEXT}/**`)).notes!)).toEqual([expect.stringMatching(/^the workspace members pattern ".*\/\*\*" was not read /)]);
    const folder = NAME.replace('\n', ' ');
    expect(quoted(plan(pkg('app', folder), folder).notes!)).toEqual([expect.stringMatching(/^the crate in "a.*" was not read /)]);
    expect(plan(pkg('app', 'my crates/x'), 'my crates/x').notes).toEqual([expect.stringMatching(/^the crate in my crates\/x was not read /)]);
  });

  it('the bins of which none is the default', () => {
    const root = path.resolve('/work/app');
    const manifest = path.join(root, 'Cargo.toml');
    const message = (...bins: string[]) => {
      const built = bins.map((name) => JSON.stringify({ reason: 'compiler-artifact', manifest_path: manifest, target: { kind: ['bin'], name }, executable: path.join(root, 'target', 'debug', name), fresh: false })).join('\n');
      const meta = { packages: [{ name: 'app', id: 'app', manifest, defaultRun: null, bins }], defaultMembers: ['app'] };
      return (parseCargo as (...args: unknown[]) => ReturnType<typeof parseCargo>)(built, '', 0, root, 'app', null, meta).findings[0].message;
    };
    expect(quoted([message('server', TEXT)])).toEqual([expect.stringMatching(/^cargo names 2 bin targets \(server, "a/)]);
    expect(message('server', 'my tool')).toContain('2 bin targets (server, my tool)');
  });

  it("a path whose first folder's name starts with a $ or a backtick is inside the root", async () => {
    const root = tsOnlyApp('', '$out');
    const r = await verify(root, 'build');
    expect(r.data.diagnostics.map((d) => d.message)).toEqual(['npm run build passed but did not write "\\u0024out/manifest.json" in this run; there is no "\\u0024out/manifest.json"']);
    for (const name of ['$out', '`out', 'my $out', '(`out']) {
      const shown = render.projectPath(`/r/${name}/x.ts`, { root: '/r' });
      expect(render.renderMessage(`no ${shown} (${shown})`, { root: '/r' })).toBe(`no ${shown} (${shown})`);
    }
    // A path outside it is still named so, whatever its folders are.
    for (const outside of ['/etc/$x/a.ts', '\\srv\\$x\\a.ts', 'C:\\$x\\a.ts']) expect(render.renderMessage(`no ${outside}`, { root: '/r' }), outside).toBe('no <outside-root>/a.ts');
  }, 60_000);

  it.skipIf(!POSIX)('the lock cargo says it waits for', async () => {
    const cargo = stubCargo(`echo '    Blocking waiting for file lock on ${TEXT.replace('\n', ' ')}' >&2\nexit 101`);
    const r = await verify(stackApp(WRITES_MANIFEST()), 'full', cargo);
    expect(quoted(r.data.info)).toEqual([expect.stringMatching(/^cargo waited for its ".*" lock, /)]);
  }, 60_000);
});

// Builds the page of each contestant, and installs what they need the first time. esbuild only reads their code. No line
// of it runs in Node, and npm runs none of their scripts.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { build } from 'esbuild';

const HERE = import.meta.dirname;
const ROOT = resolve(HERE, '../..');
export const FOLDER = join(HERE, 'contestants');
const MODULES = join(FOLDER, 'node_modules');
const STYLES = join(ROOT, 'node_modules/@getforma/a2ui/dist/basic.css');

/** `at` is where the page's imports are looked up, as if the page stood there. */
export const CONTESTANTS = {
  forma: { page: 'forma.ts', at: ROOT, packages: ['@getforma/a2ui', '@getforma/core'], styles: existsSync(STYLES) ? [STYLES] : [] },
  lit: { page: 'lit.ts', at: FOLDER, packages: ['@a2ui/lit', '@a2ui/web_core', '@a2ui/markdown-it', 'lit'], styles: [] },
  react: { page: 'react.tsx', at: FOLDER, packages: ['@a2ui/react', '@a2ui/web_core', '@a2ui/markdown-it', 'react', 'react-dom'], styles: [] },
  // It asks for an older @a2ui/web_core than the others, so its page has that one and no second.
  solid: { page: 'solid.ts', at: join(MODULES, 'a2ui-solid'), packages: ['a2ui-solid', 'a2ui-solid/node_modules/@a2ui/web_core', '@a2ui/markdown-it', 'solid-js'], styles: [] },
};

const lock = file => JSON.parse(readFileSync(file, 'utf8')).packages;

/** Installs exactly what the lock file of the folder says, unless it is there. */
export function install(folder = FOLDER) {
  const modules = join(folder, 'node_modules');
  const wanted = lock(join(folder, 'package-lock.json'));
  const isThere = () => {
    if (!existsSync(join(modules, '.package-lock.json'))) return false;
    const found = lock(join(modules, '.package-lock.json'));
    return Object.entries(wanted).every(([path, { version, integrity }]) => path === '' || (found[path]?.version === version && found[path].integrity === integrity));
  };
  if (!isThere()) execFileSync('npm', ['ci', '--prefix', folder, '--include=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { stdio: 'inherit' });
  if (!isThere()) throw new Error(`${modules} is not what its lock file says`);
}

/** Our pages are built from the published files, so those have to be as new as the source. */
export function assertBuilt() {
  const newest = folder => Math.max(...readdirSync(join(ROOT, 'packages', folder), { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => statSync(join(entry.parentPath, entry.name)).mtimeMs));
  for (const [name, ...sources] of [['core', 'core/src'], ['ag-ui', 'ag-ui/src', 'shared'], ['a2ui', 'a2ui/src', 'shared']]) {
    if (Math.max(...sources.map(newest)) > newest(`${name}/dist`)) throw new Error(`packages/${name}/dist is older than its source. Run: npm run build`);
  }
}

export const versionsOf = name => Object.fromEntries(CONTESTANTS[name].packages.map(path => [
  path.split('/node_modules/').at(-1),
  JSON.parse(readFileSync(join(name === 'forma' ? ROOT : FOLDER, 'node_modules', path, 'package.json'), 'utf8')).version,
]));

/**
 * The files of a page: `{ files: Map<name, bytes>, scripts, styles }`, where `scripts` are the parts that the entry
 * loads at once. The settings are those of `scripts/agent-ui-size.mjs`, and the same for everyone. `markdown: false`
 * leaves out the lines of the page that end in `// Markdown`: the page of someone who followed the quick start alone.
 */
export async function buildPage(name, { strict = false, markdown = true, minify = true } = {}) {
  const { page, at, styles } = CONTESTANTS[name];
  const source = readFileSync(join(HERE, 'pages', page), 'utf8');
  const { outputFiles, metafile: { outputs } } = await build({
    stdin: { contents: markdown ? source : source.replace(/^.*\/\/ Markdown$/gm, ''), sourcefile: page, resolveDir: at, loader: page.endsWith('x') ? 'tsx' : 'ts' },
    absWorkingDir: HERE, outdir: HERE, entryNames: 'page', chunkNames: '[name]-[hash]', write: false, metafile: true, logLevel: 'error',
    bundle: true, splitting: true, minify, format: 'esm', target: 'es2022', platform: 'browser', conditions: ['production'], legalComments: 'none',
    define: { 'process.env.NODE_ENV': '"production"', STRICT: String(strict) },
    // The README of Lit writes the older decorators, and that of React the newer JSX.
    tsconfigRaw: { compilerOptions: { experimentalDecorators: true, useDefineForClassFields: false, jsx: 'react-jsx' } },
  });
  const files = new Map(outputFiles.map(({ path, contents }) => [basename(path), Buffer.from(contents)]));
  const scripts = new Set(['page.js']);
  for (const script of scripts) for (const { path, kind, external } of outputs[script].imports) if (!external && kind !== 'dynamic-import') scripts.add(basename(path));
  for (const path of styles) files.set(basename(path), readFileSync(path));
  return { files, scripts: [...scripts], styles: styles.map(path => basename(path)) };
}

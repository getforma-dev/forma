// Installs the renderers of others, and builds a page for each. esbuild only reads their code: no line of it runs in
// Node, and npm runs none of their scripts.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
import { FOLDER as CONTESTANTS, install } from '../../../bench/agent-ui/build.mjs';

const HERE = import.meta.dirname;
const ROOT = resolve(HERE, '../../..');
const COPILOTKIT = join(HERE, 'copilotkit');
const CLIENT = join(HERE, '../node_modules/@ag-ui/client');

/** `at` is where the page's own imports are looked up, as if the page stood there. What they import is found from where that is. */
const PAGES = {
  lit: { page: 'lit.ts', at: CONTESTANTS, packages: ['@a2ui/lit', '@a2ui/web_core', '@a2ui/markdown-it', 'lit'] },
  react: { page: 'react.tsx', at: CONTESTANTS, packages: ['@a2ui/react', '@a2ui/web_core', '@a2ui/markdown-it', 'react'] },
  copilotkit: { page: 'copilotkit.tsx', at: COPILOTKIT, packages: ['@copilotkit/a2ui-renderer', '@a2ui/web_core', 'react'] },
  forma: { page: 'forma.ts', at: ROOT, packages: ['@getforma/a2ui', '@getforma/ag-ui', '@getforma/core'] },
  conversation: { page: 'conversation.ts', at: ROOT, packages: ['@getforma/a2ui', '@getforma/ag-ui', '@getforma/core'] },
  middleware: { page: 'middleware.ts', at: COPILOTKIT, packages: ['@ag-ui/a2ui-middleware', '@ag-ui/client', '@ag-ui/encoder'] },
};
/** Installs exactly what the two lock files say, unless it is there. */
export const installAll = () => { for (const folder of [CONTESTANTS, COPILOTKIT]) install(folder); };

const versionAt = folder => JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')).version;
export const versionsOf = name => Object.fromEntries([
  ...PAGES[name].packages.map(path => [path, versionAt(join(PAGES[name].at, 'node_modules', path))]),
  ...(['lit', 'react', 'copilotkit'].includes(name) ? [['@ag-ui/client', versionAt(CLIENT)]] : []),
]);

/** The script of a page, and the packages that code in it comes from. */
export async function buildPage(name) {
  const { page, at } = PAGES[name];
  const entry = join(HERE, 'pages', page);
  const own = {
    name: 'imports-of-the-page',
    setup: ({ onResolve, resolve }) => onResolve({ filter: /^[@a-z]/ }, ({ path, importer, kind, pluginData }) =>
      (importer === entry && !pluginData ? resolve(path, { kind, importer, resolveDir: at, pluginData: true }) : undefined)),
  };
  const { outputFiles: [{ contents }], metafile: { outputs } } = await build({
    entryPoints: [entry], absWorkingDir: ROOT, outfile: `${name}.js`, write: false, metafile: true, logLevel: 'error',
    bundle: true, format: 'esm', target: 'es2022', platform: 'browser', legalComments: 'none', plugins: [own],
    // CopilotKit's packages have telemetry, and this is how they say that it is turned off.
    define: { 'process.env': JSON.stringify({ NODE_ENV: 'production', COPILOTKIT_TELEMETRY_DISABLED: 'true' }) },
    alias: name === 'middleware' ? { crypto: join(HERE, 'pages/node-crypto.ts') } : {},
    tsconfigRaw: { compilerOptions: { experimentalDecorators: true, useDefineForClassFields: false, jsx: 'react-jsx' } },
  });
  const inputs = Object.entries(Object.values(outputs)[0].inputs).filter(([, { bytesInOutput }]) => bytesInOutput > 0).map(([path]) => path);
  const inside = new Set(inputs.filter(path => path.includes('node_modules/')).map(path => /^(?:@[^/]+\/)?[^/]+/.exec(path.split('node_modules/').at(-1))[0]));
  return { script: Buffer.from(contents), inside: [...inside].sort() };
}

// Everything the gallery page asks for, by path. The browser tests answer a page with it, and `serve.mjs` a person.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { formaClientPlugin } from '@getforma/compiler';
import { build } from 'esbuild';

const HERE = import.meta.dirname;
const PACKAGE = resolve(HERE, '..');
const A2UI = resolve(PACKAGE, '../a2ui');

const PAGE = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Forma Data gallery</title>
<link rel="stylesheet" href="/basic.css">
<link rel="stylesheet" href="/data.css">
<link rel="stylesheet" href="/gallery.css">
<body>
<script type="module" src="/gallery.js"></script>
`;
/** A page under this policy has no inline style and no inline script, so the catalog must need neither. */
export const POLICY = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; require-trusted-types-for 'script'; trusted-types forma";

let scripts;
/** The page's script, built once from the source of this package and of `@getforma/a2ui`. */
function script() {
  scripts ??= build({
    entryPoints: { gallery: resolve(HERE, 'page.ts') }, absWorkingDir: PACKAGE, outdir: '/', bundle: true, write: false, splitting: true, format: 'esm', target: 'es2022',
    logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' }, conditions: ['production'], jsx: 'transform', jsxFactory: 'h', jsxFragment: 'Fragment',
    alias: { '@getforma/a2ui/basic': resolve(A2UI, 'src/basic.ts'), '@getforma/a2ui': resolve(A2UI, 'src/index.ts') },
    plugins: [formaClientPlugin()],
  }).then(({ outputFiles }) => new Map(outputFiles.map(({ path, text }) => [path, text])));
  return scripts;
}

const SHEETS = { '/basic.css': resolve(A2UI, 'src/basic/basic.css'), '/data.css': resolve(PACKAGE, 'src/data.css'), '/gallery.css': resolve(HERE, 'gallery.css') };

/** The answer for a path: its type, its body and, for the page itself, its headers. Nothing for what does not exist. */
export async function fileAt(pathname) {
  if (pathname === '/') return { type: 'text/html; charset=utf-8', body: PAGE, headers: { 'content-security-policy': POLICY } };
  if (pathname in SHEETS) return { type: 'text/css; charset=utf-8', body: readFileSync(SHEETS[pathname]) };
  if (pathname === '/gallery.json') return { type: 'application/json', body: readFileSync(resolve(HERE, 'gallery.json')) };
  const text = (await script()).get(pathname);
  return text === undefined ? undefined : { type: 'text/javascript; charset=utf-8', body: text };
}

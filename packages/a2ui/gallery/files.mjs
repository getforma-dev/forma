// Everything the gallery page asks for, by path. The browser tests answer a page with it, and `serve.mjs` a person.
import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { formaClientPlugin } from '@getforma/compiler';
import { build } from 'esbuild';

const HERE = import.meta.dirname;
const PACKAGE = resolve(HERE, '..');
const EXAMPLES = resolve(PACKAGE, '../../spec/vendor/a2ui/upstream/catalogs/basic/v1/examples');

/**
 * The policy of a `forma-server` page (`strict_directives` in crates/forma-server/src/csp.rs), and the one line that a
 * route adds for sound and film of its own origin (`PolicyExtensions::media_src`).
 * Verified by: packages/a2ui/tests/basic/stylesheet.test.ts > "the gallery is served under the style policy of forma-server"
 */
export const policy = nonce => [
  "default-src 'none'", `script-src 'nonce-${nonce}' 'strict-dynamic' 'self'`, `style-src 'nonce-${nonce}' 'self'`, "style-src-attr 'unsafe-inline'",
  "worker-src 'self'", "object-src 'none'", "connect-src 'self'", "img-src 'self' data:", "font-src 'self'", "frame-ancestors 'none'", "base-uri 'none'",
  "form-action 'self'", "require-trusted-types-for 'script'", 'trusted-types forma forma-runtime', "media-src 'self'",
].join('; ');

const page = nonce => `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>A2UI gallery</title>
<link rel="stylesheet" href="/basic.css">
<link rel="stylesheet" href="/gallery.css">
<body>
<script type="module" nonce="${nonce}" src="/gallery.js"></script>
`;

/** Upstream's own example surfaces, read where they are vendored and never copied. */
function upstream() {
  return readdirSync(EXAMPLES).filter(name => name.endsWith('.json')).sort().map(file => {
    const { name, description, messages } = JSON.parse(readFileSync(resolve(EXAMPLES, file), 'utf8'));
    return { id: `upstream-${file.slice(0, -5)}`, group: 'upstream', page: 'Upstream examples', state: file.slice(0, -5), name: description ?? name, messages };
  });
}

let scripts;
/** The page's script and the parts it loads later, by path. Built once from the source of the package. */
function script() {
  scripts ??= build({
    entryPoints: { gallery: resolve(HERE, 'page.ts') }, absWorkingDir: PACKAGE, outdir: '/', bundle: true, write: false, splitting: true, format: 'esm', target: 'es2022',
    logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' }, conditions: ['production'], jsx: 'transform', jsxFactory: 'h', jsxFragment: 'Fragment',
    plugins: [formaClientPlugin()],
  }).then(({ outputFiles }) => new Map(outputFiles.map(({ path, text }) => [path, text])));
  return scripts;
}

/** A calm picture of `width` by `height`: a sky, a sun and two hills, in one hue. */
function picture(width, height, hue) {
  const sun = Math.min(width, height) * 0.14;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="hsl(${hue} 55% 78%)"/><stop offset="1" stop-color="hsl(${(hue + 40) % 360} 70% 90%)"/></linearGradient></defs>
<rect width="${width}" height="${height}" fill="url(#sky)"/>
<circle cx="${width * 0.72}" cy="${height * 0.34}" r="${sun}" fill="hsl(${(hue + 60) % 360} 90% 94%)"/>
<path d="M0 ${height * 0.72} Q ${width * 0.3} ${height * 0.42} ${width * 0.62} ${height * 0.7} T ${width} ${height * 0.62} V ${height} H 0 Z" fill="hsl(${hue} 38% 52%)"/>
<path d="M0 ${height * 0.86} Q ${width * 0.4} ${height * 0.62} ${width} ${height * 0.84} V ${height} H 0 Z" fill="hsl(${hue} 42% 34%)"/>
</svg>`;
}

/** A quiet tone of so many seconds, as a WAV file. A film element plays it too. */
function tone(seconds) {
  const rate = 8_000, samples = rate * seconds, file = Buffer.alloc(44 + samples, 128);
  file.write('RIFF', 0); file.writeUInt32LE(36 + samples, 4); file.write('WAVEfmt ', 8); file.writeUInt32LE(16, 16);
  file.writeUInt16LE(1, 20); file.writeUInt16LE(1, 22); file.writeUInt32LE(rate, 24); file.writeUInt32LE(rate, 28);
  file.writeUInt16LE(1, 32); file.writeUInt16LE(8, 34); file.write('data', 36); file.writeUInt32LE(samples, 40);
  for (let at = 0; at < samples; at++) file[44 + at] = 128 + Math.round(3 * Math.sin(at / 5));
  return file;
}

/** What the media addresses of `gallery.json` give: a picture, a sound, nothing for a long time, or nothing at all. */
function media(name) {
  if (name.startsWith('slow-')) return 'never';
  const size = /^picture-(\d{1,4})x(\d{1,4})-(\d{1,3})\.svg$/.exec(name);
  if (size) return { type: 'image/svg+xml', body: picture(Number(size[1]), Number(size[2]), Number(size[3])) };
  if (name === 'tone.wav') return { type: 'audio/wav', body: tone(12) };
  return undefined;
}

/**
 * The answer for a path: its type, its body and, for the page itself, its headers. `'never'` for media that is meant to
 * stay on its way, and nothing for what does not exist.
 */
export async function fileAt(pathname) {
  if (pathname === '/') {
    const nonce = randomBytes(18).toString('base64');
    return { type: 'text/html; charset=utf-8', body: page(nonce), headers: { 'content-security-policy': policy(nonce) } };
  }
  if (pathname === '/basic.css') return { type: 'text/css; charset=utf-8', body: readFileSync(resolve(PACKAGE, 'src/basic/basic.css')) };
  if (pathname === '/gallery.css') return { type: 'text/css; charset=utf-8', body: readFileSync(resolve(HERE, 'gallery.css')) };
  if (pathname === '/gallery.json') return { type: 'application/json', body: readFileSync(resolve(HERE, 'gallery.json')) };
  if (pathname === '/upstream.json') return { type: 'application/json', body: JSON.stringify(upstream()) };
  if (pathname.startsWith('/media/')) return media(pathname.slice(7));
  const text = (await script()).get(pathname);
  return text === undefined ? undefined : { type: 'text/javascript; charset=utf-8', body: text };
}

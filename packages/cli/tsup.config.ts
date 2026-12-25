import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { transform, type Plugin } from 'esbuild';
import { defineConfig } from 'tsup';

/**
 * Writes dist/THIRD-PARTY-NOTICES.txt: the name, version, licence and licence
 * text of every package bundled into dist (the MCP SDK and what it imports,
 * D38). Installed dependencies are not bundled and keep their own notices.
 */
const notices: Plugin = {
  name: 'third-party-notices',
  setup(build) {
    build.initialOptions.metafile = true;
    build.onEnd((result) => {
      if (result.errors.length || !result.metafile) return;
      const dirs = new Set<string>();
      for (const input of Object.keys(result.metafile.inputs)) {
        const m = /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(input.replace(/\\/g, '/'));
        if (m) dirs.add(m[1]);
      }
      const blocks = [...dirs].sort().map((dir) => {
        const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as { name: string; version: string; license?: string };
        const file = readdirSync(dir).find((f) => /^(licen[cs]e|copying)(\.|$)/i.test(f));
        const text = file ? readFileSync(path.join(dir, file), 'utf8').trim() : `(no licence file; package.json says ${pkg.license ?? 'nothing'})`;
        return `${pkg.name}@${pkg.version} (${pkg.license ?? 'unknown'})\n\n${text}\n`;
      });
      const out = build.initialOptions.outdir ?? 'dist';
      // esbuild's onEnd runs before tsup writes the chunks, so on a fresh build
      // the out dir does not exist yet.
      mkdirSync(out, { recursive: true });
      writeFileSync(
        path.join(out, 'THIRD-PARTY-NOTICES.txt'),
        `Packages bundled into @getforma/cli's dist/, with their licences.\n\n${blocks.join('\n---\n\n')}`,
      );
    });
  },
};

/**
 * Leaves out Ajv, which the MCP SDK's server brings for one thing: to check what a person answered when a server asks
 * them something (elicitation). forma mcp never asks. It was 230,000 of the chunk's 361,000 bytes. A server that did
 * ask would get this error, and tests/mcp-nonet.test.ts sees Ajv come back if the SDK moves the file.
 */
const withoutAjv: Plugin = {
  name: 'without-ajv',
  setup(build) {
    build.onLoad({ filter: /[\\/]@modelcontextprotocol[\\/]sdk[\\/]dist[\\/]esm[\\/]validation[\\/]ajv-provider\.js$/ }, () => ({
      contents: "export class AjvJsonSchemaValidator { getValidator() { throw new Error('forma mcp is built without a JSON Schema validator'); } }",
      loader: 'js',
    }));
  },
};

/**
 * Shortens the names in the bundled packages, for the packed budget (tests/slow/pack-size.test.ts). Our own names stay,
 * and so does the line that names each module: a stack trace says where, and tests/mcp-nonet.test.ts reads which
 * modules are in. That is also why the output as a whole is shortened only in its syntax, below.
 */
const shortenPackages: Plugin = {
  name: 'shorten-packages',
  setup(build) {
    build.onLoad({ filter: /[\\/]node_modules[\\/].*\.[cm]?js$/ }, async ({ path: file }) => {
      const { code } = await transform(readFileSync(file, 'utf8'), { minifyIdentifiers: true });
      return { contents: code, loader: 'js' };
    });
  },
};

// The ESM entry that bin/forma.js imports (dist/cli.js), plus the chunks of its
// dynamic imports. zod stays an installed dependency (exact pin,
// npm-shrinkwrap.json), not bundled. The MCP SDK is a devDependency that is
// bundled (D38); splitting keeps it, and the zod subpaths it imports, in the
// chunk that only `forma mcp` loads. dist/compiler-worker.js and
// dist/types-worker.js are the entries of the worker threads check's compiler
// and types layers run in (src/core/compiler-host.ts and types-host.ts name
// them beside the chunk they are bundled into).
export default defineConfig({
  entry: { cli: 'src/cli.ts', 'compiler-worker': 'src/core/compiler-worker.ts', 'types-worker': 'src/core/types-worker.ts' },
  format: ['esm'],
  target: 'node22',
  platform: 'node',
  clean: true,
  sourcemap: false,
  splitting: true,
  esbuildOptions(options) {
    options.minifySyntax = true;
  },
  esbuildPlugins: [notices, withoutAjv, shortenPackages],
});

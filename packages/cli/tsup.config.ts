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
 * Shortens the names in the bundled packages, for the packed budget (tests/slow/pack-size.test.ts). Our own names
 * stay, since a stack trace says where by them. The spaces of both go, below, and the lines stay short: a person or an
 * agent that searches dist/ gets a line of it, not a whole file (FORMA-398).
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
  // dist/metafile-esm.json: which modules and imports each file has, for tests/mcp-nonet.test.ts. Not published ("files").
  metafile: true,
  esbuildOptions(options) {
    options.minifySyntax = true;
    options.minifyWhitespace = true;
    options.lineLimit = 160;
  },
  esbuildPlugins: [notices, shortenPackages],
});

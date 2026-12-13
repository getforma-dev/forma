// The launcher must still run if no other CLI file survived installation.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const mode = process.argv[2];
if (process.argv.length !== 3 || !['--write', '--check', '--stdout'].includes(mode)) {
  throw new Error('Usage: node scripts/build-launcher.mjs --write|--check|--stdout');
}

const { outputFiles: [launcher] } = await build({
  absWorkingDir: fileURLToPath(new URL('../', import.meta.url)),
  entryPoints: ['src/launcher.ts'],
  banner: { js: '// Generated from src/launcher.ts. Run npm run build:launcher after editing its sources.' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  charset: 'utf8',
  write: false,
});
const bin = new URL('../bin/forma.js', import.meta.url);
if (mode === '--write') writeFileSync(bin, launcher.contents, { mode: 0o755 });
else if (mode === '--stdout') process.stdout.write(launcher.contents);
else if (!readFileSync(bin).equals(launcher.contents)) {
  throw new Error('bin/forma.js differs from its sources. Run npm run build:launcher and commit the generated launcher.');
}

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

it('ships the exact standalone launcher built from the same recovery module as the CLI', () => {
  const builder = fileURLToPath(new URL('../scripts/build-launcher.mjs', import.meta.url));
  const emitted = spawnSync(process.execPath, [builder, '--stdout'], { encoding: 'utf8' });
  expect(emitted.status, emitted.stderr).toBe(0);
  expect(emitted.stdout).toBe(readFileSync(new URL('../bin/forma.js', import.meta.url), 'utf8'));
});

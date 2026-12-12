import { expect, it } from 'vitest';
import { stackApp, verify } from './r3-verify-app.js';

it('reports the build error inside a diagnostic box after an empty error heading', async () => {
  const stderr = 'Error:\n┌\n│ TypeError [ERR_INVALID_ARG_VALUE]: The path is invalid\n└\n';
  const build = `process.stderr.write(${JSON.stringify(stderr)}); process.exitCode = 1;`;
  const result = await verify(stackApp(build), 'build');
  expect(result.data.diagnostics[0].code).toBe('VERIFY-001');
  expect(result.data.diagnostics[0].message).toContain('TypeError [ERR_INVALID_ARG_VALUE]: The path is invalid');
}, 60_000);

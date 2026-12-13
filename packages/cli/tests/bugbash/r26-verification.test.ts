import { describe, expect, it } from 'vitest';
import { VERIFY_NEXT } from '../../src/commands/verify.js';
import { parseBuildOutput } from '../../src/core/build-report.js';
import { CHECK_NEXT } from '../../src/core/render.js';

describe('BB-228: runnable next commands', () => {
  it('offers a plain command after a clean check and a successful frontend build', () => {
    expect(CHECK_NEXT.verifyFull).toBe('forma verify full');
    expect(VERIFY_NEXT.full).toBe('forma verify full');
  });
});

describe('BB-229: Tailwind reports a missing input before Node reports the failed command', () => {
  const missing = 'Specified input file `./src/styles/print sheet.css` does not exist.';
  const wrapper = 'Error: Command failed: node tailwindcss -i src/styles/print sheet.css -o dist/dashboard.css --minify';
  it('preserves the missing stylesheet in the uncoded failure message', () => {
    const log = ['≈ tailwindcss v4.3.3', '', missing, 'node:internal/errors:986', wrapper, '    at build (build.js:1:1)'].join('\r\n');
    expect(parseBuildOutput(log, true, '.')).toMatchObject([{ code: 'VERIFY-001', message: missing }]);
  });

  it('does not turn a success into a failure or override the first real error', () => {
    expect(parseBuildOutput(missing, false, '.')).toEqual([]);
    const first = 'Error: No style rules defined';
    expect(parseBuildOutput([first, missing, wrapper].join('\n'), true, '.')).toMatchObject([
      { code: 'VERIFY-001', message: 'No style rules defined' },
    ]);
  });
});

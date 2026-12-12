// BB-179 (bug bash round 7, A.2): after a MANIFEST code in verify full, the
// next line said to rebuild the frontend, which that run had just done; the
// manifest comes from build.ts, so following it looped.

import { describe, expect, it } from 'vitest';
import { DEFAULT_MANIFEST, startupNext, VERIFY_NEXT } from '../../src/commands/verify.js';

const bind = (code: string) => ({ layer: 'bind' as const, code, severity: 'error' as const, file: '', line: 0, column: 0, message: '' });

describe('BB-179: a MANIFEST code in verify full', () => {
  it('the next line points at build.ts and never says to rebuild', () => {
    for (const code of ['MANIFEST-102', 'MANIFEST-103', 'MANIFEST-104']) {
      const [line] = startupNext([bind(code)], () => null);
      expect(line).toContain('admin/build.ts');
      expect(line).not.toMatch(/\brebuild\b|npm run build/i);
    }
  });

  it('it names the versions for MANIFEST-102 and the app name for MANIFEST-104', () => {
    expect(VERIFY_NEXT.manifest(DEFAULT_MANIFEST)).toContain('forma info');
    expect(VERIFY_NEXT.manifest(DEFAULT_MANIFEST)).toContain('app name');
  });
});

// DOC-12 (bug bash round 6, review): form-post's check compared two Options,
// so an Origin with no host (`null`) and no Host header were equal: accepted.

import { describe, expect, it } from 'vitest';
import { recipeText } from '../recipe-code.js';

describe('DOC-12: form-post, a post from another site', () => {
  it('accepts an Origin only where it has a host, and Host is that one', () => {
    const arm = recipeText('form-post').split('\n').find((l) => l.includes('(None, Some(origin)) =>')) ?? '';
    expect(arm).toContain('.is_some_and(|(_, host)| value("host") == Some(host))');
  });
});

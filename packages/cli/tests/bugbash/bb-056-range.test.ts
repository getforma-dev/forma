// BB-056: the range reader itself (core/semver-range.ts), over the same
// tables as the gate's test, and the bounds of each range form.

import { describe, expect, it } from 'vitest';
import { rangeAdmitsMinor } from '../../src/core/semver-range.js';
import { ADMITS_3_2, NOT_A_RANGE, ONLY_3_1 } from './bb-056-ranges.js';

describe('BB-056: rangeAdmitsMinor', () => {
  it('reads every range of the gate\'s tables the same way', () => {
    for (const spec of ONLY_3_1) expect(rangeAdmitsMinor(spec, '3.2')?.admits, spec).toBe(false);
    for (const spec of ADMITS_3_2) expect(rangeAdmitsMinor(spec, '3.2')?.admits, spec).toBe(true);
    for (const spec of NOT_A_RANGE) expect(rangeAdmitsMinor(spec, '3.2'), spec).toBeNull();
  });

  it('names the one minor a range is confined to, and the nearest minor otherwise', () => {
    expect(rangeAdmitsMinor('~3.1', '3.2')).toEqual({ admits: false, only: '3.1', nearest: '3.1' });
    expect(rangeAdmitsMinor('3.1.0 - 3.1.9', '3.2')).toEqual({ admits: false, only: '3.1', nearest: '3.1' });
    expect(rangeAdmitsMinor('3.3.0', '3.2')).toEqual({ admits: false, only: '3.3', nearest: '3.3' });
    expect(rangeAdmitsMinor('<3.2.0', '3.2')).toEqual({ admits: false, only: null, nearest: '3.1' });
    expect(rangeAdmitsMinor('>=3.3.0', '3.2')).toEqual({ admits: false, only: null, nearest: '3.3' });
    expect(rangeAdmitsMinor('^2.5.0', '3.2')).toEqual({ admits: false, only: null, nearest: '2.5' });
    expect(rangeAdmitsMinor('^3.1.0', '3.2')).toMatchObject({ admits: true, only: null });
  });

  it('caret and tilde follow npm for 0.x and partial versions', () => {
    expect(rangeAdmitsMinor('^0.2.3', '0.3')?.admits).toBe(false);
    expect(rangeAdmitsMinor('^0.2.3', '0.2')?.admits).toBe(true);
    expect(rangeAdmitsMinor('^0.0.3', '0.0')).toEqual({ admits: true, only: '0.0', nearest: '0.0' });
    expect(rangeAdmitsMinor('^0', '0.9')?.admits).toBe(true);
    expect(rangeAdmitsMinor('~3', '3.9')?.admits).toBe(true);
    expect(rangeAdmitsMinor('~3', '4.0')?.admits).toBe(false);
    expect(rangeAdmitsMinor('>= 3.1.0 < 3.2.0', '3.2')?.admits).toBe(false);
  });

  it('is unknown for an empty range, an over-long spec and a minor it cannot read', () => {
    expect(rangeAdmitsMinor('>3 <2', '3.2')).toBeNull();
    expect(rangeAdmitsMinor(`3.1.0 ${'|| 3.1.0 '.repeat(40)}`, '3.2')).toBeNull();
    expect(rangeAdmitsMinor('~3.1', 'three')).toBeNull();
  });
});

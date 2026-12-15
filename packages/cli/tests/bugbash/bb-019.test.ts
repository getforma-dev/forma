// BB-019 (bug bash stage 1, T2.6): a missing Cargo.lock under --locked is the
// same environment condition as an out-of-date one: CLI-011 (exit 3, "cargo
// build once, then re-run"), never VERIFY-002 ("fix the Rust error").

import { describe, expect, it } from 'vitest';
import { parseCargo } from '../../src/core/cargo.js';
import { CODES } from '../../src/core/codes.js';

const MISSING_LOCK = 'error: cannot create the lock file /app/Cargo.lock because --locked was passed to prevent this\nIf you want to try to generate the lock file without accessing the network, remove the --locked flag and use --offline instead.\n';

describe('BB-019: a missing Cargo.lock', () => {
  it('is CLI-011 that says the lock is missing, with no VERIFY-002 finding', () => {
    const out = parseCargo('', MISSING_LOCK, 101, '/app', 'app', null);
    expect(out.environment?.code).toBe('CLI-011');
    expect(out.environment?.message).toMatch(/Cargo\.lock is missing/);
    expect(out.findings).toEqual([]);
    expect(CODES['CLI-011'].exit).toBe(3);
  });
});

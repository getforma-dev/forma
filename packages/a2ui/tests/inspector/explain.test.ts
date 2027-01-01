// What the panel says of a failure.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { aboutFailure, failureCodes } from '../../src/inspector/explain.js';

const codesIn = (file: string, pattern: RegExp): string[] => [...readFileSync(resolve(__dirname, '../../../../crates', file), 'utf8').matchAll(pattern)].map(([, code]) => code!);

describe('what the inspector says of a failure', () => {
  it('has a sentence for each code that the server crates answer with', () => {
    const [refusals, presses] = [codesIn('forma-ag-ui/src/input.rs', /\(\d{3}, "([A-Z_]+)"/g), codesIn('forma-a2ui/src/action.rs', /=> "(ACTION_[A-Z_]+)"/g)];
    // Each of the two tables was found.
    expect(refusals).toEqual(expect.arrayContaining(['NO_OWNER', 'THREAD_BUSY', 'STORE_FAILED']));
    expect(presses).toContain('ACTION_NOT_ISSUED');
    expect([...refusals, ...presses].filter(code => !failureCodes.has(code))).toEqual([]);
    expect(aboutFailure({ kind: 'http', code: 'NO_OWNER' })).toContain('sign in');
    expect(aboutFailure({ kind: 'http', code: 'ANOTHER' })).toBe(aboutFailure({ kind: 'http' }));
  });

  it('says of an answer that was redirected that the route of the agent should answer 401, and keeps that code in a recording', () => {
    const said = aboutFailure({ kind: 'http', status: 200, code: 'REDIRECTED' });
    expect(said).toContain('redirected');
    expect(said).toContain('answer 401');
    expect(said).not.toBe(aboutFailure({ kind: 'http' }));
    // The code is the reader's own word, so a recording that is shared may hold it.
    expect(failureCodes.has('REDIRECTED')).toBe(true);
  });
});

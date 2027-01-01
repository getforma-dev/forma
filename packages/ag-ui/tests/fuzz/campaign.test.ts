import { expect, it } from 'vitest';
import { campaign, TIME_LIMIT } from '../../../shared/fuzz.js';

const said = (run: Promise<void>): Promise<string> => run.then(() => 'nothing', (error: Error) => error.message);

it('makes an input small as long as it fails for the same reason, and says what it was', async () => {
  const message = await said(campaign(['!one two'], input => {
    if (input.includes('!')) throw new Error('it has a mark');
    // Everything else fails too, for another reason. It is no smaller form of the finding.
    throw new Error('it has no mark');
  }));
  expect(message).toMatch(/^with FUZZ_SEED=\d+, for "!": it has a mark\nAt first the input was "!one two"$/);
}, TIME_LIMIT);

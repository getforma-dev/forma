import { describe, expect, it } from 'vitest';
import { FINISHED, STARTED, frame, respond } from './support.js';

const warningsFor = async (...versions: (string | undefined)[]) => {
  const { client, result } = await respond([frame(...versions.flatMap(protocolVersion => [{ ...STARTED, ...(protocolVersion !== undefined && { protocolVersion }) }, FINISHED]))]);
  expect(result).toEqual({ status: 'finished' });
  return client.store.warnings();
};

describe('the version a producer declares', () => {
  it('a producer that declares no version is read as a current one', async () => {
    expect(await warningsFor(undefined)).toEqual([]);
  });

  // Compared as numbers: as text, 1.00 would come after 1.0.
  it.each(['1.0', '1.00', '0.9', '0.12'])('%s, ours or older, passes in silence', async version => {
    expect(await warningsFor(version)).toEqual([]);
  });

  it.each(['1.1', '1.10', '2.0', '10.0'])('%s is newer: the run goes on and warns', async version => {
    expect(await warningsFor(version)).toEqual([`newer-version:${version}`]);
  });

  it.each(['draft', '', '1', '1.0.1', '1.x', ' 1.0', '-1.0', '1.0\n'])('%j cannot be read: the run goes on and warns', async version => {
    expect(await warningsFor(version)).toEqual([`unreadable-version:${version}`]);
  });

  it('is looked at for each run of a response', async () => {
    expect(await warningsFor('1.1', '1.0', '1.2')).toEqual(['newer-version:1.1', 'newer-version:1.2']);
  });
});

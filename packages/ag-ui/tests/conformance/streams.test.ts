import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { judgeRun, type Outcome, type Pending } from '../../../../scripts/agent-ui-profile.mjs';
import { REFUSED_FOR, STREAMS, SUITE, TIME_LIMIT_MS, WARNED_AS, WEAK, attempt, names, runs } from './streams.js';

const PENDING = JSON.parse(readFileSync(new URL('./pending.json', import.meta.url), 'utf8')) as Pending;

const pendingTicket = (name: string) => Object.keys(PENDING).find(ticket => PENDING[ticket]?.[SUITE]?.includes(name));
const outcomes: Record<string, Outcome> = {};
const reasons: Record<string, string> = {};

describe('AG-UI event streams', () => {
  it('finds every stream upstream lists', () => {
    const listed = readFileSync(new URL('MANIFEST.txt', STREAMS), 'utf8').split('\n').filter(line => line.endsWith('.json')).map(line => line.slice(0, -'.json'.length));
    expect(listed).toHaveLength(68);
    expect([...names].sort()).toEqual(listed.sort());
  });

  for (const name of runs) {
    const ticket = pendingTicket(name);
    it(ticket ? `${name} (pending: ${ticket})` : name, async () => {
      const { outcome, error } = await attempt(name);
      outcomes[name] = outcome;
      reasons[name] = error instanceof Error ? error.message.split('\n')[0] ?? '' : '';
      // A pending case may fail, but it may not pass: then its ticket is done with it.
      if (ticket) expect(error, `${name} passes, so take it off the list of ${ticket}`).toBeDefined();
      else if (outcome === 'failed') throw error;
    }, TIME_LIMIT_MS + 1_000);
  }

  it('leaves nothing unexplained', () => {
    expect(judgeRun('reader', { [SUITE]: outcomes }, PENDING, { suites: [SUITE] })).toEqual([]);
  });

  it('has a reason only for streams that exist', () => {
    for (const name of [...Object.keys(REFUSED_FOR), ...Object.keys(WARNED_AS), ...Object.keys(WEAK)]) expect(names).toContain(name);
  });

  afterAll(() => {
    const all = Object.entries(outcomes);
    const passed = all.filter(([, outcome]) => outcome === 'passed').map(([name]) => name);
    const left = names.filter(name => !(name in outcomes));
    console.log([
      `AG-UI streams: ${passed.length} passed, ${all.length - passed.length} failed, ${left.length} left out by the profile, ${names.length} in all`,
      ...all.filter(([, outcome]) => outcome === 'failed').map(([name]) => `  ${pendingTicket(name) ?? 'UNEXPLAINED'} ${name}: ${reasons[name]}`),
      ...passed.filter(name => WEAK[name]).map(name => `  weak pass ${name}: ${WEAK[name]}`),
    ].join('\n'));
  });
});

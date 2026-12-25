// @vitest-environment node
// The two ways between the data and a native control, in every zone that the platform knows. The expected values come
// from Intl, which the code under test does not use.
import { afterAll, describe, expect, it } from 'vitest';
import { fromControl, isOutside, toControl, type ControlType } from '../../src/basic/date-time-values.js';

const before = process.env.TZ;
afterAll(() => { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; });
const inZone = <T>(zone: string, run: () => T): T => {
  process.env.TZ = zone;
  return run();
};

/** What a clock in `zone` says at a moment, by Intl: "2026-01-31T10:30:00". */
const clocks = new Map<string, Intl.DateTimeFormat>();
function clockIn(zone: string, at: number): string {
  let format = clocks.get(zone);
  if (format === undefined) clocks.set(zone, format = new Intl.DateTimeFormat('en-US', { timeZone: zone, calendar: 'gregory', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }));
  const { year = '', month, day, hour, minute, second } = Object.fromEntries(format.formatToParts(at).map(({ type, value }) => [type, value]));
  return `${year.padStart(4, '0')}-${month}-${day}T${hour}:${minute}:${second}`;
}
/** The same numbers on every run. */
function numbers(seed: number): () => number {
  let state = seed;
  return () => { state = (state * 1_103_515_245 + 12_345) % 2_147_483_648; return state / 2_147_483_648; };
}
const at = (year: number, month = 0, day = 1): number => new Date(0).setUTCFullYear(year, month, day);

describe('a date as it is written', () => {
  it.each<[string, ControlType, string]>([
    ['2025-06-15', 'date', '2025-06-15'], ['2025-06-15T08:00:00', 'date', '2025-06-15'], ['2025-06-15T00:00:00Z', 'date', '2025-06-15'], ['08:00', 'date', ''],
    ['09:30', 'time', '09:30'], ['09:30:15', 'time', '09:30:15'], ['09:30:00Z', 'time', '09:30:00'], ['2025-06-15T09:30:00', 'time', '09:30:00'], ['2025-06-15', 'time', ''],
    ['2025-01-01T08:00:00', 'datetime-local', '2025-01-01T08:00:00'], ['2025-01-01 08:00', 'datetime-local', '2025-01-01T08:00'], ['2025-01-01t08:00:00.1234567', 'datetime-local', '2025-01-01T08:00:00.123'],
    ['2025-01-01', 'datetime-local', '2025-01-01T00:00'], ['08:00', 'datetime-local', ''], ['0001-01-01T00:00:00', 'datetime-local', '0001-01-01T00:00:00'], ['9999-12-31T23:59:59', 'datetime-local', '9999-12-31T23:59:59'],
    ['2024-02-29', 'date', '2024-02-29'], ['1970-01-01T00:00:00', 'datetime-local', '1970-01-01T00:00:00'],
  ])('%s in a %s is %s', (text, type, shown) => {
    for (const zone of ['America/New_York', 'Pacific/Kiritimati']) expect(inZone(zone, () => toControl(text, type))).toBe(shown);
  });

  it.each(['', ' ', 'soon', '2025-02-30', '2025-02-29', '2025-13-01', '2025-6-1', '2025', '2025-06-15T', '2025-06-15T24:00', '2025-06-15T08:60', '2025-06-15T08:00:60', '2025-06-15T8:00', '2025-06-15T08:0012', '2025-06-15T08:00+99:00', '2025-06-15Z', '12025-06-15', '-2025-06-15', '08:00 pm', '1750000000000', '2025-06-15T08:00Zjunk', `2025-06-15${' '.repeat(1e5)}x`])('%j is no date, so the control is empty and nothing is written for it', text => {
    for (const type of ['date', 'time', 'datetime-local'] as const) expect([toControl(text, type), fromControl(text, type, '')]).toEqual(['', '']);
  });
});

describe('what is written', () => {
  it.each<[string, ControlType, string, string, string]>([
    ['into an empty field, in full', 'datetime-local', '', '2025-01-31T09:30', '2025-01-31T09:30:00'], ['a date', 'date', '', '2025-01-31', '2025-01-31'], ['a time', 'time', '', '09:30', '09:30:00'],
    ['with the seconds that the value had', 'datetime-local', '2025-01-01T08:00:00', '2025-01-31T09:30', '2025-01-31T09:30:00'], ['without, where it had none', 'datetime-local', '2025-01-01T08:00', '2025-01-31T09:30', '2025-01-31T09:30'],
    ['seconds that are not zero', 'datetime-local', '2025-01-01T08:00:15', '2025-01-01T08:01:15', '2025-01-01T08:01:15'], ['a time without seconds', 'time', '08:00', '09:30', '09:30'],
    ['a day, with the time that was not shown', 'date', '2025-06-15T00:00:00Z', '2025-06-20', '2025-06-20T00:00:00Z'], ['a day, beside a time without a zone', 'date', '2025-06-15T08:00', '2025-06-20', '2025-06-20T08:00'],
    ['a time, on the day that was not shown', 'time', '2025-06-15T08:00:00', '09:30', '2025-06-15T09:30:00'], ['a time, on the day that had none', 'time', '2025-06-15', '09:30', '2025-06-15T09:30:00'], ['a time with its zone', 'time', '08:00:00+02:00', '09:30', '09:30:00+02:00'], ['a zone, which stands after seconds', 'time', '08:00Z', '09:30', '09:30:00Z'],
    ['over what was no date', 'date', 'soon', '2025-06-20', '2025-06-20'], ['nothing', 'datetime-local', '2025-06-15T08:00:00Z', '', ''], ['nothing for half of it', 'datetime-local', '', '2025-06-15', ''],
    ['by hand, where there is no control', 'datetime-local', '', ' 2025-01-31 09:30 ', '2025-01-31T09:30:00'],
  ])('%s', (_, type, old, entered, written) => {
    for (const zone of ['America/New_York', 'Asia/Kolkata']) expect(inZone(zone, () => fromControl(entered, type, old))).toBe(written);
  });

  it('a moment is shown on the clock of the person and written back with its zone', () => {
    const turn = (zone: string, value: string, entered: string): [string, string] => inZone(zone, () => [toControl(value, 'datetime-local'), fromControl(entered, 'datetime-local', value)]);
    expect(turn('Europe/Berlin', '2026-01-31T09:30:00Z', '2026-01-31T11:00')).toEqual(['2026-01-31T10:30:00', '2026-01-31T11:00:00+01:00']);
    expect(turn('America/New_York', '2026-01-31T00:30:00+05:30', '2026-01-30T14:15')).toEqual(['2026-01-30T14:00:00', '2026-01-30T14:15:00-05:00']);
    expect(turn('Asia/Kathmandu', '2026-01-31T09:30:00Z', '2026-01-31T11:00')).toEqual(['2026-01-31T15:15:00', '2026-01-31T11:00:00+05:45']);
    expect(turn('UTC', '2026-01-31T09:30:00+01:00', '2026-01-31T11:00')).toEqual(['2026-01-31T08:30:00', '2026-01-31T11:00:00Z']);
    expect(turn('Asia/Tokyo', '2026-01-31T09:30Z', '2026-01-31T19:00')).toEqual(['2026-01-31T18:30', '2026-01-31T19:00:00+09:00']);
    // A zone from before there were whole minutes cannot be written.
    expect(turn('Europe/Berlin', '1800-06-01T12:00:00Z', '1800-06-01T13:00')).toEqual(['1800-06-01T12:53:28', '1800-06-01T12:06:32Z']);
    // The clock on the wall, for a control that shows only that. The day is the person's.
    expect(inZone('Europe/Berlin', () => [toControl('2026-01-31T23:30:00Z', 'time'), fromControl('01:00', 'time', '2026-01-31T23:30:00Z')])).toEqual(['00:30:00', '2026-02-01T01:00:00+01:00']);
  });

  it('an empty field takes a zone when its limits have one', () => {
    const write = (...limits: string[]): string => inZone('Europe/Berlin', () => fromControl('2026-07-01T09:30', 'datetime-local', '', limits));
    expect([write('', ''), write('2026-01-01T00:00:00', ''), write('2026-01-01T00:00:00Z', ''), write('', '2026-12-31T00:00:00-08:00')]).toEqual(['2026-07-01T09:30:00', '2026-07-01T09:30:00', '2026-07-01T09:30:00+02:00', '2026-07-01T09:30:00+02:00']);
    // One without a zone does not hide the other, on either side.
    expect([write('2026-01-01', '2026-12-31T00:00:00Z'), write('2026-01-01T00:00:00Z', '2026-12-31'), write('soon', '2026-12-31T00:00:00Z')]).toEqual(Array(3).fill('2026-07-01T09:30:00+02:00'));
  });

  it('a time alone, into an empty field, has no zone: the limits say no day, and a zone without a day is no clock', () => {
    const write = (old: string): string => inZone('Europe/Berlin', () => fromControl('09:30', 'time', old, ['2026-07-01T00:00:00Z', '18:00:00Z']));
    expect([write(''), write('08:00:00Z'), write('2026-07-01T06:00:00Z')]).toEqual(['09:30:00', '09:30:00Z', '2026-07-01T09:30:00+02:00']);
  });
});

describe('when the clocks change', () => {
  const write = (entered: string, old: string): string => inZone('Europe/Berlin', () => fromControl(entered, 'datetime-local', old));
  it('an hour that does not exist becomes the one after it, with a zone, and stays as it was picked without one', () => {
    expect([write('2025-03-30T02:30', '2025-03-01T00:00:00Z'), write('2025-03-30T02:30', '2025-08-01T00:00:00Z')]).toEqual(['2025-03-30T03:30:00+02:00', '2025-03-30T03:30:00+02:00']);
    expect(write('2025-03-30T02:30', '2025-03-01T00:00:00')).toBe('2025-03-30T02:30:00');
  });
  it('an hour that comes twice is the one with the zone that the value had, or else the first', () => {
    const [first, second] = ['2025-10-26T00:30:00Z', '2025-10-26T01:30:00Z'];
    expect([first, second].map(value => inZone('Europe/Berlin', () => toControl(value, 'datetime-local')))).toEqual(['2025-10-26T02:30:00', '2025-10-26T02:30:00']);
    expect([write('2025-10-26T02:45', first), write('2025-10-26T02:45', second)]).toEqual(['2025-10-26T02:45:00+02:00', '2025-10-26T02:45:00+01:00']);
    expect(inZone('Europe/Berlin', () => fromControl('2025-10-26T02:45', 'datetime-local', '', ['2025-01-01T00:00:00Z']))).toBe('2025-10-26T02:45:00+02:00');
  });
});

it('every zone, the years 1 to 9999 and each side of its clock changes: what is shown is what Intl says, and what is written is that moment', () => {
  const zones = Intl.supportedValuesOf('timeZone');
  expect(zones.length).toBeGreaterThan(400);
  const random = numbers(492);
  let [moments, changes, inUtc] = [0, 0, 0];
  for (const zone of zones) inZone(zone, () => {
    const ahead = (moment: number): number => Date.parse(`${clockIn(zone, moment)}Z`) - moment;
    const some = Array.from({ length: 12 }, (_, index) => Math.floor((index < 6 ? at(2) + random() * (at(9999) - at(2)) : at(1890) + random() * (at(2040) - at(1890))) / 1000) * 1000);
    // Each day on which the zone changed its clock in two years, one of them long ago.
    for (const year of [1985, 2025]) for (let day = at(year), now = ahead(day); day < at(year + 1); day += 86_400_000) {
      const next = ahead(day + 86_400_000);
      if (next !== now) {
        changes += 1;
        for (let half = 0; half <= 48; half += 1) some.push(day + half * 1_800_000);
      }
      now = next;
    }
    for (const moment of some) {
      moments += 1;
      const value = new Date(moment).toISOString().replace('.000', '');
      const wall = clockIn(zone, moment);
      const shown = toControl(value, 'datetime-local');
      if (shown !== wall) expect.fail(`${zone} ${value}: shown ${shown}, and Intl says ${wall}`);
      const written = fromControl(wall, 'datetime-local', value);
      if (Date.parse(written) !== moment) expect.fail(`${zone} ${value}: written back as ${written}`);
      if (written.endsWith('Z')) inUtc += 1; else if (written.slice(0, 19) !== wall) expect.fail(`${zone} ${value}: written as ${written} for ${wall}`);
      if (toControl(written, 'datetime-local') !== wall) expect.fail(`${zone} ${written}: shown again as ${toControl(written, 'datetime-local')}`);
      // Without a zone nothing moves, wherever the person is.
      if (fromControl(toControl(wall, 'datetime-local'), 'datetime-local', wall) !== wall) expect.fail(`${zone} ${wall} moved`);
    }
  });
  expect(moments).toBeGreaterThan(10_000);
  expect(changes).toBeGreaterThan(200);
  expect(inUtc).toBeGreaterThan(0);
}, 60_000);

describe('a moment that no control can show', () => {
  it.each<[string, string]>([['Europe/Berlin', '9999-12-31T23:59:59Z'], ['Europe/Berlin', '9999-12-31T23:59:59.9999999Z'], ['Pacific/Kiritimati', '9999-12-31T12:00:00Z'], ['America/New_York', '0001-01-01T00:00:00Z'], ['America/New_York', '0000-01-01T00:00:00Z']])('in %s: %s, whose year there has no four digits or is 0', (zone, text) => {
    inZone(zone, () => {
      expect([toControl(text, 'datetime-local'), toControl(text, 'time'), toControl(text, 'date')]).toEqual(['', '', text.slice(0, 10)]);
      // What is picked in its place is a moment again.
      expect(Date.parse(fromControl('2026-07-01T09:30', 'datetime-local', text))).toBe(+new Date(2026, 6, 1, 9, 30));
      expect(fromControl('2026-07-01T09:30', 'datetime-local', text)).toMatch(/[+-]\d\d:\d\d$/);
    });
    // The good thing beside it: where the clock has a year that a control knows, it is shown.
    const other = text.startsWith('9999') ? 'America/New_York' : 'Asia/Tokyo';
    if (!text.startsWith('0000')) expect(inZone(other, () => toControl(text, 'datetime-local'))).toMatch(/^(9999|0001)-/);
  });
});

describe('limits', () => {
  it('stand on the same clock as the value, and a day without a time is the whole day', () => {
    inZone('Europe/Berlin', () => {
      expect([toControl('2025-03-30T00:00:00Z', 'datetime-local'), toControl('2025-03-30T02:00:00Z', 'datetime-local')]).toEqual(['2025-03-30T01:00:00', '2025-03-30T04:00:00']);
      expect([toControl('2025-01-01', 'datetime-local'), toControl('2025-12-31', 'datetime-local', '23:59')]).toEqual(['2025-01-01T00:00', '2025-12-31T23:59']);
    });
  });
  it.each<[string, string, string, ControlType, boolean]>([
    ['2025-06-15', '2025-06-15', '2025-06-15', 'date', false], ['2025-06-14', '2025-06-15', '', 'date', true], ['2025-06-16', '', '2025-06-15', 'date', true], ['', '2025-06-15', '2025-06-15', 'date', false],
    ['2025-06-15T08:00', '2025-06-15T08:00:00', '', 'datetime-local', false], ['2025-06-15T08:00:00', '', '2025-06-15T08:00', 'datetime-local', false], ['2025-06-15T07:59:59', '2025-06-15T08:00', '', 'datetime-local', true],
    ['23:00', '22:00', '06:00', 'time', false], ['05:00', '22:00', '06:00', 'time', false], ['12:00', '22:00', '06:00', 'time', true], ['12:00', '13:00', '', 'time', true], ['2025-06-15', '2025-06-20', '2025-06-10', 'date', true],
  ])('%s from %j to %j in a %s: outside is %s', (shown, earliest, latest, type, outside) => { expect(isOutside(shown, earliest, latest, type)).toBe(outside); });
});

// The arithmetic of a slider, held against the rule by which a browser finds the places where it stops.
import { describe, expect, it } from 'vitest';
import { numberAt, stepOf, type Scale } from '../../src/basic/slider-values.js';

/** A decimal number exactly, as a count of 1e-30. */
function exact(text: string): bigint {
  const [, sign = '', whole = '', part = '', power = '0'] = /^(-?)(\d*)\.?(\d*)(?:e([+-]?\d+))?$/.exec(text) ?? [];
  const digits = `${whole}${part}`;
  const shift = 30 + Number(power) - part.length;
  if (shift < 0) throw new Error(`${text} is too fine for this test`);
  return BigInt(`${sign}${digits}`) * 10n ** BigInt(shift);
}
/** How many steps up from `min` a browser goes: it counts in decimals, and never above `max`. */
const stopsOf = (scale: Scale): bigint => (exact(String(scale.max)) - exact(String(scale.min))) / exact(stepOf(scale));

const ENDS = [[0, 1], [0, 100], [0, 10], [0.1, 0.7], [-1, 1], [-0.3, 0.3], [0, 0.3], [1, 2_000_000], [98.6, 104], [-40, 38.5], [0, 1e-7]] as const;
const STEPS = [1, 2, 3, 4, 6, 7, 9, 10, 11, 12, 13, 24, 48, 49, 60, 97, 99, 100, 365, 1_000, 1_024];

describe('a slider with steps', () => {
  it('stops as often as the agent said, and the last stop is the end', () => {
    for (const [min, max] of ENDS) for (const steps of STEPS) expect(stopsOf({ min, max, steps }), `${min} to ${max} in ${steps}`).toBe(BigInt(steps));
    // The step as a division gives it: 100 in three parts would end at 66.7.
    expect(exact('100') / exact(String(100 / 3))).toBe(2n);
  });

  it('gives the number of each stop without what a division leaves behind', () => {
    for (const [min, max] of ENDS) for (const steps of STEPS) {
      const scale = { min, max, steps };
      const step = Number(stepOf(scale));
      let before = -Infinity;
      for (let stop = 0; stop <= steps; stop += 1) {
        const number = numberAt(scale, Math.min(min + stop * step, max));
        expect(number).toBeGreaterThan(before);
        expect(Math.abs(number - (min + (stop * (max - min)) / steps))).toBeLessThan((max - min) * 1e-9);
        before = number;
      }
      expect([numberAt(scale, min), before]).toEqual([min, max]);
    }
    expect([1, 2, 3].map(stop => numberAt({ min: 0, max: 0.9, steps: 9 }, stop * 0.1))).toEqual([0.1, 0.2, 0.3]);
  });
});

describe('a slider without steps', () => {
  it('gives a number with no more digits than a hand can mean, inside the range', () => {
    const cases = [[0, 100, 37.254901960784316, 37.3], [0, 1, 0.37254901, 0.373], [0, 2_000_000, 745_098.0392, 745_098], [1.0001, 1.0009, 1.00031234, 1.0003123], [0, 0.99998, 0.99997, 0.99998]] as const;
    expect(cases.map(([min, max, place]) => numberAt({ min, max }, place))).toEqual(cases.map(([, , , number]) => number));
    expect(cases.map(([min, max]) => stepOf({ min, max }))).toEqual(cases.map(() => 'any'));
  });
});

it('a range or a number of steps that no slider can have: any place, and the number as it is', () => {
  for (const scale of [{ min: 5, max: 5, steps: 5 }, { min: 9, max: 1, steps: 4 }, { min: 9, max: 1 }, { min: 0, max: 1, steps: 0 }, { min: 0, max: 1, steps: -3 }, { min: -1e308, max: 1e308, steps: 2 }]) {
    expect(stepOf(scale)).toBe('any');
    expect(numberAt(scale, scale.min)).toBe(scale.min);
  }
  expect(numberAt({ min: -1e308, max: 1e308, steps: 2 }, 12.7)).toBe(13);
});

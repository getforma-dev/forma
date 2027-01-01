// The numbers of a slider: how far one step goes, and what is written for where it stands.

/** What the agent sent. `steps` is how many parts the range has. */
export interface Scale {
  readonly min: number;
  readonly max: number;
  readonly steps?: number;
}

/** How many parts the range is divided into. None for a range or a number of steps that no slider can have. */
function partsOf({ min, max, steps = 0 }: Scale): number {
  const step = (max - min) / steps;
  return step > 0 && step < Infinity ? steps : 0;
}

/**
 * The `step` of the native slider. A browser counts in decimal numbers and stops at the last step that is not above
 * `max`: three steps of 33.333333333333336 are more than 100, and then nobody could reach 100. So a step that has no
 * short decimal form is made shorter by less than anybody sees.
 */
export function stepOf(scale: Scale): string {
  const parts = partsOf(scale);
  if (parts === 0) return 'any';
  const step = (scale.max - scale.min) / parts;
  return String(step).length < 15 ? String(step) : String(step * (1 - 1e-12));
}

/**
 * The number for a place on the slider: either end, the nearest step, or without steps a thousandth of the range or
 * less, which is finer than a hand is. A place in pixels has fifteen digits, and nobody means those.
 */
export function numberAt(scale: Scale, place: number): number {
  const { min, max } = scale;
  if (!(place > min && place < max)) return place;
  const [range, parts] = [max - min, partsOf(scale)];
  // Fifteen digits are what a number holds for certain. The rest is what the division left: 0.30000000000000004.
  if (parts > 0) return Number((min + (Math.round(((place - min) / range) * parts) * range) / parts).toPrecision(15));
  const digits = Math.min(Math.max(3 - Math.floor(Math.log10(range)), 0), 100);
  return Math.min(Math.max(Number(place.toFixed(digits)), min), max);
}

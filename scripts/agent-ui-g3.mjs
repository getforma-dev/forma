// The rule of gate G3 (FORMA-499): whether our own A2UI renderer goes on, from a comparison with the official Lit
// renderer. It was written before the first run. `bench/agent-ui/run.mjs` measures and asks it.
import { CEILING_GZIP } from './agent-ui-size.mjs';

/** The contestant that ours is compared with. The others are measured for information. */
export const DECIDER = 'lit';
/** The timings that count, in milliseconds: script start, first drawing, 200 updates each to its frame, and as one stream. */
export const TIMINGS = Object.freeze(['start', 'first', 'updates', 'stream']);
export const ROUNDS = 6;
/** In each round, for each contestant. */
export const RUNS = 20;

/** What the ticket names for a stop. The choice between them is a person's. */
export const OPTIONS = Object.freeze([
  "Host upstream's core behind our surface",
  'Keep the native renderer for server rendering only',
  'Narrow the profile',
]);

const sorted = samples => samples.toSorted((a, b) => a - b);

/** By nearest rank: the smallest sample that at least `percent` of a hundred samples do not exceed. */
export const percentile = (samples, percent) => sorted(samples)[Math.max(0, Math.ceil((percent / 100) * samples.length) - 1)];

/** The middle sample, or the mean of the two in the middle. */
export function median(samples) {
  const all = sorted(samples), half = all.length / 2;
  return (all[Math.ceil(half) - 1] + all[Math.floor(half)]) / 2;
}

const isNumber = value => typeof value === 'number' && Number.isFinite(value) && value > 0;
const isWhole = samples => Array.isArray(samples) && samples.length >= RUNS && samples.every(isNumber);

/** `better`: our 95th percentile is below their median. `slower`: our median is above their 95th percentile. */
function compare(ours, theirs) {
  if (!isWhole(ours) || !isWhole(theirs)) return 'missing';
  if (median(ours) > percentile(theirs, 95)) return 'slower';
  return percentile(ours, 95) < median(theirs) ? 'better' : 'same';
}

/**
 * `bytes` are gzip: our page and the decider's with all that they load, and our two packages alone. `rounds` has for each
 * round the samples of each timing, `{ ours: { start: [...] }, decider: { ... } }`.
 *
 * The rule holds in each round and in all of them together. A timing that is slower in one of these is slower, and one is
 * better only if it is better in each. `continue` needs us to be smaller, and slower on no timing. All else is `stop`,
 * also a number that is missing.
 */
export function verdict({ bytes = {}, rounds = [] }, ceiling = CEILING_GZIP) {
  const reasons = [];
  const { ours, decider, packages } = bytes;
  let size = 'smaller';
  if (![ours, decider, packages].every(isNumber)) {
    size = 'missing';
    reasons.push('A size is missing.');
  } else {
    if (!(ours < decider)) reasons.push(`Our page is ${ours} bytes, and the decider's ${decider}.`);
    if (!(packages < ceiling)) reasons.push(`Our two packages are ${packages} bytes, and the ceiling is ${ceiling}.`);
    if (reasons.length) size = 'larger';
  }

  const timings = {};
  for (const timing of TIMINGS) {
    const pairs = rounds.map(round => [round?.ours?.[timing], round?.decider?.[timing]]);
    const all = [0, 1].map(side => pairs.flatMap(pair => pair[side] ?? []));
    const found = [...pairs, all].map(pair => compare(...pair));
    timings[timing] = rounds.length < ROUNDS || found.includes('missing') ? 'missing'
      : found.includes('slower') ? 'slower'
      : found.every(one => one === 'better') ? 'better' : 'same';
    if (timings[timing] === 'missing') reasons.push(`Not every run of "${timing}" is there: ${ROUNDS} rounds of ${RUNS} are needed.`);
    if (timings[timing] === 'slower') reasons.push(`We are slower on "${timing}".`);
  }
  return reasons.length ? { verdict: 'stop', size, timings, reasons, options: [...OPTIONS] } : { verdict: 'continue', size, timings, reasons };
}

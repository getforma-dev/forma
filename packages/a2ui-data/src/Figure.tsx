import { h } from '@getforma/core';
import type { PageLocale } from '@getforma/a2ui';
import type { FigureDerive, FigureProps } from './generated/types';
import { alike, createWriter, type Writer } from './said';
import { ENGLISH, fill, filled, type Words } from './words';

export function Figure(props: FigureProps) {
  return (
    <div class="a2ui-figure" data-tone={() => props.tone} data-unit={() => props.unit}>
      <p class="a2ui-figure-label">{() => props.label}</p>
      <p class="a2ui-figure-number a2ui-value"><span class="a2ui-plain">{() => props.figure.text}</span><span class="a2ui-number">{() => props.figure.value}</span> <span class="a2ui-unit">{() => props.figure.unit}</span><span class="a2ui-said">{() => props.said}</span></p>
      <p class="a2ui-figure-change" data-direction={() => props.direction} data-previous={() => props.figure.previous} lang={() => props.lang} dir={() => props.dir}>{() => props.change}<span class="a2ui-amount">{() => props.below}</span>{() => props.rest}</p>
      <p class="a2ui-about"><span class="a2ui-when"><span class="a2ui-plain">{() => props.figure.asOf}</span><span class="a2ui-said">{() => props.read}</span></span></p>
    </div>
  );
}

type Direction = 'up' | 'down' | 'same' | 'none';
/** Which way the number went. It comes from the two numbers and from nothing else, so it cannot disagree with them. Two that are alike in 15 digits are the same, and two whole ones only when they are equal. */
const directionOf = ({ figure: { value, previous } }: FigureProps): Direction =>
  (value === undefined || previous === undefined ? 'none' : alike(value, previous) ? 'same' : value > previous ? 'up' : 'down');

/** Where the number of the period before stands in a sentence, with the brackets and the stops that belong to it. */
const AMOUNT = /[^\s\p{L}\}]*\{previous\}[^\s\p{L}\{]*/u;

/**
 * Whether the first letter of a text, or the first mark of direction, is of a script from right to left. `dir="auto"` asks
 * the same, but it looks into the period too, which is in a language of its own and says nothing about the sentence.
 */
const RIGHT_TO_LEFT = /^[^\p{L}\u061c\u200e\u200f]*(?=[\p{L}\u061c\u200f])[\u0590-\u08ff\u200f\ufb1d-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;

/** The values of a figure that only a page works out, in these words. */
export function figureValues(words: Words = {}, writer: Writer = createWriter()): FigureDerive {
  const say = { ...ENGLISH, ...words };
  /** The change in words: what stands before the number of the period before when that is below 0, that number, and what stands after it. In any other sentence all of it is the first part. The last is the direction of the sentence. */
  function sentence(props: FigureProps, _: unknown, page: PageLocale): readonly [before: string, below: string, after: string, dir: string] {
    const { value, text, previous, unit, period } = props.figure;
    const direction = directionOf(props);
    if (direction === 'none' || value === undefined || previous === undefined) return ['', '', '', ''];
    // Two percentages differ by points.
    const isPoints = unit === 'percent';
    const by = Math.abs(value - previous) / (isPoints ? 1 : Math.abs(previous) / 100);
    // To one decimal, because a change is read at a glance and both numbers stand beside it in full. A smaller one has
    // its first digit: a change of 0 beside an arrow would be untrue.
    const rounded = by < 0.05 ? Number(by.toPrecision(1)) : Math.round(by * 10) / 10;
    // From 0 there is no percentage, and between the two largest numbers none that ends: the direction is all that can be said.
    const amount = !Number.isFinite(rounded) ? '' : isPoints ? filled(say.points, { amount: writer.number(rounded, undefined, page) }) : writer.number(rounded, 'percent', page);
    const change = filled(say[direction], { amount });
    // The period is in a language of its own, so it reads apart from the sentence (U+2068 to U+2069): the digits of an Arabic one would take the number behind it along.
    const since = period && `\u2068${period}\u2069`;
    // Beside a number in the application's own words, the one before has no words that match it, and its period is enough.
    const number = since && text ? '' : writer.number(previous, unit, page);
    const words = since && number ? say.since : say.before;
    const dir = RIGHT_TO_LEFT.test(fill(words, { change, period: '', previous: number })) ? 'rtl' : 'ltr';
    const values = { change, period: since ?? '', previous: number || (since ?? '') };
    // A line may break behind a sign, and "€10,920.00" at the start of the next one reads as an amount above 0.
    const [below] = (number && previous < 0 && AMOUNT.exec(words)) || [];
    if (!below) return [filled(words, values), '', '', dir];
    const at = words.indexOf(below);
    return [fill(words.slice(0, at), values), fill(below, values), fill(words.slice(at + below.length), values), dir];
  }
  return {
    said({ figure: { value, text, unit } }, _, page) {
      if (text) return '';
      return value === undefined ? say.empty : writer.number(value, unit, page);
    },
    change: (...of) => sentence(...of)[0],
    below: (...of) => sentence(...of)[1],
    rest: (...of) => sentence(...of)[2],
    dir: (...of) => sentence(...of)[3],
    // Where a line may break in it.
    unit: ({ figure: { unit = '' } }) => (/[\s/-]/.test(unit) ? 'words' : ''),
    direction: directionOf,
    tone(props) {
      const [direction, { good }] = [directionOf(props), props.figure];
      return good === 'neither' || (direction !== 'up' && direction !== 'down') ? 'plain' : direction === good ? 'good' : 'bad';
    },
    read: ({ figure }, _, page) => writer.moment(figure.asOf, page),
    lang: (_, __, page) => (Object.keys(words).length === 0 ? 'en' : words.lang ?? page.locale),
  };
}
export const derive: FigureDerive = /* @__PURE__ */ figureValues();

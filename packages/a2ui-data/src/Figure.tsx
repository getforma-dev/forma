import { h } from '@getforma/core';
import type { FigureDerive, FigureProps } from './generated/types';
import { alike, createWriter, type Writer } from './said';
import { ENGLISH, filled, type Words } from './words';

export function Figure(props: FigureProps) {
  return (
    <div class="a2ui-figure" data-tone={() => props.tone}>
      <p class="a2ui-figure-label">{() => props.label}</p>
      <p class="a2ui-figure-number a2ui-value"><span class="a2ui-plain">{() => props.figure.text}</span><span class="a2ui-number">{() => props.figure.value}</span> <span class="a2ui-unit">{() => props.figure.unit}</span><span class="a2ui-said">{() => props.said}</span></p>
      <p class="a2ui-figure-change" data-direction={() => props.direction} data-previous={() => props.figure.previous} lang={() => props.lang}>{() => props.change}</p>
      <p class="a2ui-about"><span class="a2ui-when"><span class="a2ui-plain">{() => props.figure.asOf}</span><span class="a2ui-said">{() => props.read}</span></span></p>
    </div>
  );
}

type Direction = 'up' | 'down' | 'same' | 'none';
/** Which way the number went. It comes from the two numbers and from nothing else, so it cannot disagree with them. Two that are alike in 15 digits are the same, and two whole ones only when they are equal. */
const directionOf = ({ figure: { value, previous } }: FigureProps): Direction =>
  (value === undefined || previous === undefined ? 'none' : alike(value, previous) ? 'same' : value > previous ? 'up' : 'down');

/** The values of a figure that only a page works out, in these words. */
export function figureValues(words: Words = {}, writer: Writer = createWriter()): FigureDerive {
  const say = { ...ENGLISH, ...words };
  return {
    said({ figure: { value, text, unit } }, _, page) {
      if (text) return '';
      return value === undefined ? say.empty : writer.number(value, unit, page);
    },
    change(props, _, page) {
      const { value, text, previous, unit, period } = props.figure;
      const direction = directionOf(props);
      if (direction === 'none' || value === undefined || previous === undefined) return '';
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
      if (since && text) return filled(say.before, { change, previous: since });
      return filled(since ? say.since : say.before, { change, period: since ?? '', previous: writer.number(previous, unit, page) });
    },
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

import { h } from '@getforma/core';
import type { FigureDerive, FigureProps } from './generated/types';
import { createWriter, type Writer } from './said';
import { ENGLISH, filled, type Words } from './words';

export function Figure(props: FigureProps) {
  return (
    <div class="a2ui-figure" data-tone={() => props.tone}>
      <p class="a2ui-figure-label">{() => props.label}</p>
      <p class="a2ui-figure-number a2ui-value"><span class="a2ui-plain">{() => props.figure.text}</span><span class="a2ui-number">{() => props.figure.value}</span> <span class="a2ui-unit">{() => props.figure.unit}</span><span class="a2ui-said">{() => props.said}</span></p>
      <p class="a2ui-figure-change" data-direction={() => props.direction} lang={() => props.lang}>{() => props.change}</p>
      <p class="a2ui-about"><span class="a2ui-when"><span class="a2ui-plain">{() => props.figure.asOf}</span><span class="a2ui-said">{() => props.read}</span></span></p>
    </div>
  );
}

type Direction = 'up' | 'down' | 'same' | 'none';
/** Which way the number went. It comes from the two numbers and from nothing else, so it cannot disagree with them. */
const directionOf = ({ figure: { value, previous } }: FigureProps): Direction =>
  (value === undefined || previous === undefined ? 'none' : value > previous ? 'up' : value < previous ? 'down' : 'same');

/** The values of a figure that only a page works out, in these words. */
export function figureValues(words: Words = {}, writer: Writer = createWriter()): FigureDerive {
  const say = { ...ENGLISH, ...words };
  return {
    said({ figure: { value, text, unit } }, _, page) {
      if (text) return '';
      return value === undefined ? say.empty : writer.number(value, unit, page);
    },
    change(props, _, page) {
      const { value, previous, unit, period } = props.figure;
      const direction = directionOf(props);
      if (direction === 'none' || value === undefined || previous === undefined) return '';
      const by = Math.abs(value - previous);
      // Two percentages differ by points. From 0 there is no percentage: the direction is all that can be said.
      // To one decimal: a change is read at a glance, and both numbers stand beside it in full.
      const rounded = (amount: number): number => Math.round(amount * 10) / 10;
      const amount = unit === 'percent' ? filled(say.points, { amount: writer.number(rounded(by), undefined, page) }) : previous === 0 ? '' : writer.number(rounded(by / Math.abs(previous) * 100), 'percent', page);
      const change = filled(say[direction], { amount });
      return filled(period ? say.since : say.before, { change, period: period ?? '', previous: writer.number(previous, unit, page) });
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

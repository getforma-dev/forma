import { h } from '@getforma/core';
import type { LevelDerive, LevelHandlers, LevelProps } from './generated/types';

export function Level(props: LevelProps) {
  return (
    <div class="level">
      <label for={props.domId}>{() => props.label}</label>
      <input id={props.domId} type="range" min={() => props.min} max={() => props.max} step={() => props.step} value={() => props.value as number} />
      <output>{() => props.value}</output>
    </div>
  );
}
export const derive: LevelDerive = { step: ({ min, max, steps }) => (steps === undefined ? 'any' : String((max - min) / steps)) };
export const on: LevelHandlers = {
  input({ event, set }) { set('value', (event.target as HTMLInputElement).valueAsNumber); },
};

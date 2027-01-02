import { h } from '@getforma/core';
import type { QuestionDerive, QuestionHandlers, QuestionProps } from './generated/types';

export function Question(props: QuestionProps) {
  return (
    <div class="question">
      <label for={props.domId}>{() => props.question}</label>
      <input id={props.domId} value={() => props.answer as string} />
      <p class="needs">{() => props.needs}</p>
    </div>
  );
}
export const derive: QuestionDerive = { needs: ({ answer, error }) => (answer ? '' : error) };
export const on: QuestionHandlers = {
  input({ event, set }) { set('answer', (event.target as HTMLInputElement).value); },
};
